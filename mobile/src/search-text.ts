/**
 * Case-, Latin-diacritic- and Arabic-diacritic-insensitive search helpers.
 * Pure TypeScript (no React Native imports) so it can be unit-tested directly.
 */

const ARABIC_DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const LATIN_COMBINING = /[\u0300-\u036f]/g;

/** Normalizes a single character (or string) for diacritic/Arabic-variant-insensitive matching. */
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

function normalizeCharForMap(ch: string): string {
  return ch
    .normalize("NFKD")
    .replace(LATIN_COMBINING, "")
    .replace(ARABIC_DIACRITICS, "")
    .replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627")
    .replace(/\u0629/g, "\u0647")
    .replace(/\u0649/g, "\u064A")
    .replace(/\u0624/g, "\u0648")
    .replace(/\u0626/g, "\u064A")
    .toLocaleLowerCase();
}

export function tokenizeSearchQuery(query: string): string[] {
  const norm = normalizeSearchText(query);
  return norm ? norm.split(" ").filter(Boolean) : [];
}

export function matchesSearchQuery(text: string, query: string): boolean {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return false;
  const hay = normalizeSearchText(text);
  return tokens.every((token) => hay.includes(token));
}

export function matchesSearchTokens(normalizedHaystack: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return false;
  return tokens.every((token) => normalizedHaystack.includes(token));
}

export type HighlightRange = { start: number; end: number };

/**
 * Finds exact character ranges in the ORIGINAL text that match any token in `query`,
 * accurately preserving Arabic tashkeel / alef variants / Latin accents.
 */
export function findHighlightRanges(text: string, query: string): HighlightRange[] {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0 || !text) return [];

  // Build normalized string alongside a map from each normalized index -> original [start, end)
  let norm = "";
  const origStart: number[] = [];
  const origEnd: number[] = [];
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const len = cp > 0xffff ? 2 : 1;
    const ch = text.slice(i, i + len);
    const mapped = normalizeCharForMap(ch);
    if (mapped.length === 0) {
      // Diacritic / tatweel attaches to the previous normalized character so highlights include it.
      if (origEnd.length > 0) origEnd[origEnd.length - 1] = i + len;
    } else {
      for (let j = 0; j < mapped.length; j += 1) {
        norm += mapped[j];
        origStart.push(i);
        origEnd.push(i + len);
      }
    }
    i += len;
  }

  const raw: HighlightRange[] = [];
  for (const token of tokens) {
    let from = 0;
    while (from < norm.length) {
      const idx = norm.indexOf(token, from);
      if (idx < 0) break;
      const start = origStart[idx]!;
      const end = origEnd[idx + token.length - 1]!;
      raw.push({ start, end });
      from = idx + Math.max(1, token.length);
    }
  }
  if (raw.length === 0) return [];
  raw.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: HighlightRange[] = [raw[0]!];
  for (let i = 1; i < raw.length; i += 1) {
    const cur = raw[i]!;
    const last = merged[merged.length - 1]!;
    if (cur.start <= last.end) {
      last.end = Math.max(last.end, cur.end);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

/** Builds a centered excerpt around the first matching token. */
export function buildSearchSnippet(text: string, query: string, maxLen = 140): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const ranges = findHighlightRanges(clean, query);
  const at = ranges[0]?.start ?? -1;
  if (at < 0) return clean.slice(0, maxLen).trimEnd() + "…";
  const start = Math.max(0, at - Math.floor(maxLen * 0.35));
  const end = Math.min(clean.length, start + maxLen);
  return (start > 0 ? "…" : "") + clean.slice(start, end).trim() + (end < clean.length ? "…" : "");
}
