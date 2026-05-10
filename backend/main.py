"""
MeetingNotes FastAPI backend.

Run:
    cd backend
    uvicorn main:app --reload

Environment variables (copy backend/.env.example → backend/.env):
    SUPABASE_URL              — your project URL
    SUPABASE_SERVICE_ROLE_KEY — service role key (never in mobile)

Endpoints:
    GET  /health
    POST /process-meeting
"""

from __future__ import annotations

import hashlib
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Optional

import httpx
from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI, HTTPException, Response, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from pydantic_settings import BaseSettings, SettingsConfigDict
from supabase import Client, create_client

load_dotenv()

logging.basicConfig(level=logging.INFO)
log = logging.getLogger(__name__)

# ─── Settings ─────────────────────────────────────────────────────────────────


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    supabase_url: str
    supabase_service_role_key: str
    expo_push_url: str = "https://exp.host/--/api/v2/push/send"


settings = Settings()  # type: ignore[call-arg]


# ─── Supabase service-role client ─────────────────────────────────────────────
# The service role key bypasses RLS so the backend can write transcript/summary
# to any meeting row without being authenticated as the meeting owner.
# This key MUST NOT be shipped in the mobile app.


def _make_supabase() -> Client:
    return create_client(settings.supabase_url, settings.supabase_service_role_key)


# ─── Application setup ────────────────────────────────────────────────────────


@asynccontextmanager
async def lifespan(_app: FastAPI):
    log.info("MeetingNotes backend starting")
    yield
    log.info("MeetingNotes backend stopping")


