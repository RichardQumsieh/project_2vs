/**
 * Sophia's tool loop: call the model, execute tool calls, feed results back,
 * repeat until she answers or a client (phone) tool has to run first.
 *
 * - Server tools execute here; client tools pause the loop and are returned to
 *   the phone, which posts results back to continue the same turn.
 * - Malformed arguments are answered with a validation error so the model can retry.
 * - A reply that claims an action no tool confirmed gets one corrective pass.
 */

import { acceptMemoryNote, type MemoryNote } from "./sophia-memory.js";
import type { ChatMessage, ChatTool, ChatToolCall } from "./sophia-model.js";
import { CONTINUATION_REQUEST, cleanReply, continueTruncatedReply, jsonReplyComplete, normalizeActions, parseAvatarModelJson, salvagePartialReply } from "./sophia-avatar.js";
import { hitOutputLimit } from "./sophia-reply-limits.js";
import { normalizePerformance, type AvatarPerformance } from "./sophia-performance.js";
import type { StoredBody } from "./sophia-history.js";
import { isClientTool, isToolName, parseToolArguments, type ToolName } from "./sophia-tools.js";
import { connectionCapability, mergeConnectionNeeds, parseRawToolArgs, type ConnectionNeed, type ConnectionPrompt, type StoredConnectionPrompt } from "./sophia-connect-prompt.js";

export const DEFAULT_MAX_STEPS = 8;

/** Something the phone should do right away because a server tool succeeded. */
export type ClientEffect =
  | { type: "theme"; themeId: string; name: string; source: string }
  | { type: "scene"; scene: Record<string, unknown> }
  | { type: "media"; media: Record<string, unknown> }
  | { type: "memory"; kind: string; text: string }
  | { type: "results"; results: Record<string, unknown> }
  | { type: "booking_options"; booking: Record<string, unknown> }
  | { type: "payment_proposal"; proposal: Record<string, unknown>; guardrails: Record<string, unknown> }
  | { type: "money_summary"; summary: Record<string, unknown> }
  | { type: "document"; document: Record<string, unknown> }
  | { type: "routine"; routine: Record<string, unknown> }
  | { type: "doc"; doc: Record<string, unknown> };

export type ToolOutcome = {
  ok: boolean;
  /** One line for history and the summary, e.g. "Applied theme Rainy Night". */
  summary: string;
  data?: Record<string, unknown>;
  error?: string;
  effect?: ClientEffect;
  connectionNeed?: ConnectionNeed;
};

export type ToolEvent = { id: string; tool: string; ok: boolean; summary: string };

export type PendingClientCall = { id: string; name: ToolName; args: Record<string, unknown> };

export type ModelStep = { text: string; toolCalls: ChatToolCall[]; finishReason?: string };

export type LoopDeps = {
  /** Interactive chat only. */
  connectionCards?: {
    check: (name: ToolName, args: Record<string, unknown>) => Promise<ConnectionNeed | null>;
    finish: (need: ConnectionNeed, completed: ToolEvent[]) => Promise<{ reply: string; stored: StoredConnectionPrompt; prompt: ConnectionPrompt }>;
  };
  complete: (messages: ChatMessage[], tools: ChatTool[]) => Promise<ModelStep>;
  executeServerTool: (name: ToolName, args: Record<string, unknown>, callId?: string) => Promise<ToolOutcome>;
  tools: ChatTool[];
  maxSteps?: number;
  /**
   * Client (phone) tools this caller can run itself on the server, e.g. an
   * unattended routine reading a connected Google/Outlook calendar. They are
   * executed through executeServerTool instead of pausing the loop.
   */
  serverRunnableClientTools?: ReadonlySet<string>;
};

export type FinalAnswer = {
  reply: string;
  actions: Record<string, unknown>[];
  performance: AvatarPerformance;
  memory: MemoryNote[];
  title: string | null;
};

