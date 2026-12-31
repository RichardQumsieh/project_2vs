/**
 * Pure logic for Sophia's phone-side tools: chat resolution, the send confirm
 * gate, and running tool calls into honest results. No React Native imports,
 * so it is unit-tested directly.
 */

import type { ClientToolName, ClientToolResult, PendingClientCall } from "./sophia-agent-api";

export type ChatCandidate = {
  id: string;
  type: "DIRECT" | "GROUP";
  title?: string | null;
  peer?: { username: string; displayName: string | null } | null;
  lastMessageAt?: string | null;
};

export function chatLabel(chat: ChatCandidate) {
  if (chat.type === "GROUP") return chat.title?.trim() || "Group chat";
  return chat.peer?.displayName?.trim() || (chat.peer?.username ? `@${chat.peer.username}` : "Chat");
}

function fold(text: string) {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/^@/, "").trim();
}

export type ChatResolution =
  | { kind: "match"; chat: ChatCandidate }
  | { kind: "ambiguous"; options: ChatCandidate[] }
  | { kind: "none" };

/**
 * Find the chat someone means by "Ada", "@ada", a group title or an id.
 * Exact name beats prefix beats substring; ties are reported as ambiguous.
 */
export function resolveChat(query: string | undefined, chats: ChatCandidate[], openChatId?: string | null): ChatResolution {
  const needle = fold(query ?? "");
  if (!needle) {
    const open = openChatId ? chats.find((chat) => chat.id === openChatId) : undefined;
    return open ? { kind: "match", chat: open } : { kind: "none" };
  }
  const byId = chats.find((chat) => chat.id === query?.trim());
  if (byId) return { kind: "match", chat: byId };
  const scored = chats.flatMap((chat) => {
    const names = [chat.title, chat.peer?.displayName, chat.peer?.username].filter((value): value is string => Boolean(value)).map(fold);
    let score = 0;
    for (const name of names) {
      if (name === needle) score = Math.max(score, 3);
      else if (name.split(/\s+/)[0] === needle) score = Math.max(score, 2.5);
      else if (name.startsWith(needle)) score = Math.max(score, 2);
      else if (name.includes(needle)) score = Math.max(score, 1);
    }
    return score > 0 ? [{ chat, score }] : [];
  }).sort((a, b) => b.score - a.score || String(b.chat.lastMessageAt ?? "").localeCompare(String(a.chat.lastMessageAt ?? "")));
  if (scored.length === 0) return { kind: "none" };
  const best = scored.filter((entry) => entry.score === scored[0]!.score);
  if (best.length === 1) return { kind: "match", chat: best[0]!.chat };
  return { kind: "ambiguous", options: best.slice(0, 5).map((entry) => entry.chat) };
}

/** Tools that need a confirm tap on the phone. start_call always asks. */
export function needsConfirm(tool: ConfirmRequest["tool"] | ClientToolName, autoSend: boolean): boolean {
  // Calls, emails, calendar changes and phone calls through other apps always ask, even with auto-send on.
  if (tool === "start_call" || tool === "send_email" || tool === "create_event" || tool === "update_event" || tool === "open_app") return true;
  if (tool === "send_message" || tool === "send_media") return !autoSend;
  return false;
}

export type ConfirmRequest = {
  id: string;
  tool: "send_message" | "send_media" | "start_call" | "send_email" | "create_event" | "update_event" | "open_app";
  /** Chat name, recipient list, calendar name or app, shown in the title. */
  chatName: string;
  /** Editable text: message, caption, or email body. */
  text?: string;
  mediaId?: string;
  email?: { to: string[]; cc?: string[]; subject: string; account?: string | null };
  event?: { title: string; start: string; end: string; location?: string; attendees?: string[]; target: string; change?: boolean; timeZone?: string };
  /** open_app: what will open, e.g. "a call to +962…". */
  describe?: string;
};

/**
 * One pending confirm at a time. Sophia never sends without either the
 * person's tap or their explicit auto-send setting.
 */
export class ConfirmGate {
  private pending: { request: ConfirmRequest; resolve: (approved: boolean) => void } | null = null;
  private listeners = new Set<(request: ConfirmRequest | null) => void>();

  get current() {
    return this.pending?.request ?? null;
  }

