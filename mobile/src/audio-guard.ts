/** Shared audio safety helpers for the studio engine and hum recorder. */

export const MAX_AUDIO_VOICES = 22;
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
