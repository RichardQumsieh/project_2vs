/**
 * Picks the most natural on-device voice for a reply. Pure, so it is unit
 * tested without the native speech module.
 */

export type VoiceInfo = { identifier: string; name: string; quality: string; language: string };

/** The current Sophia avatar is male; set to "feminine" when the female avatar ships. */
export type VoicePersona = "masculine" | "feminine" | "any";

/**
 * Best-effort gender hints. Neither iOS nor Android report voice gender, so
 * these are the well-known names/ids; unknown voices are still eligible.
 */
const MASCULINE = [
  /\b(aaron|arthur|daniel|fred|gordon|oliver|rishi|tom|evan|nathan|reed|alex|lee|majed|maged|tarik|thomas|jacques|jorge|diego|luca)\b/i,
  /-x-(iom|iol|tpd|rjs|gbd|gbg|ard|arz|aud)-/i,
  /#male/i,
  /\bmale\b/i,
];
const FEMININE = [
  /\b(samantha|ava|allison|karen|moira|tessa|serena|zoe|nicky|susan|victoria|kate|laila|mariam|amira|fiona|veena|joelle)\b/i,
  /-x-(sfg|tpc|tpf|iog|iob|gba|gbb|gbc|arc|aub)-/i,
  /#female/i,
  /\bfemale\b/i,
];

/** Reply language: Arabic script → Arabic, otherwise the device's English variant or US English. */
export function speechLanguage(text: string, deviceLocale = "en-US"): string {
  const letters = text.replace(/[^\p{L}]/gu, "");
  const arabic = (text.match(/[\u0600-\u06FF\u0750-\u077F]/g) ?? []).length;
  if (letters.length > 0 && arabic / letters.length > 0.3) return deviceLocale.toLowerCase().startsWith("ar") ? deviceLocale : "ar-SA";
  return deviceLocale.toLowerCase().startsWith("en") ? deviceLocale : "en-US";
}

function genderScore(voice: VoiceInfo, persona: VoicePersona) {
  if (persona === "any") return 0;
  const haystack = `${voice.name} ${voice.identifier}`;
  const masculine = MASCULINE.some((pattern) => pattern.test(haystack));
  const feminine = FEMININE.some((pattern) => pattern.test(haystack));
  const wanted = persona === "masculine" ? masculine : feminine;
  const unwanted = persona === "masculine" ? feminine : masculine;
  return wanted ? 30 : unwanted ? -30 : 0;
}

/** Scores a voice: language fit first, then quality, offline availability and persona. */
export function scoreVoice(voice: VoiceInfo, language: string, persona: VoicePersona = "any"): number {
  const lang = voice.language.replace("_", "-").toLowerCase();
  const want = language.replace("_", "-").toLowerCase();
  const base = want.split("-")[0];
  if (!lang.startsWith(base)) return -Infinity;
  let score = lang === want ? 40 : 20;
  if (/enhanced|premium/i.test(voice.quality) || /premium|enhanced|neural/i.test(`${voice.name} ${voice.identifier}`)) score += 35;
  if (/compact|eloquence|novelty|bells|bubbles|whisper|zarvox|trinoids|albert|bahh|boing|cellos|organ|hysterical|jester|superstar|wobble/i.test(`${voice.name} ${voice.identifier}`)) score -= 80;
  // Android: on-device voices start instantly; network voices stall on bad signal.
  if (/-local$/i.test(voice.identifier)) score += 12;
  if (/-network$/i.test(voice.identifier)) score -= 6;
  score += genderScore(voice, persona);
  return score;
}

export function pickVoice(voices: readonly VoiceInfo[], language: string, persona: VoicePersona = "any"): VoiceInfo | null {
  let best: VoiceInfo | null = null;
  let bestScore = -Infinity;
  for (const voice of voices) {
    const score = scoreVoice(voice, language, persona);
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return Number.isFinite(bestScore) ? best : null;
}

/** Text the speech engine should say: no markdown symbols, emoji or URLs read out loud. */
export function speakableText(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, "link")
    .replace(/[*_`#>~]+/g, "")
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}