app = FastAPI(title="MeetingNotes Backend", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # tighten for production
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Pydantic models ──────────────────────────────────────────────────────────


class ProcessMeetingRequest(BaseModel):
    audio_url: str = Field(..., description="Signed download URL for the audio file")
    meeting_id: str = Field(..., description="UUID of the meetings row")
    push_token: Optional[str] = Field(None, description="ExponentPushToken[…] or null")


class ProcessMeetingResponse(BaseModel):
    meeting_id: str
    status: str


# ─── Mock transcription ───────────────────────────────────────────────────────

_CANNED_TRANSCRIPTS = [
    (
        "Good morning everyone, thanks for joining. "
        "Let's start with a quick Q3 roadmap review. "
        "The main focus areas are the new onboarding flow, backend performance, "
        "and the mobile release scheduled for end of quarter. "
        "Alice will own the onboarding spec. Bob is leading the perf work. "
        "Carol, can you send the mobile release checklist by Thursday? "
        "Any blockers? Great, let's move to the next agenda item."
    ),
    (
        "Welcome to the weekly sync. "
        "First, a quick sprint retrospective — velocity was down 15% this week "
        "due to the infrastructure incident on Tuesday. "
        "The incident post-mortem is due by Friday. "
        "On the feature side, the search re-index landed in staging and looks "
        "good. We're targeting a Tuesday prod rollout pending QA sign-off. "
        "Any questions before we close out?"
    ),
    (
        "Design review time. "
        "Today we're walking through the new settings screen mockups. "
        "The overall structure looks solid — a few concerns raised about "
        "contrast ratios on the secondary action buttons. "
        "We'll run the updated designs through the accessibility audit before "
        "the next review. "
        "Next steps: David updates the prototype, Erin books the user research "
        "session for next week."
    ),
]


def _mock_transcript(meeting_id: str) -> str:
    """Return a deterministic transcript seeded by meeting_id.

    Determinism matters for the demo: the same meeting always shows the same
    transcript, so the UI is reproducible across multiple demo runs.
    Not random — uses SHA-256 of the meeting_id to index into a fixed list.
    """
    index = int(hashlib.sha256(meeting_id.encode()).hexdigest(), 16) % len(
        _CANNED_TRANSCRIPTS
    )
    return _CANNED_TRANSCRIPTS[index]


def _mock_summary(transcript: str) -> str:
    sentences = [s.strip() for s in transcript.split(".") if s.strip()]
    lead = ". ".join(sentences[:2]) + "."
    return (
        f"{lead}\n\n"
        "**Action items:**\n"
        "- Follow up on open blockers before end of day\n"
        "- Update the project board with this meeting's outcomes\n"
        "- Schedule the next review session"
    )


# ─── Background processing task ───────────────────────────────────────────────


def _process_meeting_sync(meeting_id: str, push_token: Optional[str]) -> None:
    """Run mock transcription, update DB, send push notification.

    Runs as a FastAPI BackgroundTask (sync, called after the 202 response is
    sent). Uses the sync supabase-py client and sync httpx to keep the code
    straightforward — acceptable for a demo backend with low concurrency.
    """
    sb = _make_supabase()
    now = datetime.now(timezone.utc).isoformat()

    try:
        transcript = _mock_transcript(meeting_id)
        summary = _mock_summary(transcript)

        sb.table("meetings").update(
            {
                "transcript": transcript,
                "summary": summary,
                "status": "ready",
                "updated_at": now,
            }
        ).eq("id", meeting_id).execute()

        log.info("meeting %s → ready", meeting_id)

        if push_token:
            _send_push(
                push_token=push_token,
                title="Meeting ready",
                body="Your transcript is ready. Tap to view.",
                data={"meeting_id": meeting_id, "route": f"/meeting/{meeting_id}"},
            )

    except Exception as exc:  # noqa: BLE001
        log.exception("processing failed for meeting %s: %s", meeting_id, exc)
        sb.table("meetings").update(
            {
                "status": "error",
                "error_message": str(exc),
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }
        ).eq("id", meeting_id).execute()

        if push_token:
            _send_push(
                push_token=push_token,
                title="Processing failed",
                body="Tap to retry your meeting transcript.",
                data={"meeting_id": meeting_id, "route": f"/meeting/{meeting_id}"},
            )


def _send_push(
    push_token: str,
    title: str,
    body: str,
    data: dict,
) -> None:
    try:
        with httpx.Client(timeout=10) as client:
            resp = client.post(
                settings.expo_push_url,
                json={"to": push_token, "title": title, "body": body, "data": data},
            )
            resp.raise_for_status()
            log.info("push sent to %s", push_token)
    except Exception as exc:  # noqa: BLE001
        log.warning("push notification failed: %s", exc)


# ─── Routes ───────────────────────────────────────────────────────────────────


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/process-meeting", response_model=ProcessMeetingResponse)
async def process_meeting(
    body: ProcessMeetingRequest,
    background_tasks: BackgroundTasks,
    response: Response,
) -> ProcessMeetingResponse:
    """
    Idempotent meeting processing endpoint.

    Idempotency table (current DB status → action):
      uploading   → transition to processing, enqueue background work, return 202
      processing  → no-op (already in flight), return 202
      ready       → no-op (already done), return 200 with existing data
      error       → reset to processing, retry background work, return 202

    The status transition uses `.in_()` so concurrent duplicate requests can't
    both fan out background work — only the first one whose UPDATE matches a
    row in (uploading, error) wins.
    """
    sb = _make_supabase()

    result = (
        sb.table("meetings")
        .select("id,status,transcript,summary")
        .eq("id", body.meeting_id)
        .maybe_single()
        .execute()
    )

    if result.data is None:
        raise HTTPException(status_code=404, detail="Meeting not found")

    current_status: str = result.data["status"]

    # ── Already complete — return existing data without reprocessing ──────────
    if current_status == "ready":
        # 200 OK; no push resent.
        response.status_code = status.HTTP_200_OK
        return ProcessMeetingResponse(meeting_id=body.meeting_id, status="ready")

    # ── Already in flight — return immediately ────────────────────────────────
    if current_status == "processing":
        response.status_code = status.HTTP_202_ACCEPTED
        return ProcessMeetingResponse(meeting_id=body.meeting_id, status="processing")

    # ── Transition to processing (idempotent via status guard) ────────────────
    # Only rows currently in (uploading, error) are updated. If this meeting_id
    # is already processing (a concurrent duplicate request landed first), the
    # UPDATE matches 0 rows — safe, no duplicate work is enqueued.
    update_result = (
        sb.table("meetings")
        .update({"status": "processing", "updated_at": datetime.now(timezone.utc).isoformat()})
        .eq("id", body.meeting_id)
        .in_("status", ["uploading", "error"])
        .execute()
    )

    response.status_code = status.HTTP_202_ACCEPTED

    if not update_result.data:
        # Another request won the race — return 202 without re-queuing.
        return ProcessMeetingResponse(meeting_id=body.meeting_id, status="processing")

    background_tasks.add_task(_process_meeting_sync, body.meeting_id, body.push_token)

    return ProcessMeetingResponse(meeting_id=body.meeting_id, status="processing")
