import { describe, expect, it } from "vitest";
import {
  DEFAULT_GLOW_DESIGN,
  GLOW_BACKGROUNDS,
  GLOW_BACKGROUND_IDS,
  GLOW_CAPTION_ANIMATIONS,
  GLOW_FONTS,
  GLOW_FONT_PRESETS,
  MAX_GLOW_VIDEO_SECONDS,
  bubbleColors,
  extractPalette,
  firstUnseen,
  glowAge,
  glowDurationMs,
  glowReplyText,
  nextCursor,
  normalizeLink,
  pickerSeconds,
  planParts,
  previousCursor,
  remainingParts,
  segmentFill,
  videoProblem,
  type GlowItem,
  type GlowPersonRow,
} from "./glows-model";
import { en } from "./i18n-en";
import { ar } from "./i18n-ar";

function pixels(colors: [number, number, number][], each = 50) {
  const out: number[] = [];
  for (const [r, g, b] of colors) for (let i = 0; i < each; i += 1) out.push(r, g, b, 255);
  return out;
}

const glow = (over: Partial<GlowItem> = {}): GlowItem => ({
  id: "g", authorUserId: "a", kind: "text", audience: "contacts", design: { ...DEFAULT_GLOW_DESIGN, text: "hello there" },
  status: "live", media: null, createdAt: new Date().toISOString(), expiresAt: new Date().toISOString(), ...over,
});

