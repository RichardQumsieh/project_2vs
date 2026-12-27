/**
 * Bidirectional text helpers for Arabic and mixed Arabic/English content.
 *
 * Android ignores React Native's `writingDirection`, so paragraph direction is set with a leading
 * Unicode mark (RLM / LRM) and opposite-direction runs (emails, links, Latin words, @mentions)
 * are wrapped in isolates. Both are invisible and follow the Unicode bidi algorithm on every platform.
 */

export const LRM = "\u200E";
export const RLM = "\u200F";
export const LRI = "\u2066";
export const RLI = "\u2067";
export const FSI = "\u2068";
export const PDI = "\u2069";

export type TextDirection = "ltr" | "rtl";

// Strong RTL: Hebrew, Arabic, Syriac, Thaana, NKo, Samaritan, Mandaic, Arabic presentation forms.
const RTL_CHAR = /[\u0590-\u05FF\u0600-\u07BF\u0860-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
// Strong LTR: Latin, Greek, Cyrillic and other European scripts, CJK, etc. Digits and punctuation are neutral.
const LTR_CHAR = /[A-Za-z\u00C0-\u02AF\u0370-\u058F\u0900-\u1FFF\u2C00-\uD7FF\uF900-\uFAFF]/;
const MARKS = /[\u200E\u200F\u2066-\u2069]/g;

/** Direction of the first strong character (Unicode bidi rules P2/P3), or null when there is none. */
export function firstStrongDirection(text: string): TextDirection | null {
  for (const ch of text) {
    if (RTL_CHAR.test(ch)) return "rtl";
    if (LTR_CHAR.test(ch)) return "ltr";
  }
  return null;
}

/** True when the text contains any Arabic (or other RTL) letter. */
export function hasRtl(text: string): boolean {
  return RTL_CHAR.test(text);
}

/** Content direction, falling back to the layout direction when the text has no strong character. */
export function contentDirection(text: string, layoutRtl: boolean): TextDirection {
  return firstStrongDirection(text) ?? (layoutRtl ? "rtl" : "ltr");
}

// Links, emails, @mentions/#tags and phone-like numbers stay left-to-right as one unit.
const LTR_UNIT = /(?:https?:\/\/|www\.)[^\s\u2066-\u2069]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|[@#][A-Za-z0-9_.]+|\+?\d[\d\s().-]{5,}\d/g;
const LATIN_RUN = /[A-Za-z\u00C0-\u024F][A-Za-z\u00C0-\u024F0-9'’.\-_+]*/g;
const ARABIC_RUN = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF][\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u064B-\u065F\s]*[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u064B-\u065F]|[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/g;

function wrapUnits(text: string, pattern: RegExp, open: string): string {
  return text.replace(pattern, (match) => {
    // Keep trailing sentence punctuation outside the isolate so it sits on the correct side.
    const trimmed = match.replace(/[.,;:!?،؛؟)\]]+$/u, "");
    const tail = match.slice(trimmed.length);
    return trimmed ? open + trimmed + PDI + tail : match;
  });
}

/**
 * Returns display text whose paragraph direction follows its first strong character, with
 * opposite-direction runs isolated. Pure LTR text without Arabic is returned unchanged.
 */
export function bidiText(text: string): string {
  if (!text || !hasRtl(text)) return text;
  if (text.charCodeAt(0) === 0x200e || text.charCodeAt(0) === 0x200f) return text;
  const dir = firstStrongDirection(text) ?? "rtl";
  let out = text;
  if (dir === "rtl") {
    // Protect links/emails first, then isolate remaining Latin words outside existing isolates.
    const protectedParts: string[] = [];
    out = out.replace(LTR_UNIT, (match) => {
      const trimmed = match.replace(/[.,;:!?،؛؟)\]]+$/u, "");
      const tail = match.slice(trimmed.length);
      protectedParts.push(LRI + trimmed + PDI);
      return "\u0000" + (protectedParts.length - 1) + "\u0000" + tail;
    });
    out = wrapUnits(out, LATIN_RUN, LRI);
    out = out.replace(/\u0000(\d+)\u0000/g, (_, index: string) => protectedParts[Number(index)] ?? "");
    return RLM + out;
  }
  // English sentence that contains Arabic: keep the Arabic phrase together right-to-left.
  out = wrapUnits(out, ARABIC_RUN, RLI);
  return LRM + out;
}

/** Removes the invisible marks, e.g. before comparing or copying. */
export function stripBidiMarks(text: string): string {
  return text.replace(MARKS, "");
}

/**
 * Alignment that puts RTL content on the right and LTR content on the left, whatever the layout
 * direction. React Native swaps "left"/"right" inside an RTL layout, so the values flip there.
 */
export function directionStyle(text: string, layoutRtl: boolean): { textAlign: "left" | "right"; writingDirection: TextDirection } {
  const dir = contentDirection(text, layoutRtl);
  const wantRight = dir === "rtl";
  return { writingDirection: dir, textAlign: wantRight !== layoutRtl ? "right" : "left" };
}

/** Display strings for smart-text parts (plain runs, links, mentions) of one paragraph. Parts concatenate to the original text. */
export function bidiParts<T extends { kind: string; text: string }>(original: string, parts: readonly T[]): T[] {
  if (!original || !hasRtl(original) || parts.length === 0) return parts.slice();
  const dir = firstStrongDirection(original) ?? "rtl";
  const out = parts.map((part) => {
    if (dir === "ltr") return { ...part, text: part.kind === "text" ? wrapUnits(part.text, ARABIC_RUN, RLI) : part.text };
    if (part.kind !== "text") return { ...part, text: LRI + part.text + PDI };
    // Same isolation as bidiText: protect links/emails/phones, then Latin words.
    const protectedParts: string[] = [];
    let text = part.text.replace(LTR_UNIT, (match) => {
      const trimmed = match.replace(/[.,;:!?،؛؟)\]]+$/u, "");
      const tail = match.slice(trimmed.length);
      protectedParts.push(LRI + trimmed + PDI);
      return "\u0000" + (protectedParts.length - 1) + "\u0000" + tail;
    });
    text = wrapUnits(text, LATIN_RUN, LRI);
    text = text.replace(/\u0000(\d+)\u0000/g, (_, index: string) => protectedParts[Number(index)] ?? "");
    return { ...part, text };
  });
  out[0] = { ...out[0]!, text: (dir === "rtl" ? RLM : LRM) + out[0]!.text };
  return out;
}
