import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';

import type { Meeting } from '../../types';
import { env } from '../../lib/config/env';
import { getOrCreateSession } from './auth';
import {
  createMeeting,
  createSignedDownloadUrl,
  fetchMeeting,
  fetchMeetings,
  updateMeetingStatus,
  uploadAudio,
} from './meetingService';

export { createMeeting, fetchMeeting, fetchMeetings, updateMeetingStatus };

// ─── Legacy list/get wrappers (used by UI screens) ───────────────────────────

export async function listMeetings(): Promise<Meeting[]> {
  const session = await getOrCreateSession();
  return fetchMeetings(session.user.id);
}

export async function getMeeting(id: string): Promise<Meeting | null> {
  try {
    return await fetchMeeting(id);
  } catch {
    return null;
  }
}

// ─── uploadRecording ─────────────────────────────────────────────────────────

export type UploadProgressCallback = (progress: number) => void;

export interface UploadResult {
  audioPath: string;
  meetingId: string;
}

/**
 * Full upload + process pipeline called from useRecording.stop().
 *
 * Steps (in order):
 *   1. Ensure the user has an auth session (anonymous if none).
 *   2. Create a meetings row (status=uploading) to get a stable meeting_id.
 *   3. Upload the audio binary to Supabase Storage via a signed PUT URL.
 *   4. Patch the row to status=processing and write audio_path.
 *   5. Create a signed *download* URL for the backend.
 *   6. Obtain the device's Expo push token (best-effort; null if unavailable).
 *   7. POST /process-meeting to kick off mock transcription on the backend.
 *
 * The signature (uri, onProgress?) is intentionally unchanged from the Phase 3
 * stub so useRecording.stop() only needs to destructure the new `meetingId`
 * field from the return value and pass it in UPLOAD_DONE.
 *
 * Throws on any unrecoverable error; the recorder hook converts throws to FAIL.
 */
export async function uploadRecording(
  audioUri: string,
  onProgress?: UploadProgressCallback,
): Promise<UploadResult> {
  // ── 1. Auth ───────────────────────────────────────────────────────────────
  const session = await getOrCreateSession();
  const userId = session.user.id;

  // ── 2. Create meeting row ─────────────────────────────────────────────────
  const meeting = await createMeeting(userId);
  const meetingId = meeting.id;

  // ── 3. Upload audio to Storage ────────────────────────────────────────────
  const audioPath = await uploadAudio(meetingId, userId, audioUri, onProgress);

  // ── 4. Patch row: audio_path + status=processing ──────────────────────────
  await updateMeetingStatus(meetingId, 'processing', { audio_path: audioPath });

  // ── 5. Signed download URL for backend ────────────────────────────────────
  const audioUrl = await createSignedDownloadUrl(audioPath);

  // ── 6. Push token (best-effort) ───────────────────────────────────────────
  let pushToken: string | null = null;
  try {
    const projectId = env.EAS_PROJECT_ID || Constants.expoConfig?.extra?.eas?.projectId;
    if (projectId) {
      const tokenData = await Notifications.getExpoPushTokenAsync({ projectId });
      pushToken = tokenData.data;
    }
  } catch {
    // Push notifications not available in dev / simulator — proceed without.
  }

  // ── 7. Kick off backend processing ────────────────────────────────────────
  await callProcessMeeting({ audio_url: audioUrl, meeting_id: meetingId, push_token: pushToken });

  return { audioPath, meetingId };
}

// ─── callProcessMeeting ───────────────────────────────────────────────────────

interface ProcessMeetingPayload {
  audio_url: string;
  meeting_id: string;
  push_token: string | null;
}

async function callProcessMeeting(payload: ProcessMeetingPayload): Promise<void> {
  const url = `${env.API_URL}/process-meeting`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  // 200 (already ready) and 202 (accepted) are both success.
  // Any other 4xx/5xx is an error but we don't block the FSM on it —
  // the user is already in 'processing' state and we'll poll/push for completion.
  if (!response.ok && response.status !== 202) {
    console.warn('[uploadRecording] /process-meeting returned', response.status);
  }
}
