/**
 * Anonymous auth helpers.
 *
 * Why anonymous auth?
 * ─────────────────────────────────────────────────────────────────────────────
 * Anonymous sign-in is the fastest path to a working session: one API call,
 * no email/OTP round-trip, no UI to build. For a demo the user's data is
 * still private — RLS policies gate every row and storage object on
 * `auth.uid()`, so anonymous users can only access their own data.
 *
 * Trade-offs:
 *   • Sessions are device-bound. Uninstalling the app loses the session and
 *     its data. Acceptable for a demo; not for production.
 *   • No identity verification — fine for a take-home, not for production.
 *
 * Production upgrade path (Supabase supports this natively):
 *   1. User signs in anonymously → gets a UUID-based uid.
 *   2. When they want persistence across devices, call
 *      `supabase.auth.updateUser({ email })`, which sends a magic link.
 *   3. After clicking the link, the anonymous uid is *merged* with the
 *      verified identity — all rows (meetings, profiles) transfer intact.
 *   Alternative: swap to email magic link or OAuth (Google/Apple) from day one
 *   by replacing `signInAnonymously()` with `signInWithOtp({ email })` or
 *   `signInWithOAuth({ provider: 'google' })`. The rest of the auth surface
 *   (session persistence via SecureStore, RLS policies) is unchanged.
 */

import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabaseClient';

export async function signInAnonymously(): Promise<Session> {
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error || !data.session) {
    throw new Error(error?.message ?? 'Anonymous sign-in returned no session');
  }
  return data.session;
}

export async function getSession(): Promise<Session | null> {
  const { data } = await supabase.auth.getSession();
  return data.session;
}

/** Returns the existing session or creates a new anonymous one. */
export async function getOrCreateSession(): Promise<Session> {
  const existing = await getSession();
  if (existing) return existing;
  return signInAnonymously();
}
