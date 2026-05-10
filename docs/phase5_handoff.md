# Phase 5 — Push Notifications & Deep Linking Handoff

> Wires expo-notifications end-to-end: permission request at startup, Expo push
> token stored in Supabase `profiles`, three-state notification handling
> (foreground / background / cold-start), and deep-link navigation to
> `/meeting/[id]` on notification tap.
> TypeScript: `npx tsc --noEmit` exits 0.

---

## Push Token Registration (where stored)

**File:** `src/features/notifications/register.ts`

`registerAndSavePushToken()` does the full registration dance:

1. Resolves the EAS project ID from `Constants.expoConfig.extra.eas.projectId`
   (set in `app.config.ts`).
2. Calls `Notifications.requestPermissionsAsync()` — prompts on iOS and Android 13+.
3. Calls `Notifications.getExpoPushTokenAsync({ projectId })` → `ExponentPushToken[…]`.
4. Upserts `{ id: user_id, push_token: token }` into `profiles` (best-effort — does not
   block the recording flow if Supabase is unavailable).
5. Returns the token string (or `null` on failure).

**Where called:** `app/_layout.tsx` → `useEffect` that runs once after the root layout
mounts. This is after auth has resolved (the tabs beneath the layout trigger
`getOrCreateSession()` on first render).

**Secondary delivery path:** The token is also passed inline in every
`POST /process-meeting` request (`src/features/meetings/index.ts:uploadRecording`)
so the backend can send the push immediately without querying the profiles table.

**Dev helper:** `getPushTokenIfGranted()` (same file) checks if permission is already
granted and returns the cached token without prompting. Used by the home screen
diagnostics.

---

## Notification Listener Setup (file + hook)

**File:** `app/_layout.tsx`

### `Notifications.setNotificationHandler` (module-level, outside component)

```ts
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: false,  // We show our own ForegroundBanner
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});
```

This fires **only** when the app is in the foreground. When backgrounded/killed,
the OS shows the system notification without calling this handler.

### `addNotificationReceivedListener` (in `useEffect`)

Fires when a notification arrives and the app is foregrounded. Sets
`foregroundNotif` state, triggering `ForegroundBanner` to slide in.

**File:** `src/ui/ForegroundBanner.tsx` — animated banner that:
- Slides in from the top with a spring animation.
- Auto-dismisses after 5 s.
- Navigates to `/meeting/[id]` on tap.
- Has an explicit ✕ dismiss button.

### `initNotificationRouter` (via `src/features/notifications/index.ts`)

Attaches `addNotificationResponseReceivedListener` (user taps a system
notification) and calls `getLastNotificationResponseAsync` once (cold-start).
Both call `onMeetingReady(meetingId)`, which is `navigateToMeeting` in the layout.

---

## Deep Link Handler (file + cold-start logic)

**File:** `app/_layout.tsx`

### `navigateToMeeting(meetingId)` — deduplication

```ts
const navigateToMeeting = useCallback((meetingId: string) => {
  const target = `/meeting/${meetingId}`;
  if (pathnameRef.current === target) return; // already there → skip
  router.push(target);
}, [router]);
```

`pathnameRef` tracks the current pathname via a separate `useEffect` that
syncs `usePathname()` into the ref. Because `navigateToMeeting` reads the
ref instead of closing over `pathname`, the useEffect that registers listeners
does not need to re-run every time the route changes.

### Cold-start flow

```
App killed → user taps push notification
  → OS launches app
  → _layout.tsx mounts → useEffect fires
  → initNotificationRouter calls getLastNotificationResponseAsync
  → parsed meeting_id found → navigateToMeeting('/meeting/<id>')
  → Expo Router pushes the meeting detail screen
```

The router is ready by the time `useEffect` fires (component has mounted and
the Stack is rendered), so no additional delay is needed.

### Auth race (edge case)

If the user is signed out when the cold-start link fires, `getMeeting(id)` in
the meeting detail screen will call `getOrCreateSession()` (which creates a new
anonymous session) and then query the meeting. Since the meeting belongs to a
different anonymous session, it will return `null` and the screen shows "Meeting
not found." This is acceptable for the demo; the production fix (stash meeting_id
in MMKV and replay after auth resolves) is not implemented.

---

## Scheme Configured

`app.config.ts`:

```ts
scheme: 'meetingnotes',
```

Deep-link format: `meetingnotes://meeting/<uuid>`

Expo Router's file-based routing maps `app/meeting/[id].tsx` automatically.
No additional `linking` config is required — Expo Router infers URL patterns
from the file structure.

---

## Files Changed in Phase 5

| File | Change |
|---|---|
| `src/features/notifications/index.ts` | `NotificationDataSchema` gains optional `route` field (backend sends it). |
| `src/features/notifications/register.ts` | **NEW** — `registerAndSavePushToken` + `getPushTokenIfGranted`. |
| `src/ui/ForegroundBanner.tsx` | **NEW** — animated in-app notification banner. |
| `app/_layout.tsx` | **REPLACED** — push registration, foreground/background/cold-start listeners, ForegroundBanner host. |
| `app/(tabs)/index.tsx` | Dev diagnostics: push token display + share button (gated by `__DEV__`). |
| `app/meeting/[id].tsx` | Dev diagnostics: route pathname, meeting_id, status (gated by `__DEV__`). Added `error_message` display and coloured status badge. |
| `README.md` | **Added** `## End-to-End Test Steps` section with manual curl test instructions. |

---

## Remaining Issues or Limitations

1. **Permission prompt timing.** `registerAndSavePushToken` is called from the
   root layout's `useEffect`, which fires once on app start. On first launch this
   immediately shows the system permission prompt (good). On subsequent launches
   it is a no-op (permission already granted). However, if the user denies and
   later grants permission in Settings, the token is never registered until the
   next app restart.

2. **Token refresh.** `Notifications.addPushTokenListener` is not yet wired up.
   If the OS rotates the Expo push token (rare, but can happen after reinstall or
   APNs token rotation), the stale token remains in the profiles table until the
   next app restart triggers re-registration. Adding the listener is a one-liner
   follow-up.

3. **Cold-start auth race.** Described above — if the user's anonymous session is
   lost (app reinstall), the deep link navigates to a meeting that no longer
   belongs to the new session. The meeting detail screen shows "Meeting not found"
   instead of silently routing to the home screen. Mitigation: stash the pending
   `meeting_id` in MMKV and replay it after a new session is established.

4. **ForegroundBanner safe area.** The banner is positioned at a hard-coded top
   offset (`Platform.OS === 'ios' ? 50 : 28`). On devices with very tall Dynamic
   Islands or unusual notch heights this may overlap the status bar. Adding
   `react-native-safe-area-context` and using `useSafeAreaInsets().top` would fix
   this precisely.

5. **No token fan-out.** The backend sends the push to the single token present
   in the request body. If the user records on device A but has device B also
   registered, device B gets no notification. Multi-device fan-out requires
   reading all tokens for a user from the profiles table in the backend.

6. **`npx tsc --noEmit` exit=0 ✓** — no TypeScript errors.
