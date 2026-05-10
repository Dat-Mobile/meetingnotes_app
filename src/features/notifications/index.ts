import * as Notifications from 'expo-notifications';
import { z } from 'zod';

// ─── Payload schema (validated on receipt) ───────────────────────────────────

// Backend sends: { meeting_id, route: "/meeting/<id>" }
// `route` is informational — we construct our own path from meeting_id.
export const NotificationDataSchema = z.object({
  meeting_id: z.string().uuid(),
  route: z.string().optional(),
});

export type NotificationData = z.infer<typeof NotificationDataSchema>;

// ─── registerForPushNotifications ────────────────────────────────────────────

/**
 * Request permission and return the Expo push token string, or null if
 * permission is denied / unavailable (simulator, Android emulator without
 * Google Play Services).
 *
 * The token is used by the backend to address push notifications. It does NOT
 * need to be persisted to the profiles table for the demo to work — the token
 * is passed inline in POST /process-meeting.
 */
export async function registerForPushNotifications(
  projectId: string,
): Promise<string | null> {
  const { status } = await Notifications.requestPermissionsAsync();
  if (status !== 'granted') return null;

  try {
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    return data;
  } catch {
    return null;
  }
}

// ─── initNotificationRouter ───────────────────────────────────────────────────

/**
 * Attach warm-start and cold-start notification listeners.
 *
 * `onMeetingReady(meetingId)` is called whenever the user taps a "Meeting ready"
 * notification, regardless of whether the app was foregrounded, backgrounded,
 * or killed. The caller is responsible for routing to /meeting/[id] and
 * dispatching PUSH_RECEIVED to the FSM.
 *
 * Returns a cleanup function — call it in a useEffect return.
 */
export function initNotificationRouter(
  onMeetingReady: (meetingId: string) => void,
): () => void {
  // Warm-start: app is open (foreground or background) when the user taps.
  const responseSub = Notifications.addNotificationResponseReceivedListener(
    (response) => {
      const parsed = NotificationDataSchema.safeParse(
        response.notification.request.content.data,
      );
      if (parsed.success) {
        onMeetingReady(parsed.data.meeting_id);
      }
    },
  );

  // Cold-start: app was killed; check for the last notification response on
  // mount and replay it once. getLastNotificationResponseAsync returns the
  // response that caused the app to open, or null if the app was opened via
  // another mechanism.
  Notifications.getLastNotificationResponseAsync().then((lastResponse) => {
    if (!lastResponse) return;
    const parsed = NotificationDataSchema.safeParse(
      lastResponse.notification.request.content.data,
    );
    if (parsed.success) {
      onMeetingReady(parsed.data.meeting_id);
    }
  });

  return () => {
    responseSub.remove();
  };
}
