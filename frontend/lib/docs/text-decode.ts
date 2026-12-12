import { DocError } from "./limits";

export type TextEncodingName = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";

export type DecodedText = {
  text: string;
  encoding: TextEncodingName;
  hasBom: boolean;
  truncated: boolean;
};

const CP1252_HIGH = [
  0x20ac, 0x81, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8d, 0x017d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x9d, 0x017e, 0x0178,
];

function pushCodePoint(out: number[], cp: number) {
  if (cp > 0xffff) {
    const v = cp - 0x10000;
    out.push(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff));
  } else {
    out.push(cp);
  }
}

function unitsToString(units: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < units.length; i += 8192) {
    parts.push(String.fromCharCode.apply(null, units.slice(i, i + 8192) as unknown as number[]));
  }
  return parts.join("");
}

/** Strict UTF-8 validity check (no overlongs, surrogates or > U+10FFFF). */
export function isValidUtf8(bytes: Uint8Array): boolean {
  let i = 0;
  const n = bytes.length;
  while (i < n) {
    const b = bytes[i]!;
    if (b < 0x80) { i += 1; continue; }
    let need = 0;
    let min = 0;
    let cp = 0;
    if (b >= 0xc2 && b <= 0xdf) { need = 1; min = 0x80; cp = b & 0x1f; }
    else if (b >= 0xe0 && b <= 0xef) { need = 2; min = 0x800; cp = b & 0x0f; }
    else if (b >= 0xf0 && b <= 0xf4) { need = 3; min = 0x10000; cp = b & 0x07; }
    else return false;
    for (let k = 1; k <= need; k++) {
      const c = bytes[i + k];
      if (c === undefined || (c & 0xc0) !== 0x80) return false;
      cp = (cp << 6) | (c & 0x3f);
    }
    if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return false;
    i += need + 1;
  }
  return true;
}

function decodeUtf8(bytes: Uint8Array, start: number, maxChars: number): { text: string; truncated: boolean } {
  const out: number[] = [];
  let i = start;
  const n = bytes.length;
  while (i < n && out.length < maxChars) {
    const b = bytes[i]!;
    if (b < 0x80) { out.push(b); i += 1; continue; }
    let need = 0;
    let cp = 0;
    if (b >= 0xc2 && b <= 0xdf) { need = 1; cp = b & 0x1f; }
    else if (b >= 0xe0 && b <= 0xef) { need = 2; cp = b & 0x0f; }
    else if (b >= 0xf0 && b <= 0xf4) { need = 3; cp = b & 0x07; }
    else { out.push(0xfffd); i += 1; continue; }
    let ok = true;
    for (let k = 1; k <= need; k++) {
      const c = bytes[i + k];
      if (c === undefined || (c & 0xc0) !== 0x80) { ok = false; break; }
      cp = (cp << 6) | (c & 0x3f);
    }
    if (!ok || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) { out.push(0xfffd); i += 1; continue; }
    pushCodePoint(out, cp);
    i += need + 1;
  }
  return { text: unitsToString(out), truncated: i < n };
}

function decodeUtf16(bytes: Uint8Array, start: number, littleEndian: boolean, maxChars: number): { text: string; truncated: boolean } {
  const out: number[] = [];
  let i = start;
  const n = bytes.length - ((bytes.length - start) % 2);
  while (i < n && out.length < maxChars) {
    out.push(littleEndian ? bytes[i]! | (bytes[i + 1]! << 8) : (bytes[i]! << 8) | bytes[i + 1]!);
    i += 2;
  }
  return { text: unitsToString(out), truncated: i < n };
}

function decodeCp1252(bytes: Uint8Array, maxChars: number): { text: string; truncated: boolean } {
  const out: number[] = [];
  const n = Math.min(bytes.length, maxChars);
  for (let i = 0; i < n; i++) {
    const b = bytes[i]!;
    out.push(b >= 0x80 && b <= 0x9f ? CP1252_HIGH[b - 0x80]! : b);
  }
  return { text: unitsToString(out), truncated: bytes.length > n };
}

/** Which UTF-16 byte order (if any) an unmarked buffer looks like, from where its NUL bytes sit. */
function sniffUtf16(sample: Uint8Array): "le" | "be" | null {
  let evenNul = 0;
  let oddNul = 0;
  const pairs = sample.length >> 1;
  if (pairs < 4) return null;
  for (let i = 0; i + 1 < sample.length; i += 2) {
    if (sample[i] === 0) evenNul += 1;
    if (sample[i + 1] === 0) oddNul += 1;
  }
  if (oddNul / pairs > 0.3 && evenNul / pairs < 0.05) return "le";
  if (evenNul / pairs > 0.3 && oddNul / pairs < 0.05) return "be";
  return null;
}

