import { BLOCKED_EMOJI } from "../../frontend/lib/emoji-grapheme";
import { describe, expect, it } from "vitest";
import { isSingleEmoji } from "../../frontend/lib/emoji-grapheme";
import { EMOJI_DATA_COUNTS } from "./emoji-data.generated";
import {
  EMOJI_DATA_VERSION, EMOJI_SECTIONS, allEmoji, buildGridRows, findEmoji, maxEmojiVersionFor, normalizeSearch, parseEmojiPrefs,
  pushRecent, rowOffsets, searchEmoji, sectionEmoji, toneOf, toneOptions, withTone,
} from "./emoji-model";

describe("emoji data", () => {
  it("has every fully-qualified Unicode emoji grouped into the standard sections", () => {
    expect(EMOJI_DATA_VERSION).toBe("16.0");
    // Every base emoji except the crude ones the picker leaves out.
    expect(allEmoji().length).toBe(EMOJI_DATA_COUNTS.base - BLOCKED_EMOJI.length);
    expect(allEmoji().length).toBeGreaterThan(1850);
    for (const section of EMOJI_SECTIONS) expect(sectionEmoji(section).length, section).toBeGreaterThan(80);
    expect(sectionEmoji("smileys")[0]!.emoji).toBe("😀");
    expect(sectionEmoji("flags").some((entry) => entry.emoji === "🇯🇴")).toBe(true);
    expect(sectionEmoji("flags").some((entry) => entry.emoji === "🇵🇸")).toBe(true);
    expect(findEmoji("🫩")?.version).toBe(16);
    expect(allEmoji().some((entry) => entry.emoji === "🏻")).toBe(false); // components are not offered
  });

  it("is all single emoji the reaction validator accepts, skin tones included", () => {
    const bad: string[] = [];
    for (const entry of allEmoji()) for (const form of toneOptions(entry)) if (!isSingleEmoji(form)) bad.push(form);
    expect(bad).toEqual([]);
    const forms = allEmoji().flatMap((entry) => toneOptions(entry));
    expect(new Set(forms).size).toBe(forms.length);
  });

  it("has names in English and Arabic", () => {
    const missingAr = allEmoji().filter((entry) => !entry.ar).length;
    expect(allEmoji().every((entry) => entry.en.length > 0)).toBe(true);
    expect(missingAr / allEmoji().length).toBeLessThan(0.05);
  });
});

describe("skin tones", () => {
  it("applies and reads tones", () => {
    const thumbs = findEmoji("👍")!;
    expect(toneOptions(thumbs)).toEqual(["👍", "👍🏻", "👍🏼", "👍🏽", "👍🏾", "👍🏿"]);
    expect(withTone(thumbs, 3)).toBe("👍🏽");
    expect(withTone(thumbs, 0)).toBe("👍");
    expect(withTone(findEmoji("🐶")!, 4)).toBe("🐶");
    expect(toneOf("👍🏾")).toBe(4);
    expect(findEmoji("👍🏾")).toBe(thumbs);
    expect(withTone(findEmoji("🧑‍💻")!, 5)).toBe("🧑🏿‍💻");
    expect(toneOptions(findEmoji("☝️")!)[1]).toBe("☝🏻");
  });
});

describe("search", () => {
  it("finds by English name and keyword", () => {
    expect(searchEmoji("heart").slice(0, 20).map((e) => e.emoji)).toContain("❤️");
    expect(searchEmoji("thumbs up")[0]!.emoji).toBe("👍");
    expect(searchEmoji("jordan").map((e) => e.emoji)).toContain("🇯🇴");
    expect(searchEmoji("happy").length).toBeGreaterThan(3);
    expect(searchEmoji("   ")).toEqual([]);
    expect(searchEmoji("qqqzzz")).toEqual([]);
  });

  it("finds by Arabic words, ignoring hamza and diacritics", () => {
    expect(searchEmoji("قلب").length).toBeGreaterThan(5);
    expect(searchEmoji("الأردن").map((e) => e.emoji)).toContain("🇯🇴");
    expect(searchEmoji("ابتسامة").length).toBeGreaterThan(3);
    expect(normalizeSearch("إبتسامةٌ")).toBe("ابتسامه");
  });

  it("hides emoji newer than the device font", () => {
    expect(searchEmoji("face with bags under eyes", { maxVersion: 15.1 }).some((e) => e.emoji === "🫩")).toBe(false);
    expect(searchEmoji("face with bags under eyes").some((e) => e.emoji === "🫩")).toBe(true);
  });
});