  subscribe(listener: (request: ConfirmRequest | null) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private emit() {
    for (const listener of this.listeners) listener(this.current);
  }

  /** Resolves true when approved; false when cancelled or replaced. */
  ask(request: ConfirmRequest, autoSend: boolean): Promise<boolean> {
    if (!needsConfirm(request.tool, autoSend)) return Promise.resolve(true);
    this.pending?.resolve(false);
    return new Promise((resolve) => {
      this.pending = { request, resolve };
      this.emit();
    });
  }

  answer(approved: boolean) {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    this.emit();
    pending.resolve(approved);
  }

  /** Change the drafted text before approving (the person edited it). */
  edit(text: string) {
    if (!this.pending) return;
    this.pending = { ...this.pending, request: { ...this.pending.request, text } };
    this.emit();
  }
}

export type ToolHandler = (args: Record<string, unknown>, call: PendingClientCall) => Promise<Omit<ClientToolResult, "id">>;

/** Run the phone's tool calls in order; a thrown error becomes an honest failed result. */
export async function runClientTools(calls: PendingClientCall[], handlers: Partial<Record<ClientToolName, ToolHandler>>): Promise<ClientToolResult[]> {
  const results: ClientToolResult[] = [];
  for (const call of calls) {
    const handler = handlers[call.name];
    if (!handler) {
      results.push({ id: call.id, ok: false, summary: `${call.name} isn't available on this phone`, error: "This app version can't do that yet." });
      continue;
    }
    try {
      const result = await handler(call.args, call);
      results.push({ id: call.id, ...result, summary: result.summary.slice(0, 380), ...(result.error ? { error: result.error.slice(0, 380) } : {}) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "It failed on the phone.";
      results.push({ id: call.id, ok: false, summary: `${call.name} failed`, error: message.slice(0, 380) });
    }
  }
  return results;
}

export type ReadableMessage = { fromMe: boolean; sender: string; text: string; at: string };

/** The last N readable messages, trimmed for the model (only on request). */
/**
 * Resolves a human or ISO `since` / `until` string into millisecond bounds for read_chat.
 * Supports "today", "yesterday", "this_week" / "last_7_days", or ISO date/timestamp strings.
 */
export function parseReadChatRange(
  since?: string,
  until?: string,
  now = new Date(),
): { sinceMs: number | null; untilMs: number | null } {
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  let sinceMs: number | null = null;
  let untilMs: number | null = null;

  if (since) {
    const raw = since.trim().toLowerCase();
    if (raw === "today") {
      sinceMs = startOfDay(now);
    } else if (raw === "yesterday") {
      const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
      sinceMs = y.getTime();
      if (!until) untilMs = startOfDay(now) - 1;
    } else if (raw === "this_week" || raw === "last_7_days" || raw === "week") {
      sinceMs = now.getTime() - 7 * 86_400_000;
    } else {
      const parsed = Date.parse(since.trim());
      if (Number.isFinite(parsed)) sinceMs = parsed;
    }
  }
  if (until) {
    const raw = until.trim().toLowerCase();
    if (raw === "today") {
      untilMs = now.getTime();
    } else {
      const parsed = Date.parse(until.trim());
      if (Number.isFinite(parsed)) {
        // Date-only ISO string (YYYY-MM-DD): include the full day.
        untilMs = /^\d{4}-\d{2}-\d{2}$/.test(until.trim()) ? parsed + 86_400_000 - 1 : parsed;
      }
    }
  }
  return { sinceMs, untilMs };
}

/**
 * Trim and optionally date-filter a decrypted message list for the model so briefs can cover
 * up to 150 messages within a clean character budget without flooding the turn.
 */
export function recentForModel(
  messages: ReadableMessage[],
  limit = 20,
  options?: { since?: string; until?: string; maxTotalChars?: number; now?: Date },
) {
  const count = Math.max(1, Math.min(150, Math.round(limit)));
  const { sinceMs, untilMs } = parseReadChatRange(options?.since, options?.until, options?.now);
  const filtered =
    sinceMs !== null || untilMs !== null
      ? messages.filter((entry) => {
        const ts = Date.parse(entry.at);
        if (!Number.isFinite(ts)) return true;
        if (sinceMs !== null && ts < sinceMs) return false;
        if (untilMs !== null && ts > untilMs) return false;
        return true;
      })
      : messages;

  const sliced = filtered.slice(-count);
  const budget = options?.maxTotalChars ?? 22_000;
  let total = 0;
  const kept: Array<{ from: string; text: string; at: string }> = [];
  for (let i = sliced.length - 1; i >= 0; i -= 1) {
    const entry = sliced[i]!;
    const from = entry.fromMe ? "me" : entry.sender;
    const text = entry.text.slice(0, 600);
    const cost = from.length + text.length + entry.at.length + 8;
    if (kept.length > 0 && total + cost > budget) break;
    total += cost;
    kept.unshift({ from, text, at: entry.at });
  }
  return kept;
}

/** Delivery outcome from the E2EE send path, phrased for the model. */
export type DeliveryResult = { status: "sent" | "queued" | "locked" | "failed" | "cancelled"; detail?: string };

export function deliverySummary(result: DeliveryResult, chatName: string, what = "message"): Omit<ClientToolResult, "id"> {
  switch (result.status) {
    case "sent":
      return { ok: true, summary: `Sent the ${what} to ${chatName} (end-to-end encrypted)`, data: { status: "sent" } };
    case "queued":
      return { ok: true, summary: `The ${what} to ${chatName} is encrypted and queued; it will deliver when the connection is back`, data: { status: "queued", detail: result.detail } };
    case "locked":
      return { ok: false, summary: `Not sent: secure messages are not ready on this phone`, error: "Finish setting up secure messages (or unlock, if App lock is on) in the mini window and ask again.", data: { status: "locked" } };
    case "cancelled":
      return { ok: false, summary: `Not sent: they cancelled the ${what} to ${chatName}`, error: "Cancelled by the person.", data: { status: "cancelled" } };
    default:
      return { ok: false, summary: `Sending the ${what} to ${chatName} failed`, error: result.detail ?? "Unknown error.", data: { status: "failed" } };
  }
}
