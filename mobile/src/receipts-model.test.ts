import { describe, expect, it } from "vitest";
import { arrivedIncoming, badgeText, firstUnreadId, readThroughFor, tickFor, unreadTotal } from "./receipts-model";

const r = (over: Partial<{ peerDeliveredAt: string | null; peerReadAt: string | null }> = {}) => ({ enabled: true, myReadAt: null, peerDeliveredAt: null, peerReadAt: null, ...over });
const mine = (createdAt: string) => ({ fromMe: true, createdAt });

describe("ticks", () => {
  it("goes sent, delivered, read", () => {
    const at = "2026-12-16T10:00:00.000Z";
    expect(tickFor(mine(at), r(), false)).toBe("sent");
    expect(tickFor(mine(at), r({ peerDeliveredAt: at }), false)).toBe("delivered");
    expect(tickFor(mine(at), r({ peerDeliveredAt: at, peerReadAt: "2026-12-16T10:05:00.000Z" }), false)).toBe("read");
    expect(tickFor(mine("2026-12-16T11:00:00.000Z"), r({ peerDeliveredAt: at, peerReadAt: at }), false)).toBe("sent");
  });
  it("shows nothing for pending or incoming messages", () => {
    expect(tickFor(mine("2026-12-16T10:00:00.000Z"), r(), true)).toBeNull();
    expect(tickFor({ fromMe: false, createdAt: "2026-12-16T10:00:00.000Z" }, r(), false)).toBeNull();
    expect(tickFor(mine("2026-12-16T10:00:00.000Z"), undefined, false)).toBe("sent");
  });
});

describe("read cursor and divider", () => {
  const msgs = [
    { id: "1", fromMe: false, createdAt: "2026-12-16T09:00:00.000Z" },
    { id: "2", fromMe: true, createdAt: "2026-12-16T09:30:00.000Z" },
    { id: "3", fromMe: false, createdAt: "2026-12-16T10:00:00.000Z" },
  ];
  it("reports the newest incoming message once", () => {
    expect(readThroughFor(msgs, null)).toBe("2026-12-16T10:00:00.000Z");
    expect(readThroughFor(msgs, "2026-12-16T10:00:00.000Z")).toBeNull();
    expect(readThroughFor(msgs.filter((m) => m.fromMe), null)).toBeNull();
  });
  it("puts the divider above the first unread incoming message", () => {
    expect(firstUnreadId(msgs, "2026-12-16T09:10:00.000Z", 1)).toBe("3");
    expect(firstUnreadId(msgs, "2026-12-16T08:00:00.000Z", 2)).toBe("1");
    expect(firstUnreadId(msgs, null, 1)).toBe("3");
    expect(firstUnreadId(msgs, null, 5)).toBe("1");
    expect(firstUnreadId(msgs, "2026-12-16T09:10:00.000Z", 0)).toBeNull();
    expect(firstUnreadId([{ id: "s", fromMe: false, createdAt: "2026-12-16T11:00:00.000Z", plaintext: "PM1SYS:{}" }], null, 1)).toBeNull();
  });
  it("counts only incoming arrivals for the jump button", () => {
    expect(arrivedIncoming(msgs, "1")).toBe(1);
    expect(arrivedIncoming(msgs, null)).toBe(0);
  });
  it("totals unread messages for the tab", () => {
    expect(unreadTotal([{ unreadCount: 3 }, {}, { unreadCount: 120 }])).toBe(123);
    expect(badgeText(123)).toBe("99+");
    expect(badgeText(7)).toBe("7");
  });
});
