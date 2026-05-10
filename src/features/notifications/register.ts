import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { supabase } from '../../lib/supabase/client';
import { getOrCreateSession } from '../meetings/auth';

function getProjectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as Record<string, unknown> | undefined;
  const easBlock = extra?.eas as Record<string, unknown> | undefined;
  return (easBlock?.projectId as string | undefined) ?? (extra?.easProjectId as string | undefined);
}

/**
 * Request push-notification permission, obtain an Expo push token, and
 * persist it to the `profiles` table so the backend can look it up later.
 *
 * Token is also passed inline in POST /process-meeting (the primary delivery
 * path for the demo). The profile upsert is a belt-and-suspenders store so
 * a future backend can fan out to the token without waiting for a new recording.
 *
 * Returns the token string, or null if permission was denied / token
 * unavailable (simulator, device without Play Services, etc.).
 */
export async function registerAndSavePushToken(): Promise<string | null> {
  const projectId = getProjectId();
  if (!projectId) {
    if (__DEV__) console.warn('[push] No EAS projectId — push registration skipped');
    return null;
  }

  const { status } = await Notifications.requestPermissionsAsync();
  if (status !== 'granted') return null;

  let token: string;
  try {
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    token = data;
  } catch (err) {
    console.warn('[push] getExpoPushTokenAsync failed:', err);
    return null;
  }

  if (__DEV__) console.log('[push] registered token:', token);

  // Persist to profiles — best-effort, does not block the recording flow.
  try {
    const session = await getOrCreateSession();

    await (supabase.from('profiles') as any).upsert(
      {
        id: session.user.id,
        push_token: token,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' },
    );
  } catch (err) {
    console.warn('[push] Failed to persist push token to profile:', err);
  }

  return token;
}

/**
 * Return the Expo push token if permission is already granted, without
 * prompting the user. Used by dev diagnostics on the home screen.
 */
export async function getPushTokenIfGranted(): Promise<string | null> {
  const projectId = getProjectId();
  if (!projectId) return null;

  const { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') return null;

  try {
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    return data;
  } catch {
    return null;
  }
}