describe("glows model", () => {
  it("has at least six writing styles, five caption animations and a Vice City template", () => {
    expect(GLOW_FONTS.length).toBeGreaterThanOrEqual(6);
    for (const font of GLOW_FONTS) expect(GLOW_FONT_PRESETS[font].id).toBe(font);
    expect(GLOW_CAPTION_ANIMATIONS).toEqual(expect.arrayContaining(["fade", "slide", "typewriter", "wave", "pulse", "marquee"]));
    expect(GLOW_BACKGROUNDS["vice-city"].scene).toBe("synthwave");
    for (const id of GLOW_BACKGROUND_IDS) expect(GLOW_BACKGROUNDS[id].colors.length).toBeGreaterThanOrEqual(3);
  });

  it("extracts distinct, glowing dominant colours from pixels", () => {
    const palette = extractPalette(pixels([[230, 20, 120], [20, 200, 230], [20, 200, 228], [10, 10, 10]], 60));
    expect(palette.length).toBeGreaterThanOrEqual(2);
    expect(palette[0]).toMatch(/^#[0-9A-F]{6}$/);
    // Pink and cyan come out as separate bubbles, not merged into grey.
    const hasPink = palette.some((c) => parseInt(c.slice(1, 3), 16) > 150 && parseInt(c.slice(5, 7), 16) < 200);
    const hasCyan = palette.some((c) => parseInt(c.slice(1, 3), 16) < 120 && parseInt(c.slice(5, 7), 16) > 150);
    expect(hasPink && hasCyan).toBe(true);
    expect(extractPalette([])).toEqual([]);
  });

  it("falls back to the template colours for bubbles", () => {
    expect(bubbleColors({ palette: [], background: "ocean" }, 3)).toEqual(GLOW_BACKGROUNDS.ocean.bubbles.slice(0, 3));
    expect(bubbleColors({ palette: ["#111111"], background: "ocean" }, 2)).toEqual(["#111111", "#111111"]);
  });

  it("times Glows by kind and fills progress segments", () => {
    expect(glowDurationMs(glow({ kind: "video", media: { mime: "video/mp4", durationSec: 30, width: null, height: null, bytes: 1 } }))).toBe(30000);
    expect(glowDurationMs(glow())).toBeGreaterThanOrEqual(5000);
    expect(segmentFill(0, 1, 0.3)).toBe(1);
    expect(segmentFill(1, 1, 0.3)).toBe(0.3);
    expect(segmentFill(2, 1, 0.3)).toBe(0);
  });

  it("navigates between Glows and people and resumes at the first unseen", () => {
    const rows = [{ glows: [1, 2] }, { glows: [1] }];
    expect(nextCursor(rows, { person: 0, glow: 0 })).toEqual({ person: 0, glow: 1 });
    expect(nextCursor(rows, { person: 0, glow: 1 })).toEqual({ person: 1, glow: 0 });
    expect(nextCursor(rows, { person: 1, glow: 0 })).toBeNull();
    expect(previousCursor(rows, { person: 1, glow: 0 })).toEqual({ person: 0, glow: 1 });
    expect(previousCursor(rows, { person: 0, glow: 0 })).toBeNull();
    const row: GlowPersonRow = { person: { id: "a", username: "a", displayName: null, avatarUrl: null }, glows: [glow({ seen: true }), glow({ seen: false })], allSeen: false, latestAt: null };
    expect(firstUnseen(row)).toBe(1);
  });

  it("quotes the Glow in the encrypted reply", () => {
    const text = glowReplyText(glow(), "  love it ", { prefix: "Replied to your Glow", photo: "Photo", video: "Video", sketch: "Sketch" });
    expect(text).toBe("✨ Replied to your Glow · “hello there”\nlove it");
    const media = glowReplyText(glow({ kind: "video", design: { ...DEFAULT_GLOW_DESIGN } }), "wow", { prefix: "P", photo: "Photo", video: "Video", sketch: "Sketch" });
    expect(media).toContain("Video");
  });

  it("plans resumable parts", () => {
    const plan = planParts(40, 16);
    expect(plan).toEqual([{ partNumber: 1, start: 0, end: 16 }, { partNumber: 2, start: 16, end: 32 }, { partNumber: 3, start: 32, end: 40 }]);
    expect(remainingParts(plan, [1, 3]).map((p) => p.partNumber)).toEqual([2]);
  });

  it("checks video limits and picker units", () => {
    expect(videoProblem(MAX_GLOW_VIDEO_SECONDS, 1000)).toBeNull();
    expect(MAX_GLOW_VIDEO_SECONDS).toBe(60);
    expect(videoProblem(60.5, 1000)).toBeNull();
    expect(videoProblem(MAX_GLOW_VIDEO_SECONDS + 60, 1000)).toBe("videoTooLong");
    expect(videoProblem(50 * 60, 1000)).toBe("videoTooLong");
    expect(videoProblem(45, 19_000_000)).toBeNull();
    expect(videoProblem(45, 70_000_000)).toBe("videoTooLarge");
    expect(videoProblem(10, 2_000_000_000)).toBe("videoTooLarge");
    expect(videoProblem(0, 10)).toBe("videoUnknownLength");
    expect(pickerSeconds(90_000)).toBe(90);
    expect(pickerSeconds(90)).toBe(90);
  });

  it("normalises links and ages", () => {
    expect(normalizeLink("example.com/a")).toBe("https://example.com/a");
    expect(normalizeLink("http://x.org")).toBe("https://x.org/");
    expect(normalizeLink("not a link")).toBeNull();
    expect(glowAge(new Date(Date.now() - 5 * 60_000).toISOString())).toEqual({ n: 5, unit: "m" });
  });

  it("has Glows copy in English and Arabic", () => {
    expect(en["glows.title"]).toBe("Glows");
    expect(ar["glows.title"]).toMatch(/\p{Script=Arabic}/u);
  });
});

describe("glow media links", () => {
  it("resolves the API stream path for videos and leaves photo links alone", async () => {
    const { resolveGlowMediaUrl } = await import("./glows-model");
    expect(resolveGlowMediaUrl("/glows/g1/stream?e=1&s=x", "https://api.example.com/")).toBe("https://api.example.com/glows/g1/stream?e=1&s=x");
    expect(resolveGlowMediaUrl("https://bucket.example/a.jpg", "https://api.example.com")).toBe("https://bucket.example/a.jpg");
    expect(resolveGlowMediaUrl("data:image/png;base64,AA", "https://api.example.com")).toBe("data:image/png;base64,AA");
  });
});
