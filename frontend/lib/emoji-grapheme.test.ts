import { describe, expect, it } from "vitest";
import { cleanEmoji, encodeReaction, parseReaction } from "./chat-extras";
import { isBlockedEmoji, isSingleEmoji } from "./emoji-grapheme";

describe("isSingleEmoji", () => {
  it("accepts every kind of single emoji", () => {
    for (const emoji of ["😀", "❤️", "❤", "👍🏽", "🇯🇴", "🇵🇸", "1️⃣", "#️⃣", "*⃣", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "👨‍👩‍👧‍👦", "🧑🏻‍🤝‍🧑🏿", "👩🏻‍❤️‍💋‍👨🏼", "🏳️‍🌈", "🐦‍🔥", "🫩", "™️", "©️"]) {
      expect(isSingleEmoji(emoji), emoji).toBe(true);
    }
  });

  it("rejects text, numbers, several emoji and broken sequences", () => {
    for (const value of ["", "a", "lol", "1", "12", "#", "👍👍", "😀 ", " 😀", "🇯", "🇯🇴🇯🇴", "👍\u200d", "\u200d👍", "🏽", "\uFE0F", "😀a", "<😀>", "🏴\u{E0067}\u{E0062}", "👍".repeat(9)]) {
      expect(isSingleEmoji(value), JSON.stringify(value)).toBe(false);
    }
  });
});

describe("reactions accept any single emoji", () => {
  it("round-trips flags, keycaps and families", () => {
    for (const emoji of ["🇯🇴", "1️⃣", "👨‍👩‍👧‍👦", "🫶🏾"]) {
      expect(parseReaction(encodeReaction({ target: "m1", emoji }))).toEqual({ target: "m1", emoji });
    }
  });

  it("refuses two emoji or emoji with text", () => {
    expect(cleanEmoji("👍👎")).toBeNull();
    expect(cleanEmoji("👍 ok")).toBeNull();
    expect(() => encodeReaction({ target: "m1", emoji: "🔥🔥" })).toThrow();
    expect(parseReaction('PM1RXN:{"target":"m1","emoji":"😀😀"}')).toBeNull();
  });
});

describe("crude emoji reactions", () => {
  it("are refused when encoding and dropped when decoding a chat reaction", () => {
    for (const emoji of ["💩", "🖕", "🖕🏽", "🍆", "🤬"]) {
      expect(isBlockedEmoji(emoji), emoji).toBe(true);
      expect(cleanEmoji(emoji), emoji).toBeNull();
      expect(() => encodeReaction({ target: "m1", emoji })).toThrow();
    }
    expect(cleanEmoji("❤️")).toBe("❤️");
  });
});
