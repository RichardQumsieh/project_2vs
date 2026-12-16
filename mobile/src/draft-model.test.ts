import { describe, expect, it } from "vitest";
import { DRAFT_MAX_CHATS, draftPreview, parseDrafts, withDraft } from "./draft-model";

const now = new Date("2026-12-16T06:00:00Z");

describe("chat drafts", () => {
  it("saves, replaces and clears a chat's draft", () => {
    let map = withDraft({}, "a", "Hello there", now);
    expect(map.a?.text).toBe("Hello there");
    map = withDraft(map, "a", "Hello again", now);
    expect(map.a?.text).toBe("Hello again");
    map = withDraft(map, "a", "   ", now);
    expect(map.a).toBeUndefined();
  });
  it("keeps only the newest chats", () => {
    let map = {};
    for (let i = 0; i < DRAFT_MAX_CHATS + 5; i += 1) map = withDraft(map, "c" + i, "x", new Date(now.getTime() + i * 1000));
    expect(Object.keys(map)).toHaveLength(DRAFT_MAX_CHATS);
    expect(Object.keys(map)).not.toContain("c0");
    expect(Object.keys(map)).toContain("c" + (DRAFT_MAX_CHATS + 4));
  });
  it("shows one tidy line in the Inbox", () => {
    expect(draftPreview("  see you\n\nat   8  ")).toBe("see you at 8");
    expect(draftPreview("x".repeat(200))).toHaveLength(90);
  });
  it("ignores damaged storage", () => {
    expect(parseDrafts(null)).toEqual({});
    expect(parseDrafts("not json")).toEqual({});
    expect(parseDrafts(JSON.stringify({ a: { text: "hi", updatedAt: "2026" }, b: { text: 3 } }))).toEqual({ a: { text: "hi", updatedAt: "2026" } });
  });
});
