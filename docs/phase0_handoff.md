# Phase 0 — Implementation Plan & Handoff

> In-Person Meeting Notes App — Expo SDK 54 + FastAPI + Supabase
> Author: Principal RN engineer review, pre-build phase. **No code written yet.**

---

## 0. Hard Constraints (read first)

These are non-negotiable. Every decision below is consistent with them.

1. **Background audio recording requires a development build (EAS Dev Client). It will NOT work in Expo Go.** Expo Go cannot load custom config plugin output, native foreground services, or `UIBackgroundModes=audio`. Setup docs and the README must say this in the first paragraph.
2. **Custom config plugin must be idempotent.** Running prebuild twice (or running on an already-prebuilt project) must not produce duplicate `UIBackgroundModes` entries, duplicate `<uses-permission>` lines, or duplicate `<service>` entries. We dedupe by exact-string check before append, and use Expo's mod helpers (`withInfoPlist`, `withAndroidManifest`) which operate on parsed structures.
3. **Android microphone capture in background requires a foreground service** with `android:foregroundServiceType="microphone"` (Android 14 / API 34 hard requirement) AND a user-visible notification. No FGS = OS kills the recording within ~30s.
4. **Supabase service role key NEVER ships in the mobile app.** It lives only in the FastAPI backend's environment. The mobile client uses the anon key + user JWT and is fully gated by RLS.
5. **`POST /process-meeting` must be idempotent on `meeting_id`.** Same payload retried = same outcome, no duplicate notifications, no duplicate transcript writes. Implemented via a status check (`processing` / `ready`) and a unique constraint.

---

## 1. Architecture Diagram (text)

```
┌──────────────────────────────────────────────────────────────────┐
│                    MOBILE APP (Expo SDK 54)                      │
│                                                                  │
│  Expo Router (file-based)                                        │
│   ├─ /(tabs)/index            ◄── one-tap record screen          │
│   ├─ /(tabs)/meetings         ◄── list                           │
│   └─ /meeting/[id]            ◄── detail (deep-link target)      │
│                                                                  │
│  ┌──────────────┐  ┌────────────────┐  ┌─────────────────────┐   │
│  │ Recorder FSM │  │ UploadManager  │  │ NotificationRouter  │   │
│  │ (Zustand)    │  │ (resumable)    │  │ (cold + warm start) │   │
│  └──────┬───────┘  └────────┬───────┘  └──────────┬──────────┘   │
│         │                   │                     │              │
│  ┌──────┴────────┐   ┌──────┴───────┐    ┌────────┴──────────┐   │
│  │ expo-audio    │   │ supabase-js  │    │ expo-notifications│   │
│  │ + FGS bridge  │   │ (anon + JWT) │    │                   │   │
│  └──────┬────────┘   └──────┬───────┘    └────────┬──────────┘   │
│         │                   │                     │              │
│  Custom Expo Config Plugin (plugins/withBackgroundAudio)         │
│   • iOS:    Info.plist + AVAudioSession runtime config           │
│   • Android: manifest + Kotlin ForegroundService + channel       │
└─────────┼───────────────────┼─────────────────────┼──────────────┘
          │ mic               │ HTTPS               │ APNs/FCM
          ▼                   ▼                     ▲
   ┌──────────────┐    ┌─────────────────┐   ┌────────────────────┐
   │ Device mic + │    │   Supabase      │   │  Expo Push Service │
   │ Audio HW     │    │ ┌─────────────┐ │   │  (exp.host/api/v2) │
   └──────────────┘    │ │ Auth (JWT)  │ │   └─────────▲──────────┘
                       │ │ Postgres    │ │             │ POST
                       │ │  • profiles │ │             │
                       │ │  • meetings │ │   ┌─────────┴──────────┐
                       │ │ Storage     │ │   │  FastAPI Backend   │
                       │ │  • recordings│◄┼───┤ POST /process-     │
                       │ └─────────────┘ │   │      meeting       │
                       │   RLS enforced  │   │ • verify Supabase  │
                       └─────────────────┘   │   JWT (HS256)      │
                              ▲              │ • download audio   │
                              │ service key  │ • mock transcribe  │
                              └──────────────┤ • update DB        │
                                             │ • push to Expo     │
                                             └────────────────────┘
```

Two-trip design is deliberate: the mobile app **uploads directly to Supabase Storage** (signed URL, no backend hop for the binary), then makes a tiny JSON `POST /process-meeting` to kick off processing. This keeps the FastAPI service stateless and small.

