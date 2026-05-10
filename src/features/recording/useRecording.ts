/**
 * useRecording — React hook that drives the recorder FSM.
 *
 * Wraps:
 *   - The Zustand FSM store (state machine — pure reducer in machine.ts)
 *   - expo-audio's useAudioRecorder (the AudioRecorder shared object)
 *   - RecordingService (permissions, audio session, FGS notification)
 *   - The upload abstraction in src/features/meetings
 *
 * Exposes a small surface — start(), stop(), reset() plus the FSM context
 * and an elapsed-time counter — that the UI can call without knowing
 * anything about expo-audio or the FSM event vocabulary.
 *
 * Race-condition protection:
 *   - A useRef-backed `lockRef` prevents reentrance during an in-flight
 *     start or stop (each is async and races itself if tapped twice).
 *   - A debounce window (`DEBOUNCE_MS`) on top of the lock blocks the
 *     "double-tap → tap-again-while-the-first-is-still-finishing" case
 *     where the FSM has already transitioned but the audio HW or upload
 *     is mid-flight.
 *   - The lock is module-style (per hook instance) but only one
 *     consumer of useRecording is intended (the home screen) so this is
 *     equivalent to a global lock for our usage.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { RecordingPresets, useAudioRecorder } from 'expo-audio';
import type { RecordingOptions } from 'expo-audio';

import type { RecorderEvent, RecorderState } from '../../types';
import { uploadRecording } from '../meetings';
import { useRecorderStore } from './store';
import {
  configureAudioSessionAsync,
  ensureRecordingChannelAsync,
  releaseAudioSessionAsync,
  requestMicPermissionAsync,
  startForegroundNotificationAsync,
  stopForegroundNotificationAsync,
} from './RecordingService';

// `RecordingPresets` is typed as `Record<string, RecordingOptions>`, so under
// `noUncheckedIndexedAccess` lookups resolve as `T | undefined`. Pin the
// preset to a non-optional local for the hook below.
const HIGH_QUALITY_PRESET: RecordingOptions =
  RecordingPresets['HIGH_QUALITY'] ?? RecordingPresets['LOW_QUALITY'] ?? {
    extension: '.m4a',
    sampleRate: 44100,
    numberOfChannels: 2,
    bitRate: 128000,
    android: {
      outputFormat: 'mpeg4',
      audioEncoder: 'aac',
    },
    ios: {
      outputFormat: 'aac ' as never,
      audioQuality: 96,
      linearPCMBitDepth: 16,
      linearPCMIsBigEndian: false,
      linearPCMIsFloat: false,
    },
    web: {
      mimeType: 'audio/webm',
      bitsPerSecond: 128000,
    },
  };

const DEBOUNCE_MS = 500;
const ELAPSED_INTERVAL_MS = 1000;

export interface UseRecordingReturn {
  state: RecorderState;
  audioUri: string | null;
  uploadProgress: number;
  errorReason: string | null;
  /** Wall-clock milliseconds since record() was last invoked. */
  elapsedMs: number;
  canRecord: boolean;
  canStop: boolean;
  /** Tap handler: idle → recording. Safe to call repeatedly. */
  start: () => Promise<void>;
  /** Tap handler: recording → uploading → processing. Safe to call repeatedly. */
  stop: () => Promise<void>;
  /** ready|error → idle. */
  reset: () => void;
}

