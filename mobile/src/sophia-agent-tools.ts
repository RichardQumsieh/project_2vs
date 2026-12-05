/**
 * Sophia's phone-side tool handlers and the client half of the tool loop.
 * UI effects come in through `ToolDeps`, so the whole flow (resolve the chat,
 * open the mini window, one-tap confirm, send through the encrypted thread,
 * report the real outcome) is unit-tested without React Native.
 */

import type { AgentTurnResponse, ClientToolName, ClientToolResult, PendingClientCall, SophiaMedia } from "./sophia-agent-api";
import {
  chatLabel,
  deliverySummary,
  recentForModel,
  resolveChat,
  runClientTools,
  type ChatCandidate,
  type ConfirmRequest,
  type ReadableMessage,
  type ToolHandler,
} from "./sophia-client-tools";
import type { ThreadHandle } from "./thread-bridge";

export type ConfirmAnswer = { approved: boolean; text?: string };

export type ToolDeps<Chat extends ChatCandidate = ChatCandidate> = {
  loadChats: () => Promise<Chat[]>;
  openChatId: () => string | null;
  openMini: (chat: Chat) => void;
  closeMini: () => void;
  isUnlocked: () => boolean;
  readMessages: (chat: Chat, limit: number) => Promise<ReadableMessage[]>;
  showDraft: (chat: Chat, text: string) => void;
  /** Resolves immediately when auto-send allows it; otherwise waits for the person's tap. */
  confirm: (request: ConfirmRequest) => Promise<ConfirmAnswer>;
  waitForThread: (chatId: string) => Promise<ThreadHandle | null>;
  getMedia: (mediaId: string) => Promise<SophiaMedia>;
  waitForMedia: (mediaId: string) => Promise<SophiaMedia>;
  /** Download, encrypt on the phone, upload ciphertext; returns the chat plaintext to send. */
  encodeMedia: (chat: Chat, media: SophiaMedia, caption: string) => Promise<string>;
  setSetting: (key: "avatarAutomatic" | "voiceMuted", value: boolean) => void;
  startCall: (chat: Chat, mode: "audio" | "video") => Promise<void>;
};

function str(value: unknown) {
  return typeof value === "string" ? value : undefined;
}

function chatSummary(chat: ChatCandidate) {
  return { id: chat.id, name: chatLabel(chat), type: chat.type === "GROUP" ? "group" : "direct", lastMessageAt: chat.lastMessageAt ?? null };
}

export function mediaData(media: SophiaMedia) {
  return { media_id: media.id, kind: media.kind, status: media.status, progress: media.progress, sendable: media.sendable, error: media.error, duration_seconds: media.durationSeconds };
}

