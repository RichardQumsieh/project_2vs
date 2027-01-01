/**
 * Sophia conversation history: what gets sent to the model each turn.
 *
 * Recent turns go verbatim within a token budget. Older turns are folded into a
 * rolling summary so she remembers what happened ("I applied Rainy Night") even in
 * long chats. Tool calls and their results always travel together, because the
 * OpenAI-compatible API rejects a tool result without its assistant call.
 */

import type { ChatMessage, ChatToolCall } from "./sophia-model.js";
import type { StoredConnectionPrompt } from "./sophia-connect-prompt.js";

export type StoredCharacter = "sophia" | "oscar";

export type StoredBody =
  | { role: "user"; content: string; clientMessageId?: string; connectionResume?: { promptId: string; provider: "google" | "microsoft" } }
  | { role: "assistant"; content: string | null; toolCalls?: ChatToolCall[]; character?: StoredCharacter; crisis?: "concern" | "imminent"; connection?: StoredConnectionPrompt }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export type StoredItem = { seq: number; body: StoredBody };

export const DEFAULT_HISTORY_BUDGET_TOKENS = 6000;
export const SUMMARY_MAX_CHARS = 2400;

/** Cheap, provider-agnostic estimate (~4 chars per token plus per-message overhead). */
export function estimateTokens(body: StoredBody): number {
  let chars = 0;
  if (body.role === "assistant") {
    chars += (body.content ?? "").length;
    for (const call of body.toolCalls ?? []) chars += call.function.name.length + call.function.arguments.length + 12;
  } else {
    chars += body.content.length;
  }
  return Math.ceil(chars / 4) + 4;
}

export function formatAssistantContent(content: string | null, character?: StoredCharacter, labelSpeaker?: boolean): string {
  const text = content ?? "";
  if (!text) return "";
  if (!labelSpeaker && !character) return text;
  if (/^\[(?:Sophia|Oscar)\]:\s*/i.test(text)) return text;
  const label = character === "oscar" ? "Oscar" : "Sophia";
  return `[${label}]: ${text}`;
}

export function toChatMessage(body: StoredBody, options?: { labelSpeaker?: boolean }): ChatMessage {
  if (body.role === "user") {
    if (body.connectionResume) {
      const provider = body.connectionResume.provider === "google" ? "Google" : "Outlook";
      return { role: "user", content: body.content + "\n\n[The person has now connected " + provider + ". Carry out this original request now. Do not repeat any action that the conversation shows was already completed. Sending email and changing calendar events still require their confirmation.]" };
    }
    return { role: "user", content: body.content };
  }
  if (body.role === "tool") return { role: "tool", tool_call_id: body.toolCallId, content: body.content };
  const content = formatAssistantContent(body.content, body.character, options?.labelSpeaker);
  return body.toolCalls && body.toolCalls.length > 0
    ? { role: "assistant", content: content || null, tool_calls: body.toolCalls }
    : { role: "assistant", content };
}

/**
 * Guarantee OpenAI/xAI message invariants before calling the model:
 * - Every assistant message with tool_calls must be immediately followed by a
 *   tool message for each tool_call.id (missing ones get a cancelled placeholder).
 * - Orphaned tool messages with no matching preceding tool_call are dropped.
 */
export function sanitizeChatMessages(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  let i = 0;
  while (i < messages.length) {
    const msg = messages[i]!;
    if (msg.role === "tool") {
      // Orphaned tool result with no preceding assistant tool_calls: skip it.
      i += 1;
      continue;
    }
    if (msg.role === "assistant" && msg.tool_calls && msg.tool_calls.length > 0) {
      out.push({ ...msg, content: msg.content || null });
      const expected = msg.tool_calls.map((c) => c.id);
      const expectedSet = new Set(expected);
      const seen = new Set<string>();
      i += 1;
      while (i < messages.length && messages[i]!.role === "tool") {
        const toolMsg = messages[i] as Extract<ChatMessage, { role: "tool" }>;
        if (expectedSet.has(toolMsg.tool_call_id) && !seen.has(toolMsg.tool_call_id)) {
          seen.add(toolMsg.tool_call_id);
          out.push(toolMsg);
        }
        i += 1;
      }
      for (const callId of expected) {
        if (!seen.has(callId)) {
          out.push({
            role: "tool",
            tool_call_id: callId,
            content: JSON.stringify({ ok: false, cancelled: true, summary: "Tool call did not complete." }),
          });
        }
      }
      continue;
    }
    out.push(msg);
    i += 1;
  }
  return out;
}

