/**
 * Microphone levels for the hands-free waveform.
 *
 * Kept outside React state on purpose: the recorder reports a level about every 75 ms,
 * and holding it in the studio screen's state re-rendered the whole room (3D overlays,
 * glass buttons, chat panel) on every sample. Only the waveform subscribes here.
 */
export type VoiceLevelsListener = (levels: readonly number[]) => void;

export function createVoiceLevelsStore(size: number, idle = 0.08) {
  const blank = () => Array.from({ length: size }, () => idle);
  let levels: readonly number[] = blank();
  const listeners = new Set<VoiceLevelsListener>();
  const emit = () => {
    for (const listener of listeners) listener(levels);
  };
  return {
    get: () => levels,
    push(level: number) {
      levels = [...levels.slice(1), Math.max(idle, level)];
      emit();
    },
    reset() {
      levels = blank();
      emit();
    },
    subscribe(listener: VoiceLevelsListener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    listenerCount: () => listeners.size,
  };
}

export type VoiceLevelsStore = ReturnType<typeof createVoiceLevelsStore>;
