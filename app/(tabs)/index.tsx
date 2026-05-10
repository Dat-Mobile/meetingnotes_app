import { useEffect, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { useRecording } from '../../src/features/recording/useRecording';
import { getPushTokenIfGranted } from '../../src/features/notifications/register';

const isExpoGo = Constants.appOwnership === 'expo';

function formatElapsed(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
}

export default function HomeScreen() {
  const {
    state,
    uploadProgress,
    errorReason,
    elapsedMs,
    canRecord,
    canStop,
    start,
    stop,
    reset,
  } = useRecording();

  // Dev-only: display the Expo push token so testers can copy it for curl tests.
  const [devToken, setDevToken] = useState<string | null>(null);
  useEffect(() => {
    if (!__DEV__) return;
    getPushTokenIfGranted().then(setDevToken).catch(() => undefined);
  }, []);

  function handleMainButton() {
    if (canRecord) {
      void start();
    } else if (canStop) {
      void stop();
    }
  }

  const isPermissionDenied =
    state === 'error' && errorReason === 'Microphone permission denied';

  return (
    <View style={styles.container}>
      {isExpoGo && (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>
            ⚠️ Expo Go detected — background recording will NOT work.{'\n'}
            Build a dev client via{' '}
            <Text style={styles.bannerCode}>eas build --profile development</Text>.
          </Text>
        </View>
      )}

      <Text style={styles.title}>MeetingNotes</Text>

      <View style={styles.stateBox}>
        <Text style={styles.stateLabel}>State</Text>
        <Text style={styles.stateValue}>{state}</Text>

        {state === 'recording' && (
          <Text style={styles.elapsed}>{formatElapsed(elapsedMs)}</Text>
        )}

        {state === 'uploading' && (
          <Text style={styles.progress}>
            Uploading… {Math.round(uploadProgress * 100)}%
          </Text>
        )}

        {state === 'processing' && (
          <Text style={styles.progress}>Processing…</Text>
        )}

        {state === 'ready' && (
          <Text style={styles.ready}>Ready — open from Meetings tab</Text>
        )}

        {isPermissionDenied && (
          <View style={styles.errorBlock}>
            <Text style={styles.errorTitle}>Microphone access required</Text>
            <Text style={styles.errorBody}>
              MeetingNotes can&apos;t record without microphone permission.
              Open Settings → MeetingNotes and turn on Microphone, then tap
              &ldquo;New Recording&rdquo; below to try again.
            </Text>
          </View>
        )}

        {state === 'error' && !isPermissionDenied && errorReason !== null && (
          <Text style={styles.error}>{errorReason}</Text>
        )}
      </View>

      {(canRecord || canStop) && (
        <Pressable
          style={[styles.recordButton, canStop && styles.recordButtonActive]}
          onPress={handleMainButton}
        >
          <Text style={styles.recordButtonText}>{canStop ? 'Stop' : 'Record'}</Text>
        </Pressable>
      )}

      {(state === 'ready' || state === 'error') && (
        <Pressable style={styles.resetButton} onPress={reset}>
          <Text style={styles.resetButtonText}>New Recording</Text>
        </Pressable>
      )}

      {/* ── Dev diagnostics ─────────────────────────────────────────────────── */}
      {__DEV__ && (
        <View style={styles.devBox}>
          <Text style={styles.devLabel}>DEV — Push token</Text>
          {devToken ? (
            <>
              <Text style={styles.devToken} selectable numberOfLines={3}>
                {devToken}
              </Text>
              <Pressable
                style={styles.devCopyBtn}
                onPress={() => void Share.share({ message: devToken })}
              >
                <Text style={styles.devCopyText}>Share / Copy token</Text>
              </Pressable>
            </>
          ) : (
            <Text style={styles.devTokenEmpty}>
              Not available — grant notification permission first
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
    padding: 24,
  },
  banner: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: '#f59e0b',
    padding: 12,
  },
  bannerText: {
    color: '#1c1917',
    fontSize: 13,
    lineHeight: 18,
  },
  bannerCode: {
    fontFamily: 'monospace',
    fontSize: 12,
  },
  title: {
    fontSize: 32,
    fontWeight: '700',
    marginBottom: 32,
  },
  stateBox: {
    alignItems: 'center',
    marginBottom: 48,
    minHeight: 80,
  },
  stateLabel: {
    fontSize: 12,
    textTransform: 'uppercase',
    color: '#9ca3af',
    letterSpacing: 1,
    marginBottom: 4,
  },
  stateValue: {
    fontSize: 20,
    fontWeight: '600',
    color: '#111827',
    textTransform: 'capitalize',
  },
  elapsed: {
    fontSize: 28,
    fontVariant: ['tabular-nums'],
    color: '#ef4444',
    marginTop: 8,
    fontWeight: '600',
  },
  progress: {
    fontSize: 14,
    color: '#6b7280',
    marginTop: 8,
  },
  ready: {
    fontSize: 14,
    color: '#059669',
    marginTop: 8,
  },
  error: {
    fontSize: 13,
    color: '#ef4444',
    marginTop: 8,
    textAlign: 'center',
  },
  errorBlock: {
    marginTop: 12,
    padding: 12,
    backgroundColor: '#fef2f2',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#fecaca',
    maxWidth: 320,
  },
  errorTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#b91c1c',
    marginBottom: 4,
  },
  errorBody: {
    fontSize: 13,
    color: '#991b1b',
    lineHeight: 18,
  },
  recordButton: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: '#ef4444',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  recordButtonActive: {
    backgroundColor: '#b91c1c',
  },
  recordButtonText: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
  },
  resetButton: {
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#d1d5db',
  },
  resetButtonText: {
    fontSize: 15,
    color: '#374151',
  },
  // Dev-only styles
  devBox: {
    position: 'absolute',
    bottom: 24,
    left: 16,
    right: 16,
    backgroundColor: '#f3f4f6',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
  },
  devLabel: {
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    color: '#6b7280',
    marginBottom: 6,
  },
  devToken: {
    fontSize: 11,
    fontFamily: 'monospace',
    color: '#374151',
    lineHeight: 16,
    marginBottom: 8,
  },
  devTokenEmpty: {
    fontSize: 12,
    color: '#9ca3af',
    fontStyle: 'italic',
  },
  devCopyBtn: {
    backgroundColor: '#374151',
    borderRadius: 6,
    paddingVertical: 6,
    paddingHorizontal: 12,
    alignSelf: 'flex-start',
  },
  devCopyText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
  },
});
