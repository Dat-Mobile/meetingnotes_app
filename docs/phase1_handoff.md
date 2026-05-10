# Phase 1 — Scaffold Handoff

> Expo SDK 54 + Expo Router v4, TypeScript strict mode. No real logic — stubs and types only.

---

## Files Created

| Path | Purpose |
|---|---|
| `package.json` | Expo SDK 54 dependencies; `"main": "expo-router/entry"` for file-based routing |
| `tsconfig.json` | Extends `expo/tsconfig.base`; adds `strict: true`, `noUncheckedIndexedAccess: true`; upgraded TS to ~5.4 (5.3 lacks `module: preserve` support) |
| `babel.config.js` | `babel-preset-expo` entry point |
| `app.config.ts` | Expo config: scheme `meetingnotes://`, env vars piped through `extra`, plugin list (plugin stub commented, Phase 2) |
| `eas.json` | EAS build profiles: `development` (dev client, internal), `preview`, `production` |
| `.env.example` | All required vars documented; backend-only vars clearly separated with comments |
| `README.md` | Opens with dev-client warning; tech stack; future work list |
| `app/_layout.tsx` | Root Stack layout; registers all three route groups |
| `app/(auth)/_layout.tsx` | Auth Stack layout |
| `app/(auth)/sign-in.tsx` | Magic-link sign-in stub |
| `app/(tabs)/_layout.tsx` | Bottom Tabs: Record + Meetings |
| `app/(tabs)/index.tsx` | Home/recording screen: FSM state display, record/stop button, **Expo Go banner** |
| `app/(tabs)/meetings.tsx` | Meetings list with mock data; navigates to `/meeting/[id]` |
| `app/meeting/[id].tsx` | Meeting detail: title, status badge, transcript, summary |
| `src/types/index.ts` | All shared types: `MeetingStatus`, `Meeting`, `Profile`, FSM types, `Database` |
| `src/lib/config/env.ts` | Reads `Constants.expoConfig.extra`; warns in dev if keys missing |
| `src/lib/supabase/client.ts` | `createClient<Database>` with env vars; no service role key |
| `src/features/recording/machine.ts` | Pure FSM reducer: all states + events from §7 of phase0_handoff |
| `src/features/recording/store.ts` | Zustand store wrapping the FSM reducer |
| `src/features/recording/useRecorder.ts` | React hook exposing `canRecord`, `canStop`, `dispatch` |
| `src/features/meetings/index.ts` | `listMeetings`, `getMeeting`, `createMeeting` — mock data stubs |
| `src/features/notifications/index.ts` | `NotificationDataSchema` (Zod), push registration stub, router stub |
| `plugins/withBackgroundAudio/index.ts` | Stub with idempotency design notes; no logic yet |
| `backend/requirements.txt` | FastAPI + httpx + PyJWT + supabase-py + pydantic + pytest |
| `backend/app/main.py` | FastAPI stub with `/health` endpoint |
| `supabase/migrations/0001_init.sql` | Full schema: `meeting_status` enum, `profiles`, `meetings`, RLS policies, storage policy |

---

## Types Defined

### `MeetingStatus` (matches Postgres `CREATE TYPE` exactly)
```ts
type MeetingStatus = 'uploading' | 'processing' | 'ready' | 'error';
```

### `RecorderState` (FSM states — §7 of phase0_handoff)
```ts
type RecorderState =
  | 'idle' | 'requestingPermission' | 'recording' | 'stopping'
  | 'uploading' | 'processing' | 'ready' | 'error';
```

### `RecorderEvent` (FSM events — §7 of phase0_handoff)
```ts
type RecorderEvent =
  | { type: 'TAP_RECORD' }
  | { type: 'PERMISSION_GRANTED' }
  | { type: 'PERMISSION_DENIED' }
  | { type: 'TAP_STOP' }
  | { type: 'STOPPED'; audioUri: string }
  | { type: 'UPLOAD_PROGRESS'; progress: number }
  | { type: 'UPLOAD_DONE'; audioPath: string }
  | { type: 'PROCESS_ACCEPTED' }
  | { type: 'PUSH_RECEIVED'; meetingId: string }
  | { type: 'POLL_READY'; meetingId: string }
  | { type: 'RESET' }
  | { type: 'FAIL'; reason: string };
```

### `RecorderContext`
Persisted to MMKV on every transition (Phase 2). Fields: `state`, `meetingId`, `audioUri`, `uploadProgress`, `errorReason`.

### `Meeting`, `Profile`
Database row shapes matching `0001_init.sql`.

### `Database`
Supabase generic type parameter for `createClient<Database>`.

### `NotificationDataSchema` (Zod)
```ts
z.object({ meeting_id: z.string().uuid() })
```

---

## Remaining Stubs (Phase 2+)

| Stub | Phase | What to fill in |
|---|---|---|
| `src/features/recording/store.ts` | 2 | MMKV persistence on every transition; side effects (startFGS, expo-audio, UploadManager) |
| `src/features/recording/machine.ts` | 2 | Already complete — pure reducer, no changes needed |
| `src/lib/supabase/client.ts` | 2 | Wire `SecureStore` auth adapter for session persistence |
| `src/features/meetings/index.ts` | 2 | Replace mock data with real `supabase.from('meetings')` queries |
| `src/features/notifications/index.ts` | 3 | `registerForPushNotifications`, `initNotificationRouter` (cold + warm start) |
| `plugins/withBackgroundAudio/index.ts` | 2 | `withIosBackgroundAudio` + `withAndroidForegroundService` mods |
| `app/(auth)/sign-in.tsx` | 3 | Email input + Supabase magic link |
| `app/_layout.tsx` | 3 | Auth gate, notification cold-start handler, deep-link config |
| `backend/app/main.py` | 2 | Mount `POST /process-meeting` route |
| `supabase/` | 2 | Apply migration to a real Supabase project |

---

## Typecheck Result

```
npx tsc --noEmit
Exit code: 0   ✓ no errors
```

TypeScript 5.4 required (5.3 lacks `module: preserve` support used by `expo/tsconfig.base`).