/** Group items so an assistant tool-call message and its results are one unit. */
function units(items: StoredItem[]): StoredItem[][] {
  const out: StoredItem[][] = [];
  for (const item of items) {
    const last = out[out.length - 1];
    if (item.body.role === "tool" && last && last.some((entry) => entry.body.role === "assistant" && (entry.body.toolCalls?.length ?? 0) > 0)) {
      last.push(item);
    } else {
      out.push([item]);
    }
  }
  return out;
}

/**
 * Split history into what is sent verbatim (newest first fill of the budget) and
 * what should be folded into the summary. Never starts the kept part with a tool result.
 */
export function planHistory(items: StoredItem[], options: { budgetTokens?: number; minKeepUnits?: number } = {}) {
  const budget = options.budgetTokens ?? DEFAULT_HISTORY_BUDGET_TOKENS;
  const minKeep = options.minKeepUnits ?? 2;
  const grouped = units([...items].sort((a, b) => a.seq - b.seq));
  const keep: StoredItem[][] = [];
  let used = 0;
  for (let index = grouped.length - 1; index >= 0; index -= 1) {
    const unit = grouped[index]!;
    const cost = unit.reduce((sum, item) => sum + estimateTokens(item.body), 0);
    if (keep.length >= minKeep && used + cost > budget) break;
    keep.unshift(unit);
    used += cost;
  }
  // Orphaned tool results (their call was already folded) go to the summary too.
  while (keep.length > 0 && keep[0]![0]!.body.role === "tool") keep.shift();
  const keptSeqs = new Set(keep.flat().map((item) => item.seq));
  return {
    keep: keep.flat(),
    fold: grouped.flat().filter((item) => !keptSeqs.has(item.seq)),
    usedTokens: used,
  };
}

function clip(text: string, max: number) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function toolLine(name: string, content: string) {
  let summary = content;
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    summary = typeof parsed.summary === "string"
      ? parsed.summary
      : `${parsed.ok === false ? "failed" : "ok"}${typeof parsed.error === "string" ? `: ${parsed.error}` : ""}`;
  } catch {
    // keep raw
  }
  return `- Tool ${name}: ${clip(summary, 160)}`;
}

/**
 * Deterministic summary: one line per turn, most recent kept when it overflows.
 * Used when no model is available and as the input the model summary refines.
 */
export function heuristicSummary(previous: string | null, fold: StoredItem[], maxChars = SUMMARY_MAX_CHARS): string {
  const lines: string[] = previous ? previous.split("\n").filter(Boolean) : [];
  for (const item of [...fold].sort((a, b) => a.seq - b.seq)) {
    const body = item.body;
    if (body.role === "user") lines.push(`- They said: ${clip(body.content, 200)}`);
    else if (body.role === "assistant") {
      const speaker = body.character === "oscar" ? "Oscar" : "Sophia";
      if (body.content) lines.push(`- ${speaker} said: ${clip(body.content, 200)}`);
    } else lines.push(toolLine(body.name, body.content));
  }
  let text = lines.join("\n");
  while (text.length > maxChars && lines.length > 1) {
    lines.shift();
    text = lines.join("\n");
  }
  return text.length > maxChars ? text.slice(text.length - maxChars) : text;
}

/** Tool calls of the latest assistant message that still have no result. */
export function pendingToolCalls(items: StoredItem[]): ChatToolCall[] {
  const sorted = [...items].sort((a, b) => a.seq - b.seq);
  let lastAssistant = -1;
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const body = sorted[index]!.body;
    if (body.role === "assistant") { lastAssistant = index; break; }
    if (body.role === "user") return [];
  }
  if (lastAssistant < 0) return [];
  const assistant = sorted[lastAssistant]!.body as Extract<StoredBody, { role: "assistant" }>;
  const answered = new Set(sorted.slice(lastAssistant + 1).flatMap((item) => item.body.role === "tool" ? [item.body.toolCallId] : []));
  return (assistant.toolCalls ?? []).filter((call) => !answered.has(call.id));
}

/** Title from the first thing they said, until the model or the person renames it. */
export function draftTitle(text: string) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "New chat";
  const words = clean.split(" ").slice(0, 7).join(" ");
  return words.length > 48 ? `${words.slice(0, 47)}…` : words;
}
