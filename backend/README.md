# MeetingNotes Backend

FastAPI service that handles mock transcription, Supabase DB updates, and Expo push notifications.

## Setup

```bash
cd backend
python -m venv .venv
source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env           # then fill in the values
```

## Environment variables

| Variable | Description |
|---|---|
| `SUPABASE_URL` | Your Supabase project URL (e.g. `https://xyz.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key — bypasses RLS. **Never put this in the mobile app.** |

## Run

```bash
uvicorn main:app --reload
```

Server listens on `http://127.0.0.1:8000` by default.

## Endpoints

### `GET /health`

```
200 OK
{"status": "ok"}
```

### `POST /process-meeting`

Trigger mock transcription for a meeting. Idempotent on `meeting_id`.

**Request body**

```json
{
  "audio_url":  "https://<project>.supabase.co/storage/v1/object/sign/recordings/<uid>/<mid>.m4a?token=…",
  "meeting_id": "9f1b3c2a-…",
  "push_token": "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]"
}
```

`push_token` may be `null` if the device has not granted notification permission.

**Responses**

| Status | When |
|---|---|
| `202 Accepted` | Accepted for processing (uploading → processing) |
| `202 Accepted` | Already processing (no-op) |
| `200 OK` | Already ready (no-op, no push resent) |
| `404 Not Found` | `meeting_id` unknown |

**Example (curl)**

```bash
curl -s -X POST http://127.0.0.1:8000/process-meeting \
  -H 'Content-Type: application/json' \
  -d '{
    "audio_url": "https://example.supabase.co/storage/v1/object/sign/recordings/user-id/meeting-id.m4a?token=tok",
    "meeting_id": "9f1b3c2a-dead-beef-1234-abcdefabcdef",
    "push_token": null
  }' | python -m json.tool
```

Expected output:

```json
{
  "meeting_id": "9f1b3c2a-dead-beef-1234-abcdefabcdef",
  "status": "processing"
}
```

After a moment the meetings row in Supabase will have `status = 'ready'` and
`transcript` / `summary` populated. If `push_token` was provided, the device
receives an Expo push notification.

## Idempotency

| Current DB status | Action |
|---|---|
| `uploading` | → `processing`, background work enqueued, `202` |
| `processing` | No-op, `202` |
| `ready` | No-op, `200` |
| `error` | → `processing`, background work re-enqueued, `202` |

The status transition uses a conditional `UPDATE … WHERE status IN (uploading, error)`.
Concurrent duplicate requests compete on this UPDATE — only the one that modifies
a row enqueues background work, preventing duplicate notifications and transcript writes.

## Architecture note

The backend is intentionally stateless and small. Audio bytes flow directly from
the mobile device to Supabase Storage (signed PUT URL) without touching the backend.
The backend only receives a signed *download* URL and a `meeting_id`, runs mock
transcription, writes results via the service role key, and sends a push notification.
