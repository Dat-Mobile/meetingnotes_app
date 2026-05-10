# Phase 4 — Supabase Integration & Python Backend Handoff

> Wires the mobile app to Supabase (auth, storage, DB) and delivers a FastAPI
> backend that handles mock transcription, DB updates, and Expo push notifications.
> TypeScript: `npx tsc --noEmit` exits 0. Python: `python -m py_compile backend/main.py` exits 0.

---

## Supabase Client Config (env vars required)

**Mobile client** (`src/lib/supabase/client.ts`, re-exported from `src/features/meetings/supabaseClient.ts`):

| Env var | Read from |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | `Constants.expoConfig.extra.supabaseUrl` (set in `app.config.ts`) |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | `Constants.expoConfig.extra.supabaseAnonKey` |

Both values flow from `app.config.ts → Constants.expoConfig.extra → src/lib/config/env.ts → createClient<Database>`.
The service role key is absent from all mobile code. Set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` in `.env` and mirror them into `app.config.ts`'s `extra` block.

**Backend** (`backend/main.py`):

| Env var | Where |
|---|---|
| `SUPABASE_URL` | `backend/.env` only |
| `SUPABASE_SERVICE_ROLE_KEY` | `backend/.env` only — bypasses RLS |

Copy `backend/.env.example` → `backend/.env` and fill in the values.

---

## Auth Strategy (anonymous — tradeoffs)

**Implementation:** `src/features/meetings/auth.ts`

`signInAnonymously()` calls `supabase.auth.signInAnonymously()` and returns the session. `getOrCreateSession()` is the primary entrypoint — it returns the existing session if one is active, or creates a new anonymous one if not. This is called at the top of `uploadRecording()` so auth is always resolved before any storage or DB operation.

**Why anonymous:**
- Zero UI required — no email input, OTP wait, or OAuth redirect. Works instantly, sufficient for a demo.
- Data is still private: RLS gates every meetings row and storage object on `auth.uid()`, so anonymous users only see their own data.

**Tradeoffs:**
- Sessions are device-bound. Uninstalling the app loses access to all meetings. Not acceptable for production.
- No cross-device access.

**Production upgrade path (Supabase native — no data migration):**
- When the user wants to persist their identity, call `supabase.auth.updateUser({ email })`. Supabase merges the anonymous uid with the verified account — all rows and storage objects transfer intact.
- Alternative: swap `signInAnonymously()` for `signInWithOtp({ email })` or `signInWithOAuth({ provider: 'google' })` from day one. The rest of the auth surface (session persistence via SecureStore, RLS policies) is unchanged.

---

## meetingService Functions (signatures)

**File:** `src/features/meetings/meetingService.ts`

```ts
// Insert a meetings row (status='uploading') and return it.
createMeeting(userId: string): Promise<Meeting>

// Upload a local audio file to Supabase Storage via a signed PUT URL.
// Returns the storage object key (`{userId}/{meetingId}.m4a`), NOT a URL.
uploadAudio(
  meetingId: string,
  userId: string,
  fileUri: string,
  onProgress?: (progress: number) => void,
): Promise<string>

// Patch a meeting's status column (and optional extras).
// Used by the upload flow (→ 'processing') and by the backend (→ 'ready' / 'error').
updateMeetingStatus(
  meetingId: string,
  status: MeetingStatus,
  extras?: Partial<Pick<Meeting, 'audio_path' | 'transcript' | 'summary' | 'error_message'>>,
): Promise<void>

// Return all meetings for a user ordered newest-first.
fetchMeetings(userId: string): Promise<Meeting[]>

// Return a single meeting by id; throws if not found.
fetchMeeting(meetingId: string): Promise<Meeting>

// Mint a signed download URL for a storage path (2-hour TTL).
// Passed to POST /process-meeting as `audio_url` so the backend can fetch the audio.
createSignedDownloadUrl(storagePath: string): Promise<string>
```

---

## SQL Migration Location

`supabase/migrations/001_meetings.sql`

Covers: `meeting_status` enum (idempotent `DO $$ BEGIN … EXCEPTION`), `meetings` table (`CREATE TABLE IF NOT EXISTS`), `ALTER TABLE … ADD COLUMN IF NOT EXISTS error_message`, index, RLS enable + four policies, storage bucket policy.

The earlier `supabase/migrations/0001_init.sql` (Phase 1) defines the same schema without `error_message`. Both files are safe to apply to a fresh project (use `0001_init.sql` first, then `001_meetings.sql` to add `error_message`). For existing projects with `0001_init.sql` already applied, only `001_meetings.sql`'s `ALTER TABLE ADD COLUMN IF NOT EXISTS` matters.

---

## RLS Policies (exact SQL)

### meetings table

```sql
ALTER TABLE meetings ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS meetings_owner_select
  ON meetings FOR SELECT USING (user_id = auth.uid());

CREATE POLICY IF NOT EXISTS meetings_owner_insert
  ON meetings FOR INSERT WITH CHECK (user_id = auth.uid());

CREATE POLICY IF NOT EXISTS meetings_owner_update
  ON meetings FOR UPDATE USING (user_id = auth.uid());

CREATE POLICY IF NOT EXISTS meetings_owner_delete
  ON meetings FOR DELETE USING (user_id = auth.uid());
```

### storage.objects (bucket `recordings`)

```sql
CREATE POLICY IF NOT EXISTS recordings_owner
  ON storage.objects
  FOR ALL
  USING (
    bucket_id = 'recordings'
    AND auth.uid()::text = (storage.foldername(name))[1]
  )
  WITH CHECK (
    bucket_id = 'recordings'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );
```

`storage.foldername(name)[1]` extracts the first path segment of the object key. Since keys follow the convention `{user_id}/{meeting_id}.m4a`, this segment equals the owner's uid. Any attempt by User B to read or write User A's objects is rejected regardless of the key they craft.

The backend bypasses both sets of RLS by using the service role key (`SUPABASE_SERVICE_ROLE_KEY`), which grants unrestricted read/write. This key MUST NOT be shipped in the mobile app.

---

## Backend Endpoint Contract (final)

**File:** `backend/main.py`  
**Run:** `cd backend && uvicorn main:app --reload`

### `POST /process-meeting`

**Request body** (Pydantic `ProcessMeetingRequest`):
```json
{
  "audio_url":  "https://<project>.supabase.co/storage/v1/object/sign/recordings/<uid>/<mid>.m4a?token=…",
  "meeting_id": "9f1b3c2a-…uuid",
  "push_token": "ExponentPushToken[xxxx]"
}
```
`push_token` may be `null` if the device has not granted notification permission.

**Responses:**

| HTTP | When | Body |
|---|---|---|
| `200 OK` | `status = 'ready'` (already done, no push resent) | `{ "meeting_id": "…", "status": "ready" }` |
| `202 Accepted` | `status = 'uploading'` or `'error'` → transitioned to `'processing'` | `{ "meeting_id": "…", "status": "processing" }` |
| `202 Accepted` | `status = 'processing'` (already in flight, no-op) | `{ "meeting_id": "…", "status": "processing" }` |
| `404 Not Found` | `meeting_id` unknown | — |

**Background work** (after returning `202`):
1. `_mock_transcript(meeting_id)` — deterministic from SHA-256 hash of id.
2. `_mock_summary(transcript)` — first 2 sentences + bullet action items.
3. `UPDATE meetings SET transcript=…, summary=…, status='ready'`.
4. `POST https://exp.host/--/api/v2/push/send` with push payload.
5. On exception: `UPDATE meetings SET status='error', error_message=…` + failure push.

---

## Idempotency Implementation

The idempotency guard is a conditional `UPDATE … WHERE status IN ('uploading', 'error')`:

```python
update_result = (
    sb.table("meetings")
    .update({"status": "processing", "updated_at": ...})
    .eq("id", body.meeting_id)
    .in_("status", ["uploading", "error"])
    .execute()
)

if not update_result.data:
    # Another concurrent request won the race — return 202 without re-queuing.
    return ProcessMeetingResponse(meeting_id=body.meeting_id, status="processing")
```

**Status → behaviour table:**

| Current DB `status` | Action |
|---|---|
| `uploading` | UPDATE matches → `processing`, background task enqueued, `202` |
| `error` | UPDATE matches → `processing`, background task re-enqueued, `202` |
| `processing` | Early return `202` (no UPDATE attempted) |
| `ready` | Early return `200` (no UPDATE, no push) |

Only the request whose UPDATE modifies a row enqueues background work. Concurrent duplicates whose UPDATE matches 0 rows return `202` without enqueuing, preventing duplicate transcripts and push notifications.

---

## Push Payload Shape

Sent by the backend via `POST https://exp.host/--/api/v2/push/send`:

```json
{
  "to":    "ExponentPushToken[xxxx]",
  "title": "Meeting ready",
  "body":  "Your transcript is ready. Tap to view.",
  "data":  {
    "meeting_id": "9f1b3c2a-…uuid",
    "route":      "/meeting/9f1b3c2a-…uuid"
  }
}
```

On failure, a second push is sent:
```json
{
  "to":    "ExponentPushToken[xxxx]",
  "title": "Processing failed",
  "body":  "Tap to retry your meeting transcript.",
  "data":  {
    "meeting_id": "…",
    "route":      "/meeting/…"
  }
}
```

**Mobile handling** (`src/features/notifications/index.ts`):
- `NotificationDataSchema` (Zod) validates `data.meeting_id` is a UUID.
- `initNotificationRouter(onMeetingReady)` attaches warm-start (`addNotificationResponseReceivedListener`) and cold-start (`getLastNotificationResponseAsync`) handlers.
- Both call `onMeetingReady(meeting_id)` which dispatches `PUSH_RECEIVED` to the FSM, transitioning `processing → ready`.

---

## Files Changed in Phase 4

| File | Change |
|---|---|
| `src/features/meetings/supabaseClient.ts` | **NEW** — re-exports the shared Supabase client for the meetings feature |
| `src/features/meetings/auth.ts` | **NEW** — anonymous auth with upgrade path documented |
| `src/features/meetings/meetingService.ts` | **NEW** — typed CRUD + upload + signed URL functions |
| `src/features/meetings/index.ts` | **REPLACED** — `uploadRecording` stub → real Supabase upload + POST /process-meeting |
| `src/features/notifications/index.ts` | **IMPLEMENTED** — `registerForPushNotifications` + `initNotificationRouter` (warm + cold start) |
| `src/types/index.ts` | `Meeting` += `error_message`; `UPLOAD_DONE` event += `meetingId`; `Database` += `Relationships: []`, `CompositeTypes` |
| `src/features/recording/machine.ts` | `UPLOAD_DONE` case now stores `meetingId` in FSM context |
| `src/features/recording/useRecording.ts` | Destructures `meetingId` from `uploadRecording`, passes it in `UPLOAD_DONE` |
| `supabase/migrations/001_meetings.sql` | **NEW** — idempotent meetings schema + RLS + storage policy |
| `backend/main.py` | **NEW** — full FastAPI implementation at repo root of `backend/` |
| `backend/README.md` | **NEW** — setup, run, curl example, idempotency table |
| `backend/.env.example` | **NEW** — documents required env vars |

## Typecheck Results

```
$ npx tsc --noEmit
exit=0  ✓ no errors

$ python -m py_compile backend/main.py
exit=0  ✓ no syntax errors
```