/** True when the bytes are clearly not human text (NULs or a high share of control characters). */
export function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 8192);
  if (n === 0) return false;
  let control = 0;
  for (let i = 0; i < n; i++) {
    const b = bytes[i]!;
    if (b === 0) return true;
    if (b < 0x20 && b !== 9 && b !== 10 && b !== 13 && b !== 12 && b !== 27) control += 1;
  }
  return control / n > 0.1;
}

/**
 * Decodes text bytes: UTF-8 / UTF-16 with a BOM, unmarked UTF-16, strict UTF-8, and finally
 * Windows-1252 for legacy single-byte text. Returns null for binary data.
 */
export function decodeText(bytes: Uint8Array, maxChars: number): DecodedText | null {
  if (bytes.length === 0) throw new DocError("empty");
  let result: { text: string; truncated: boolean };
  let encoding: TextEncodingName;
  let hasBom = false;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    encoding = "utf-8"; hasBom = true;
    result = decodeUtf8(bytes, 3, maxChars);
  } else if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    encoding = "utf-16le"; hasBom = true;
    result = decodeUtf16(bytes, 2, true, maxChars);
  } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    encoding = "utf-16be"; hasBom = true;
    result = decodeUtf16(bytes, 2, false, maxChars);
  } else {
    const wide = sniffUtf16(bytes.subarray(0, 8192));
    if (wide) {
      encoding = wide === "le" ? "utf-16le" : "utf-16be";
      result = decodeUtf16(bytes, 0, wide === "le", maxChars);
    } else if (looksBinary(bytes)) {
      return null;
    } else if (isValidUtf8(bytes.length > 2_000_000 ? bytes.subarray(0, 2_000_000) : bytes)) {
      encoding = "utf-8";
      result = decodeUtf8(bytes, 0, maxChars);
    } else {
      encoding = "windows-1252";
      result = decodeCp1252(bytes, maxChars);
    }
  }
  const text = result.text.replace(/\r\n?/g, "\n").replace(/\u0000/g, "");
  return { text, encoding, hasBom, truncated: result.truncated };
}

/** Plain text out of an RTF document: drops control words, groups like fonts/pictures, keeps \\'hh and \\uN. */
export function rtfToText(rtf: string): string {
  const skipDestinations = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "header", "footer", "footnote", "themedata", "colorschememapping", "datastore", "latentstyles", "listtable", "listoverridetable", "generator", "xmlnstbl"]);
  const out: string[] = [];
  const stack: { skip: boolean; uc: number }[] = [];
  let skip = false;
  let uc = 1;
  let skipChars = 0;
  let i = 0;
  const n = rtf.length;
  while (i < n) {
    const ch = rtf[i]!;
    if (ch === "{") { stack.push({ skip, uc }); i += 1; if (rtf[i] === "\\" && rtf[i + 1] === "*") skip = true; continue; }
    if (ch === "}") { const prev = stack.pop(); if (prev) { skip = prev.skip; uc = prev.uc; } i += 1; continue; }
    if (ch === "\\") {
      const next = rtf[i + 1] ?? "";
      if (next === "'") {
        const hex = rtf.slice(i + 2, i + 4);
        i += 4;
        if (skipChars > 0) { skipChars -= 1; continue; }
        if (!skip && /^[0-9a-fA-F]{2}$/.test(hex)) { const v = parseInt(hex, 16); out.push(String.fromCharCode(v >= 0x80 && v <= 0x9f ? CP1252_HIGH[v - 0x80]! : v)); }
        continue;
      }
      if (/[\\{}]/.test(next)) { if (!skip) out.push(next); i += 2; continue; }
      if (next === "~") { if (!skip) out.push("\u00a0"); i += 2; continue; }
      if (next === "-" || next === "_") { i += 2; continue; }
      const m = /^\\([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(rtf.slice(i, i + 48));
      if (!m) { i += 2; continue; }
      i += m[0].length;
      const word = m[1]!;
      const arg = m[2] === undefined ? undefined : Number(m[2]);
      if (skipDestinations.has(word)) { skip = true; continue; }
      if (word === "uc" && arg !== undefined) { uc = arg; continue; }
      if (word === "u" && arg !== undefined) {
        if (!skip) out.push(String.fromCharCode(arg < 0 ? arg + 65536 : arg));
        skipChars = uc;
        continue;
      }
      if (skip) continue;
      if (word === "par" || word === "line" || word === "sect" || word === "page") out.push("\n");
      else if (word === "tab") out.push("\t");
      else if (word === "emdash") out.push("\u2014");
      else if (word === "endash") out.push("\u2013");
      else if (word === "bullet") out.push("\u2022");
      else if (word === "lquote") out.push("\u2018");
      else if (word === "rquote") out.push("\u2019");
      else if (word === "ldblquote") out.push("\u201c");
      else if (word === "rdblquote") out.push("\u201d");
      continue;
    }
    if (skipChars > 0) { skipChars -= 1; i += 1; continue; }
    if (!skip && ch !== "\r" && ch !== "\n") out.push(ch);
    i += 1;
  }
  return out.join("").replace(/\n{3,}/g, "\n\n").trim();
}