/** Builds every client tool handler on top of the UI deps. */
export function buildToolHandlers<Chat extends ChatCandidate>(deps: ToolDeps<Chat>): Partial<Record<ClientToolName, ToolHandler>> {
  async function resolve(query: string | undefined): Promise<{ chat: Chat } | { result: Omit<ClientToolResult, "id"> }> {
    const chats = await deps.loadChats();
    const found = resolveChat(query, chats, deps.openChatId());
    if (found.kind === "match") return { chat: found.chat as Chat };
    if (found.kind === "ambiguous") {
      return { result: { ok: false, summary: `More than one chat matches "${query}"`, error: "Ask which one they mean.", data: { options: found.options.map(chatSummary) } } };
    }
    return {
      result: {
        ok: false,
        summary: query ? `No chat matches "${query}"` : "No chat is open",
        error: query ? "Call list_chats to see the names, or ask who they mean." : "Say which chat.",
      },
    };
  }

  /** Open the window, wait for the thread, and send one plaintext; returns the honest outcome. */
  async function deliver(chat: Chat, plaintext: () => Promise<string>, what: string) {
    const name = chatLabel(chat);
    deps.openMini(chat);
    if (!deps.isUnlocked()) return deliverySummary({ status: "locked" }, name, what);
    const thread = await deps.waitForThread(chat.id);
    if (!thread) return deliverySummary({ status: "failed", detail: "The chat window didn't open in time." }, name, what);
    if (thread.isLocked()) return deliverySummary({ status: "locked" }, name, what);
    try {
      const status = await thread.send(await plaintext());
      return deliverySummary({ status }, name, what);
    } catch (error) {
      return deliverySummary({ status: "failed", detail: error instanceof Error ? error.message : String(error) }, name, what);
    }
  }

  return {
    list_chats: async (args) => {
      const chats = await deps.loadChats();
      const query = str(args.query)?.trim();
      const matches = query
        ? (() => {
          const found = resolveChat(query, chats);
          return found.kind === "match" ? [found.chat] : found.kind === "ambiguous" ? found.options : [];
        })()
        : chats;
      const list = matches.slice(0, 15).map(chatSummary);
      return { ok: true, summary: list.length ? `${list.length} chat${list.length === 1 ? "" : "s"}: ${list.map((item) => item.name).join(", ")}` : "No matching chats", data: { chats: list } };
    },

    open_chat: async (args) => {
      const found = await resolve(str(args.chat));
      if ("result" in found) return found.result;
      deps.openMini(found.chat);
      return { ok: true, summary: `Opened the chat with ${chatLabel(found.chat)} in the mini window`, data: { chat: chatSummary(found.chat) } };
    },

    close_chat: async () => {
      if (!deps.openChatId()) return { ok: true, summary: "No chat window was open" };
      deps.closeMini();
      return { ok: true, summary: "Closed the mini chat window" };
    },

    read_chat: async (args) => {
      const found = await resolve(str(args.chat));
      if ("result" in found) return found.result;
      if (!deps.isUnlocked()) {
        deps.openMini(found.chat);
        return { ok: false, summary: "Chats are locked on this phone", error: "They need to unlock their encrypted chats in the mini window first." };
      }
      const limit = typeof args.limit === "number" ? args.limit : 15;
      const messages = recentForModel(await deps.readMessages(found.chat, limit), limit);
      return {
        ok: true,
        summary: messages.length ? `Read the last ${messages.length} messages with ${chatLabel(found.chat)} (decrypted on the phone)` : `No messages yet with ${chatLabel(found.chat)}`,
        data: { chat: chatLabel(found.chat), messages },
      };
    },

    draft_message: async (args) => {
      const found = await resolve(str(args.chat));
      if ("result" in found) return found.result;
      const text = str(args.text)?.trim() ?? "";
      deps.openMini(found.chat);
      deps.showDraft(found.chat, text);
      return { ok: true, summary: `Draft shown in the chat with ${chatLabel(found.chat)}; not sent. They can send, edit or discard it.` };
    },

    send_message: async (args) => {
      const found = await resolve(str(args.chat));
      if ("result" in found) return found.result;
      const name = chatLabel(found.chat);
      deps.openMini(found.chat);
      const answer = await deps.confirm({ id: `${Date.now()}`, tool: "send_message", chatName: name, text: str(args.text)?.trim() ?? "" });
      if (!answer.approved) return deliverySummary({ status: "cancelled" }, name);
      const text = (answer.text ?? str(args.text) ?? "").trim();
      if (!text) return { ok: false, summary: "Not sent: the message was empty", error: "Nothing to send." };
      return deliver(found.chat, async () => text, "message");
    },

    send_media: async (args) => {
      const mediaId = str(args.media_id) ?? "";
      let media: SophiaMedia;
      try {
        media = await deps.getMedia(mediaId);
      } catch (error) {
        return { ok: false, summary: "That media wasn't found", error: error instanceof Error ? error.message : "It may have expired." };
      }
      if (media.status === "pending") return { ok: false, summary: `The ${media.kind} is still rendering (${media.progress}%)`, error: "Call wait_for_media first.", data: mediaData(media) };
      if (media.status === "failed") return { ok: false, summary: `The ${media.kind} failed, so there is nothing to send`, error: media.error ?? "Generation failed.", data: mediaData(media) };
      if (!media.sendable) return { ok: false, summary: `The ${media.kind} is too large to send in a chat`, error: "Over the chat attachment limit.", data: mediaData(media) };
      const found = await resolve(str(args.chat));
      if ("result" in found) return found.result;
      const name = chatLabel(found.chat);
      deps.openMini(found.chat);
      const answer = await deps.confirm({ id: `${Date.now()}`, tool: "send_media", chatName: name, text: str(args.caption)?.trim() ?? "", mediaId: media.id });
      if (!answer.approved) return deliverySummary({ status: "cancelled" }, name, media.kind);
      const caption = (answer.text ?? str(args.caption) ?? "").trim();
      return deliver(found.chat, () => deps.encodeMedia(found.chat, media, caption), media.kind);
    },

    wait_for_media: async (args) => {
      const media = await deps.waitForMedia(str(args.media_id) ?? "");
      if (media.status === "ready") return { ok: true, summary: `The ${media.kind} is ready${media.sendable ? "" : " (too large to send in a chat)"}`, data: mediaData(media) };
      if (media.status === "failed") return { ok: false, summary: `The ${media.kind} failed`, error: media.error ?? "Generation failed.", data: mediaData(media) };
      return { ok: false, summary: `Still rendering (${media.progress}%); stopped waiting`, error: "It is taking longer than usual. Check again shortly.", data: mediaData(media) };
    },

    change_setting: async (args) => {
      const key = args.key === "voiceMuted" ? "voiceMuted" : args.key === "avatarAutomatic" ? "avatarAutomatic" : null;
      if (!key || typeof args.value !== "boolean") return { ok: false, summary: "Unknown setting", error: "Only avatarAutomatic and voiceMuted." };
      deps.setSetting(key, args.value);
      return { ok: true, summary: `${key === "voiceMuted" ? "Voice" : "Moving on her own"} is now ${key === "voiceMuted" ? (args.value ? "muted" : "on") : args.value ? "on" : "off"}` };
    },

    start_call: async (args) => {
      const found = await resolve(str(args.chat));
      if ("result" in found) return found.result;
      const name = chatLabel(found.chat);
      const mode = args.mode === "video" ? "video" : "audio";
      const answer = await deps.confirm({ id: `${Date.now()}`, tool: "start_call", chatName: name });
      if (!answer.approved) return { ok: false, summary: `Call to ${name} cancelled`, error: "Cancelled by the person." };
      await deps.startCall(found.chat, mode);
      return { ok: true, summary: `Started a ${mode} call with ${name}` };
    },
  };
}

export type TurnLoopDeps = {
  runTools: (calls: PendingClientCall[]) => Promise<ClientToolResult[]>;
  submit: (conversationId: string, results: ClientToolResult[]) => Promise<AgentTurnResponse>;
  /** Every response, in order (effects, events, progress). */
  onStep: (response: AgentTurnResponse) => void;
  /** Stop early (the person moved on / left the studio). */
  cancelled?: () => boolean;
};

/** Run phone tools and feed results back until Sophia gives a final answer. */
export async function driveTurn(first: AgentTurnResponse, deps: TurnLoopDeps, maxRounds = 8): Promise<AgentTurnResponse> {
  let response = first;
  deps.onStep(response);
  for (let round = 0; response.status === "awaiting_client" && round < maxRounds; round += 1) {
    if (deps.cancelled?.()) break;
    const results = await deps.runTools(response.pending);
    if (deps.cancelled?.()) break;
    response = await deps.submit(response.conversationId, results);
    deps.onStep(response);
  }
  return response;
}

export { runClientTools };
