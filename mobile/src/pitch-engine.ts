/** Antares-style pitch parameters and AI auto defaults. */

import { inferMusicIntent, pitchAutoForMood, type MusicMood, type PitchAutoParams } from "./music-intent";

export type VocalKnobs = PitchAutoParams & {
  vocalLevel: number;
  aiAuto: boolean;
};

export const DEFAULT_VOCAL_KNOBS: VocalKnobs = {
  vocalLevel: 0.86,
  retuneMs: 36,
  flexTune: 0.45,
  formant: 0.5,
  harmonySpread: 0.55,
  vibrato: 0.26,
  space: 0.36,
  vowel: "ooh",
  keyLock: true,
  aiAuto: true,
};

export function clampVocalKnobs(input: Partial<VocalKnobs> | null | undefined): VocalKnobs {
  const row = input ?? {};
  const num = (value: unknown, fallback: number, min: number, max: number) => {
    const n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  return {
    vocalLevel: num(row.vocalLevel, DEFAULT_VOCAL_KNOBS.vocalLevel, 0, 1),
    retuneMs: num(row.retuneMs, DEFAULT_VOCAL_KNOBS.retuneMs, 0, 120),
    flexTune: num(row.flexTune, DEFAULT_VOCAL_KNOBS.flexTune, 0, 1),
    formant: num(row.formant, DEFAULT_VOCAL_KNOBS.formant, 0, 1),
    harmonySpread: num(row.harmonySpread, DEFAULT_VOCAL_KNOBS.harmonySpread, 0, 1),
    vibrato: num(row.vibrato, DEFAULT_VOCAL_KNOBS.vibrato, 0, 1),
    space: num(row.space, DEFAULT_VOCAL_KNOBS.space, 0, 1),
    vowel: row.vowel === "aah" || row.vowel === "mmh" || row.vowel === "ooh" ? row.vowel : row.formant !== undefined && num(row.formant, 0.5, 0, 1) > 0.66 ? "aah" : row.formant !== undefined && num(row.formant, 0.5, 0, 1) < 0.34 ? "mmh" : "ooh",
    keyLock: row.keyLock !== false,
    aiAuto: row.aiAuto !== false,
  };
}

export function vocalKnobsForPrompt(prompt: string, current?: Partial<VocalKnobs> | null): VocalKnobs {
  const base = clampVocalKnobs(current);
  if (!base.aiAuto) return base;
  const mood: MusicMood = inferMusicIntent(prompt).mood;
  return clampVocalKnobs({ ...base, ...pitchAutoForMood(mood), aiAuto: true, vocalLevel: base.vocalLevel });
}

export function retuneGlideSeconds(retuneMs: number, flexTune: number): number {
  const speed = Math.max(0, Math.min(120, retuneMs)) / 1000;
  return speed * (0.35 + Math.max(0, Math.min(1, flexTune)) * 0.9);
}
