// ─── Database enums (must match Postgres CREATE TYPE exactly) ───────────────

export type MeetingStatus = 'uploading' | 'processing' | 'ready' | 'error';

// ─── Database row shapes ─────────────────────────────────────────────────────

export interface Profile {
  id: string;
  push_token: string | null;
  display_name: string | null;
  updated_at: string;
}

export interface Meeting {
  id: string;
  user_id: string;
  title: string;
  status: MeetingStatus;
  audio_path: string | null;
  duration_ms: number | null;
  transcript: string | null;
  summary: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

// ─── Recorder FSM ────────────────────────────────────────────────────────────

/** All states the recorder can be in. Matches Section 7 of phase0_handoff. */
export type RecorderState =
  | 'idle'
  | 'requestingPermission'
  | 'recording'
  | 'stopping'
  | 'uploading'
  | 'processing'
  | 'ready'
  | 'error';

/** All events that drive recorder state transitions. */
export type RecorderEvent =
  | { type: 'TAP_RECORD' }
  | { type: 'PERMISSION_GRANTED' }
  | { type: 'PERMISSION_DENIED' }
  | { type: 'TAP_STOP' }
  | { type: 'STOPPED'; audioUri: string }
  | { type: 'UPLOAD_PROGRESS'; progress: number }
  | { type: 'UPLOAD_DONE'; audioPath: string; meetingId: string }
  | { type: 'PROCESS_ACCEPTED' }
  | { type: 'PUSH_RECEIVED'; meetingId: string }
  | { type: 'POLL_READY'; meetingId: string }
  | { type: 'RESET' }
  | { type: 'FAIL'; reason: string };

/** Full FSM context stored in Zustand + MMKV. */
export interface RecorderContext {
  state: RecorderState;
  meetingId: string | null;
  audioUri: string | null;
  uploadProgress: number;
  errorReason: string | null;
}

// ─── API shapes ──────────────────────────────────────────────────────────────

export interface ProcessMeetingRequest {
  audio_url: string;
  meeting_id: string;
  push_token: string | null;
}

export interface ProcessMeetingResponse {
  meeting_id: string;
  status: MeetingStatus;
}

// ─── Notification payload ────────────────────────────────────────────────────

export interface NotificationData {
  meeting_id: string;
}

// ─── Supabase Database type (minimal; expanded as schema grows) ──────────────

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: Profile;
        Insert: Omit<Profile, 'updated_at'>;
        Update: Partial<Omit<Profile, 'id'>>;
        Relationships: [];
      };
      meetings: {
        Row: Meeting;
        Insert: Omit<Meeting, 'id' | 'created_at' | 'updated_at' | 'error_message'>;
        Update: Partial<Omit<Meeting, 'id' | 'user_id' | 'created_at'>>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: {
      meeting_status: MeetingStatus;
    };
    CompositeTypes: Record<string, never>;
  };
}
