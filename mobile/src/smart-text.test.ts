import { describe, expect, it } from "vitest";
import { activeMention, deleteBeforeCaret, findLinks, insertAtSelection, insertMention, mentionCandidates, safeLinkUrl, smartParts } from "./smart-text";

const urls = (text: string) => findLinks(text).map((link) => link.url);

describe("findLinks", () => {
  it("finds scheme, www and bare-domain links", () => {
    expect(urls("see https://example.com/a?b=1#c now")).toEqual(["https://example.com/a?b=1#c"]);
    expect(urls("http://news.ycombinator.com")).toEqual(["http://news.ycombinator.com"]);
    expect(urls("go to www.wikipedia.org/wiki/Amman")).toEqual(["https://www.wikipedia.org/wiki/Amman"]);
    expect(urls("try example.com or sophia-build.com/download")).toEqual(["https://example.com", "https://sophia-build.com/download"]);
    expect(urls("jordan sites: petra.gov.jo and bit.ly/x1")).toEqual(["https://petra.gov.jo", "https://bit.ly/x1"]);
    expect(urls("شوف google.com يا صديقي")).toEqual(["https://google.com"]);
  });

  it("trims punctuation around links", () => {
    expect(urls("Visit example.com.")).toEqual(["https://example.com"]);
    expect(urls("(see https://en.wikipedia.org/wiki/Foo_(bar)) ok")).toEqual(["https://en.wikipedia.org/wiki/Foo_(bar)"]);
    expect(urls("is it example.com?")).toEqual(["https://example.com"]);
    expect(urls("\"https://example.com/x\",")).toEqual(["https://example.com/x"]);
    expect(urls("رابط: example.com، شكرا")).toEqual(["https://example.com"]);
  });

  it("ignores things that only look like links", () => {
    for (const text of ["e.g. this", "i.e. that", "pi is 3.14", "v1.2.3", "costs 2.50 JOD", "open readme.md", "run app.py", "file.pdf", "mail bob@example.com", "done.So we left", "Ok.Then", "node.js", "a..b", "ftp://example.com", "javascript:alert(1)", "https://", "user:pass@evil.com"]) {
      expect(urls(text), text).toEqual([]);
    }
  });

  it("refuses links that carry credentials", () => {
    expect(urls("https://user:pw@example.com")).toEqual([]);
    expect(safeLinkUrl("https://user@example.com")).toBeNull();
    expect(safeLinkUrl("https://example.com/path")).toBe("https://example.com/path");
    expect(safeLinkUrl("HTTPS://Example.com")).toBe("https://Example.com");
    expect(safeLinkUrl("https://nodot")).toBeNull();
  });

  it("reports positions that slice back to the link text", () => {
    const text = "a www.example.com/x b";
    const [link] = findLinks(text);
    expect(text.slice(link!.start, link!.end)).toBe("www.example.com/x");
  });
});

describe("smartParts", () => {
  it("splits text, links and mentions", () => {
    expect(smartParts("hi @ada see example.com!")).toEqual([
      { kind: "text", text: "hi " },
      { kind: "mention", text: "@ada", username: "ada" },
      { kind: "text", text: " see " },
      { kind: "link", text: "example.com", url: "https://example.com" },
      { kind: "text", text: "!" },
    ]);
  });

  it("only highlights known members when given a list, and never emails", () => {
    expect(smartParts("@ada and @bob", { usernames: ["Ada"] }).filter((part) => part.kind === "mention")).toEqual([{ kind: "mention", text: "@ada", username: "ada" }]);
    expect(smartParts("write to me@ada.dev").some((part) => part.kind === "mention")).toBe(false);
    expect(smartParts("plain words")).toEqual([{ kind: "text", text: "plain words" }]);
    expect(smartParts("")).toEqual([]);
  });

  it("keeps every character", () => {
    const text = "📍 @sam_1: www.example.com/a, then (https://x.com/y) — ok? @nobody";
    expect(smartParts(text).map((part) => part.text).join("")).toBe(text);
  });
});

describe("mentions while typing", () => {
  const members = [
    { userId: "u1", username: "richard", displayName: "Richard Qumsieh" },
    { userId: "u2", username: "ada", displayName: "Ada Lovelace" },
    { userId: "u3", username: "layla", displayName: "ليلى أحمد" },
    { userId: "me", username: "me_me", displayName: "Me" },
  ];

  it("finds the query before the caret", () => {
    expect(activeMention("hi @ri", 6)).toEqual({ start: 3, query: "ri" });
    expect(activeMention("@", 1)).toEqual({ start: 0, query: "" });
    expect(activeMention("mail a@b", 8)).toBeNull();
    expect(activeMention("hi @ri there", 12)).toBeNull();
    expect(activeMention("مرحبا @ليل", 10)).toEqual({ start: 6, query: "ليل" });
  });

  it("ranks members and leaves me out", () => {
    expect(mentionCandidates(members, "", { selfUserId: "me" }).map((m) => m.username)).toEqual(["richard", "ada", "layla"]);
    expect(mentionCandidates(members, "lo").map((m) => m.username)).toEqual(["ada"]);
    expect(mentionCandidates(members, "Q").map((m) => m.username)).toEqual(["richard"]);
    expect(mentionCandidates(members, "ليلي").map((m) => m.username)).toEqual(["layla"]);
    expect(mentionCandidates(members, "zzz")).toEqual([]);
  });

  it("inserts the username and moves the caret after it", () => {
    expect(insertMention("hi @ri", { start: 3 }, 6, "richard")).toEqual({ text: "hi @richard ", caret: 12 });
    expect(insertMention("hi @ri how are you", { start: 3 }, 6, "richard")).toEqual({ text: "hi @richard how are you", caret: 12 });
  });

  it("inserts emoji at the cursor or over a selection", () => {
    expect(insertAtSelection("hello world", { start: 5 }, "👋")).toEqual({ text: "hello👋 world", caret: 7 });
    expect(insertAtSelection("hello world", { start: 6, end: 11 }, "🌍")).toEqual({ text: "hello 🌍", caret: 8 });
    expect(insertAtSelection("", { start: 9 }, "🔥")).toEqual({ text: "🔥", caret: 2 });
  });
});

describe("deleteBeforeCaret", () => {
  it("removes whole emoji sequences and plain characters", () => {
    for (const emoji of ["😀", "👍🏽", "❤️", "👨‍👩‍👧‍👦", "🧑🏻‍💻", "🇯🇴", "1️⃣", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "🏳️‍🌈", "👩🏻‍❤️‍💋‍👨🏼"]) {
      expect(deleteBeforeCaret("hi" + emoji, { start: ("hi" + emoji).length }), emoji).toEqual({ text: "hi", caret: 2 });
    }
    expect(deleteBeforeCaret("🇯🇴🇵🇸", { start: 8 })).toEqual({ text: "🇯🇴", caret: 4 });
    expect(deleteBeforeCaret("abc", { start: 2 })).toEqual({ text: "ac", caret: 1 });
    expect(deleteBeforeCaret("مرحبا", { start: 5 })).toEqual({ text: "مرحب", caret: 4 });
    expect(deleteBeforeCaret("", { start: 0 })).toEqual({ text: "", caret: 0 });
    expect(deleteBeforeCaret("hello", { start: 1, end: 4 })).toEqual({ text: "ho", caret: 1 });
  });
});
