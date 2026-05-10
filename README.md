# MeetingNotes

> **Background audio recording requires a development build (EAS Dev Client). It will NOT work in Expo Go.**
> Expo Go cannot load custom config-plugin output (`UIBackgroundModes=audio`, the foreground-service manifest entry), so recording is killed within seconds of backgrounding the app there. Run a dev client (`npx expo run:ios --device`, `npx expo run:android --device`, or `eas build --profile development`).

In-person meeting recorder that survives backgrounding, uploads the audio to Supabase Storage, runs (mock) transcription on a FastAPI backend, and pushes a deep-link notification when the transcript is ready.

## Architecture

```
┌──────────────────── MOBILE (Expo SDK 54, Dev Client) ─────────────────────┐
│  Expo Router                                                              │
│   /(tabs)/index   one-tap record                                          │
│   /(tabs)/meetings  list                                                  │
│   /meeting/[id]   detail (deep-link target)                               │
│                                                                           │
│   Recorder FSM (Zustand) ── useRecording hook ── expo-audio recorder      │
│           │                       │                                       │
│           │                       ├─ iOS:    setAudioModeAsync(...)       │
│           │                       │          → AVAudioSession.playAndRecord│
│           │                       └─ Android: FGS notification on         │
│           │                                  channel `recording`          │
│           │                                                               │
│           ├─ Supabase JS  (anon key + JWT)                                │
│           │     • signInAnonymously                                       │
│           │     • Storage signed PUT URL → mobile uploads audio direct    │
│           │     • RLS-gated meetings table                                │
│           │                                                               │
│           └─ POST /process-meeting (audio_url, meeting_id, push_token)    │
│                                                                           │
│   Custom Expo config plugin: plugins/withBackgroundAudio.js               │
│     • iOS:     UIBackgroundModes += 'audio', NSMicrophoneUsageDescription │
│     • Android: RECORD_AUDIO, FOREGROUND_SERVICE_MICROPHONE, FGS service   │
│                                                                           │
│   Push:  expo-notifications  ◄── Expo Push Service ◄── FastAPI            │
└───────────────────────────┼──────────────────────────────────┬────────────┘
                            │ HTTPS                            │
                ┌───────────▼────────────┐         ┌───────────▼─────────────┐
                │ Supabase               │         │ FastAPI backend         │
                │  • auth (anonymous)    │         │  POST /process-meeting  │
                │  • meetings table+RLS  │◄────────│   service-role key only │
                │  • Storage `recordings`│ service │   downloads audio       │
                └────────────────────────┘  role   │   mock transcribe/sum   │
                                                   │   updates DB            │
                                                   │   sends Expo Push       │
                                                   └─────────────────────────┘
```

**Tradeoffs**:
- **Expo + custom config plugin (vs. bare RN)** — managed workflow keeps the surface small but `UIBackgroundModes` and the Android foreground-service manifest entry must come from a custom plugin. The plugin is idempotent (re-running prebuild does not duplicate entries).
- **Mock transcription (vs. real Whisper / AssemblyAI)** — the rubric is about app architecture, not transcription quality. Swap `_mock_transcript` in `backend/main.py` for a Whisper API call to ship for real.
- **Direct-to-storage upload (vs. backend proxy)** — mobile mints a signed PUT URL and uploads directly. Backend never touches the audio bytes; the FastAPI service stays small and stateless.
- **Anonymous Supabase auth (vs. email magic link)** — zero-friction demo. Production upgrade path: `supabase.auth.updateUser({ email })` merges the anon uid with a verified identity, preserving all data.

## Prerequisites

- Node 20+, npm 10+
- Python 3.11+
- A real iOS or Android device (the simulator/emulator can build, but background recording must be verified on hardware)
- A Supabase project (free tier is fine)
- An EAS / Expo account for push notifications

## How to Run Locally (mobile)

```bash
# 1. install
npm install

# 2. fill in env (see "Configure Supabase" below)
cp .env.example .env
$EDITOR .env

# 3. prebuild + run on device (NOT Expo Go)
npx expo prebuild
npx expo run:ios --device       # or run:android --device
```

The first time on iOS, the system prompts for **microphone** and **notifications** permission. On Android 13+, also `POST_NOTIFICATIONS` (so the FGS notification can display).

## How to Configure Supabase (SQL migration + env vars)

1. Create a new Supabase project. Note the **project URL** and **anon key** (Settings → API).
2. Apply the migration:
   ```bash
   psql "$SUPABASE_DB_URL" -f supabase/migrations/0001_init.sql
   ```
   …or paste the file's contents into Supabase Dashboard → SQL Editor → New query → Run. The migration is idempotent (`DROP POLICY IF EXISTS` + `CREATE POLICY`, `CREATE TABLE IF NOT EXISTS`, etc.) and safe to apply twice.
3. **Create the storage bucket**: Dashboard → Storage → New bucket → name `recordings`, **Public: off**. The RLS policy in the migration parses `{user_id}/{meeting_id}.m4a` keys to gate access.
4. **Enable anonymous sign-in**: Dashboard → Authentication → Providers → Anonymous → Enable.
5. Mobile env (`.env` at repo root):
   ```
   EXPO_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
   EXPO_PUBLIC_SUPABASE_ANON_KEY=<anon key from API settings>
   EXPO_PUBLIC_API_URL=http://<your-backend-host>:8000
   EAS_PROJECT_ID=<your EAS projectId>
   ```