describe("device support", () => {
  it("maps OS versions to emoji versions", () => {
    expect(maxEmojiVersionFor("android", 36)).toBe(16);
    expect(maxEmojiVersionFor("android", 34)).toBe(15);
    expect(maxEmojiVersionFor("android", 29)).toBe(12);
    expect(maxEmojiVersionFor("ios", "18.4")).toBe(16);
    expect(maxEmojiVersionFor("ios", "17.5.1")).toBe(15.1);
    expect(maxEmojiVersionFor("web", "1")).toBe(Infinity);
    expect(sectionEmoji("smileys", 13).every((e) => e.version <= 13)).toBe(true);
  });
});

describe("recents and prefs", () => {
  it("keeps recents unique, newest first, one tone per emoji", () => {
    let recents: string[] = [];
    recents = pushRecent(recents, "😀");
    recents = pushRecent(recents, "👍🏻");
    recents = pushRecent(recents, "😀");
    recents = pushRecent(recents, "👍🏿");
    expect(recents).toEqual(["👍🏿", "😀"]);
    expect(pushRecent(Array.from({ length: 40 }, (_, i) => String(i)), "🔥").length).toBe(32);
  });

  it("parses stored prefs defensively", () => {
    expect(parseEmojiPrefs(null)).toEqual({ recents: [], tone: 0 });
    expect(parseEmojiPrefs("{bad")).toEqual({ recents: [], tone: 0 });
    expect(parseEmojiPrefs(JSON.stringify({ recents: ["😀", 3, ""], tone: 4 }))).toEqual({ recents: ["😀"], tone: 4 });
    expect(parseEmojiPrefs(JSON.stringify({ recents: [], tone: 9 })).tone).toBe(0);
  });
});

describe("grid rows", () => {
  it("chunks sections into header and emoji rows with offsets", () => {
    const cells = (n: number) => Array.from({ length: n }, (_, i) => ({ emoji: String(i) }));
    const rows = buildGridRows([{ tab: "recents", cells: [] }, { tab: "smileys", cells: cells(10) }, { tab: "flags", cells: cells(3) }], 4);
    expect(rows.map((row) => row.kind === "header" ? "H" : row.cells.length)).toEqual(["H", 4, 4, 2, "H", 3]);
    expect(rowOffsets(rows, 30, 44)).toEqual([0, 30, 74, 118, 162, 192, 236]);
  });
});

describe("crude emoji", () => {
  it("never appear in the picker sections, search, recents or skin-tone lookups", async () => {
    const { isBlockedEmoji, allEmoji, parseEmojiPrefs } = await import("./emoji-model");
    for (const emoji of ["💩", "🖕", "🖕🏿", "🍆", "🍑", "🤬", "🔞"]) expect(isBlockedEmoji(emoji), emoji).toBe(true);
    expect(isBlockedEmoji("😀")).toBe(false);
    expect(allEmoji().some((entry) => isBlockedEmoji(entry.emoji))).toBe(false);
    for (const query of ["poo", "middle finger", "eggplant", "cursing"]) expect(searchEmoji(query).some((entry) => isBlockedEmoji(entry.emoji)), query).toBe(false);
    expect(parseEmojiPrefs(JSON.stringify({ recents: ["💩", "😀"], tone: 0 })).recents).toEqual(["😀"]);
    expect(pushRecent(["😀"], "🖕")).toEqual(["😀"]);
  });
});
