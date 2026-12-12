import { describe, expect, it } from "vitest";
import { decodeText, isValidUtf8, looksBinary, rtfToText } from "./text-decode";

const enc = (s: string) => Uint8Array.from(Buffer.from(s, "utf8"));

describe("decodeText", () => {
  it("decodes plain and multibyte UTF-8, normalizing line endings", () => {
    const r = decodeText(enc("héllo\r\nمرحبا 😀\rend"), 1000)!;
    expect(r.encoding).toBe("utf-8");
    expect(r.text).toBe("héllo\nمرحبا 😀\nend");
    expect(r.truncated).toBe(false);
  });

  it("strips a UTF-8 BOM", () => {
    const r = decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, 0x68, 0x69]), 100)!;
    expect(r.text).toBe("hi");
    expect(r.hasBom).toBe(true);
  });

  it("decodes UTF-16 LE and BE with a BOM", () => {
    const le = Uint8Array.from([0xff, 0xfe, ...Buffer.from("hi é😀", "utf16le")]);
    const be = Uint8Array.from([0xfe, 0xff, ...Buffer.from("hi é😀", "utf16le").swap16()]);
    expect(decodeText(le, 100)!.text).toBe("hi é😀");
    expect(decodeText(le, 100)!.encoding).toBe("utf-16le");
    expect(decodeText(be, 100)!.text).toBe("hi é😀");
    expect(decodeText(be, 100)!.encoding).toBe("utf-16be");
  });

  it("detects unmarked UTF-16 from the NUL pattern", () => {
    const r = decodeText(Uint8Array.from(Buffer.from("plain ascii text in utf16", "utf16le")), 100)!;
    expect(r.encoding).toBe("utf-16le");
    expect(r.text).toBe("plain ascii text in utf16");
  });

  it("falls back to Windows-1252 for legacy single-byte text", () => {
    const r = decodeText(Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x80, 0x20, 0x93, 0x71, 0x94]), 100)!;
    expect(r.encoding).toBe("windows-1252");
    expect(r.text).toBe("café € “q”");
  });

  it("returns null for binary data", () => {
    expect(decodeText(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 2, 3, 0, 0]), 100)).toBeNull();
    expect(looksBinary(Uint8Array.from({ length: 100 }, (_, i) => (i % 3 === 0 ? 1 : 65)))).toBe(true);
  });

  it("truncates to the character cap and says so", () => {
    const r = decodeText(enc("a".repeat(500)), 100)!;
    expect(r.text.length).toBe(100);
    expect(r.truncated).toBe(true);
  });

  it("never splits a surrogate pair into garbage and replaces invalid bytes", () => {
    expect(isValidUtf8(enc("😀"))).toBe(true);
    expect(isValidUtf8(Uint8Array.from([0xc0, 0x80]))).toBe(false);
    expect(isValidUtf8(Uint8Array.from([0xed, 0xa0, 0x80]))).toBe(false);
    expect(isValidUtf8(Uint8Array.from([0xf0, 0x9f]))).toBe(false);
  });

  it("rejects empty input", () => {
    expect(() => decodeText(new Uint8Array(0), 10)).toThrow();
  });
});

describe("rtfToText", () => {
  it("extracts visible text, paragraphs, escapes and unicode", () => {
    const rtf = String.raw`{\rtf1\ansi{\fonttbl{\f0 Arial;}}{\colortbl;\red0\green0\blue0;}\f0\fs24 Hello \b bold\b0  caf\'e9\par Second \u8364? line{\*\generator Hidden;}\par}`;
    expect(rtfToText(rtf)).toBe("Hello bold café\nSecond € line");
  });
});
