/**
 * Ported from frontend/lib/emoji-grapheme.ts (keep the two in sync).
 * Is a string exactly one emoji (one user-perceived character)? Pure and dependency-free so it runs the
 * same on web, Hermes and Node. It accepts any well-formed emoji sequence, including ones newer than
 * this list knows about: pictographs with an optional VS16 and skin tone, keycaps, flags (two regional
 * indicators or a tag sequence) and ZWJ sequences of those.
 */

const ZWJ = 0x200d;
const VS16 = 0xfe0f;
const KEYCAP = 0x20e3;

function isRegionalIndicator(cp: number) {
  return cp >= 0x1f1e6 && cp <= 0x1f1ff;
}

function isSkinTone(cp: number) {
  return cp >= 0x1f3fb && cp <= 0x1f3ff;
}

function isTag(cp: number) {
  return cp >= 0xe0020 && cp <= 0xe007e;
}

function isKeycapBase(cp: number) {
  return (cp >= 0x30 && cp <= 0x39) || cp === 0x23 || cp === 0x2a;
}

/** Code points that can start an emoji (a superset of Extended_Pictographic in the BMP plus the emoji planes). */
export function isPictographic(cp: number) {
  if (cp >= 0x1f000 && cp <= 0x1faff) return !isRegionalIndicator(cp) && !isSkinTone(cp);
  if (cp === 0xa9 || cp === 0xae || cp === 0x203c || cp === 0x2049 || cp === 0x2122 || cp === 0x2139) return true;
  if (cp >= 0x2194 && cp <= 0x21aa) return true;
  if (cp >= 0x231a && cp <= 0x23ff) return true;
  if (cp === 0x24c2) return true;
  if (cp >= 0x25aa && cp <= 0x27bf) return true;
  if (cp === 0x2934 || cp === 0x2935) return true;
  if (cp >= 0x2b05 && cp <= 0x2b55) return true;
  return cp === 0x3030 || cp === 0x303d || cp === 0x3297 || cp === 0x3299;
}

/** Longest emoji we accept, in UTF-16 units (the longest standard sequences are about 15). */
export const maxEmojiLength = 32;

export function isSingleEmoji(value: string): boolean {
  if (!value || value.length > maxEmojiLength) return false;
  const cps = Array.from(value, (char) => char.codePointAt(0) ?? 0);
  let index = 0;
  const at = (offset = 0) => cps[index + offset];

  // A flag made of two regional indicators stands alone.
  if (isRegionalIndicator(cps[0]!)) return cps.length === 2 && isRegionalIndicator(cps[1]!);
  // A keycap: digit, # or *, optional VS16, then U+20E3.
  if (isKeycapBase(cps[0]!)) {
    return (cps.length === 2 && cps[1] === KEYCAP) || (cps.length === 3 && cps[1] === VS16 && cps[2] === KEYCAP);
  }

  let elements = 0;
  while (index < cps.length) {
    const cp = at()!;
    if (!isPictographic(cp)) return false;
    index += 1;
    elements += 1;
    if (at() === VS16) index += 1;
    if (at() !== undefined && isSkinTone(at()!)) index += 1;
    if (at() !== undefined && isTag(at()!)) {
      // Subdivision flags: black flag + tag letters + cancel tag.
      while (at() !== undefined && isTag(at()!)) index += 1;
      if (at() !== 0xe007f) return false;
      index += 1;
    }
    if (index === cps.length) break;
    if (at() !== ZWJ || elements >= 8) return false;
    index += 1;
    if (index === cps.length) return false;
  }
  return elements > 0;
}

/**
 * Crude or offensive emoji kept out of the picker, search and reactions (chat and Glows): pile of
 * poo, the middle finger, cursing, vomiting and the common sexual innuendo ones. Skin-tone and
 * presentation variants are matched too.
 */
export const BLOCKED_EMOJI: readonly string[] = ["💩", "🖕", "🍆", "🍑", "🤬", "🤮", "🔞", "💦", "👅", "🫦"];
const BLOCKED_SET = new Set(BLOCKED_EMOJI);

export function isBlockedEmoji(value: string): boolean {
  const base = value.replace(/[\u{1F3FB}-\u{1F3FF}\uFE0F]/gu, "");
  return BLOCKED_SET.has(base);
}
