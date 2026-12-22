/** Optional lyric writer for the studio create wizard. */

import type { CompanionModelFn } from "./companion-service.js";

export async function writeStudioLyrics(input: {
  idea: string;
  genre?: string | null;
  vocalStyle?: string | null;
  lang: "en" | "ar";
}, model: CompanionModelFn | null): Promise<{ lyrics: string; source: "model" | "local" }> {
  const idea = input.idea.trim().slice(0, 400) || "a late-night original song";
  const genre = (input.genre ?? "").trim() || "contemporary";
  const vocal = (input.vocalStyle ?? "").trim() || "lead vocal";
  if (model) {
    try {
      const text = await model({
        purpose: "studio-lyrics",
        system: input.lang === "ar"
          ? "اكتب كلمات أغنية أصلية فقط. استخدم علامات [Verse] و[Chorus] و[Bridge]. لا تنسخ أغاني محمية."
          : "Write original song lyrics only. Use [Verse], [Chorus], and [Bridge] markers. Do not copy copyrighted songs.",
        user: `Idea: ${idea}\nGenre: ${genre}\nVocal: ${vocal}`,
        maxTokens: 700,
      });
      const lyrics = text.trim();
      if (lyrics.length > 20) return { lyrics: lyrics.slice(0, 4000), source: "model" };
    } catch {
      /* local fallback */
    }
  }
  const lyrics = input.lang === "ar"
    ? `[Verse]\n${idea}\nفي ضوء هادئ نمشي بلا استعجال\n[Chorus]\nنرفع الصوت ونترك المسافة تغني\n[Bridge]\nنعود للنغمة الأولى ونبدأ من جديد`
    : `[Verse]\n${idea}\nWe keep the room quiet and let the melody speak\n[Chorus]\nHold the line, lift the hook, leave space in the mix\n[Bridge]\nReturn to the first phrase and open the last chorus`;
  return { lyrics, source: "local" };
}
