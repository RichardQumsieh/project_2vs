import { describe, expect, it } from "vitest";
import type { Conversation } from "./api";
import { mergeInboxRows, mergeRequestRows } from "./inbox-rows";

const row = (id: string, extra: Partial<Conversation> = {}): Conversation => ({
  id, type: "DIRECT", updatedAt: "2026-12-26T10:00:00Z", lastMessageAt: "2026-12-26T10:00:00Z", unreadCount: 0,
  peer: { id: "u" + id, username: "user" + id, displayName: "User " + id, avatarUrl: null },
  ...extra,
});

describe("mergeInboxRows", () => {
  it("returns the previous array when a reload changed nothing visible", () => {
    const previous = [row("a"), row("b")];
    const next = [row("a"), row("b")];
    expect(mergeInboxRows(previous, next)).toBe(previous);
  });

  it("reuses unchanged rows and replaces changed ones", () => {
    const previous = [row("a"), row("b")];
    const merged = mergeInboxRows(previous, [row("b", { unreadCount: 2 }), row("a"), row("c")]);
    expect(merged).not.toBe(previous);
    expect(merged.map((item) => item.id)).toEqual(["b", "a", "c"]);
    expect(merged[0]).not.toBe(previous[1]);
    expect(merged[0].unreadCount).toBe(2);
    expect(merged[1]).toBe(previous[0]);
  });

  it("notices new messages, unread counts, names and peer status", () => {
    const previous = [row("a")];
    expect(mergeInboxRows(previous, [row("a", { lastMessageAt: "2026-12-26T11:00:00Z" })])).not.toBe(previous);
    expect(mergeInboxRows(previous, [row("a", { updatedAt: "2026-12-26T11:00:00Z" })])).not.toBe(previous);
    expect(mergeInboxRows(previous, [row("a", { unreadCount: 1 })])).not.toBe(previous);
    expect(mergeInboxRows(previous, [row("a", { peer: { id: "ua", username: "usera", displayName: "Renamed", avatarUrl: null } })])).not.toBe(previous);
    expect(mergeInboxRows(previous, [])).toEqual([]);
  });

  it("keeps message requests when unchanged", () => {
    const previous = [row("r")];
    expect(mergeRequestRows(previous, [row("r")])).toBe(previous);
    expect(mergeRequestRows(previous, [])).toEqual([]);
  });
});
