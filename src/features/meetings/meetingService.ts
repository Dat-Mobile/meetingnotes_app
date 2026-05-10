import * as FileSystem from 'expo-file-system/legacy';
import { supabase } from './supabaseClient';
import type { Meeting, MeetingStatus } from '../../types';

const BUCKET = 'recordings';
// Signed download URL TTL — generous so the backend can download even on slow
// connections. The backend receives this URL from the mobile client and uses it
// to fetch the audio for (mock) transcription.
const SIGNED_URL_TTL_SECONDS = 7200;

// ─── createMeeting ────────────────────────────────────────────────────────────

/**
 * Insert a new meetings row owned by `userId` and return the created row.
 * Status defaults to 'uploading' (DB default). Called before the audio upload
 * so the meetingId is known and used as the storage object key.
 */
export async function createMeeting(userId: string): Promise<Meeting> {
  // The locally-defined Database type's `Insert` shape doesn't line up perfectly
  // with the supabase-js v2 builder generics, so we cast the table builder to
  // `any` to insert the literal row. The Row return type is preserved by
  // re-typing the destructured result.

  const { data, error } = await (supabase.from('meetings') as any)
    .insert({ user_id: userId, title: 'Untitled meeting', status: 'uploading' as const })
    .select()
    .single() as { data: Meeting | null; error: { message: string } | null };
  if (error || !data) throw new Error(error?.message ?? 'Failed to create meeting row');
  return data;
}

// ─── uploadAudio ─────────────────────────────────────────────────────────────

export type UploadProgressCallback = (progress: number) => void;

/**
 * Upload a local audio file to Supabase Storage.
 *
 * Storage path convention: `{userId}/{meetingId}.m4a`
 * This convention is load-bearing — the storage RLS policy parses the
 * first folder segment as the owner's uid (see migration 001_meetings.sql).
 *
 * Uses a signed upload URL so the mobile client never needs the service role
 * key. The signed URL is obtained from Supabase Storage, then the binary is
 * PUT directly to that URL via expo-file-system's native uploader (which
 * supports progress callbacks and handles large files without loading them
 * into JS memory).
 *
 * Returns the storage object key (NOT a public/signed URL). This is what gets
 * stored in meetings.audio_path.
 */
export async function uploadAudio(
  meetingId: string,
  userId: string,
  fileUri: string,
  onProgress?: UploadProgressCallback,
): Promise<string> {
  const storagePath = `${userId}/${meetingId}.m4a`;

  const { data: signedData, error: signedError } = await supabase.storage
    .from(BUCKET)
    .createSignedUploadUrl(storagePath);
  if (signedError || !signedData) {
    throw new Error(signedError?.message ?? 'Failed to obtain signed upload URL');
  }

  const task = FileSystem.createUploadTask(
    signedData.signedUrl,
    fileUri,
    {
      httpMethod: 'PUT',
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: {
        'Content-Type': 'audio/m4a',
        // Allow re-upload on retry (idempotent).
        'x-upsert': 'true',
      },
    },
    ({ totalBytesSent, totalBytesExpectedToSend }) => {
      if (totalBytesExpectedToSend > 0) {
        onProgress?.(totalBytesSent / totalBytesExpectedToSend);
      }
    },
  );

  const result = await task.uploadAsync();
  if (!result || result.status < 200 || result.status >= 300) {
    throw new Error(`Storage upload failed with HTTP ${result?.status ?? 'unknown'}`);
  }

  return storagePath;
}

// ─── updateMeetingStatus ──────────────────────────────────────────────────────

/**
 * Patch a meeting row's status (and any extra fields). Used by:
 *   - The upload flow: status='processing', audio_path=storagePath
 *   - The backend (via service role key): status='ready', transcript, summary
 *   - Error recovery: status='error', error_message
 */
export async function updateMeetingStatus(
  meetingId: string,
  status: MeetingStatus,
  extras?: Partial<Pick<Meeting, 'audio_path' | 'transcript' | 'summary' | 'error_message'>>,
): Promise<void> {

  const { error } = await (supabase.from('meetings') as any)
    .update({ status, updated_at: new Date().toISOString(), ...extras })
    .eq('id', meetingId) as { error: { message: string } | null };
  if (error) throw new Error(error.message);
}

// ─── fetchMeetings / fetchMeeting ─────────────────────────────────────────────

/** Return all meetings for a user ordered newest-first. */
export async function fetchMeetings(userId: string): Promise<Meeting[]> {
  const { data, error } = await supabase
    .from('meetings')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Return a single meeting by id; throws if not found. */
export async function fetchMeeting(meetingId: string): Promise<Meeting> {
  const { data, error } = await supabase
    .from('meetings')
    .select('*')
    .eq('id', meetingId)
    .single();
  if (error || !data) throw new Error(error?.message ?? 'Meeting not found');
  return data;
}

// ─── createSignedDownloadUrl ──────────────────────────────────────────────────

/**
 * Create a time-limited signed URL for the backend to download the audio.
 * The backend receives this in POST /process-meeting as `audio_url`.
 * TTL is generous (2 h) to survive slow networks and backend queue latency.
 */
export async function createSignedDownloadUrl(storagePath: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);
  if (error || !data) throw new Error(error?.message ?? 'Failed to create signed download URL');
  return data.signedUrl;
}
