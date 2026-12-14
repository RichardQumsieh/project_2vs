import { describe, expect, it } from "vitest";
import type { LocalMessage } from "../../frontend/lib/crypto/types";
import {
  SOCKET_SAFETY_POLL_MS,
  cachedThread,
  createSerialQueue,
  forgetThreads,
  isWireForDevice,
  optimisticMessage,
  reconnectDelay,
  rememberThread,
  sameMessageList,
  shouldPoll,
} from "./thread-cache";

const msg = (id: string, plaintext = "hi", createdAt = "2026-12-15T00:00:00.000Z"): LocalMessage => ({
  id, conversationId: "c1", senderDeviceId: "d2", fromMe: false, plaintext, createdAt,
});

describe("sameMessageList", () => {
  it("treats an identical poll result as unchanged so the list doesn't re-render", () => {
    expect(sameMessageList([msg("a"), msg("b")], [msg("a"), msg("b")])).toBe(true);
  });
  it("notices new, edited, reordered or re-attributed messages", () => {
    expect(sameMessageList([msg("a")], [msg("a"), msg("b")])).toBe(false);
    expect(sameMessageList([msg("a", "x")], [msg("a", "y")])).toBe(false);
    expect(sameMessageList([msg("a"), msg("b")], [msg("b"), msg("a")])).toBe(false);
    expect(sameMessageList([msg("a")], [{ ...msg("a"), senderUserId: "u2" }])).toBe(false);
  });
});

describe("thread memory cache", () => {
  it("returns the last messages for an instant reopen while unlocked", () => {
    forgetThreads();
    rememberThread("c1", [msg("a")]);
    expect(cachedThread("c1", true).map((m) => m.id)).toEqual(["a"]);
    expect(cachedThread("c2", true)).toEqual([]);
  });
  it("wipes every cached plaintext as soon as the vault is locked", () => {
    rememberThread("c1", [msg("a")]);
    expect(cachedThread("c1", false)).toEqual([]);
    expect(cachedThread("c1", true)).toEqual([]);
  });
  it("keeps at most the newest 100 messages and 12 chats", () => {
    forgetThreads();
    rememberThread("big", Array.from({ length: 150 }, (_, i) => msg(String(i).padStart(3, "0"))));
    expect(cachedThread("big", true)).toHaveLength(100);
    expect(cachedThread("big", true)[0]?.id).toBe("050");
    for (let i = 0; i < 13; i += 1) rememberThread("t" + i, [msg("x")]);
    expect(cachedThread("big", true)).toEqual([]);
    expect(cachedThread("t12", true)).toHaveLength(1);
  });
});

describe("pushed envelopes", () => {
  it("only ingests this device's copy", () => {
    expect(isWireForDevice({ recipientDeviceId: "me", senderDeviceId: "peer" }, "me")).toBe(true);
    expect(isWireForDevice({ recipientDeviceId: "my-tablet", senderDeviceId: "peer" }, "me")).toBe(false);
    expect(isWireForDevice({ recipientDeviceId: null, senderDeviceId: "peer" }, "me")).toBe(true);
    expect(isWireForDevice({ recipientDeviceId: null, senderDeviceId: "me" }, "me")).toBe(false);
  });
});

describe("polling with a live socket", () => {
  it("polls every tick without a socket and only as a safety net with one", () => {
    expect(shouldPoll(false, 0, 1)).toBe(true);
    expect(shouldPoll(true, 0, SOCKET_SAFETY_POLL_MS - 1)).toBe(false);
    expect(shouldPoll(true, 0, SOCKET_SAFETY_POLL_MS)).toBe(true);
  });
  it("backs off reconnects up to 15 s", () => {
    expect([0, 1, 2, 3, 4, 10].map(reconnectDelay)).toEqual([1000, 2000, 4000, 8000, 15000, 15000]);
  });
});

describe("serial send queue", () => {
  it("runs sends in order and never drops one queued behind a busy send", async () => {
    const queue = createSerialQueue();
    const order: string[] = [];
    let done!: () => void;
    const gate = new Promise<void>((resolve) => { done = resolve; });
    const release = () => { order.push("a"); done(); };
    const first = queue.run(() => gate);
    const second = queue.run(async () => { order.push("b"); return "b"; });
    const third = queue.run(async () => { order.push("c"); throw new Error("boom"); });
    const fourth = queue.run(async () => { order.push("d"); });
    expect(queue.size).toBe(4);
    release();
    await first;
    expect(await second).toBe("b");
    await expect(third).rejects.toThrow("boom");
    await fourth;
    expect(order).toEqual(["a", "b", "c", "d"]);
  });
});

describe("optimistic bubble", () => {
  it("renders as my own message with the id the encrypted send will reuse", () => {
    const local = optimisticMessage({ id: "m1", conversationId: "c1", plaintext: "yo", createdAt: "t" }, "u1");
    expect(local).toMatchObject({ id: "m1", logicalMessageId: "m1", fromMe: true, senderUserId: "u1", plaintext: "yo" });
  });
});
