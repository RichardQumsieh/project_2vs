/** Style-inspired generation hints from a title. Never copies lyrics or claims the original artist. */

import type { MusicGenre } from "../music-model";

export type InspiredDraftHint = {
  idea: string;
  genre: MusicGenre;
  mood: string;
  era: string;
  instrumental: boolean;
  bpm: string;
};

const GENRE_HINTS: Array<{ pattern: RegExp; genre: MusicGenre; mood: string; bpm: string; instrumental: boolean }> = [
  { pattern: /\b(score|soundtrack|cinematic|orchestra|epic|film)\b/i, genre: "cinematic", mood: "Epic", bpm: "78", instrumental: true },
  { pattern: /\b(piano|nocturne|sonata|classical|violin|choir)\b/i, genre: "classical", mood: "Intimate", bpm: "72", instrumental: true },
  { pattern: /\b(acoustic|folk|guitar|ballad)\b/i, genre: "acoustic", mood: "Intimate", bpm: "84", instrumental: false },
  { pattern: /\b(lo-?fi|r&b|rnb|soul|night|chill)\b/i, genre: "modern", mood: "Melancholy", bpm: "86", instrumental: false },
  { pattern: /\b(synth|electro|wave|dance|club)\b/i, genre: "synth", mood: "Uplifting", bpm: "112", instrumental: true },
  { pattern: /\b(sleep|ambient|calm|rain)\b/i, genre: "cinematic", mood: "Dreamy", bpm: "64", instrumental: true },
];

export function inferInspiredDraft(title: string, channel = ""): InspiredDraftHint {
  const text = `${title} ${channel}`.trim();
  const hit = GENRE_HINTS.find((row) => row.pattern.test(text));
  const genre = hit?.genre ?? "cinematic";
  const mood = hit?.mood ?? "Dreamy";
  const bpm = hit?.bpm ?? "80";
  const instrumental = hit?.instrumental ?? true;
  const idea = [
    `Compose a brand-new original piece inspired only by the mood of this reference: ${title.trim() || "a cinematic cue"}.`,
    `Genre feel: ${genre}. Mood: ${mood}. Around ${bpm} BPM.`,
    "Do not copy melody, lyrics, or arrangement. Do not claim to be the original artist. Style-inspired only.",
  ].join(" ");
  return { idea, genre, mood, era: "Modern polished", instrumental, bpm };
}
