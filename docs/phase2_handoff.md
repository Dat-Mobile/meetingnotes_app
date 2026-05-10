# Phase 2 — Config Plugin Handoff

> Custom Expo config plugin that wires the native bits required for background
> microphone capture. iOS Info.plist + Android AndroidManifest. Idempotent.

---

## Plugin File Path

`plugins/withBackgroundAudio.js`

Authored as `.js` (not `.ts`) because Expo's plugin resolver
(`@expo/config-plugins/build/utils/plugin-resolver.js`) uses Node's
`require()` with default extensions to load plugin modules. Expo CLI
registers a TS loader for `app.config.ts` but **not** for plugin files
resolved through `resolve-from`, so a `.ts` plugin throws
`Failed to resolve plugin for module "./plugins/withBackgroundAudio"`.
Strict TypeScript is preserved everywhere else; the plugin itself uses
JSDoc `@type` annotations against `@expo/config-plugins` types.

Wired into `app.config.ts`:

```ts
plugins: [
  'expo-router',
  'expo-secure-store',
  './plugins/withBackgroundAudio',
],
```

---

## iOS Changes (exact plist keys/values)

Inserted into `ios/MeetingNotes/Info.plist` by `withInfoPlist`:

```xml
<key>UIBackgroundModes</key>
<array>
  <string>fetch</string>   <!-- pre-existing, untouched -->
  <string>audio</string>   <!-- added by plugin -->
</array>
<key>NSMicrophoneUsageDescription</key>
<string>MeetingNotes records your meetings so transcripts and summaries can be generated. Recording continues in the background while you take notes.</string>
```

`'fetch'` was already present (added by another Expo default mod); the plugin
preserved it and only appended `'audio'`. `NSMicrophoneUsageDescription` is
only written when missing/empty — a user override is never stomped.

---

## Android Changes (exact manifest entries)

Inserted into `android/app/src/main/AndroidManifest.xml` by `withAndroidManifest`:

```xml
<uses-permission android:name="android.permission.RECORD_AUDIO"/>
<uses-permission android:name="android.permission.FOREGROUND_SERVICE"/>
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MICROPHONE"/>
<uses-permission android:name="android.permission.POST_NOTIFICATIONS"/>
<uses-permission android:name="android.permission.WAKE_LOCK"/>

<application ...>
  <service
    android:name=".AudioRecorderService"
    android:exported="false"
    android:foregroundServiceType="microphone" />
  <!-- ...other entries unchanged... -->
</application>
```

`FOREGROUND_SERVICE_MICROPHONE` is mandatory on `targetSdk` 34+ (Android 14)
for services that record audio. `android:foregroundServiceType="microphone"`
is required on the `<service>` element itself — without it, the OS throws
`ForegroundServiceTypeException` when the service calls `startForeground()`,
killing the recording within ~30 seconds.

The actual `AudioRecorderService.kt` Kotlin file is **not** copied by this
plugin — only the manifest declaration is added. Service implementation
ships in Phase 3 via `withDangerousMod` (or as a bundled native module).

---

## Idempotency Mechanism

| Layer | Mechanism |
|---|---|
| iOS `UIBackgroundModes` | Read existing array, `Array.prototype.includes('audio')` check before pushing. Existing modes (e.g. `'fetch'`) preserved. |
| iOS `NSMicrophoneUsageDescription` | Only written when value is missing or empty string. Never overwrites. |
| Android `<uses-permission>` | Delegates to `AndroidConfig.Permissions.ensurePermissions` (built into `@expo/config-plugins`), which de-dupes by `android:name`. |
| Android `<service>` | `Array.prototype.some` over `application.service[].$['android:name']` before inserting. |

**Verified empirically**: ran `npx expo prebuild --clean` followed by
`npx expo prebuild` (no clean) — `grep -E "RECORD_AUDIO|FOREGROUND_SERVICE|FOREGROUND_SERVICE_MICROPHONE|AudioRecorderService"`
returns exactly one match per entry, and `UIBackgroundModes` contains exactly
one `<string>audio</string>` element.

---

## Runtime Requirements Left for Phase 3

The plugin grants permissions and entitlements; the app still has runtime
work to do before recording will actually survive backgrounding.

### iOS — AVAudioSession configuration

`UIBackgroundModes=audio` is the *entitlement* only. It does not pick a
session category. Before the recorder transitions to `recording`, call:

```ts
import { setAudioModeAsync } from 'expo-audio';

await setAudioModeAsync({
  allowsRecording: true,
  playsInSilentMode: true,
  shouldPlayInBackground: true,
  interruptionMode: 'doNotMix',
});
```

This maps to `AVAudioSession` category `.playAndRecord` with options
`.allowBluetooth | .defaultToSpeaker`. Without it, the session falls back to
`.soloAmbient`, which is silenced on lock and refuses mic input — the
entitlement is wasted.

### Android — Notification channel + FGS lifecycle

The OS rejects `startForegroundService` on API 26+ if the notification
channel does not exist, and on API 34+ the service must call
`startForeground()` with `foregroundServiceType=FOREGROUND_SERVICE_TYPE_MICROPHONE`
within 10 seconds of being started.

At app start (before any recording can begin), Phase 3 must:

```ts
import * as Notifications from 'expo-notifications';
import { RECORDING_NOTIFICATION_CHANNEL_ID } from '../../plugins/withBackgroundAudio';

await Notifications.setNotificationChannelAsync(RECORDING_NOTIFICATION_CHANNEL_ID, {
  name: 'Active recording',
  importance: Notifications.AndroidImportance.LOW, // silent, no sound
  sound: null,
  vibrationPattern: [0],
  enableVibrate: false,
});
```

Then a small native bridge (`AudioRecorderModule.kt` + `AudioRecorderService.kt`)
needs to:
1. `ContextCompat.startForegroundService(context, intent)` from JS.
2. In `Service.onStartCommand`, build a notification on channel
   `'recording'` and call `startForeground(notifId, notification, FOREGROUND_SERVICE_TYPE_MICROPHONE)`.
3. Stop the service on `STOPPED` FSM event.

The plugin exports the channel ID constant
(`RECORDING_NOTIFICATION_CHANNEL_ID = 'recording'`) so the plugin and the
runtime share a single source of truth.

---

## Prebuild Output Summary

### Commands run

```bash
npx tsc --noEmit                 # exit 0, no errors
npx expo config --type introspect # confirms plugin loaded; modResults match expectations
npx expo prebuild --clean        # regenerates ios/ and android/ from scratch
npx expo prebuild                # second run, no --clean — idempotency check
```

### Files generated / modified

| Path | Change |
|---|---|
| `ios/MeetingNotes/Info.plist` | `UIBackgroundModes` += `'audio'`; `NSMicrophoneUsageDescription` set |
| `android/app/src/main/AndroidManifest.xml` | 5 permissions added; 1 `<service>` element added under `<application>` |

### Idempotency proof (post second prebuild)

```
$ grep -c '<string>audio</string>' ios/MeetingNotes/Info.plist
1

$ grep -E 'RECORD_AUDIO|FOREGROUND_SERVICE|AudioRecorderService' \
    android/app/src/main/AndroidManifest.xml | wc -l
4    # exactly one each: RECORD_AUDIO, FOREGROUND_SERVICE,
     # FOREGROUND_SERVICE_MICROPHONE, AudioRecorderService
```

No duplicate entries. Plugin is safe to run repeatedly.