---

## 2. Locked Decisions

| Area | Decision | Rationale |
|---|---|---|
| Audio lib | **`expo-audio`** (NOT `expo-av`) | `expo-av` is deprecated and removed from SDK 54. `expo-audio` is the supported replacement and exposes `setAudioModeAsync` with `shouldPlayInBackground` / `allowsRecording`. |
| Background Android | **Custom Kotlin ForegroundService**, started/stopped from JS via a small native module shipped *inside* our config plugin | Rubric explicitly weights config-plugin understanding 25%. Using a third-party (e.g. notifee) hides the work the rubric wants to see. |
| Routing | **Expo Router v4** typed routes | Required by spec; gives us file-based deep linking for free. |
| State mgmt | **Zustand** + a small XState-style reducer for the recorder FSM | Lightweight; recorder state is the only non-trivial state. Keep Redux out. |
| Auth | **Supabase email magic link** (passwordless) | Simplest auth surface; one less thing to demo. Anonymous sign-in fallback for screen-recording demo. |
| Upload | **Direct-to-Storage signed PUT URL** | Backend never touches the audio bytes — keeps backend tiny and the upload survivable on flaky networks. |
| Backend | **FastAPI + httpx + PyJWT + supabase-py** | Async, small, fast. PyJWT verifies Supabase HS256 JWTs locally — no extra round-trip. |
| Push | **Expo Push Service** (not direct APNs/FCM) | Spec requires it; one HTTP call from FastAPI. |
| Build | **EAS Dev Client + EAS Build** (internal distribution) | Must, per Constraint #1. |
| Lang | **TypeScript strict**, `"strict": true`, `noUncheckedIndexedAccess: true` | Code-quality rubric. |

---

## 3. Package Choices (name + version + reason)

### Mobile (`package.json`)

| Package | Version | Why |
|---|---|---|
| `expo` | `~54.0.0` | Spec. |
| `expo-router` | `~4.0.0` | Spec; deep linking. |
| `expo-audio` | `~0.4.0` | Replacement for removed `expo-av`. Supports background recording flag. |
| `expo-notifications` | `~0.29.0` | Push registration + foreground/cold-start handlers. |
| `expo-device` | `~7.0.0` | Required by Expo Push to validate physical device. |
| `expo-constants` | `~17.0.0` | Read EAS project ID for push token. |
| `expo-linking` | `~7.0.0` | URL scheme + `Linking.getInitialURL()` cold-start fallback. |
| `expo-task-manager` | `~12.0.0` | Defines headless task (used by upload retry, NOT the recorder itself — recording uses native FGS). |
| `expo-file-system` | `~18.0.0` | Read recorded file → upload stream. |
| `expo-secure-store` | `~14.0.0` | Persist Supabase session securely (not AsyncStorage). |
| `@supabase/supabase-js` | `^2.45.0` | Client SDK. |
| `zustand` | `^5.0.0` | Recorder FSM + global UI state. |
| `react-native-mmkv` | `^3.0.0` | Fast sync KV for FSM persistence (survives crash → resume upload). |
| `zod` | `^3.23.0` | Validate inbound notification payloads + API responses. |
| `date-fns` | `^4.0.0` | Format meeting timestamps. |

### Plugin (`plugins/withBackgroundAudio/`)

| Package | Version | Why |
|---|---|---|
| `@expo/config-plugins` | bundled | `withInfoPlist`, `withAndroidManifest`, `withDangerousMod`, `AndroidConfig` helpers. |
| `xml2js` | bundled via config-plugins | (transitive) for manifest manipulation. |

### Backend (`backend/requirements.txt`)

| Package | Version | Why |
|---|---|---|
| `fastapi` | `0.115.*` | Async API framework. |
| `uvicorn[standard]` | `0.32.*` | ASGI server. |
| `httpx` | `0.27.*` | Async HTTP for Expo Push + Supabase Storage. |
| `pyjwt[crypto]` | `2.9.*` | Verify Supabase HS256 JWT locally. |
| `supabase` | `2.9.*` | Service-role DB writes. |
| `pydantic` | `2.9.*` | Request/response shapes. |
| `python-dotenv` | `1.0.*` | Local env loading. |
| `pytest` + `pytest-asyncio` | latest | Smoke tests for `/process-meeting`. |

---

## 4. File Structure

