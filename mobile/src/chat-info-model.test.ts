import { describe, expect, it } from "vitest";
import type { LocalMessage } from "../../frontend/lib/crypto/types";
import { encodeFilePayload, encodeImagePayload, encodeVideoPayload, encodeVoicePayload } from "../../frontend/lib/chat-payload";
import {
  adminCount, boardStats, confirmCopy, directMembers, findRowIndex, indexAfterDelete, mediaCounts, mediaItems, memberPlan, neighbourMedia, planJump,
  type InfoMember,
} from "./chat-info-model";

const member = (userId: string, role: "ADMIN" | "MEMBER"): InfoMember => ({ userId, username: userId, displayName: null, role });
const msg = (id: string, plaintext: string, createdAt: string, extra: Partial<LocalMessage> = {}): LocalMessage => ({ id, conversationId: "c", senderDeviceId: "d", fromMe: false, plaintext, createdAt, ...extra });
const base = { id: "123e4567-e89b-42d3-a456-426614174000", k: "A".repeat(44), n: "B".repeat(16), bytes: 100 };
const media = (kind: "IMG" | "FILE" | "VOICE" | "VIDEO") =>
  kind === "IMG" ? encodeImagePayload({ ...base, mime: "image/png" }) :
  kind === "VIDEO" ? encodeVideoPayload({ ...base, mime: "video/mp4", duration: 3 }) :
  kind === "VOICE" ? encodeVoicePayload({ ...base, mime: "audio/mp4", duration: 3 }) :
  encodeFilePayload({ ...base, name: "notes.txt", mime: "text/plain", containsExternalLinks: false });

describe("member plans", () => {
  const members = [member("a", "ADMIN"), member("b", "ADMIN"), member("c", "MEMBER")];
  it("lets an admin promote members and demote or remove other admins", () => {
    expect(memberPlan({ members, selfUserId: "a", targetUserId: "c" })).toMatchObject({ canPromote: true, canDemote: false, canRemove: true });
    expect(memberPlan({ members, selfUserId: "a", targetUserId: "b" })).toMatchObject({ canPromote: false, canDemote: true, canRemove: true });
  });
  it("gives regular members and direct chats no powers", () => {
    expect(memberPlan({ members, selfUserId: "c", targetUserId: "a" })).toMatchObject({ canPromote: false, canDemote: false, canRemove: false });
    expect(memberPlan({ members, selfUserId: "a", targetUserId: "c", group: false })).toMatchObject({ canRemove: false });
    expect(memberPlan({ members, selfUserId: "a", targetUserId: "zzz" }).canRemove).toBe(false);
  });
  it("never lets the last admin step down or be removed", () => {
    const solo = [member("a", "ADMIN"), member("c", "MEMBER")];
    const plan = memberPlan({ members: solo, selfUserId: "a", targetUserId: "a" });
    expect(plan.canDemote).toBe(false);
    expect(plan.canRemove).toBe(false);
    expect(plan.blocked).toMatch(/only admin/);
    expect(memberPlan({ members, selfUserId: "a", targetUserId: "a" }).canDemote).toBe(true);
    expect(adminCount(solo)).toBe(1);
  });
  it("words each confirmation", () => {
    expect(confirmCopy("remove", "Sam").destructive).toBe(true);
    expect(confirmCopy("promote", "Sam").title).toContain("Sam");
    expect(confirmCopy("promote", "Sam").destructive).toBe(false);
  });
  it("builds the two people of a direct chat", () => {
    const list = directMembers({ peer: { id: "p", username: "pat", displayName: "Pat" } }, "me");
    expect(list.map((item) => item.userId)).toEqual(["me", "p"]);
    expect(list.every((item) => item.role === "MEMBER")).toBe(true);
  });
});

describe("media list", () => {
  const messages = [
    msg("1", "hello", "2026-12-01T10:00:00Z"),
    msg("2", media("IMG"), "2026-12-01T11:00:00Z"),
    msg("3", media("FILE"), "2026-12-02T09:00:00Z"),
    msg("4", media("VOICE"), "2026-12-03T09:00:00Z"),
    msg("5", media("VIDEO"), "2026-12-03T10:00:00Z"),
  ];
  it("lists media newest first and filters by kind", () => {
    const all = mediaItems(messages);
    expect(all.map((item) => item.message.id)).toEqual(["5", "4", "3", "2"]);
    expect(mediaItems(messages, "photos").map((item) => item.message.id)).toEqual(["2"]);
    expect(mediaItems(messages, "files").map((item) => item.kind)).toEqual(["file"]);
    expect(mediaCounts(messages)).toEqual({ all: 4, photos: 1, videos: 1, audio: 1, files: 1 });
  });
  it("walks neighbours and recovers after a delete", () => {
    const items = mediaItems(messages);
    expect(neighbourMedia(items, "4", 1)?.message.id).toBe("3");
    expect(neighbourMedia(items, "5", -1)).toBeNull();
    expect(neighbourMedia(items, "2", 1)).toBeNull();
    expect(indexAfterDelete(4, 3)).toBe(2);
    expect(indexAfterDelete(4, 0)).toBe(0);
    expect(indexAfterDelete(1, 0)).toBe(-1);
  });
});

describe("show in chat", () => {
  const rows = [
    { kind: "message", message: { id: "m3" } },
    { kind: "date" },
    { kind: "message", message: { id: "m2", logicalMessageId: "L2" } },
    { kind: "message", message: { id: "m1" } },
  ];
  it("finds a row by id or logical id and reports unloaded messages", () => {
    expect(findRowIndex(rows, "m2")).toBe(2);
    expect(findRowIndex(rows, "L2")).toBe(2);
    expect(planJump(rows, "m1")).toEqual({ action: "scroll", index: 3 });
    expect(planJump(rows, "old")).toEqual({ action: "not-loaded" });
  });
});

describe("board stats", () => {
  it("counts real messages and ignores system lines", () => {
    const stats = boardStats([
      msg("1", "hi", "2026-12-01T10:00:00Z", { senderUserId: "a" }),
      msg("2", "yo", "2026-12-02T10:00:00Z", { senderUserId: "a" }),
      msg("3", "me", "2026-12-03T10:00:00Z", { fromMe: true }),
      msg("4", "PM1SYS:" + JSON.stringify({ event: "created", actor: "x" }), "2026-11-01T10:00:00Z"),
    ], "me");
    expect(stats.messages).toBe(3);
    expect(stats.bySender[0]).toEqual({ key: "a", count: 2 });
    expect(stats.firstAt).toBe(Date.parse("2026-12-01T10:00:00Z"));
    expect(stats.lastAt).toBe(Date.parse("2026-12-03T10:00:00Z"));
  });
});
