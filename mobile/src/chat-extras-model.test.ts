import { describe, expect, it } from "vitest";
import { encodeReaction, encodePoll } from "../../frontend/lib/chat-extras";
import { encodeSystemPayload } from "../../frontend/lib/chat-payload";
import {
  catchUpLines,
  catchUpMessages,
  normalizeForSearch,
  parseStarred,
  searchMessages,
  starredMessages,
  starredStorageKey,
  toggleStar,
} from "./chat-extras-model";

let n = 0;
function m(text: string, fromMe = false, who = "ann") {
  n += 1;
  return { id: "m" + n, logicalMessageId: "m" + n, senderUserId: fromMe ? "me" : who, senderDeviceId: who + "-d", fromMe, plaintext: text, createdAt: new Date(Date.UTC(2026, 11, 15, 9, n)).toISOString() };
}

describe("catch-up selection", () => {
  it("takes other people's messages since I last spoke, skipping overlays and system lines", () => {
    const thread = [m("old", false), m("my reply", true), m("one"), m(encodeReaction({ target: "m1", emoji: "👍" })), m(encodeSystemPayload({ event: "renamed", title: "X" })), m("two", false, "bob")];
    expect(catchUpMessages(thread).map((x) => x.plaintext)).toEqual(["one", "two"]);
  });

  it("uses the server's unread count when it covers more", () => {
    const thread = [m("a"), m("b"), m("c"), m("mine", true), m("d")];
    expect(catchUpMessages(thread, 5).map((x) => x.plaintext)).toEqual(["a", "b", "c", "d"]);
    expect(catchUpMessages(thread, 0).map((x) => x.plaintext)).toEqual(["d"]);
  });

  it("sends words only, with media as labels and polls as their question", () => {
    const lines = catchUpLines([m("hello"), m(encodePoll({ question: "When?", options: ["Fri", "Sat"] }))], (x) => x.senderUserId ?? "?");
    expect(lines).toEqual([{ from: "ann", text: "hello" }, { from: "ann", text: "Poll: When? (Fri / Sat)" }]);
  });
});

describe("search", () => {
  it("matches every word, newest first, ignoring case", () => {
    const thread = [m("Dinner at Hashem tonight"), m("dinner moved"), m("Lunch tomorrow")];
    expect(searchMessages(thread, "DINNER").map((hit) => hit.text)).toEqual(["dinner moved", "Dinner at Hashem tonight"]);
    expect(searchMessages(thread, "dinner hashem")).toHaveLength(1);
    expect(searchMessages(thread, "   ")).toEqual([]);
  });

  it("folds Arabic diacritics and letter variants", () => {
    expect(normalizeForSearch("أَهْلاً")).toBe(normalizeForSearch("اهلا"));
    const thread = [m("مَدرسة الإبداع"), m("hello")];
    expect(searchMessages(thread, "مدرسه الابداع")).toHaveLength(1);
  });

  it("skips reactions and builds short snippets", () => {
    const long = "x ".repeat(100) + "needle " + "y ".repeat(100);
    const thread = [m(long), m(encodeReaction({ target: "m1", emoji: "❤️" }))];
    const hits = searchMessages(thread, "needle");
    expect(hits).toHaveLength(1);
    expect(hits[0]!.snippet.startsWith("…")).toBe(true);
    expect(hits[0]!.snippet).toContain("needle");
    expect(searchMessages(thread, "Reacted")).toEqual([]);
  });
});

describe("stars", () => {
  it("toggles, caps and parses safely", () => {
    expect(toggleStar(["a"], "b")).toEqual(["b", "a"]);
    expect(toggleStar(["a", "b"], "a")).toEqual(["b"]);
    expect(toggleStar(Array.from({ length: 200 }, (_, i) => "k" + i), "new")).toHaveLength(200);
    expect(parseStarred("not json")).toEqual([]);
    expect(parseStarred('["a", 3, "b"]')).toEqual(["a", "b"]);
    expect(starredStorageKey("abc:def/1")).toBe("sophia_starred_abc_def_1");
  });

  it("lists starred messages that are loaded", () => {
    const a = m("keep this");
    const b = m("not this");
    expect(starredMessages([a, b], [a.id, "gone"]).map((hit) => hit.text)).toEqual(["keep this"]);
  });
});
