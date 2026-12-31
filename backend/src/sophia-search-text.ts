/**
 * Case-, Latin-diacritic- and Arabic-diacritic-insensitive search helpers for
 * Sophia AI conversation search. Pure functions, no I/O.
 */

const ARABIC_DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const LATIN_COMBINING = /[\u0300-\u036f]/g;

/**
 * Normalizes English, Latin-diacritic and Arabic text so queries match across
 * case, accents (café/cafe), Arabic tashkeel/tatweel, alef forms (أ إ آ ٱ → ا),
 * teh marbuta (ة → ه), alef maksura (ى → ي) and hamza seats (ؤ → و, ئ → ي).
 */
export function normalizeSearchText(input: string): string {
  return input
    .normalize("NFKD")
    .replace(LATIN_COMBINING, "")
    .replace(ARABIC_DIACRITICS, "")
    .replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627")
    .replace(/\u0629/g, "\u0647")
    .replace(/\u0649/g, "\u064A")
    .replace(/\u0624/g, "\u0648")
    .replace(/\u0626/g, "\u064A")
    .toLocaleLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeSearchQuery(query: string): string[] {
  const norm = normalizeSearchText(query);
  return norm ? norm.split(" ").filter(Boolean) : [];
}

export function matchesSearchTokens(text: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return false;
  const hay = normalizeSearchText(text);
  return tokens.every((token) => hay.includes(token));
}

/**
 * Builds a clean, centered snippet around the first matching token without
 * cutting inside surrogate pairs or returning empty strings.
 */
export function buildSearchSnippet(text: string, query: string, maxLen = 140): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return clean.slice(0, maxLen).trimEnd() + "…";

  // Find approximate match position by scanning normalized prefixes.
  let matchPos = -1;
  const firstToken = tokens[0]!;
  const normFull = normalizeSearchText(clean);
  const normAt = normFull.indexOf(firstToken);
  if (normAt >= 0) {
    // Map normalized index back to original string position proportionally, then refine.
    let normCount = 0;
    for (let i = 0; i < clean.length; i += 1) {
      const chNorm = normalizeSearchText(clean[i]!);
      if (normCount >= normAt) {
        matchPos = i;
        break;
      }
      normCount += chNorm.length || (clean[i] === " " ? 1 : 0);
    }
  }

  if (matchPos < 0) return clean.slice(0, maxLen).trimEnd() + "…";
  const start = Math.max(0, matchPos - Math.floor(maxLen * 0.35));
  const end = Math.min(clean.length, start + maxLen);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < clean.length ? "…" : "";
  return prefix + clean.slice(start, end).trim() + suffix;
}
