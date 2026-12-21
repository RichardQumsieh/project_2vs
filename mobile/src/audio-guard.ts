/** Shared audio safety helpers for the studio engine and hum recorder. */

export const MAX_AUDIO_VOICES = 22;
export const MAX_AUDIO_SOURCES = 24;
export const MIN_HUM_MS = 250;
export const MIN_HUM_SAMPLES = 800;

export function clampAudioTime(currentTime: number, scheduled: number): number {
  const now = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
  const next = Number.isFinite(scheduled) ? scheduled : now;
  return Math.max(now + 0.005, next);
}

export function finiteAudioValue(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

export function stealVoices<T>(voices: T[], max = MAX_AUDIO_VOICES): { kept: T[]; stolen: T[] } {
  if (voices.length <= max) return { kept: voices.slice(), stolen: [] };
  const overflow = voices.length - max;
  return { kept: voices.slice(overflow), stolen: voices.slice(0, overflow) };
}

export function shouldAcceptHumTake(input: { durationMs: number; sampleCount: number; peakRms?: number }): boolean {
  if (!Number.isFinite(input.durationMs) || input.durationMs < MIN_HUM_MS) return false;
  if (!Number.isFinite(input.sampleCount) || input.sampleCount < MIN_HUM_SAMPLES) return false;
  if (typeof input.peakRms === "number" && input.peakRms < 0.008) return false;
  return true;
}

export function canBeginHum(input: { busy: boolean; recording: boolean }): boolean {
  return !input.busy && !input.recording;
}

export function recoverAudioState(state: string | null | undefined): "resume" | "rebuild" | "ok" {
  if (!state || state === "closed") return "rebuild";
  if (state === "suspended" || state === "interrupted") return "resume";
  return "ok";
}

export function createSerialQueue() {
  let chain = Promise.resolve();
  return function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = chain.then(task, task);
    chain = run.then(() => undefined, () => undefined);
    return run;
  };
}

export function stealUntilCapped<T extends { sources: number }>(
  voices: T[],
  maxVoices = MAX_AUDIO_VOICES,
  maxSources = MAX_AUDIO_SOURCES,
): { kept: T[]; stolen: T[] } {
  const kept = voices.slice();
  const stolen: T[] = [];
  const sourceCount = () => kept.reduce((sum, voice) => sum + Math.max(0, voice.sources), 0);
  while (kept.length > maxVoices || sourceCount() > maxSources) {
    const next = kept.shift();
    if (!next) break;
    stolen.push(next);
  }
  return { kept, stolen };
}
