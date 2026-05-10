import { Platform } from 'react-native';
import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';

import type { Database } from '../../types';
import { env } from '../config/env';

// ─── SecureStore-backed auth storage adapter ─────────────────────────────────
//
// Why this exists: Supabase's RN client persists the session JSON between
// launches. The default storage on native is in-memory only, so without an
// adapter the (anonymous) session is dropped on every cold start. That breaks
// the cold-start deep-link flow — a tap on a "Meeting ready" push lands on
// /meeting/[id] but the new anonymous user can't see the previous session's
// meeting → "Meeting not found" every time.
//
// Why chunked: expo-secure-store on iOS uses Keychain, which has a per-item
// payload limit (~2 KB). A Supabase session JSON (access + refresh tokens)
// can exceed that on some configurations, so we split the value into
// CHUNK_SIZE-byte chunks and track the chunk count under `${key}.count`.
// On Android the underlying KeyStore has no such limit but the chunking is
// harmless and keeps the two platforms behaving identically.
//
// Why guarded for web: SecureStore is native-only. On web we pass `undefined`
// for `auth.storage`, which makes supabase-js use its default localStorage
// adapter — the right behaviour on the web bundle.

const CHUNK_SIZE = 1800;

const chunkedSecureStore = {
  async getItem(key: string): Promise<string | null> {
    const countStr = await SecureStore.getItemAsync(`${key}.count`);
    if (countStr === null) return null;
    const count = parseInt(countStr, 10);
    if (!Number.isFinite(count) || count <= 0) return null;
    const parts: string[] = [];
    for (let i = 0; i < count; i++) {
      const part = await SecureStore.getItemAsync(`${key}.${i}`);
      if (part === null) return null;
      parts.push(part);
    }
    return parts.join('');
  },
  async setItem(key: string, value: string): Promise<void> {
    // Always rewrite from scratch so old chunks are released.
    await this.removeItem(key);
    const total = Math.max(1, Math.ceil(value.length / CHUNK_SIZE));
    await SecureStore.setItemAsync(`${key}.count`, String(total));
    for (let i = 0; i < total; i++) {
      await SecureStore.setItemAsync(
        `${key}.${i}`,
        value.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE),
      );
    }
  },
  async removeItem(key: string): Promise<void> {
    const countStr = await SecureStore.getItemAsync(`${key}.count`);
    if (countStr === null) return;
    const count = parseInt(countStr, 10);
    await SecureStore.deleteItemAsync(`${key}.count`);
    if (!Number.isFinite(count) || count <= 0) return;
    for (let i = 0; i < count; i++) {
      await SecureStore.deleteItemAsync(`${key}.${i}`);
    }
  },
};

// Keys are read from app.config.ts → Constants.expoConfig.extra.
// The service role key NEVER lives here — it lives only in backend/.env.
export const supabase = createClient<Database>(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
  auth: {
    // Native: use the SecureStore adapter so anonymous sessions survive cold
    // start (and the deep-link cold-start flow works).
    // Web: leave undefined; supabase-js falls back to localStorage.
    storage: Platform.OS === 'web' ? undefined : chunkedSecureStore,
    persistSession: true,
    autoRefreshToken: true,
    // No URL-based session detection; we sign in via signInAnonymously / OTP.
    detectSessionInUrl: false,
  },
});
