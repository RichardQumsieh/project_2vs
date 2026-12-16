import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
const { RECEIPTS_START, UNREAD_CAP, countUnread, laterOf, memberState, nextReadAt, receiptView, unreadSince } = await import("../src/direct-receipts.ts");
after(async () => {
  const { prisma } = await import("../src/db.ts");
  await prisma.$disconnect().catch(() => undefined);
});

const t = (iso: string) => new Date(iso);
const state = (over: Partial<ReturnType<typeof memberState>> = {}) => ({
  userId: "u", joinedAt: t("2026-01-01T00:00:00Z"), directReadAt: null, directDeliveredAt: null, readReceipts: true, ...over,
});

describe("direct receipts", () => {
  it("shows read status only when both people share it", () => {
    const viewer = state({ userId: "me" });
    const peer = state({ userId: "them", directDeliveredAt: t("2026-12-16T10:00:00Z"), directReadAt: t("2026-12-16T09:00:00Z") });
    assert.equal(receiptView(viewer, peer).peerReadAt, "2026-12-16T09:00:00.000Z");
    assert.equal(receiptView({ ...viewer, readReceipts: false }, peer).peerReadAt, null);
    assert.equal(receiptView(viewer, { ...peer, readReceipts: false }).peerReadAt, null);
    // Delivery ticks stay either way.
    assert.equal(receiptView({ ...viewer, readReceipts: false }, peer).peerDeliveredAt, "2026-12-16T10:00:00.000Z");
    assert.equal(receiptView({ ...viewer, readReceipts: false }, peer).enabled, false);
  });

  it("never reports read without delivered", () => {
    const peer = state({ directReadAt: t("2026-12-16T11:00:00Z"), directDeliveredAt: t("2026-12-16T10:00:00Z") });
    assert.equal(receiptView(state(), peer).peerDeliveredAt, "2026-12-16T11:00:00.000Z");
  });

  it("moves the read cursor forward only, and never into the future", () => {
    const now = t("2026-12-16T12:00:00Z");
    assert.equal(nextReadAt(null, undefined, now).toISOString(), now.toISOString());
    assert.equal(nextReadAt(null, t("2026-12-17T00:00:00Z"), now).toISOString(), now.toISOString());
    assert.equal(nextReadAt(t("2026-12-16T11:00:00Z"), t("2026-12-16T10:00:00Z"), now).toISOString(), "2026-12-16T11:00:00.000Z");
    assert.equal(nextReadAt(t("2026-12-16T09:00:00Z"), t("2026-12-16T10:00:00Z"), now).toISOString(), "2026-12-16T10:00:00.000Z");
  });

  it("counts old chats from the launch moment, not their whole history", () => {
    assert.equal(unreadSince(state()).toISOString(), RECEIPTS_START.toISOString());
    assert.equal(unreadSince(state({ directReadAt: t("2026-12-20T00:00:00Z") })).toISOString(), "2026-12-20T00:00:00.000Z");
    assert.equal(laterOf(null, null), null);
  });

  it("counts each logical message once across device envelopes, capped", () => {
    const rows = [
      { conversationId: "a", logicalMessageId: "m1", id: "1", createdAt: t("2026-12-16T10:00:00Z") },
      { conversationId: "a", logicalMessageId: "m1", id: "2", createdAt: t("2026-12-16T10:00:00Z") },
      { conversationId: "a", logicalMessageId: "m2", id: "3", createdAt: t("2026-12-16T11:00:00Z") },
      { conversationId: "b", logicalMessageId: null, id: "4", createdAt: t("2026-12-16T09:00:00Z") },
    ];
    const counts = countUnread(rows);
    assert.equal(counts.get("a")?.count, 2);
    assert.equal(counts.get("a")?.latest.toISOString(), "2026-12-16T11:00:00.000Z");
    assert.equal(counts.get("b")?.count, 1);
    const many = Array.from({ length: UNREAD_CAP + 20 }, (_, index) => ({ conversationId: "c", logicalMessageId: "x" + index, id: String(index), createdAt: t("2026-12-16T10:00:00Z") }));
    assert.equal(countUnread(many).get("c")?.count, UNREAD_CAP);
  });

  it("treats a missing setting as on", () => {
    assert.equal(memberState({ userId: "u", joinedAt: new Date(), user: null }).readReceipts, true);
    assert.equal(memberState({ userId: "u", joinedAt: new Date(), user: { readReceipts: false } }).readReceipts, false);
  });
});
