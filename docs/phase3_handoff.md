# Phase 3 — Background-Capable Recording Handoff

> Implements the recorder FSM defined in `phase0_handoff.md` §7 with a real
> `expo-audio` recorder, runtime AVAudioSession config (iOS), and a
> user-visible foreground-service notification (Android, channel `recording`).
> Reliability over polish.

---

## State Machine Implementation (file + key functions)

The state machine is split across three files so the pure transition logic
is testable without React or expo-audio:

| File | Role |
|---|---|
| [`src/features/recording/machine.ts`](../src/features/recording/machine.ts) | **Pure reducer** — `recorderReducer(ctx, event) → ctx`. No side effects. Re-used unchanged from Phase 1. |
| [`src/features/recording/store.ts`](../src/features/recording/store.ts) | Zustand wrapper — `useRecorderStore` exposes `dispatch(event)` which calls the reducer and replaces the slice. |
| [`src/features/recording/useRecording.ts`](../src/features/recording/useRecording.ts) | **Hook driving real side-effects.** Owns `start()`, `stop()`, `reset()`, `elapsedMs`, and the lock/debounce. This is the public API the UI consumes. |

Key functions in `useRecording.ts`:

- `start()` — `idle → requestingPermission → (recording | error)`. Acquires lock, dispatches `TAP_RECORD`, requests mic permission, configures audio session, posts FGS notification, calls `recorder.prepareToRecordAsync()` then `recorder.record()`, starts elapsed timer, dispatches `PERMISSION_GRANTED`. On any throw → `FAIL`.
- `stop()` — `recording → stopping → uploading → processing`. Stops elapsed timer, calls `recorder.stop()`, dismisses FGS notification, releases audio session, dispatches `STOPPED { audioUri }`, then awaits `uploadRecording()` (driving `UPLOAD_PROGRESS` and finally `UPLOAD_DONE { audioPath }`). On upload throw → `FAIL`.
- `reset()` — `(ready | error) → idle`. Pure FSM transition; resets elapsed counter.
- `tryAcquire()` / `release()` — debounce + reentrance lock (see "Race Condition Protection" below).
- `startElapsedTimer()` / `stopElapsedTimer()` — `setInterval`-driven 1-second tick. `setElapsedMs(Date.now() - startedAtRef)` on every tick so the counter remains accurate even if the JS event loop stalls briefly.

**Transitions implemented end-to-end (Phase 3):**

```
idle  ──TAP_RECORD──▶  requestingPermission
                       ├─PERMISSION_GRANTED─▶ recording
                       └─PERMISSION_DENIED──▶ error  (errorReason="Microphone permission denied")
recording  ──TAP_STOP──▶  stopping
                          └─STOPPED { audioUri }─▶ uploading
                                                  ├─UPLOAD_PROGRESS─▶ uploading (loop)
                                                  └─UPLOAD_DONE { audioPath }─▶ processing
processing  (terminal until Phase 4 wires PUSH_RECEIVED / POLL_READY → ready)
(ready | error) ──RESET──▶ idle
(any state)     ──FAIL { reason }──▶ error
```

States not yet driven by side-effects in this phase: `processing → ready`
transition (PUSH_RECEIVED, POLL_READY) lands in Phase 4 with the FastAPI
backend and the push listener.

---

## Audio Library Used + Version

**`expo-audio@~0.4.0`** (locked in `phase0_handoff.md` §2 — `expo-av` was
deprecated and removed from SDK 54). The hook calls:

- `useAudioRecorder(options)` — returns an `AudioRecorder` shared object.
- `setAudioModeAsync({...})` — configures AVAudioSession / Android audio focus.
- `requestRecordingPermissionsAsync()` — runtime mic permission.
- `RecordingPresets.HIGH_QUALITY` — pinned to a typed local
  (`HIGH_QUALITY_PRESET`) because the preset map is typed as
  `Record<string, RecordingOptions>` and `tsconfig.noUncheckedIndexedAccess`
  surfaces `undefined` on the lookup.

The `AudioRecorder` instance is owned by the hook (expo-audio only exposes
a hook-form factory). The hook is intentionally consumed by exactly one
component (`app/(tabs)/index.tsx`) so the recorder lifetime equals the home
screen's mount lifetime.

---

## iOS Runtime AVAudioSession Config (code location)

**File:** [`src/features/recording/RecordingService.ts`](../src/features/recording/RecordingService.ts), function `configureAudioSessionAsync()`.

```ts
await setAudioModeAsync({
  allowsRecording: true,
  playsInSilentMode: true,
  shouldPlayInBackground: true,
  interruptionMode: 'doNotMix',
  interruptionModeAndroid: 'doNotMix',
});
```

This maps to `AVAudioSession` category **`.playAndRecord`** with options
`[.allowBluetooth, .defaultToSpeaker]`. Without this call, the session
falls back to `.soloAmbient` which is silenced on lock and refuses mic
input — so `UIBackgroundModes=audio` (added by the config plugin in
Phase 2) goes unused.

