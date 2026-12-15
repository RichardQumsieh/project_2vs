/**
 * Pure emoji picker model: the generated Unicode data, sections, search (English + Arabic), skin tones,
 * recents and which emoji this device's system font can draw. No React Native imports, so it is unit tested.
 */
import { isBlockedEmoji } from "../../frontend/lib/emoji-grapheme";
import { EMOJI_DATA, EMOJI_DATA_VERSION } from "./emoji-data.generated";

export { isBlockedEmoji };

export const EMOJI_SECTIONS = ["smileys", "people", "animals", "food", "travel", "activities", "objects", "symbols", "flags"] as const;
export type EmojiSection = (typeof EMOJI_SECTIONS)[number];
export type EmojiTab = "recents" | EmojiSection;
export const EMOJI_TABS: readonly EmojiTab[] = ["recents", ...EMOJI_SECTIONS];

export type EmojiEntry = {
  emoji: string;
  section: EmojiSection;
  /** Unicode emoji version that introduced it, e.g. 15.1. */
  version: number;
  /** "name ; keyword ; keyword" in lower case. */
  en: string;
  ar: string;
  /** The five single skin-tone forms (light → dark), when the emoji has them. */
  tones?: readonly string[];
};

export { EMOJI_DATA_VERSION };

/** 0 = the yellow default, 1–5 = light → dark. */
export type SkinTone = 0 | 1 | 2 | 3 | 4 | 5;
export const SKIN_TONE_SWATCHES = ["✋", "✋🏻", "✋🏼", "✋🏽", "✋🏾", "✋🏿"] as const;

let parsed: { all: EmojiEntry[]; bySection: Record<EmojiSection, EmojiEntry[]>; byEmoji: Map<string, EmojiEntry> } | null = null;

function parse() {
  if (parsed) return parsed;
  const all: EmojiEntry[] = [];
  const bySection = {} as Record<EmojiSection, EmojiEntry[]>;
  const byEmoji = new Map<string, EmojiEntry>();
  for (const section of EMOJI_SECTIONS) {
    const rows: EmojiEntry[] = [];
    for (const line of EMOJI_DATA[section].split("\n")) {
      const [emoji, version, en, ar, tones] = line.split("|");
      // Crude and offensive emoji never reach the picker, search or skin-tone lookups.
      if (!emoji || isBlockedEmoji(emoji)) continue;
      const entry: EmojiEntry = { emoji, section, version: Number(version) || 0, en: en ?? "", ar: ar ?? "", ...(tones ? { tones: tones.split(",") } : {}) };
      rows.push(entry);
      all.push(entry);
      byEmoji.set(emoji, entry);
      for (const toned of entry.tones ?? []) byEmoji.set(toned, entry);
    }
    bySection[section] = rows;
  }
  parsed = { all, bySection, byEmoji };
  return parsed;
}

export function allEmoji(): readonly EmojiEntry[] {
  return parse().all;
}

export function sectionEmoji(section: EmojiSection, maxVersion = Infinity): readonly EmojiEntry[] {
  const rows = parse().bySection[section];
  return maxVersion === Infinity ? rows : rows.filter((entry) => entry.version <= maxVersion);
}

/** The entry for an emoji or any of its skin-tone forms. */
export function findEmoji(emoji: string): EmojiEntry | undefined {
  return parse().byEmoji.get(emoji);
}

export function withTone(entry: Pick<EmojiEntry, "emoji" | "tones">, tone: SkinTone): string {
  return tone > 0 && entry.tones?.length === 5 ? entry.tones[tone - 1]! : entry.emoji;
}

/** Every form offered on long-press: the default plus the five tones. */
export function toneOptions(entry: Pick<EmojiEntry, "emoji" | "tones">): string[] {
  return entry.tones?.length === 5 ? [entry.emoji, ...entry.tones] : [entry.emoji];
}

export function toneOf(emoji: string): SkinTone {
  const entry = findEmoji(emoji);
  const index = entry?.tones?.indexOf(emoji) ?? -1;
  return (index >= 0 ? index + 1 : 0) as SkinTone;
}

/**
 * The newest emoji version the system font can draw, so the picker never shows empty boxes.
 * Android: by API level. iOS: by OS version. Unknown platforms get everything.
 */
export function maxEmojiVersionFor(os: string, version: string | number): number {
  if (os === "android") {
    const api = typeof version === "number" ? version : Number.parseInt(String(version), 10);
    if (!Number.isFinite(api)) return 15;
    if (api >= 36) return 16;
    if (api >= 35) return 15.1;
    if (api >= 34) return 15;
    if (api >= 33) return 14;
    if (api >= 31) return 13.1;
    if (api >= 30) return 13;
    if (api >= 29) return 12;
    if (api >= 28) return 11;
    return 5;
  }
  if (os === "ios") {
    const [major = 0, minor = 0] = String(version).split(".").map((part) => Number.parseInt(part, 10) || 0);
    const at = (m: number, n: number) => major > m || (major === m && minor >= n);
    if (at(18, 4)) return 16;
    if (at(17, 4)) return 15.1;
    if (at(16, 4)) return 15;
    if (at(15, 4)) return 14;
    if (at(14, 5)) return 13.1;
    if (at(14, 2)) return 13;
    if (at(13, 2)) return 12.1;
    return 12;
  }
  return Infinity;
}

