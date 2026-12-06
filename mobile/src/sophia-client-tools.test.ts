import { describe, expect, it } from "vitest";
import { ConfirmGate, chatLabel, deliverySummary, needsConfirm, recentForModel, resolveChat, runClientTools, type ChatCandidate } from "./sophia-client-tools";

const chats: ChatCandidate[] = [
  { id: "c1", type: "DIRECT", peer: { username: "ada", displayName: "Ada Lovelace" }, lastMessageAt: "2026-12-05T10:00:00Z" },
  { id: "c2", type: "DIRECT", peer: { username: "adam", displayName: "Adam Smith" }, lastMessageAt: "2026-12-04T10:00:00Z" },
  { id: "c3", type: "GROUP", title: "Family", lastMessageAt: "2026-12-03T10:00:00Z" },
  { id: "c4", type: "DIRECT", peer: { username: "sara.k", displayName: "Sara Khoury" } },
  { id: "c5", type: "DIRECT", peer: { username: "sara.m", displayName: "Sara Mansour" } },
];

describe("resolveChat", () => {
  it("prefers exact and first-name matches", () => {
    expect(resolveChat("Ada", chats)).toEqual({ kind: "match", chat: chats[0] });
    expect(resolveChat("@adam", chats)).toEqual({ kind: "match", chat: chats[1] });
    expect(resolveChat("family", chats)).toEqual({ kind: "match", chat: chats[2] });
    expect(resolveChat("c4", chats)).toEqual({ kind: "match", chat: chats[3] });
  });
  it("reports ambiguity and misses", () => {
    const sara = resolveChat("Sara", chats);
    expect(sara.kind).toBe("ambiguous");
    expect(resolveChat("Zed", chats).kind).toBe("none");
  });
  it("falls back to the open chat when no name is given", () => {
    expect(resolveChat(undefined, chats, "c3")).toEqual({ kind: "match", chat: chats[2] });
    expect(resolveChat("", chats, null).kind).toBe("none");
  });
  it("labels chats", () => {
    expect(chatLabel(chats[0]!)).toBe("Ada Lovelace");
    expect(chatLabel(chats[2]!)).toBe("Family");
  });
});

describe("send confirm", () => {
  it("asks unless auto-send is on, and always asks for calls", () => {
    expect(needsConfirm("send_message", false)).toBe(true);
    expect(needsConfirm("send_message", true)).toBe(false);
    expect(needsConfirm("send_media", true)).toBe(false);
    expect(needsConfirm("start_call", true)).toBe(true);
    expect(needsConfirm("open_chat", false)).toBe(false);
  });

  it("waits for the tap and resolves with the answer", async () => {
    const gate = new ConfirmGate();
    const seen: Array<string | null> = [];
    gate.subscribe((request) => seen.push(request?.id ?? null));
    const pending = gate.ask({ id: "a", tool: "send_message", chatName: "Ada", text: "hi" }, false);
    expect(gate.current?.text).toBe("hi");
    gate.edit("hi there");
    expect(gate.current?.text).toBe("hi there");
    gate.answer(true);
    await expect(pending).resolves.toBe(true);
    expect(gate.current).toBeNull();
    expect(seen).toEqual(["a", "a", null]);
  });

  it("never blocks when auto-send is allowed, and cancels a replaced request", async () => {
    const gate = new ConfirmGate();
    await expect(gate.ask({ id: "x", tool: "send_message", chatName: "Ada" }, true)).resolves.toBe(true);
    const first = gate.ask({ id: "1", tool: "send_message", chatName: "Ada" }, false);
    const second = gate.ask({ id: "2", tool: "send_media", chatName: "Ada" }, false);
    await expect(first).resolves.toBe(false);
    gate.answer(false);
    await expect(second).resolves.toBe(false);
  });
});

describe("runClientTools", () => {
  it("turns errors and missing handlers into honest results", async () => {
    const results = await runClientTools([
      { id: "1", name: "list_chats", args: {} },
      { id: "2", name: "open_chat", args: { chat: "Zed" } },
      { id: "3", name: "start_call", args: { chat: "Ada" } },
    ], {
      list_chats: async () => ({ ok: true, summary: "3 chats" }),
      open_chat: async () => { throw new Error("No chat called Zed"); },
    });
    expect(results.map((result) => result.ok)).toEqual([true, false, false]);
    expect(results[1]!.error).toBe("No chat called Zed");
    expect(results[2]!.summary).toMatch(/isn't available/);
  });

  it("describes deliveries truthfully", () => {
    expect(deliverySummary({ status: "sent" }, "Ada").ok).toBe(true);
    expect(deliverySummary({ status: "cancelled" }, "Ada").ok).toBe(false);
    expect(deliverySummary({ status: "locked" }, "Ada").error).toMatch(/secure messages/);
    expect(deliverySummary({ status: "queued" }, "Ada", "video").summary).toMatch(/queued/);
  });

  it("trims chat reads", () => {
    const lines = recentForModel(Array.from({ length: 40 }, (_, i) => ({ fromMe: i % 2 === 0, sender: "Ada", text: `m${i}`, at: "" })), 5);
    expect(lines).toHaveLength(5);
    expect(lines[4]!.text).toBe("m39");
    expect(lines[4]!.from).toBe("Ada");
  });
});
