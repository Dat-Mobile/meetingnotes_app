-- MeetingNotes — full initial schema.
--
-- Idempotent: safe to apply against a fresh project OR re-apply against an
-- existing project. We do not rely on `CREATE POLICY IF NOT EXISTS` (only
-- supported on PostgreSQL 17+; Supabase runs 15.x). Instead we DROP-then-CREATE
-- each policy and use IF NOT EXISTS / DO blocks for everything else.
--
-- Tables: profiles, meetings.
-- Enum:   meeting_status.
-- RLS:    every table is owner-only; storage objects keyed on `{uid}/{...}`.
-- Bucket: `recordings` must be created (private) in the Supabase dashboard.

-- ─── enum ─────────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE meeting_status AS ENUM ('uploading', 'processing', 'ready', 'error');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ─── profiles ─────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS profiles (
  id            uuid        PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  push_token    text,
  display_name  text,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS profiles_self_read   ON profiles;
DROP POLICY IF EXISTS profiles_self_upsert ON profiles;
DROP POLICY IF EXISTS profiles_self_update ON profiles;

CREATE POLICY profiles_self_read
  ON profiles FOR SELECT USING (id = auth.uid());

CREATE POLICY profiles_self_upsert
  ON profiles FOR INSERT WITH CHECK (id = auth.uid());

CREATE POLICY profiles_self_update
  ON profiles FOR UPDATE USING (id = auth.uid());

-- ─── meetings ─────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS meetings (
  id              uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid           NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title           text           NOT NULL DEFAULT 'Untitled meeting',
  status          meeting_status NOT NULL DEFAULT 'uploading',
  audio_path      text,                    -- storage key: {user_id}/{meeting_id}.m4a
  duration_ms     integer,
  transcript      text,
  summary         text,
  error_message   text,                    -- populated by backend on status='error'
  created_at      timestamptz    NOT NULL DEFAULT now(),
  updated_at      timestamptz    NOT NULL DEFAULT now()
);

-- Catch up if a previous deploy lacked error_message.
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS error_message text;

CREATE INDEX IF NOT EXISTS meetings_user_id_created_idx
  ON meetings (user_id, created_at DESC);

ALTER TABLE meetings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS meetings_owner_select ON meetings;
DROP POLICY IF EXISTS meetings_owner_insert ON meetings;
DROP POLICY IF EXISTS meetings_owner_update ON meetings;
DROP POLICY IF EXISTS meetings_owner_delete ON meetings;

CREATE POLICY meetings_owner_select
  ON meetings FOR SELECT USING (user_id = auth.uid());

CREATE POLICY meetings_owner_insert
  ON meetings FOR INSERT WITH CHECK (user_id = auth.uid());

CREATE POLICY meetings_owner_update
  ON meetings FOR UPDATE USING (user_id = auth.uid());

CREATE POLICY meetings_owner_delete
  ON meetings FOR DELETE USING (user_id = auth.uid());

-- ─── storage ──────────────────────────────────────────────────────────────────
--
-- Bucket "recordings" must be created (PRIVATE) in the Supabase dashboard before
-- this policy takes effect. Object key convention: {user_id}/{meeting_id}.m4a
-- The convention is load-bearing — the policy parses the first folder segment
-- as the owner's uid, so a user cannot read or write another user's audio
-- regardless of the path they craft.

DROP POLICY IF EXISTS recordings_owner ON storage.objects;

CREATE POLICY recordings_owner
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
