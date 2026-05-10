import { create } from 'zustand';
import type { RecorderContext, RecorderEvent } from '../../types';
import { INITIAL_CONTEXT, recorderReducer } from './machine';

interface RecorderStore extends RecorderContext {
  dispatch: (event: RecorderEvent) => void;
}

export const useRecorderStore = create<RecorderStore>()((set) => ({
  ...INITIAL_CONTEXT,
  dispatch: (event: RecorderEvent) => {
    set((prev) => {
      const next = recorderReducer(prev, event);
      // TODO Phase 2: persist to MMKV on every transition
      // TODO Phase 2: trigger side effects (startFGS, expo-audio, UploadManager)
      return next;
    });
  },
}));