export type LoopResult = {
  /** New history items to persist, in order. */
  appended: StoredBody[];
  status: "final" | "awaiting_client";
  final: FinalAnswer | null;
  pending: PendingClientCall[];
  effects: ClientEffect[];
  events: ToolEvent[];
  steps: number;
  /** Set when the model call itself failed; the reply then says so honestly. */
  failure?: unknown;
  connection?: ConnectionPrompt;
};

export function toolResultContent(outcome: ToolOutcome) {
  return JSON.stringify({
    ok: outcome.ok,
    summary: outcome.summary,
    ...(outcome.error ? { error: outcome.error } : {}),
    ...(outcome.data ? { data: outcome.data } : {}),
  });
}

/** Families of completed-action claims and the tools that can back them. */
const CLAIMS: Array<{ pattern: RegExp; tools: string[] }> = [
  { pattern: /\b(sent|messaged|texted|told (him|her|them)|delivered)\b/i, tools: ["send_message", "send_media", "send_email"] },
  { pattern: /\b(applied|switched|changed|updated|set)\b[^.]{0,40}\b(theme|colou?rs?|look)\b|\btheme\b[^.]{0,30}\b(is (now )?(on|live|applied))/i, tools: ["apply_theme", "modify_theme"] },
  { pattern: /\b(changed|switched|set|made)\b[^.]{0,40}\b(scene|background|studio|room|sky|weather)\b/i, tools: ["set_studio_scene"] },
  { pattern: /\b(opened|pulled up)\b[^.]{0,30}\b(chat|conversation)\b/i, tools: ["open_chat"] },
  { pattern: /\b(generated|created|made)\b[^.]{0,30}\b(image|picture|photo|video|clip)\b|\bhere('s| is) (your|the) (image|picture|video)\b/i, tools: ["generate_image", "generate_video", "wait_for_media"] },
  { pattern: /\b(generated|created|made|built)\b[^.]{0,30}\b(presentation|deck|slides|pptx|document|docx|worksheet|report)\b|\bhere('s| is) (your|the) (presentation|deck|document|worksheet)\b/i, tools: ["create_presentation", "create_document"] },
  { pattern: /\b(remembered|saved that|noted that|i'll remember)\b/i, tools: ["remember"] },
  { pattern: /\b(emailed|sent (the|an|your) (e-?mail|reply))\b/i, tools: ["send_email"] },
  { pattern: /\b(saved|created|made)\b[^.]{0,20}\bdraft\b/i, tools: ["draft_email", "draft_message"] },
  { pattern: /\b(added|created|scheduled|booked|put|moved|rescheduled)\b[^.]{0,40}\b(event|meeting|calendar|appointment)\b/i, tools: ["create_event", "update_event"] },
  { pattern: /\b(opened|launched|pulled up)\b[^.]{0,30}\b(whatsapp|youtube|maps|spotify|instagram|dialer|camera|settings|play store|app|browser|link|page|article)\b/i, tools: ["open_app", "open_link"] },
  { pattern: /\b(i (searched|looked (it )?up|checked (on )?(x|twitter|the web|the news))|according to (my|a) (live )?search)\b/i, tools: ["search_x", "search_web", "fetch_url"] },
];

/** True when the reply claims a completed action that no successful tool result backs. */
export function unbackedClaim(reply: string, events: ToolEvent[]): string[] | null {
  const succeeded = new Set(events.filter((event) => event.ok).map((event) => event.tool));
  // Future or conditional phrasing is not a claim.
  const sentences = reply.split(/(?<=[.!?])\s+/).filter((sentence) => !/\b(will|i'll|going to|can|could|would|should|want me to|shall)\b/i.test(sentence));
  const text = sentences.join(" ");
  for (const claim of CLAIMS) {
    if (claim.pattern.test(text) && !claim.tools.some((tool) => succeeded.has(tool))) return claim.tools;
  }
  return null;
}

export function parseFinal(text: string): FinalAnswer {
  try {
    const parsed = parseAvatarModelJson(text);
    const record = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    const reply = cleanReply(record.reply);
    if (!reply) throw new Error("no reply");
    return {
      reply,
      actions: normalizeActions(record.actions),
      performance: normalizePerformance(record, reply),
      memory: Array.isArray(record.memory) ? record.memory.map(acceptMemoryNote).filter((note): note is MemoryNote => Boolean(note)).slice(0, 4) : [],
      title: typeof record.title === "string" && record.title.trim() ? record.title.replace(/\s+/g, " ").trim().slice(0, 48) : null,
    };
  } catch {
    // Cut-off JSON: show the partial reply text, never the raw JSON around it.
    const salvaged = salvagePartialReply(text);
    const unfenced = text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
    const prose = unfenced.startsWith("{") ? "" : unfenced;
    const reply = cleanReply(salvaged ?? prose) || "Done.";
    return { reply, actions: [], performance: { gestures: [], camera: [] }, memory: [], title: null };
  }
}

/**
 * Run the loop from the given messages (system + history, ending in a user
 * message or tool results). Returns new items to persist plus the outcome.
 */
export async function runAgentLoop(messages: ChatMessage[], deps: LoopDeps, priorEvents: ToolEvent[] = []): Promise<LoopResult> {
  const maxSteps = deps.maxSteps ?? DEFAULT_MAX_STEPS;
  const working = [...messages];
  const appended: StoredBody[] = [];
  const effects: ClientEffect[] = [];
  const events: ToolEvent[] = [];
  let corrected = false;
  let steps = 0;

  while (steps < maxSteps) {
    steps += 1;
    let step: ModelStep;
    try {
      step = await deps.complete(working, deps.tools);
    } catch (error) {
      const did = [...priorEvents, ...events].filter((event) => event.ok).map((event) => event.summary);
      const reply = did.length > 0
        ? `I lost my connection partway through. What did get done: ${did.slice(-3).join("; ")}.`
        : "I couldn't reach my brain just now, so nothing was changed. Try me again in a moment.";
      appended.push({ role: "assistant", content: reply });
      return {
        appended,
        status: "final",
        final: { reply, actions: [], performance: { gestures: [], camera: [] }, memory: [], title: null },
        pending: [],
        effects,
        events,
        steps,
        failure: error,
      };
    }
    if (step.toolCalls.length === 0) {
      let answerText = step.text;
      if (hitOutputLimit(step.finishReason) && !jsonReplyComplete(answerText)) {
        // The answer hit the output limit mid-way: continue it (bounded), or salvage what was written.
        const base = [...working];
        answerText = await continueTruncatedReply(answerText, async (partial) => {
          steps += 1;
          const next = await deps.complete([
            ...base,
            { role: "assistant", content: partial || null },
            { role: "user", content: CONTINUATION_REQUEST },
          ], []);
          return { text: next.text, finishReason: next.finishReason };
        });
      }
      const final = parseFinal(answerText);
      const missing = unbackedClaim(final.reply, [...priorEvents, ...events]);
      if (missing && !corrected && steps < maxSteps) {
        corrected = true;
        // Transient correction: not persisted, so history only keeps the honest answer.
        working.push({ role: "assistant", content: answerText });
        working.push({
          role: "user",
          content: `[system check] Your reply claims an action that no tool result confirms (expected one of: ${missing.join(", ")}). Either call the tool now, or rewrite the reply so it only states what actually happened. Do not mention this check.`,
        });
        continue;
      }
      appended.push({ role: "assistant", content: final.reply });
      return { appended, status: "final", final, pending: [], effects, events, steps };
    }

    const assistant: StoredBody = { role: "assistant", content: step.text || null, toolCalls: step.toolCalls };
    appended.push(assistant);
    working.push({ role: "assistant", content: step.text || null, tool_calls: step.toolCalls });
    const pending: PendingClientCall[] = [];
    let connectionNeed: ConnectionNeed | null = null;
    const addNeed = (need: ConnectionNeed) => {
      connectionNeed = connectionNeed ? mergeConnectionNeeds(connectionNeed, need) : need;
    };
    const recordTool = (id: string, name: string, content: string, ok: boolean, summary: string) => {
      appended.push({ role: "tool", toolCallId: id, name, content });
      working.push({ role: "tool", tool_call_id: id, content });
      events.push({ id, tool: name, ok, summary });
    };
    for (const call of step.toolCalls) {
      const cards = deps.connectionCards;
      if (connectionNeed && cards) {
        // Don't run further actions: the request will be rerun once the account is connected.
        const name = call.function.name;
        if (isToolName(name) && connectionCapability(name) === (connectionNeed as ConnectionNeed).capability) {
          const more = await cards.check(name, parseRawToolArgs(call.function.arguments)).catch(() => null);
          if (more) addNeed(more);
        }
        const summary = "Not done: waiting for the person to connect an account.";
        recordTool(call.id, name, JSON.stringify({ ok: false, cancelled: true, summary }), false, summary);
        continue;
      }
      const parsed = parseToolArguments(call.function.name, call.function.arguments);
      if (!parsed.ok) {
        // The model still asked for an email or calendar tool; if no account is connected, offer to connect one.
        const name = call.function.name;
        if (cards && isToolName(name) && connectionCapability(name)) {
          const need = await cards.check(name, parseRawToolArgs(call.function.arguments)).catch(() => null);
          if (need) {
            addNeed(need);
            const summary = "Not done: an account connection is required.";
            recordTool(call.id, name, JSON.stringify({ ok: false, summary, data: { not_connected: true } }), false, summary);
            continue;
          }
        }
        const content = JSON.stringify({ ok: false, invalid_arguments: true, error: parsed.error });
        recordTool(call.id, call.function.name, content, false, parsed.error);
        continue;
      }
      if (isClientTool(parsed.name) && !deps.serverRunnableClientTools?.has(parsed.name)) {
        pending.push({ id: call.id, name: parsed.name, args: parsed.args });
        continue;
      }
      let outcome: ToolOutcome;
      try {
        outcome = await deps.executeServerTool(parsed.name, parsed.args, call.id);
      } catch (error) {
        outcome = { ok: false, summary: parsed.name + " failed", error: error instanceof Error ? error.message.slice(0, 300) : "The tool failed." };
      }
      if (cards && outcome.connectionNeed) addNeed(outcome.connectionNeed);
      recordTool(call.id, parsed.name, toolResultContent(outcome), outcome.ok, outcome.ok ? outcome.summary : outcome.error ?? outcome.summary);
      if (outcome.ok && outcome.effect) effects.push(outcome.effect);
    }
    if (deps.connectionCards) {
      const cards = deps.connectionCards;
      // Check phone tools before showing a confirmation or asking the phone to do anything.
      for (const call of pending) {
        if (!connectionCapability(call.name)) continue;
        const need = await cards.check(call.name, call.args);
        if (need) addNeed(need);
      }
      if (connectionNeed) {
        for (const call of pending) {
          const summary = "Not done: waiting for the person to connect an account.";
          recordTool(call.id, call.name, JSON.stringify({ ok: false, cancelled: true, summary }), false, summary);
        }
        const completed = [...priorEvents, ...events].filter((event) => event.ok);
        const blocked = await cards.finish(connectionNeed, completed);
        appended.push({ role: "assistant", content: blocked.reply, connection: blocked.stored });
        return {
          appended,
          status: "final",
          final: { reply: blocked.reply, actions: [], performance: { gestures: [], camera: [] }, memory: [], title: null },
          pending: [],
          effects,
          events,
          steps,
          connection: blocked.prompt,
        };
      }
    }
    if (pending.length > 0) {
      return { appended, status: "awaiting_client", final: null, pending, effects, events, steps };
    }
  }

  const reply = events.some((event) => event.ok)
    ? "I did part of that, but it took more steps than I'm allowed in one go. Ask me to carry on and I'll finish."
    : "I couldn't finish that in one go. Could you say it a little differently?";
  appended.push({ role: "assistant", content: reply });
  return {
    appended,
    status: "final",
    final: { reply, actions: [], performance: { gestures: [], camera: [] }, memory: [], title: null },
    pending: [],
    effects,
    events,
    steps,
  };
}