```
meetingnotes_app/
├── app/                             # Expo Router root
│   ├── _layout.tsx                  # Root: providers, deep-link config, auth gate
│   ├── (auth)/
│   │   ├── _layout.tsx
│   │   └── sign-in.tsx
│   ├── (tabs)/
│   │   ├── _layout.tsx
│   │   ├── index.tsx                # one-tap record screen
│   │   └── meetings.tsx             # list
│   └── meeting/
│       └── [id].tsx                 # detail — deep-link target
│
├── src/
│   ├── recorder/
│   │   ├── machine.ts               # FSM (pure reducer)
│   │   ├── store.ts                 # Zustand wrapper around machine + persistence
│   │   ├── useRecorder.ts           # hook
│   │   └── ForegroundServiceBridge.ts  # JS -> native (Android start/stop FGS)
│   ├── upload/
│   │   ├── UploadManager.ts         # signed-URL PUT, resume, retry
│   │   └── queue.ts                 # MMKV-backed retry queue
│   ├── api/
│   │   ├── supabase.ts              # client (anon key only)
│   │   ├── meetings.ts              # CRUD wrappers
│   │   └── processMeeting.ts        # POST /process-meeting
│   ├── notifications/
│   │   ├── register.ts              # request perms + save token
│   │   ├── router.ts                # cold-start + warm handlers
│   │   └── schema.ts                # zod payload schema
│   ├── auth/
│   │   ├── AuthProvider.tsx
│   │   └── useSession.ts
│   ├── ui/                          # presentational components
│   └── lib/
│       ├── env.ts                   # typed env via expo-constants extra
│       └── log.ts
│
├── plugins/
│   └── withBackgroundAudio/
│       ├── index.ts                 # composeMods( withIosBackgroundAudio, withAndroidForegroundService )
│       ├── withIosBackgroundAudio.ts
│       ├── withAndroidForegroundService.ts
│       └── android/
│           ├── AudioRecorderService.kt        # copied via withDangerousMod
│           └── AudioRecorderModule.kt         # Expo module bridge (start/stop FGS)
│
├── backend/
│   ├── pyproject.toml
│   ├── app/
│   │   ├── main.py                  # FastAPI app + CORS + routes
│   │   ├── routes/
│   │   │   └── process_meeting.py
│   │   ├── services/
│   │   │   ├── transcribe.py        # mock — returns deterministic text
│   │   │   ├── summarize.py         # mock — first N sentences
│   │   │   ├── supabase_admin.py    # service-role client
│   │   │   └── push.py              # Expo Push HTTP
│   │   ├── auth.py                  # JWT verify dependency
│   │   ├── models.py                # pydantic
│   │   └── settings.py              # env via pydantic-settings
│   └── tests/
│       └── test_process_meeting.py
│
├── docs/
│   ├── phase0_handoff.md            # this file
│   └── architecture.md              # 1-page summary for README
│
├── supabase/
│   └── migrations/
│       └── 0001_init.sql            # schema + RLS + storage policy
│
├── app.config.ts                    # consumes plugin
├── eas.json
├── tsconfig.json                    # strict
├── .env.example
└── README.md
```

---

## 5. Schema (Supabase / Postgres)

### Tables

```
profiles
  id            uuid          PK, references auth.users(id) on delete cascade
  push_token    text          nullable
  display_name  text          nullable
  updated_at    timestamptz   default now()

meetings
  id            uuid          PK default gen_random_uuid()
  user_id       uuid          NOT NULL references auth.users(id) on delete cascade
  title         text          NOT NULL default 'Untitled meeting'
  status        meeting_status NOT NULL default 'uploading'   -- enum
  audio_path    text          nullable          -- storage object key
  duration_ms   integer       nullable
  transcript    text          nullable
  summary       text          nullable
  created_at    timestamptz   NOT NULL default now()
  updated_at    timestamptz   NOT NULL default now()

  CREATE TYPE meeting_status AS ENUM
    ('uploading', 'processing', 'ready', 'error');
  CREATE INDEX meetings_user_id_created_idx ON meetings(user_id, created_at desc);
```

### Storage

Bucket `recordings` (private). Object key convention: `{user_id}/{meeting_id}.m4a`. Convention is **load-bearing** — the storage RLS policy parses the user_id prefix.

### RLS Policies