**Call site:** invoked in `useRecording.start()` *before*
`recorder.prepareToRecordAsync()`. Order matters: priming the recorder
on the wrong session category will fail.

**Tear-down:** `releaseAudioSessionAsync()` is called from
`useRecording.stop()` so other apps (Spotify, etc.) can reclaim the
audio focus and the iOS lock-screen recording indicator clears.

---

## Android Foreground Service Setup (code location + channel ID used)

**Channel ID:** `recording` — exported from
[`plugins/withBackgroundAudio.js`](../plugins/withBackgroundAudio.js) as
`RECORDING_NOTIFICATION_CHANNEL_ID` and re-declared as a string constant
in [`src/features/recording/RecordingService.ts`](../src/features/recording/RecordingService.ts) so the runtime does not import the plugin (the plugin runs only at prebuild time).

**Channel creation:**
[`RecordingService.ts:ensureRecordingChannelAsync()`](../src/features/recording/RecordingService.ts) — invoked once on hook mount via `useEffect`. Calls
`Notifications.setNotificationChannelAsync('recording', { importance: LOW, sound: null, … })`. Idempotent — the OS upserts by channel id.

**Notification post / dismiss:**
- `startForegroundNotificationAsync()` — `Notifications.scheduleNotificationAsync({ identifier: 'recording-fgs-ongoing', sticky: true, autoDismiss: false, priority: LOW, trigger: null })`. Posts the user-visible "MeetingNotes is recording" indicator on the `recording` channel.
- `stopForegroundNotificationAsync()` — `Notifications.dismissNotificationAsync(...)` + `cancelScheduledNotificationAsync(...)`.

**Manifest entry** (added in Phase 2,
unchanged in Phase 3):
- `<service android:name=".AudioRecorderService" android:foregroundServiceType="microphone" android:exported="false"/>`
- 5 permissions including `FOREGROUND_SERVICE_MICROPHONE` (mandatory on Android 14 / API 34+).

**Order of operations in `start()`:**
1. `ensureRecordingChannelAsync()` (one-time, on mount).
2. `requestMicPermissionAsync()` — also requests `POST_NOTIFICATIONS` on Android 13+.
3. `configureAudioSessionAsync()`.
4. `startForegroundNotificationAsync()` — surfaces the user-visible indicator.
5. `recorder.prepareToRecordAsync()` + `recorder.record()`.

The notification appearing **before** the recording starts is intentional
so the Android 14 user-visible indicator is up by the time the mic LED
lights, satisfying the "user must see when their mic is being recorded"
platform requirement.

---

## Race Condition Protection Mechanism

Implemented in `useRecording.ts` via two cooperating refs:

```ts
const lockRef = useRef(false);          // reentrance lock
const lastActionAtRef = useRef(0);      // debounce timestamp
const DEBOUNCE_MS = 500;
```

**Contract** (`tryAcquire()` returns `true` only if both gates pass):

| Gate | Prevents |
|---|---|
| `lockRef.current === false` | Reentrance during an in-flight `start()` or `stop()`. Each is async (permission prompt, audio session setup, recorder priming) so a fast double-tap can otherwise fan out two parallel pipelines. |
| `Date.now() - lastActionAtRef.current >= 500` | The "tap, see no UI change yet, tap again, then the first call's FSM transition lands" race — even if the first call has already returned and released the lock, a 500ms debounce keeps the user from triggering a second transition during the brief window the FSM is in `requestingPermission` or `stopping`. |

`release()` is called in the `finally` block of both `start()` and
`stop()` so a thrown exception cannot strand the lock.

**Why not just rely on the FSM reducer?** The reducer is the *correctness*
guarantee: a stale `TAP_RECORD` in the `recording` state is silently
dropped by the switch in `recorderReducer`. The lock is the *side-effect*
guarantee: even though the FSM ignores the duplicate event, calling
`recorder.prepareToRecordAsync()` twice in parallel is undefined
behavior in expo-audio. Both layers exist on purpose.

---

## Upload Hook Point (where phase 4 Supabase call plugs in)

**File:** [`src/features/meetings/index.ts`](../src/features/meetings/index.ts),
function `uploadRecording(audioUri, onProgress?) → Promise<{ audioPath: string }>`.

**Current behavior (Phase 3 stub):** simulates progress in 4 steps (0.1, 0.4,
0.75, 1.0) with 80ms gaps so the FSM can be exercised end-to-end without
a backend. Returns a placeholder path `pending/${Date.now()}.m4a`.

**Phase 4 swap-in:**
- Signature is unchanged so `useRecording.stop()` does not need to change.
- Replace the stub body with: get current Supabase user, mint a signed PUT URL for `${user_id}/${meeting_id}.m4a` in the `recordings` bucket (per `phase0_handoff.md` §5 storage convention), `fetch(signedUrl, { method: 'PUT', body: file })` with a progress wrapper, return the storage object key (NOT a public URL).
- After `UPLOAD_DONE`, the FSM is in `processing`. Phase 4 will additionally call `POST /process-meeting` from the same site (or from a small caller alongside `uploadRecording` — the `audioPath` is already in the FSM context at that point).

