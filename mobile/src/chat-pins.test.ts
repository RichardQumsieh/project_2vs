import { describe, expect, it, vi } from "vitest";

vi.mock("./api", () => ({ request: vi.fn() }));

import {
  MAX_ACTIVE_PINS,
  clampPinIndex,
  isPinActive,
  isPinned,
  msUntilNextExpiry,
  nextPinIndex,
  notePinsFrame,
  onPinsUpdated,
  pinDurationMs,
  pinExpiryFor,
  pinRemaining,
  visiblePins,
  type ChatPin,
} from "./chat-pins";

const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-26T12:00:00Z");

function pin(n: number, createdOffsetH: number, expiresAt: string | null): ChatPin {
  return {
    id: "pin-" + n,
    conversationId: "chat",
    messageKey: "msg-" + n,
    pinnedByUserId: "alice",
    createdAt: new Date(T0 + createdOffsetH * HOUR).toISOString(),
    expiresAt,
  };
}

describe("pinned messages: durations", () => {
  it("maps each choice to its length", () => {
    expect(pinDurationMs("24h")).toBe(24 * HOUR);
    expect(pinDurationMs("7d")).toBe(7 * 24 * HOUR);
    expect(pinDurationMs("30d")).toBe(30 * 24 * HOUR);
    expect(pinDurationMs("forever")).toBeNull();
  });

  it("computes the expiry instant, and forever never expires", () => {
    expect(pinExpiryFor("24h", T0)).toBe(new Date(T0 + 24 * HOUR).toISOString());
    expect(pinExpiryFor("30d", T0)).toBe(new Date(T0 + 30 * 24 * HOUR).toISOString());
    expect(pinExpiryFor("forever", T0)).toBeNull();
    const forever = pin(1, 0, null);
    expect(isPinActive(forever, T0 + 10_000 * 24 * HOUR)).toBe(true);
  });

  it("treats a pin as expired exactly at its expiry time", () => {
    const p = pin(1, 0, pinExpiryFor("24h", T0));
    expect(isPinActive(p, T0 + 24 * HOUR - 1)).toBe(true);
    expect(isPinActive(p, T0 + 24 * HOUR)).toBe(false);
  });
});

describe("pinned messages: visible list", () => {
  it("hides expired pins on the device, newest first, max 3", () => {
    const pins = [
      pin(1, -5, new Date(T0 - 1).toISOString()),
      pin(2, -4, null),
      pin(3, -3, new Date(T0 + HOUR).toISOString()),
      pin(4, -2, null),
      pin(5, -1, null),
    ];
    const visible = visiblePins(pins, T0);
    expect(visible.map((p) => p.messageKey)).toEqual(["msg-5", "msg-4", "msg-3"]);
    expect(visible.length).toBe(MAX_ACTIVE_PINS);
    expect(isPinned(pins, "msg-1", T0)).toBe(false);
    expect(isPinned(pins, "msg-2", T0)).toBe(true);
  });

  it("schedules the next local expiry", () => {
    const pins = [pin(1, 0, new Date(T0 + 5 * HOUR).toISOString()), pin(2, 0, new Date(T0 + 2 * HOUR).toISOString()), pin(3, 0, null)];
    expect(msUntilNextExpiry(pins, T0)).toBe(2 * HOUR);
    expect(msUntilNextExpiry([pin(3, 0, null)], T0)).toBeNull();
  });

  it("cycles through pins and keeps the index valid", () => {
    expect(nextPinIndex(0, 3)).toBe(1);
    expect(nextPinIndex(2, 3)).toBe(0);
    expect(nextPinIndex(0, 1)).toBe(0);
    expect(nextPinIndex(0, 0)).toBe(0);
    expect(clampPinIndex(2, 2)).toBe(1);
    expect(clampPinIndex(1, 0)).toBe(0);
  });

  it("describes the remaining time coarsely", () => {
    expect(pinRemaining({ expiresAt: null }, T0)).toEqual({ kind: "forever" });
    expect(pinRemaining({ expiresAt: new Date(T0 + 7 * 24 * HOUR).toISOString() }, T0)).toEqual({ kind: "days", value: 7 });
    expect(pinRemaining({ expiresAt: new Date(T0 + 3 * HOUR).toISOString() }, T0)).toEqual({ kind: "hours", value: 3 });
    expect(pinRemaining({ expiresAt: new Date(T0 + 20_000).toISOString() }, T0)).toEqual({ kind: "minutes", value: 1 });
  });
});

describe("pinned messages: realtime", () => {
  it("forwards pins:updated frames for the right chat only", () => {
    const seen: (ChatPin[] | null)[] = [];
    const off = onPinsUpdated("chat", (pins) => seen.push(pins));
    expect(notePinsFrame({ type: "message", conversationId: "chat" })).toBe(false);
    expect(notePinsFrame({ type: "pins:updated", conversationId: "other", pins: [] })).toBe(true);
    expect(notePinsFrame({ type: "pins:updated", conversationId: "chat", pins: [pin(1, 0, null)] })).toBe(true);
    off();
    notePinsFrame({ type: "pins:updated", conversationId: "chat", pins: [] });
    expect(seen.length).toBe(1);
    expect(seen[0]?.[0]?.messageKey).toBe("msg-1");
  });
});