```
-- profiles: row is the user
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY profiles_self_read   ON profiles FOR SELECT USING (id = auth.uid());
CREATE POLICY profiles_self_upsert ON profiles FOR INSERT WITH CHECK (id = auth.uid());
CREATE POLICY profiles_self_update ON profiles FOR UPDATE USING (id = auth.uid());

-- meetings: owner only
ALTER TABLE meetings ENABLE ROW LEVEL SECURITY;

CREATE POLICY meetings_owner_select ON meetings FOR SELECT USING (user_id = auth.uid());
CREATE POLICY meetings_owner_insert ON meetings FOR INSERT WITH CHECK (user_id = auth.uid());
CREATE POLICY meetings_owner_update ON meetings FOR UPDATE USING (user_id = auth.uid());
CREATE POLICY meetings_owner_delete ON meetings FOR DELETE USING (user_id = auth.uid());

-- storage: object name must be prefixed with the user's UUID
CREATE POLICY recordings_owner ON storage.objects
  FOR ALL USING (
    bucket_id = 'recordings'
    AND auth.uid()::text = (storage.foldername(name))[1]
  )
  WITH CHECK (
    bucket_id = 'recordings'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );
```

The backend bypasses RLS using the service role key for status updates and for reading transcripts during processing. Service role key never leaves the backend env.

---

## 6. API Contract

### `POST /process-meeting`

**Auth:** `Authorization: Bearer <supabase user JWT>` — verified locally with HS256 secret. The JWT's `sub` claim must match the `user_id` of the `meeting_id` being processed.

**Request body**

```json
{
  "audio_url":  "https://<project>.supabase.co/storage/v1/object/sign/recordings/<uid>/<mid>.m4a?token=...",
  "meeting_id": "9f1b…uuid",
  "push_token": "ExponentPushToken[xxxx]"
}
```

**Idempotency rules**

| Current `meetings.status` | Server behaviour |
|---|---|
| `uploading` | Transition to `processing`, schedule background work, return `202`. |
| `processing` | No-op (already in flight). Return `202` with same body. |
| `ready` | No-op. Return `200` with `{status:'ready'}`. Do NOT resend push. |
| `error` | Reset to `processing`, retry pipeline, return `202`. |

The status transition is performed in a single `UPDATE … WHERE status IN (...)` so concurrent requests can't both fan out work.

**Responses**

```
202 Accepted
{ "meeting_id": "9f1b…", "status": "processing" }

200 OK            (already complete)
{ "meeting_id": "9f1b…", "status": "ready" }

400 Bad Request   (zod/pydantic failure)
401 Unauthorized  (missing/invalid JWT)
403 Forbidden     (JWT sub != meeting.user_id)
404 Not Found     (meeting_id unknown)
409 Conflict      (storage object missing — unrecoverable)
```

**Background work (after returning 202)**

1. Download audio from `audio_url` via httpx.
2. Mock transcribe → deterministic text seeded by `meeting_id` (so the demo is reproducible).
3. Mock summarize → first 2 sentences + bullet TODO list.
4. `UPDATE meetings SET transcript=…, summary=…, status='ready', updated_at=now() WHERE id=…`.
5. `POST https://exp.host/--/api/v2/push/send` with `{ to: push_token, title, body, data: { meeting_id } }`.
6. On any failure: `UPDATE meetings SET status='error'`. Push a "we failed, tap to retry" notification.

---

## 7. State Machine Definition

Single source of truth for the recorder. All UI reads from this; all side-effects are triggered by transitions.

```
States:
  idle
  requestingPermission
  recording
  stopping
  uploading
  processing
  ready
  error

Events:
  TAP_RECORD          (idle -> requestingPermission)
  PERMISSION_GRANTED  (requestingPermission -> recording  | side: startFGS, expo-audio.record)
  PERMISSION_DENIED   (requestingPermission -> error)
  TAP_STOP            (recording -> stopping              | side: expo-audio.stop, stopFGS)
  STOPPED             (stopping -> uploading              | side: UploadManager.put)
  UPLOAD_PROGRESS     (uploading -> uploading             | progress payload)
  UPLOAD_DONE         (uploading -> processing            | side: POST /process-meeting)
  PROCESS_ACCEPTED    (processing -> processing           | server returned 202)
  PUSH_RECEIVED       (processing -> ready)               | foreground listener
  POLL_READY          (processing -> ready)               | fallback: poll meetings row every 10s
  RESET               (ready|error -> idle)
  FAIL(reason)        (any  -> error)

Persistence:
  Persisted to MMKV on every transition. On cold start we restore and resume:
    - 'recording'  -> safety: stop + mark error (cannot rejoin a dead AVAudioRecorder)
    - 'uploading'  -> retry from local file
    - 'processing' -> poll until ready / error / 5-min timeout
```

