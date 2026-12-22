/** Style-inspired create-song hints. Never copies lyrics or claims the original artist. */

export type InspiredDraft = {
  idea: string;
  genre: "classical" | "cinematic" | "modern" | "acoustic" | "synth";
  mood: string;
  era: string;
  instrumental: boolean;
  bpm: string;
  source: "local" | "model";
};

const HINTS: Array<{ pattern: RegExp; genre: InspiredDraft["genre"]; mood: string; bpm: string; instrumental: boolean }> = [
  { pattern: /\b(score|soundtrack|cinematic|orchestra|epic|film)\b/i, genre: "cinematic", mood: "Epic", bpm: "78", instrumental: true },
  { pattern: /\b(piano|nocturne|sonata|classical|violin|choir)\b/i, genre: "classical", mood: "Intimate", bpm: "72", instrumental: true },
  { pattern: /\b(acoustic|folk|guitar|ballad)\b/i, genre: "acoustic", mood: "Intimate", bpm: "84", instrumental: false },
  { pattern: /\b(lo-?fi|r&b|rnb|soul|night|chill)\b/i, genre: "modern", mood: "Melancholy", bpm: "86", instrumental: false },
  { pattern: /\b(synth|electro|wave|dance|club)\b/i, genre: "synth", mood: "Uplifting", bpm: "112", instrumental: true },
];

export function inferInspiredDraft(title: string, channel = ""): InspiredDraft {
  const text = `${title} ${channel}`.trim();
  const hit = HINTS.find((row) => row.pattern.test(text));
  const genre = hit?.genre ?? "cinematic";
  const mood = hit?.mood ?? "Dreamy";
  const bpm = hit?.bpm ?? "80";
  const instrumental = hit?.instrumental ?? true;
  return {
    idea: `Compose a brand-new original piece inspired only by the mood of this reference: ${title.trim() || "a cinematic cue"}. Genre feel: ${genre}. Mood: ${mood}. Around ${bpm} BPM. Do not copy melody, lyrics, or arrangement. Do not claim to be the original artist. Style-inspired only.`,
    genre,
    mood,
    era: "Modern polished",
    instrumental,
    bpm,
    source: "local",
  };
}

export async function inspireFromReference(
  input: { title: string; channel?: string; lang?: "en" | "ar" },
  model?: ((prompt: string) => Promise<string>) | null,
): Promise<InspiredDraft> {
  const local = inferInspiredDraft(input.title, input.channel ?? "");
  if (!model) return local;
  try {
    const text = await model([
      "Return ONLY compact JSON with keys idea, genre, mood, era, instrumental, bpm.",
      "genre is classical, cinematic, modern, acoustic, or synth.",
      "Write a style-inspired original song description. Never copy lyrics. Never claim to be the original artist.",
      `Title: ${input.title}`,
      `Channel: ${input.channel ?? ""}`,
    ].join("\n"));
    const parsed = JSON.parse(text.replace(/^```json\s*|\s*```$/g, "")) as Partial<InspiredDraft>;
    const genre = parsed.genre && ["classical", "cinematic", "modern", "acoustic", "synth"].includes(parsed.genre) ? parsed.genre : local.genre;
    return {
      idea: typeof parsed.idea === "string" && parsed.idea.trim() ? parsed.idea.trim().slice(0, 800) : local.idea,
      genre,
      mood: typeof parsed.mood === "string" && parsed.mood.trim() ? parsed.mood.trim().slice(0, 40) : local.mood,
      era: typeof parsed.era === "string" && parsed.era.trim() ? parsed.era.trim().slice(0, 40) : local.era,
      instrumental: typeof parsed.instrumental === "boolean" ? parsed.instrumental : local.instrumental,
      bpm: typeof parsed.bpm === "string" && parsed.bpm.trim() ? parsed.bpm.trim().slice(0, 8) : local.bpm,
      source: "model",
    };
  } catch {
    return local;
  }
}
