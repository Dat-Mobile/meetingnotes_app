// Supabase client initialized with EXPO_PUBLIC_SUPABASE_URL and
// EXPO_PUBLIC_SUPABASE_ANON_KEY (surfaced through Constants.expoConfig.extra
// in src/lib/config/env.ts — Expo's typed env pattern for managed/bare workflow).
//
// The service role key NEVER lives here. It lives only in backend/.env
// and is gated by RLS so the anon key + user JWT is the entire trust boundary.
export { supabase } from '../../lib/supabase/client';