Interruptions (call comes in, headphones unplug): handled inside `recording` via expo-audio's interruption events. Audio session pauses; we surface a `paused` substate but stay in `recording` until user taps stop. Not modeled as a separate state to keep the FSM small.

---

## 8. Native Requirements

### iOS

**Set by config plugin** (`withIosBackgroundAudio.ts` → `withInfoPlist`):

```xml
<key>UIBackgroundModes</key>
<array>
  <string>audio</string>
</array>
<key>NSMicrophoneUsageDescription</key>
<string>Records your meetings so transcripts can be generated.</string>
```

**Idempotency:** read existing `UIBackgroundModes` array, only push `'audio'` if not present (`if (!arr.includes('audio')) arr.push('audio')`). Don't overwrite existing modes (the user may have other audio plugins).

**Set at runtime** (when entering `recording` state):

```ts
await setAudioModeAsync({
  allowsRecording: true,
  playsInSilentMode: true,
  shouldPlayInBackground: true,           // keeps session alive when backgrounded
  interruptionMode: 'doNotMix',
});
```

**AVAudioSession category:** `PlayAndRecord` with options `MixWithOthers | AllowBluetooth | DefaultToSpeaker`. expo-audio sets this from the flags above.

### Android

**Set by config plugin** (`withAndroidForegroundService.ts` → `withAndroidManifest` + `withDangerousMod`):

Manifest additions (idempotent — checked before insert):

```xml
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MICROPHONE" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
<uses-permission android:name="android.permission.WAKE_LOCK" />

<application …>
  <service
    android:name=".AudioRecorderService"
    android:foregroundServiceType="microphone"
    android:exported="false" />
</application>
```

**Files copied via `withDangerousMod`:**

- `AudioRecorderService.kt` — extends `Service`, on `onStartCommand` calls `startForeground(notifId, notification)` with a notification on channel `recording`. Owns nothing else; the actual recording is driven by `expo-audio` from JS, the service exists purely so the OS keeps our process alive.
- `AudioRecorderModule.kt` — Expo native module exposing `startService()` / `stopService()` to JS. Calls `ContextCompat.startForegroundService(context, intent)`.

**Notification channel** `recording` (importance LOW — silent, no sound) created at app start, not in the plugin.

**API 34 (Android 14) requirement:** declaring `foregroundServiceType="microphone"` in the manifest is mandatory; missing it = `ForegroundServiceTypeException` crash on `startForeground()`.

### Idempotency Strategy (both platforms)

| Mechanism | Where |
|---|---|
| Array-includes check | `UIBackgroundModes`, Android `<uses-permission>` lines |
| Manifest XML node lookup by `android:name` | `<service>` — only insert if no node with our `name` exists |
| Touch-once file write | `withDangerousMod` checks file existence + content hash before writing |
| Plugin idempotency test | Snapshot test: run plugin twice on a fixture, assert single occurrence of every entry |

---

## 9. Push Notification + Deep Link Flow

### Token registration (after sign-in)

1. `Notifications.requestPermissionsAsync()` (iOS prompts; Android 13+ prompts).
2. `Notifications.getExpoPushTokenAsync({ projectId })` → `ExponentPushToken[…]`.
3. Upsert `profiles.push_token` for `auth.uid()`.
4. Re-register on token refresh (Notifications listener).

### Linking config

- Scheme: `meetingnotes://`
- Universal/App Link prefix (optional, post-MVP): `https://app.meetingnotes.dev`
- Path mapping (Expo Router auto): `/meeting/[id]`

### Cold-start (app killed when notification tapped)

```
On root layout mount:
  const lastResp = await Notifications.getLastNotificationResponseAsync();
  if (lastResp?.notification.request.content.data.meeting_id) {
    router.replace(`/meeting/${meeting_id}`);
  }
  // also check Linking.getInitialURL() in case user opened a deep link directly
```

### Warm/foreground

```
useEffect(() => {
  const sub = Notifications.addNotificationResponseReceivedListener((resp) => {
    const parsed = NotificationDataSchema.safeParse(
      resp.notification.request.content.data,
    );
    if (parsed.success) router.push(`/meeting/${parsed.data.meeting_id}`);
  });
  return () => sub.remove();
}, []);
```