export function useRecording(): UseRecordingReturn {
  const ctx = useRecorderStore();
  const dispatch = useRecorderStore((s) => s.dispatch);

  // The recorder is owned by the hook because expo-audio exposes only a
  // hook-form factory. The instance is stable across renders.
  const recorder = useAudioRecorder(HIGH_QUALITY_PRESET);

  const lockRef = useRef(false);
  const lastActionAtRef = useRef(0);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef<number | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);

  // ── Side-effect: ensure the Android FGS notification channel exists
  // before any recording can start. setNotificationChannelAsync is
  // idempotent so re-mounting the hook is fine.
  useEffect(() => {
    void ensureRecordingChannelAsync();
  }, []);

  // ── Side-effect: AppState listener.
  //
  // The recorder is allowed to keep running in the background — that is
  // the whole point of UIBackgroundModes/FGS. We do NOT pause on
  // backgrounding. The listener exists so we can react to OS-driven
  // pauses (e.g. an audio interruption that backgrounds us) by
  // surfacing the situation rather than silently entering a broken
  // state.
  useEffect(() => {
    const handler = (next: AppStateStatus): void => {
      // No-op for the FSM. expo-audio + the FGS keep the recorder alive.
      // Logging hook left intentionally empty — Phase 4 may surface
      // backgrounding via analytics.
      void next;
    };
    const sub = AppState.addEventListener('change', handler);
    return () => sub.remove();
  }, []);

  // ── Side-effect: cleanup elapsed timer on unmount.
  useEffect(() => {
    return () => {
      if (elapsedTimerRef.current !== null) {
        clearInterval(elapsedTimerRef.current);
        elapsedTimerRef.current = null;
      }
    };
  }, []);

  // ── Lock helpers.
  const tryAcquire = useCallback((): boolean => {
    const now = Date.now();
    if (lockRef.current) return false;
    if (now - lastActionAtRef.current < DEBOUNCE_MS) return false;
    lockRef.current = true;
    lastActionAtRef.current = now;
    return true;
  }, []);

  const release = useCallback((): void => {
    lockRef.current = false;
  }, []);

  // ── Elapsed-time helpers.
  const startElapsedTimer = useCallback((): void => {
    if (elapsedTimerRef.current !== null) {
      clearInterval(elapsedTimerRef.current);
    }
    startedAtRef.current = Date.now();
    setElapsedMs(0);
    elapsedTimerRef.current = setInterval(() => {
      const startedAt = startedAtRef.current;
      if (startedAt === null) return;
      setElapsedMs(Date.now() - startedAt);
    }, ELAPSED_INTERVAL_MS);
  }, []);

  const stopElapsedTimer = useCallback((): void => {
    if (elapsedTimerRef.current !== null) {
      clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }
    startedAtRef.current = null;
  }, []);

  const fail = useCallback(
    (reason: string): void => {
      const event: RecorderEvent = { type: 'FAIL', reason };
      dispatch(event);
    },
    [dispatch],
  );

  // ── start() ───────────────────────────────────────────────────────
  const start = useCallback(async (): Promise<void> => {
    if (!tryAcquire()) return;
    try {
      // FSM transition: idle → requestingPermission. The reducer
      // ignores the event from any other state, so a stale tap during
      // (say) processing is silently dropped.
      dispatch({ type: 'TAP_RECORD' });

      const granted = await requestMicPermissionAsync();
      if (!granted) {
        dispatch({ type: 'PERMISSION_DENIED' });
        return;
      }

      // Audio session must be configured BEFORE prepareToRecordAsync
      // on iOS — otherwise the session category is .soloAmbient and
      // the recorder fails to prime.
      await configureAudioSessionAsync();

      // Order matters on Android: post the FGS notification before
      // starting the recorder so the user-visible indicator is up by
      // the time the mic LED lights.
      await startForegroundNotificationAsync();

      await recorder.prepareToRecordAsync();
      recorder.record();

      startElapsedTimer();
      dispatch({ type: 'PERMISSION_GRANTED' });
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : 'Failed to start recording';
      fail(reason);
      // Best-effort cleanup if we got partway.
      await stopForegroundNotificationAsync();
      await releaseAudioSessionAsync().catch(() => undefined);
      stopElapsedTimer();
    } finally {
      release();
    }
  }, [
    dispatch,
    fail,
    recorder,
    release,
    startElapsedTimer,
    stopElapsedTimer,
    tryAcquire,
  ]);

  // ── stop() ────────────────────────────────────────────────────────
  const stop = useCallback(async (): Promise<void> => {
    if (!tryAcquire()) return;
    try {
      // FSM transition: recording → stopping.
      dispatch({ type: 'TAP_STOP' });

      stopElapsedTimer();

      await recorder.stop();

      // expo-audio writes the file synchronously by the time stop()
      // resolves; uri is populated on the recorder.
      const uri = recorder.uri;
      await stopForegroundNotificationAsync();
      await releaseAudioSessionAsync().catch(() => undefined);

      if (uri === null || uri === '') {
        fail('Recording produced no audio file');
        return;
      }

      // FSM transition: stopping → uploading. The audioUri is now
      // persisted in the FSM context and survives a crash.
      dispatch({ type: 'STOPPED', audioUri: uri });

      // Upload to Supabase Storage then kick off backend processing.
      try {
        const { audioPath, meetingId } = await uploadRecording(uri, (progress) => {
          dispatch({ type: 'UPLOAD_PROGRESS', progress });
        });
        // FSM transition: uploading → processing. meetingId is stored in
        // context so PUSH_RECEIVED / POLL_READY can navigate to /meeting/[id].
        dispatch({ type: 'UPLOAD_DONE', audioPath, meetingId });
      } catch (uploadErr: unknown) {
        const reason =
          uploadErr instanceof Error ? uploadErr.message : 'Upload failed';
        fail(reason);
      }
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : 'Failed to stop recording';
      fail(reason);
      await stopForegroundNotificationAsync();
      await releaseAudioSessionAsync().catch(() => undefined);
    } finally {
      release();
    }
  }, [dispatch, fail, recorder, release, stopElapsedTimer, tryAcquire]);

  const reset = useCallback((): void => {
    dispatch({ type: 'RESET' });
    setElapsedMs(0);
  }, [dispatch]);

  return {
    state: ctx.state,
    audioUri: ctx.audioUri,
    uploadProgress: ctx.uploadProgress,
    errorReason: ctx.errorReason,
    elapsedMs,
    canRecord: ctx.state === 'idle',
    canStop: ctx.state === 'recording',
    start,
    stop,
    reset,
  };
}