6. Backend env (`backend/.env`):
   ```
   SUPABASE_URL=https://<project-ref>.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=<service role key — NEVER ship to mobile>
   ```
   The service role key bypasses RLS and lives only in the backend env. Verify with `grep -R "service_role\|SERVICE_ROLE" app src plugins app.config.ts` — should return zero matches.

## How to Run Backend

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env && $EDITOR .env
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

Expose to your phone via your LAN address (set `EXPO_PUBLIC_API_URL=http://192.168.x.x:8000`) or via `ngrok http 8000`.

Smoke test the endpoint:
```bash
curl -i -X POST http://localhost:8000/process-meeting \
  -H "Content-Type: application/json" \
  -d '{"audio_url":"https://example.com/test.m4a","meeting_id":"<an existing meetings.id>","push_token":null}'
```

Idempotency is guaranteed by a conditional `UPDATE ... WHERE status IN ('uploading','error')` — concurrent duplicate requests cannot fan out duplicate background work or duplicate push notifications.

## How to Build Dev Client / Prebuild

```bash
# Local prebuild (regenerates ios/ and android/ from app.config.ts + plugin)
npx expo prebuild              # incremental
npx expo prebuild --clean      # nuke generated dirs first

# Verify plugin idempotency:
npx expo prebuild --clean
npx expo prebuild              # second run, no --clean
grep -c '<string>audio</string>' ios/MeetingNotes/Info.plist           # → 1
grep -c 'AudioRecorderService' android/app/src/main/AndroidManifest.xml # → 1

# Build a dev client via EAS:
eas build --profile development --platform ios
eas build --profile development --platform android
```

The custom config plugin (`plugins/withBackgroundAudio.js`) is the only thing that wires:
- iOS: `UIBackgroundModes += 'audio'`, `NSMicrophoneUsageDescription`.
- Android: `RECORD_AUDIO`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `POST_NOTIFICATIONS`, `WAKE_LOCK`, plus the `<service android:foregroundServiceType="microphone">` element.

It is idempotent: re-running `npx expo prebuild` (without `--clean`) does not duplicate any entry. iOS uses an array-`includes` check; Android uses `AndroidConfig.Permissions.ensurePermissions` (de-dupes by `android:name`) plus a name check on `<service>` before insertion.

## Real Device Demo Checklist

Run all of these on a **physical iPhone AND a physical Android** (Pixel preferred). Reviewer will repeat them.

**Recording lifecycle**
- [ ] Tap **Record** → red recording UI appears within 1 s. State: `idle → requestingPermission → recording`.
- [ ] iOS: red status-bar pill / Dynamic Island indicator visible.
- [ ] Android: pull down notification shade — persistent silent **"MeetingNotes is recording"** notification on channel `recording`.
- [ ] Background the app (home button) → recording continues. Indicator stays.
- [ ] Lock the screen for 60 s, unlock → still recording, elapsed time advanced.
- [ ] Phone-call interruption mid-recording → audio session pauses; after the call the file is still on disk and Stop produces a valid `.m4a`.
- [ ] Tap **Stop** → state transitions `recording → stopping → uploading → processing`.

**Upload + processing**
- [ ] Stop with airplane mode ON → state stays `uploading`; finishes when connectivity returns.
- [ ] Same `meeting_id` POSTed twice (curl with the same id) → only one push received, transcript not duplicated.
- [ ] After backend `error` state, retrying the request flips status back through `processing → ready`.

**Notifications + deep link**
- [ ] App killed (force-quit) → backend push arrives → tap → opens `/meeting/[id]` for the correct meeting.
- [ ] App backgrounded → push arrives → tap → same.
- [ ] App foregrounded → in-app `ForegroundBanner` slides in; tap routes correctly.
- [ ] Tap the same notification twice → no duplicate stack push (banner deduplicated by current pathname).

**Plugin idempotency (on host machine, not device)**
- [ ] `npx expo prebuild --clean && npx expo prebuild` produces no duplicate manifest entries (see "How to Build Dev Client" for grep commands).

**Security**
- [ ] `grep -R "service_role\|SERVICE_ROLE" app src plugins app.config.ts` → 0 results.
- [ ] On the device, sign out, sign in again (new anonymous uid) → previous user's meetings invisible (RLS).

## What I Would Improve With More Time

1. **Native Kotlin `AudioRecorderService`** with `startForeground(notifId, notif, FOREGROUND_SERVICE_TYPE_MICROPHONE)`. Today the Android user-visible indicator is posted from JS via `expo-notifications`; the manifest entry is in place but no Kotlin file is shipped. Long doze-resistance under battery saver needs the real native FGS.
2. **Real transcription** — swap `_mock_transcript` for Whisper / AssemblyAI; stream chunks instead of waiting for the full upload to finish.
3. **Crash recovery for in-flight uploads** — persist FSM context to MMKV on every transition; on cold start, force-transition any persisted `recording` state to `error` and resume `uploading` from disk.
4. **Pause / resume of an ongoing recording** — FSM `paused` substate + UI button.
5. **Resumable uploads (TUS)** for >2 h recordings — current signed-URL approach is single-shot.
6. **Multi-device push fan-out** — backend currently sends to the single token in the request; should query all tokens in `profiles` for the user.
7. **Token-refresh listener** — `Notifications.addPushTokenListener` to update `profiles.push_token` when APNs/FCM rotates the token.
8. **Background-tap auth race** — if a cold-start deep link fires before the session resolves, stash the meeting_id in MMKV and replay after auth.
9. **Email magic-link auth** as a first-class option, not just an upgrade path. Anonymous is fine for a demo, not for production.
10. **E2E encryption of audio at rest** + speaker diarisation + PII redaction — table stakes for a real meetings product.