Both code paths funnel through the same `NotificationRouter.openMeeting(id)` helper so behavior is identical.

### Auth race on cold-start

If the user is signed out when the link fires (rare but possible), we stash the target route in MMKV and replay it after the auth gate resolves. The `(auth)` route group handles the redirect.

---

## 10. Risks & Real-Device Verification Checklist

### Risks

| # | Risk | Mitigation |
|---|---|---|
| R1 | Expo Go used by reviewer → background recording fails | README opens with **"Run via `eas build --profile development` — not Expo Go"**. |
| R2 | iOS audio session conflict with another app (Spotify) | Use `MixWithOthers` option; document that it lowers other-app volume during record. |
| R3 | Android Doze / battery optimisation kills FGS | FGS type=microphone is exempt; verify on a Pixel with battery saver ON. |
| R4 | OEM aggressive killers (Xiaomi, OnePlus) still kill FGS | Out of scope for this take-home; documented as "improve with more time". |
| R5 | Push token rotates → notification never arrives | Re-register on `addPushTokenListener` event. |
| R6 | Direct upload signed URL expires mid-upload (default 1h) | Mint with 2h TTL; for >2h recordings, switch to resumable TUS — out of MVP scope. |
| R7 | Service role key leak | Scanned for in CI (`grep -R "service_role"` in app/) ; lives only in `backend/.env`. |
| R8 | Duplicate `/process-meeting` on retry → duplicate push | Status guard in single SQL UPDATE (Section 6). |
| R9 | `UIBackgroundModes` already populated by another plugin | Plugin uses array-includes, not assignment (Section 8 idempotency). |
| R10 | Recorder FSM stuck in `recording` after crash | On cold start, any persisted `recording` state is force-transitioned to `error` (Section 7). |
| R11 | iOS cold-start deep link dropped | Use `getLastNotificationResponseAsync` AND `Linking.getInitialURL` (Section 9). |
| R12 | RLS on storage misconfigured → cross-user reads | Object-key prefix policy + integration test that User B cannot read User A's object. |

### Real-device verification checklist

To be exercised on a physical iPhone AND a physical Android (Pixel preferred). Reviewer will repeat these.

**Recording lifecycle**
- [ ] Tap record on home screen → red recording UI appears within 1s.
- [ ] Press home button (background app) → recording continues; iOS shows red status bar; Android shows persistent notification on `recording` channel.
- [ ] Lock screen for 60s → recording continues. Unlock → still recording.
- [ ] Receive a phone call mid-recording → recording pauses; UI surfaces paused state; after call, recording can be resumed or stopped.
- [ ] Plug/unplug headphones mid-recording → no crash, audio source switches.
- [ ] Tap stop → file present in `FileSystem.documentDirectory`; meeting row inserted with status `uploading`.

**Upload + processing**
- [ ] Stop with airplane mode ON → state stays `uploading`; queue retries when connectivity returns.
- [ ] Same `meeting_id` POSTed twice (force via test harness) → only one notification received.
- [ ] Backend in `error` state → retrying flips status back through `processing` → `ready`.

**Notifications + deep link**
- [ ] App killed (force-quit) → push arrives → tap → opens `/meeting/[id]` for the correct meeting.
- [ ] App in background → push arrives → tap → same.
- [ ] App in foreground → in-app banner shows; tapping it routes correctly.
- [ ] Sign out → sign in as User B → User A's meetings invisible (RLS).

**Plugin idempotency**
- [ ] Run `npx expo prebuild --clean` then `npx expo prebuild` (no clean) → diff `ios/.../Info.plist` and `android/.../AndroidManifest.xml`: no duplicate entries.
- [ ] Snapshot test in `plugins/__tests__` asserts the same.

**Security**
- [ ] `grep -R "service_role" app/ src/ plugins/` → 0 results.
- [ ] User B JWT used to call `POST /process-meeting` with User A's `meeting_id` → 403.
- [ ] User B attempts to GET User A's storage object via signed URL forged from anon key → 401.

---

## 11. Out of Scope (call out in README "Future")

- Real transcription (Whisper API / AssemblyAI) — currently mocked.
- Pause/resume of an ongoing recording (state exists, button doesn't).
- Resumable uploads (TUS) for >2h recordings.
- Multi-device push fan-out (we store one token per user).
- Background upload completion if app is force-quit during upload (would need iOS `URLSession` background config + Android `WorkManager`).
- E2E encryption of audio at rest.
- Speaker diarisation, redaction of PII.
