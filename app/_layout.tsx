import { useCallback, useEffect, useRef, useState } from "react";
import { Stack, usePathname, useRouter } from "expo-router";
import * as Notifications from "expo-notifications";

import {
  NotificationDataSchema,
  initNotificationRouter,
} from "../src/features/notifications";
import { registerAndSavePushToken } from "../src/features/notifications/register";
import { ForegroundBanner } from "../src/ui/ForegroundBanner";

// ─── Foreground notification presentation ─────────────────────────────────────
//
// When the app is in the foreground, we suppress the system alert and show our
// own ForegroundBanner instead. Sound and badge update still happen so the user
// gets audio feedback without the OS banner overlapping our custom UI.
//
// When the app is backgrounded or killed the OS handles presentation itself
// (this handler never fires for those cases).
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: false,
    shouldShowList: false,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

// ─── Root layout ──────────────────────────────────────────────────────────────

export default function RootLayout() {
  const router = useRouter();
  const pathname = usePathname();

  // Keep a ref to the current pathname so navigateToMeeting can check without
  // being a dependency of the useEffect (which would re-attach listeners on
  // every route change).
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  // In-app banner state: set when a notification arrives while foregrounded.
  const [foregroundNotif, setForegroundNotif] = useState<{
    notification: Notifications.Notification;
    meetingId: string;
  } | null>(null);

  // ── Navigation helper ──────────────────────────────────────────────────────
  //
  // Stable reference: does not change when pathname changes (we read via ref).
  // Deduplication: skips the push if we are already on the target screen,
  // preventing the stack from growing when the same notification is tapped twice.
  const navigateToMeeting = useCallback(
    (meetingId: string) => {
      const target = `/meeting/${meetingId}`;
      if (pathnameRef.current === target) {
        if (__DEV__)
          console.log("[nav] already on", target, "— skipping duplicate push");
        return;
      }
      if (__DEV__) console.log("[nav] pushing", target);
      router.push(target as Parameters<typeof router.push>[0]);
    },
    [router],
  );

  // ── Notification listeners ─────────────────────────────────────────────────
  useEffect(() => {
    // 1. Register for push notifications and save token to Supabase profiles.
    //    Runs once after layout mounts (= after auth has had a chance to resolve
    //    from the first rendering of the tab screens beneath this layout).
    void registerAndSavePushToken();

    // 2. Foreground: notification arrives while app is active.
    //    We show ForegroundBanner; the system alert is suppressed above.
    const receivedSub = Notifications.addNotificationReceivedListener(
      (notification) => {
        if (__DEV__) {
          console.log(
            "[notification] received (foreground):",
            JSON.stringify(notification.request.content, null, 2),
          );
        }
        const parsed = NotificationDataSchema.safeParse(
          notification.request.content.data,
        );
        if (parsed.success) {
          setForegroundNotif({
            notification,
            meetingId: parsed.data.meeting_id,
          });
        }
      },
    );

    // 3. Background tap + cold-start navigation.
    //    initNotificationRouter attaches addNotificationResponseReceivedListener
    //    (for warm/background taps) and calls getLastNotificationResponseAsync
    //    (for cold-start: app was killed when notification was tapped).
    //    Both funnel through navigateToMeeting which deduplicates.
    const cleanupRouter = initNotificationRouter(navigateToMeeting);

    return () => {
      receivedSub.remove();
      cleanupRouter();
    };
  }, [navigateToMeeting]);

  return (
    <>
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        <Stack.Screen name="meeting/[id]" options={{ title: "Meeting" }} />
      </Stack>

      {foregroundNotif !== null && (
        <ForegroundBanner
          notification={foregroundNotif.notification}
          meetingId={foregroundNotif.meetingId}
          onDismiss={() => setForegroundNotif(null)}
          onPress={(id) => {
            setForegroundNotif(null);
            navigateToMeeting(id);
          }}
        />
      )}
    </>
  );
}
// dbpw
// Ig46IdKseYkhU9Ro
