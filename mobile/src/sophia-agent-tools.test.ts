import { describe, expect, it, vi } from "vitest";
import type { AgentTurnResponse, PendingClientCall, SophiaMedia } from "./sophia-agent-api";
import { buildToolHandlers, driveTurn, type ToolDeps } from "./sophia-agent-tools";
import { runClientTools, type ChatCandidate } from "./sophia-client-tools";
import type { ThreadHandle } from "./thread-bridge";

const ada: ChatCandidate = { id: "c-ada", type: "DIRECT", peer: { username: "ada", displayName: "Ada Lovelace" }, lastMessageAt: "2026-12-05T10:00:00Z" };
const team: ChatCandidate = { id: "c-team", type: "GROUP", title: "Design team", lastMessageAt: "2026-12-04T10:00:00Z" };

function media(over: Partial<SophiaMedia> = {}): SophiaMedia {
  return {
    id: "11111111-1111-4111-8111-111111111111", kind: "video", status: "ready", progress: 100, prompt: "rainy night street", mime: "video/mp4",
    bytes: 1000, durationSeconds: 6, error: null, saved: false, sendable: true, fileUrl: "/sophia/media/x/file", expiresAt: "2026-12-06T00:00:00Z", createdAt: "2026-12-05T00:00:00Z",
    ...over,
  };
}

function setup(over: Partial<ToolDeps> = {}) {
  let open: string | null = null;
  const sent: string[] = [];
  const thread: ThreadHandle = { conversationId: "c-ada", isLocked: () => false, send: vi.fn(async (plaintext: string) => { sent.push(plaintext); return "sent" as const; }), setDraft: vi.fn() };
  const deps: ToolDeps = {
    loadChats: async () => [ada, team],
    openChatId: () => open,
    openMini: (chat) => { open = chat.id; },
    closeMini: () => { open = null; },
    isUnlocked: () => true,
    readMessages: async () => [{ fromMe: false, sender: "Ada", text: "see you at 8?", at: "2026-12-05T09:00:00Z" }],
    showDraft: vi.fn(),
    confirm: async () => ({ approved: true }),
    waitForThread: async () => thread,
    getMedia: async () => media(),
    waitForMedia: async () => media(),
    encodeMedia: async (_chat, item, caption) => `media:${item.id}:${caption}`,
    setSetting: vi.fn(),
    startCall: vi.fn(async () => undefined),
    ...over,
  };
  const call = (name: PendingClientCall["name"], args: Record<string, unknown>) => runClientTools([{ id: "t1", name, args }], buildToolHandlers(deps)).then((results) => results[0]!);
  return { deps, call, sent, thread, isOpen: () => open };
}

