/**
 * withBackgroundAudio
 *
 * Custom Expo config plugin that wires the native bits required for background
 * microphone capture on iOS and Android. Composes two sub-mods:
 *
 *   1. withIosBackgroundAudio     -> Info.plist (UIBackgroundModes + mic usage)
 *   2. withAndroidBackgroundAudio -> AndroidManifest.xml (perms + FGS service)
 *
 * Idempotency guarantees (verified by re-running prebuild without --clean):
 *   - iOS: existence check on UIBackgroundModes array before pushing 'audio'.
 *   - iOS: NSMicrophoneUsageDescription is only set if missing/empty (never
 *     stomps a value the user or another plugin already set).
 *   - Android: dedupe permissions by android:name (AndroidConfig.Permissions
 *     .ensurePermissions is itself idempotent) and dedupe <service> entries
 *     by android:name before insertion.
 *
 * Runtime counterparts NOT handled here (see Phase 3 / README "Config Plugin"):
 *   - iOS:     setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true,
 *              shouldPlayInBackground: true, interruptionMode: 'doNotMix' })
 *              must be called before recording so AVAudioSession is configured
 *              for .playAndRecord with .allowBluetooth — UIBackgroundModes alone
 *              grants the entitlement but does NOT pick the session category.
 *   - Android: a NotificationChannel with id 'recording' (importance LOW, no
 *              sound) MUST be created via Notifications.setNotificationChannelAsync
 *              before startForegroundService is invoked — the OS rejects FGS
 *              start on API 26+ if the channel does not exist, and on API 34+
 *              the FGS must call startForeground with type=microphone within 10s.
 *
 * The plugin is authored in .js (not .ts) because Expo's plugin resolver uses
 * Node's require() with default extensions and does not register a TypeScript
 * loader for plugin files (it does for app.config.ts via @expo/cli, but not
 * for plugins resolved through resolve-from).
 */

const {
  AndroidConfig,
  withAndroidManifest,
  withInfoPlist,
} = require('@expo/config-plugins');

/** @typedef {import('@expo/config-plugins').ConfigPlugin<void>} ConfigPlugin */

const MIC_USAGE_DESCRIPTION =
  'MeetingNotes records your meetings so transcripts and summaries can be generated. Recording continues in the background while you take notes.';

const ANDROID_PERMISSIONS = [
  'android.permission.RECORD_AUDIO',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WAKE_LOCK',
];

// Notification channel ID that the runtime layer (Phase 3) MUST create before
// calling startForegroundService. Exported so the plugin and the runtime
// agree on a single string.
const RECORDING_NOTIFICATION_CHANNEL_ID = 'recording';

const FGS_SERVICE_NAME = '.AudioRecorderService';

/** @type {ConfigPlugin} */
const withIosBackgroundAudio = (config) =>
  withInfoPlist(config, (cfg) => {
    const plist = cfg.modResults;

    const existing = plist.UIBackgroundModes;
    const modes = Array.isArray(existing) ? [...existing] : [];
    if (!modes.includes('audio')) {
      modes.push('audio');
    }
    plist.UIBackgroundModes = modes;

    if (
      typeof plist.NSMicrophoneUsageDescription !== 'string' ||
      plist.NSMicrophoneUsageDescription === ''
    ) {
      plist.NSMicrophoneUsageDescription = MIC_USAGE_DESCRIPTION;
    }

    return cfg;
  });

/** @type {ConfigPlugin} */
const withAndroidBackgroundAudio = (config) =>
  withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults;

    // ensurePermissions is no-op for permissions already present, so re-running
    // prebuild does not duplicate <uses-permission> nodes.
    AndroidConfig.Permissions.ensurePermissions(manifest, ANDROID_PERMISSIONS);

    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    const services = application.service ?? [];

    const alreadyHasService = services.some(
      (s) => s.$ && s.$['android:name'] === FGS_SERVICE_NAME,
    );

    if (!alreadyHasService) {
      services.push({
        $: {
          'android:name': FGS_SERVICE_NAME,
          'android:exported': 'false',
          // Required on Android 14 (API 34): without this attribute the OS
          // throws ForegroundServiceTypeException when the service calls
          // startForeground(), killing the recording within ~30s.
          'android:foregroundServiceType': 'microphone',
        },
      });
      application.service = services;
    }

    return cfg;
  });

/** @type {ConfigPlugin} */
const withBackgroundAudio = (config) => {
  let next = withIosBackgroundAudio(config);
  next = withAndroidBackgroundAudio(next);
  return next;
};

module.exports = withBackgroundAudio;
module.exports.default = withBackgroundAudio;
module.exports.RECORDING_NOTIFICATION_CHANNEL_ID = RECORDING_NOTIFICATION_CHANNEL_ID;
