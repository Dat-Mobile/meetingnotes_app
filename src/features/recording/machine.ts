import type { RecorderContext, RecorderEvent, RecorderState } from '../../types';

export const INITIAL_CONTEXT: RecorderContext = {
  state: 'idle',
  meetingId: null,
  audioUri: null,
  uploadProgress: 0,
  errorReason: null,
};

/**
 * Pure FSM reducer — no side effects. All async work is triggered by the
 * Zustand store (store.ts) after inspecting the returned next state.
 */
export function recorderReducer(
  ctx: RecorderContext,
  event: RecorderEvent,
): RecorderContext {
  const { state } = ctx;

  switch (event.type) {
    case 'TAP_RECORD':
      if (state === 'idle') return { ...ctx, state: 'requestingPermission' };
      break;

    case 'PERMISSION_GRANTED':
      if (state === 'requestingPermission') return { ...ctx, state: 'recording' };
      break;

    case 'PERMISSION_DENIED':
      if (state === 'requestingPermission')
        return { ...ctx, state: 'error', errorReason: 'Microphone permission denied' };
      break;

    case 'TAP_STOP':
      if (state === 'recording') return { ...ctx, state: 'stopping' };
      break;

    case 'STOPPED':
      if (state === 'stopping')
        return { ...ctx, state: 'uploading', audioUri: event.audioUri, uploadProgress: 0 };
      break;

    case 'UPLOAD_PROGRESS':
      if (state === 'uploading') return { ...ctx, uploadProgress: event.progress };
      break;

    case 'UPLOAD_DONE':
      if (state === 'uploading')
        return { ...ctx, state: 'processing', uploadProgress: 1, meetingId: event.meetingId };
      break;

    case 'PROCESS_ACCEPTED':
      if (state === 'processing') return ctx;
      break;

    case 'PUSH_RECEIVED':
    case 'POLL_READY':
      if (state === 'processing')
        return { ...ctx, state: 'ready', meetingId: event.meetingId };
      break;

    case 'RESET':
      if (state === 'ready' || state === 'error') return INITIAL_CONTEXT;
      break;

    case 'FAIL':
      return { ...ctx, state: 'error', errorReason: event.reason };
  }

  return ctx;
}

export function isTerminal(state: RecorderState): boolean {
  return state === 'ready' || state === 'error';
}
