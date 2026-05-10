import type { RecorderContext, RecorderEvent } from '../../types';
import { useRecorderStore } from './store';

export interface UseRecorderReturn extends RecorderContext {
  dispatch: (event: RecorderEvent) => void;
  canRecord: boolean;
  canStop: boolean;
}

export function useRecorder(): UseRecorderReturn {
  const store = useRecorderStore();
  return {
    ...store,
    canRecord: store.state === 'idle',
    canStop: store.state === 'recording',
  };
}