describe("phone tools", () => {
  it("opens a chat by first name in the mini window", async () => {
    const { call, isOpen } = setup();
    const result = await call("open_chat", { chat: "ada" });
    expect(result.ok).toBe(true);
    expect(result.summary).toContain("Ada Lovelace");
    expect(isOpen()).toBe("c-ada");
  });

  it("reports an unknown chat honestly instead of pretending", async () => {
    const { call } = setup();
    const result = await call("open_chat", { chat: "Zed" });
    expect(result.ok).toBe(false);
    expect(result.summary).toContain("No chat matches");
  });

  it("sends a message through the encrypted thread after the tap, and says it was sent", async () => {
    const confirm = vi.fn(async () => ({ approved: true, text: "On my way!" }));
    const { call, sent } = setup({ confirm });
    const result = await call("send_message", { chat: "Ada", text: "on my way" });
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ tool: "send_message", chatName: "Ada Lovelace" }));
    expect(sent).toEqual(["On my way!"]);
    expect(result).toMatchObject({ ok: true, data: { status: "sent" } });
  });

  it("does not send when they cancel the confirm", async () => {
    const { call, sent } = setup({ confirm: async () => ({ approved: false }) });
    const result = await call("send_message", { chat: "Ada", text: "hi" });
    expect(sent).toEqual([]);
    expect(result).toMatchObject({ ok: false, data: { status: "cancelled" } });
  });

  it("says locked when the vault is locked, and never sends", async () => {
    const { call, sent } = setup({ isUnlocked: () => false });
    const result = await call("send_message", { chat: "Ada", text: "hi" });
    expect(sent).toEqual([]);
    expect(result).toMatchObject({ ok: false, data: { status: "locked" } });
  });

  it("reports queued when the send is encrypted but offline", async () => {
    const thread: ThreadHandle = { conversationId: "c-ada", isLocked: () => false, send: async () => "queued", setDraft: () => undefined };
    const { call } = setup({ waitForThread: async () => thread });
    expect(await call("send_message", { chat: "Ada", text: "hi" })).toMatchObject({ ok: true, data: { status: "queued" } });
  });

  it("fails honestly when the chat window never mounts", async () => {
    const { call } = setup({ waitForThread: async () => null });
    expect(await call("send_message", { chat: "Ada", text: "hi" })).toMatchObject({ ok: false, data: { status: "failed" } });
  });

  it("sends generated media as an encrypted attachment with the edited caption", async () => {
    const { call, sent } = setup({ confirm: async () => ({ approved: true, text: "for you" }) });
    const result = await call("send_media", { media_id: media().id, chat: "Design team" });
    expect(sent).toEqual([`media:${media().id}:for you`]);
    expect(result.summary).toContain("Sent the video to Design team");
  });

  it("refuses to send media that is still rendering, failed or too large", async () => {
    expect((await setup({ getMedia: async () => media({ status: "pending", progress: 40 }) }).call("send_media", { media_id: "m", chat: "Ada" })).error).toContain("wait_for_media");
    expect((await setup({ getMedia: async () => media({ status: "failed", error: "Refused by the provider's content policy." }) }).call("send_media", { media_id: "m", chat: "Ada" })).error).toContain("content policy");
    expect((await setup({ getMedia: async () => media({ sendable: false }) }).call("send_media", { media_id: "m", chat: "Ada" })).summary).toContain("too large");
  });

  it("shows a draft without sending", async () => {
    const { call, deps, sent } = setup();
    const result = await call("draft_message", { chat: "Ada", text: "Happy birthday!" });
    expect(deps.showDraft).toHaveBeenCalledWith(ada, "Happy birthday!");
    expect(sent).toEqual([]);
    expect(result.summary).toContain("not sent");
  });

  it("reads decrypted messages only from the phone, trimmed for the model", async () => {
    const { call } = setup();
    const result = await call("read_chat", { chat: "Ada", limit: 5 });
    expect(result.ok).toBe(true);
    expect((result.data as { messages: unknown[] }).messages).toEqual([{ from: "Ada", text: "see you at 8?", at: "2026-12-05T09:00:00Z" }]);
  });

  it("always asks before a call", async () => {
    const confirm = vi.fn(async () => ({ approved: true }));
    const { call, deps } = setup({ confirm });
    await call("start_call", { chat: "Ada", mode: "video" });
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ tool: "start_call" }));
    expect(deps.startCall).toHaveBeenCalledWith(ada, "video");
  });

  it("waits for media and returns its final state", async () => {
    const { call } = setup({ waitForMedia: async () => media({ status: "failed", error: "Timed out" }) });
    expect(await call("wait_for_media", { media_id: "m" })).toMatchObject({ ok: false, error: "Timed out" });
  });
});

describe("client tool loop", () => {
  const response = (over: Partial<AgentTurnResponse>): AgentTurnResponse => ({
    conversationId: "conv", title: "t", status: "final", reply: "done", actions: [], pending: [], effects: [], events: [], mode: "model", reason: null, learned: 0, ...over,
  });

  it("runs phone tools and feeds results back until the final answer", async () => {
    const steps: string[] = [];
    const submit = vi.fn()
      .mockResolvedValueOnce(response({ status: "awaiting_client", reply: null, pending: [{ id: "b", name: "send_message", args: {} }] }))
      .mockResolvedValueOnce(response({ reply: "Sent it to Ada." }));
    const final = await driveTurn(
      response({ status: "awaiting_client", reply: null, pending: [{ id: "a", name: "open_chat", args: {} }] }),
      { runTools: async (calls) => calls.map((item) => ({ id: item.id, ok: true, summary: item.name })), submit, onStep: (step) => steps.push(step.status) },
    );
    expect(final.reply).toBe("Sent it to Ada.");
    expect(submit).toHaveBeenCalledTimes(2);
    expect(steps).toEqual(["awaiting_client", "awaiting_client", "final"]);
  });

  it("stops when the person leaves", async () => {
    const submit = vi.fn();
    await driveTurn(response({ status: "awaiting_client", pending: [{ id: "a", name: "open_chat", args: {} }] }), { runTools: async () => [], submit, onStep: () => undefined, cancelled: () => true });
    expect(submit).not.toHaveBeenCalled();
  });
});
