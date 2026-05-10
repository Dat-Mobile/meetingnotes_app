"""
FastAPI stub — Phase 2 will implement:
  POST /process-meeting  (idempotent, JWT-verified)

Run locally:
  uvicorn app.main:app --reload
"""
from fastapi import FastAPI

app = FastAPI(title="MeetingNotes Backend")


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


# TODO Phase 2: mount router
# from app.routes.process_meeting import router as process_meeting_router
# app.include_router(process_meeting_router)
