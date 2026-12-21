/** Commercial studio presets. Public-domain melody matching stays off this list. */

import type { MusicGenre } from "./music-model";

export type StudioPreset = {
  id: string;
  labelKey:
    | "ambient.preset.cinematic"
    | "ambient.preset.rnb"
    | "ambient.preset.orchestral"
    | "ambient.preset.worship"
    | "ambient.preset.lofi"
    | "ambient.preset.ballad"
    | "ambient.preset.sleep"
    | "ambient.preset.synthwave";
  prompt: string;
  genre: MusicGenre;
  instrumental?: boolean;
};

export const STUDIO_PRESETS: StudioPreset[] = [
  { id: "cinematic", labelKey: "ambient.preset.cinematic", prompt: "Cinematic film score, wide orchestral strings, slow brass swells, 72 BPM, D minor, theatrical dynamics", genre: "cinematic", instrumental: true },
  { id: "rnb", labelKey: "ambient.preset.rnb", prompt: "Dark R&B neo-soul, warm Rhodes, muted drums, 86 BPM, space for a lead vocal", genre: "modern" },
  { id: "orchestral", labelKey: "ambient.preset.orchestral", prompt: "Orchestral ensemble, concert strings, French horn pads, natural hall, 68 BPM", genre: "classical", instrumental: true },
  { id: "worship", labelKey: "ambient.preset.worship", prompt: "Modern worship and choir, SATB stacks, piano and pads, 74 BPM, hopeful lift", genre: "classical" },
  { id: "lofi", labelKey: "ambient.preset.lofi", prompt: "Analog lo-fi tape, dusty drums, warm saturation, 78 BPM, late-night Rhodes", genre: "modern", instrumental: true },
  { id: "ballad", labelKey: "ambient.preset.ballad", prompt: "Acoustic ballad, fingerpicked guitar, intimate room, 70 BPM, close vocal", genre: "acoustic" },
  { id: "sleep", labelKey: "ambient.preset.sleep", prompt: "Deep sleep soundscape, evolving pads, no percussion, 56 BPM, soft low-pass", genre: "synth", instrumental: true },
  { id: "synthwave", labelKey: "ambient.preset.synthwave", prompt: "Synthwave electronic, analog leads, gated drums, 108 BPM, neon night drive", genre: "synth", instrumental: true },
];

export const VOCAL_STYLES = [
  { id: "soulful-male", labelKey: "ambient.vocal.soulfulMale" as const, value: "Soulful Male" },
  { id: "warm-female", labelKey: "ambient.vocal.warmFemale" as const, value: "Warm Female" },
  { id: "gospel-choir", labelKey: "ambient.vocal.gospelChoir" as const, value: "Gospel / SATB Choir" },
  { id: "ethereal", labelKey: "ambient.vocal.ethereal" as const, value: "Ethereal Harmonies" },
  { id: "duet", labelKey: "ambient.vocal.duet" as const, value: "Duet" },
] as const;

export const DURATION_OPTIONS = [
  { ms: 15000 as const, labelKey: "ambient.duration.draft" as const },
  { ms: 30000 as const, labelKey: "ambient.duration.standard" as const },
  { ms: 60000 as const, labelKey: "ambient.duration.full" as const },
  { ms: 120000 as const, labelKey: "ambient.duration.extended" as const },
];

const TOY_COPY = /\b(twinkle|nursery|lullaby|little star|kids?|toy|abc song|baa baa)\b/i;

export function visibleStudioCopyIsProfessional(text: string): boolean {
  return !TOY_COPY.test(text);
}
