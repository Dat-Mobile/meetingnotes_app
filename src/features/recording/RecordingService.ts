/**
 * RecordingService — non-React side-effects required by the recorder FSM.
 *
 * The hook (useRecording.ts) owns the expo-audio AudioRecorder instance
 * because expo-audio's recorder API is exposed via a hook (useAudioRecorder).
 * This module owns everything else: permissions, AVAudioSession config,
 * Android foreground-service notification, and the channel ID handshake
 * with the config plugin.
 */

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import {
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';

/**
 * Channel ID shared with `plugins/withBackgroundAudio.js`
 * (RECORDING_NOTIFICATION_CHANNEL_ID). The plugin documents this as the
 * single source of truth — duplicated here as a string so the runtime
 * does not import the plugin module (the plugin runs at prebuild time only).
 *
 * Phase 2 handoff §"Runtime Requirements Left for Phase 3" specifies
 * exactly this id.
 */
export const RECORDING_NOTIFICATION_CHANNEL_ID = 'recording';

/**
 * Stable identifier for the user-visible "we are recording" notification.
 * Re-using the same id means a duplicate startForegroundNotificationAsync()
 * call (after a recovered crash, say) replaces the existing notification
 * instead of stacking a second one.
 */
const RECORDING_NOTIFICATION_ID = 'recording-fgs-ongoing';

/**
 * Create the silent, low-importance notification channel that the
 * foreground-service notification posts on. Safe to call repeatedly —
 * setNotificationChannelAsync upserts by channel id.
 *
 * No-op on iOS (channels are an Android concept).
 */
export async function ensureRecordingChannelAsync(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(
    RECORDING_NOTIFICATION_CHANNEL_ID,
    {
      name: 'Active recording',
      importance: Notifications.AndroidImportance.LOW,
      sound: null,
      vibrationPattern: [0],
      enableVibrate: false,
      showBadge: false,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    },
  );
}

/**
 * Ensure the runtime has both microphone permission AND
 * (on Android 13+) POST_NOTIFICATIONS so the FGS notification can display.
 *
 * Returns whether mic permission specifically is granted; notification
 * permission failure is non-fatal (recording still works, the user just
 * does not see the persistent indicator).
 */
export async function requestMicPermissionAsync(): Promise<boolean> {
  if (Platform.OS === 'android') {
    // Best-effort; ignore the result — the recording can still proceed
    // without the user-visible indicator.
    await Notifications.requestPermissionsAsync().catch(() => undefined);
  }
  const result = await requestRecordingPermissionsAsync();
  return result.granted;
}

/**
 * Configure AVAudioSession (iOS) / AudioManager (Android) for background
 * recording.
 *
 * iOS: maps to AVAudioSession category .playAndRecord with
 *      options [.allowBluetooth, .defaultToSpeaker]. Without this, the
 *      session falls back to .soloAmbient which silences on lock and
 *      refuses mic input — the UIBackgroundModes=audio entitlement
 *      added by the config plugin would be wasted.
 *
 * Android: shouldPlayInBackground keeps the audio focus alive when the
 *      app is backgrounded.
 */
export async function configureAudioSessionAsync(): Promise<void> {
  await setAudioModeAsync({
    allowsRecording: true,
    playsInSilentMode: true,
    shouldPlayInBackground: true,
    interruptionMode: 'doNotMix',
    interruptionModeAndroid: 'doNotMix',
  });
}

/**
 * Tear down the active audio session — call on STOPPED so other apps
 * (Spotify, etc.) can reclaim the audio focus and the iOS lock screen
 * stops showing the red recording indicator after we're done.
 */
export async function releaseAudioSessionAsync(): Promise<void> {
  await setAudioModeAsync({
    allowsRecording: false,
    shouldPlayInBackground: false,
  });
}

/**
 * Display the user-visible ongoing notification on the `recording`
 * channel. On Android 14+ a microphone-type FGS must surface a
 * user-visible notification; this is that notification.
 *
 * Known limitation: this uses Notifications.scheduleNotificationAsync
 * rather than ContextCompat.startForegroundService(). A pure-JS
 * notification keeps the user informed but does NOT itself elevate the
 * process to FGS priority — a Kotlin AudioRecorderService that calls
 * startForeground(notifId, notif, FOREGROUND_SERVICE_TYPE_MICROPHONE)
 * is required for full Android 14 doze-resistance. The manifest entry
 * for that service is already in place (Phase 2). The native module
 * implementation is documented as a known limitation in
 * docs/phase3_handoff.md.
 *
 * No-op on iOS (iOS background recording is gated by UIBackgroundModes
 * + an active AVAudioSession; no equivalent notification mechanism).
 */
export async function startForegroundNotificationAsync(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.scheduleNotificationAsync({
    identifier: RECORDING_NOTIFICATION_ID,
    content: {
      title: 'MeetingNotes is recording',
      body: 'Tap to return to the app',
      sticky: true,
      autoDismiss: false,
      priority: Notifications.AndroidNotificationPriority.LOW,
      data: { type: 'recording-ongoing' },
    },
    trigger: null,
  });
}

export async function stopForegroundNotificationAsync(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.dismissNotificationAsync(RECORDING_NOTIFICATION_ID).catch(
    () => undefined,
  );
  await Notifications.cancelScheduledNotificationAsync(
    RECORDING_NOTIFICATION_ID,
  ).catch(() => undefined);
}
