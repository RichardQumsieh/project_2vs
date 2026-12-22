/** Assemble a commercial ElevenLabs prompt from the create-song wizard. */

import type { MusicGenre } from "./music-model";

export type CreateSongDraft = {
  idea: string;
  genre: MusicGenre;
  mood: string;
  era: string;
  instrumental: boolean;
  vocalStyle: string;
  lyrics: string;
  durationMs: 15000 | 30000 | 60000 | 120000;
  bpm: string;
  key: string;
};

export const IDEA_CHIPS = [
  "Late-night drive through a quiet city",
  "Wide cinematic opening with slow brass",
  "Warm acoustic confession in a small room",
  "Dark R&B groove with space for a lead vocal",
  "Hopeful sunrise piano and strings",
] as const;

export const MOOD_CHIPS = ["Intimate", "Epic", "Melancholy", "Uplifting", "Tense", "Dreamy"] as const;
export const ERA_CHIPS = ["Timeless", "1970s analog", "1990s radio", "Modern polished", "Futurist"] as const;

export function assembleCreatePrompt(draft: CreateSongDraft): string {
  const parts = [
    draft.idea.trim(),
    draft.genre ? `Genre: ${draft.genre}` : "",
    draft.mood.trim() ? `Mood: ${draft.mood.trim()}` : "",
    draft.era.trim() ? `Era: ${draft.era.trim()}` : "",
    draft.instrumental ? "Instrumental arrangement, no lead vocal." : `Vocal direction: ${draft.vocalStyle.trim() || "expressive lead vocal"}.`,
    draft.bpm.trim() ? `${draft.bpm.trim()} BPM` : "",
    draft.key.trim() ? `Key: ${draft.key.trim()}` : "",
    draft.lyrics.trim() ? `Lyrics:\n${draft.lyrics.trim()}` : "",
    "Commercial studio production, wide stereo mix, controlled low end, polished master.",
  ].filter(Boolean);
  return parts.join(". ").replace(/\.\s*\./g, ".").slice(0, 2000);
}

export function shouldUseWizardCompositionPlan(draft: Pick<CreateSongDraft, "lyrics" | "idea">): boolean {
  return Boolean(draft.lyrics.trim()) || /\[(verse|chorus|bridge|intro|outro)\]/i.test(draft.idea);
}