The recorder hook's call shape is locked:
```ts
const { audioPath } = await uploadRecording(uri, (progress) => {
  dispatch({ type: 'UPLOAD_PROGRESS', progress });
});
dispatch({ type: 'UPLOAD_DONE', audioPath });
```

---

## Known Limitations

1. **Native FGS Kotlin module not shipped.** The Android manifest entry for
   `.AudioRecorderService` is in place (Phase 2), but the Kotlin
   `AudioRecorderService.kt` + `AudioRecorderModule.kt` files referenced
   in `phase0_handoff.md` §4 are **not** copied via `withDangerousMod` in
   this phase. Instead, the user-visible recording indicator is posted
   via `expo-notifications.scheduleNotificationAsync` on the `recording`
   channel. This satisfies the *visible-indicator* half of the Android 14
   FGS contract but does NOT itself elevate the JS process to FGS
   priority — `expo-audio`'s internal Android recorder holds the
   `RECORD_AUDIO` permission and a wakelock while recording, which works
   in practice for short recordings, but for full doze-resistance on
   long recordings a Kotlin `Service.startForeground(notifId, notif,
   FOREGROUND_SERVICE_TYPE_MICROPHONE)` call is needed. Recommended Phase
   4+ work if reliability becomes an issue under battery saver.

2. **`processing → ready` is not driven yet.** The FSM has the transition
   (`PUSH_RECEIVED`, `POLL_READY` → `ready`) but no listener fires it.
   Phase 4 wires this when the FastAPI backend exists and
   `expo-notifications` listeners are attached.

3. **Audio interruption (phone call) is handled by the OS, not modelled
   in the FSM.** With `interruptionMode: 'doNotMix'`, AVAudioSession
   pauses the recorder when a call comes in and resumes it when the
   call ends — this happens *inside* the recorder, not as an FSM event.
   This matches `phase0_handoff.md` §7 ("Not modeled as a separate
   state to keep the FSM small"). A call that drops mid-recording will
   still produce a valid file with a silent gap. Surfacing a `paused`
   sub-state in the UI is left as a polish task.

4. **Backgrounding the app does not change the FSM.** The `AppState`
   listener is attached as a no-op stub — recording is allowed to
   continue, which is the entire point of the FGS / `UIBackgroundModes`.
   The listener exists so a Phase 4 task can hook analytics or recovery
   logic without restructuring.

5. **Crash recovery is not yet implemented.** `phase0_handoff.md` §7
   specifies that on cold start, a persisted `recording` state should be
   force-transitioned to `error`, and a persisted `uploading` should
   resume. MMKV persistence is documented but not yet wired in
   `store.ts` — the `dispatch` only updates in-memory state. Phase 4
   should add MMKV write-through + cold-start hydration.

6. **`useAudioRecorder` instance lifetime equals the home-screen
   mount.** If the user navigates away from the home tab mid-recording,
   the recorder is unmounted and the recording is lost. The Tab layout
   keeps the screen mounted in practice (Expo Router `Tabs` lazy-mounts
   but does not unmount on tab switch by default), but a
   navigate-to-meetings-then-back round-trip during recording is
   untested. Recommended verification on real device.

7. **Upload path is a stub.** `uploadRecording` returns a placeholder
   path. The FSM correctly transitions through `uploading → processing`
   on the stub, but no bytes are actually uploaded anywhere. Replaced
   in Phase 4.

8. **Notification permission may not be granted on Android 13+.** If
   the user denies `POST_NOTIFICATIONS`, the recording still proceeds
   but the user-visible "MeetingNotes is recording" indicator does not
   appear. This is logged silently — no UI surfaces this state.
   Recommended Phase 4+ polish: detect denied notification permission
   and show an in-app banner.

---

## Files Touched in Phase 3

| File | Change |
|---|---|
| `src/features/recording/RecordingService.ts` | **NEW** — permissions, audio session, FGS notification, channel ID. |
| `src/features/recording/useRecording.ts` | **NEW** — hook orchestrating FSM + recorder + uploads, with debounce/lock + elapsed timer. |
| `src/features/meetings/index.ts` | Added `uploadRecording` stub (typed call site for Phase 4). |
| `app/(tabs)/index.tsx` | Switched home screen from `useRecorder` to `useRecording`; added elapsed-time display, permission-denied actionable copy, processing/ready states. |
| `README.md` | Added `## Real Device Verification` section with iOS + Android steps. |

`src/features/recording/useRecorder.ts` (Phase 1) is left in place as a
read-only convenience hook — it is not used by the home screen anymore
and is a candidate for removal once nothing else references it.

## Typecheck

```
$ npx tsc --noEmit
exit=0
```