/** Lower-cases and folds Arabic letter variants and diacritics so "إبتسامة" finds "ابتسامة". */
export function normalizeSearch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[_\-:’'",.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

let searchIndex: { entry: EmojiEntry; name: string; words: string[] }[] | null = null;

function index() {
  if (searchIndex) return searchIndex;
  searchIndex = parse().all.map((entry) => {
    const en = entry.en.split(" ; ");
    const ar = entry.ar ? entry.ar.split(" ; ") : [];
    const name = normalizeSearch(en[0] ?? "");
    const words = [...en, ...ar].map(normalizeSearch).flatMap((phrase) => [phrase, ...phrase.split(" ")]).filter(Boolean);
    return { entry, name, words: Array.from(new Set(words)) };
  });
  return searchIndex;
}

/**
 * Emoji whose English or Arabic name or keywords start with every word typed. Names that begin with the
 * query rank first, then exact keyword hits, then the rest in Unicode order.
 */
export function searchEmoji(query: string, options: { maxVersion?: number; limit?: number } = {}): EmojiEntry[] {
  const needle = normalizeSearch(query);
  if (!needle) return [];
  const terms = needle.split(" ");
  const maxVersion = options.maxVersion ?? Infinity;
  const scored: { entry: EmojiEntry; score: number; order: number }[] = [];
  index().forEach((item, order) => {
    if (item.entry.version > maxVersion) return;
    if (!terms.every((term) => item.words.some((word) => word.startsWith(term)))) return;
    const score = item.name === needle ? 0 : item.name.startsWith(needle) || (" " + item.name + " ").includes(" " + needle + " ") ? 1 : item.words.includes(needle) ? 2 : 3;
    scored.push({ entry: item.entry, score, order });
  });
  scored.sort((a, b) => a.score - b.score || a.order - b.order);
  return scored.slice(0, options.limit ?? 200).map((item) => item.entry);
}

export const MAX_RECENTS = 32;

/** Most recent first, no duplicates (a new skin tone replaces the old form of the same emoji). */
export function pushRecent(recents: readonly string[], emoji: string, max = MAX_RECENTS): string[] {
  if (isBlockedEmoji(emoji)) return recents.filter((value) => !isBlockedEmoji(value)).slice(0, max);
  const entry = findEmoji(emoji);
  const same = (value: string) => value === emoji || (entry !== undefined && findEmoji(value) === entry);
  return [emoji, ...recents.filter((value) => !same(value))].slice(0, max);
}

export type EmojiPrefs = { recents: string[]; tone: SkinTone };
export const DEFAULT_EMOJI_PREFS: EmojiPrefs = { recents: [], tone: 0 };

export function parseEmojiPrefs(raw: string | null | undefined): EmojiPrefs {
  if (!raw) return { ...DEFAULT_EMOJI_PREFS };
  try {
    const value = JSON.parse(raw) as { recents?: unknown; tone?: unknown };
    const recents = Array.isArray(value.recents)
      ? value.recents.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 32 && !isBlockedEmoji(item)).slice(0, MAX_RECENTS)
      : [];
    const tone = typeof value.tone === "number" && Number.isInteger(value.tone) && value.tone >= 0 && value.tone <= 5 ? (value.tone as SkinTone) : 0;
    return { recents, tone };
  } catch {
    return { ...DEFAULT_EMOJI_PREFS };
  }
}

export type EmojiGridRow =
  | { kind: "header"; key: string; tab: EmojiTab }
  | { kind: "emoji"; key: string; tab: EmojiTab; cells: readonly { emoji: string; entry?: EmojiEntry }[] };

/** Splits sections into fixed-height header and emoji rows for a virtualized list. */
export function buildGridRows(
  sections: readonly { tab: EmojiTab; cells: readonly { emoji: string; entry?: EmojiEntry }[] }[],
  columns: number,
): EmojiGridRow[] {
  const rows: EmojiGridRow[] = [];
  const width = Math.max(1, Math.floor(columns));
  for (const section of sections) {
    if (!section.cells.length) continue;
    rows.push({ kind: "header", key: "h:" + section.tab, tab: section.tab });
    for (let start = 0; start < section.cells.length; start += width) {
      rows.push({ kind: "emoji", key: section.tab + ":" + start, tab: section.tab, cells: section.cells.slice(start, start + width) });
    }
  }
  return rows;
}

/** Offsets for FlatList.getItemLayout when header and emoji rows have different fixed heights. */
export function rowOffsets(rows: readonly EmojiGridRow[], headerHeight: number, rowHeight: number): number[] {
  const offsets: number[] = [];
  let y = 0;
  for (const row of rows) {
    offsets.push(y);
    y += row.kind === "header" ? headerHeight : rowHeight;
  }
  offsets.push(y);
  return offsets;
}
