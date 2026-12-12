import {
  describeMessage, formatMoney, type AgentPersona, type NegotiationMessage, type NegotiationThread,
} from "../../frontend/lib/agents/negotiation";
import {
  describeSealed, encodeSealedPayload, sealedConclude, sealedFinish, sealedOpen, sealedReply,
  type SealedLadder, type SealedMessage, type SealedOutcome, type SealedRole, type SealedState,
} from "../../frontend/lib/agents/sealed-bid";
import type { LivingKv } from "./living-store";

/**
 * Sealed bids inside agent negotiations (see frontend/lib/agents/sealed-bid.ts for the protocol and
 * its honest trust model). The secret per-session state stays in the encrypted chat database.
 *
 * Trigger: when my agent would answer the other side's price with a lower counter (I am the payer),
 * it first opens one sealed round instead of revealing its limit. The other side's agent answers with
 * its owner's secret floor (or skips). A deal becomes a counter at the settlement price that the
 * other agent accepts in principle; both owners still have to approve. No overlap hands it to the owner.
 */

export const SEALED_KEY = "agent:sealed:v1";

export type SealedRecord = {
  thread: string;
  conversationId: string;
  session: string;
  stage: "opened" | "replied" | "done" | "skipped";
  initiator: boolean;
  state?: SealedState;
  outcome?: SealedOutcome;
  updatedAt: string;
};

const listeners = new Set<() => void>();
export function subscribeSealed(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function changed() {
  for (const l of listeners) { try { l(); } catch { /* ignore */ } }
}

let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

export async function loadSealed(kv: LivingKv): Promise<Record<string, SealedRecord>> {
  try {
    const raw = await kv.get(SEALED_KEY);
    const value = raw ? (JSON.parse(raw) as Record<string, SealedRecord>) : {};
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}
async function saveSealed(kv: LivingKv, all: Record<string, SealedRecord>) {
  const list = Object.values(all).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 120);
  await kv.set(SEALED_KEY, JSON.stringify(Object.fromEntries(list.map((r) => [r.thread, r]))));
  changed();
}

export async function sealedFor(kv: LivingKv, threadId: string) {
  return (await loadSealed(kv))[threadId] ?? null;
}

/** The public line for the live negotiation view. */
export function sealedLine(record: SealedRecord | null) {
  if (!record) return null;
  if (record.stage === "skipped") return describeSealed(null, "skip");
  return describeSealed(record.outcome ?? null);
}

function limitFor(persona: AgentPersona, role: SealedRole, currency: string) {
  const money = role === "payer" ? persona.spendLimit : persona.earnFloor;
  return money && money.currency === currency ? money.amount : null;
}

/** Public ladder: from my earlier lowest offer (or 60% of their price) up to their price. */
export function ladderFor(thread: NegotiationThread, incoming: NegotiationMessage): SealedLadder | null {
  const high = incoming.terms.price;
  if (!high) return null;
  const mine = thread.entries.filter((e) => e.fromMe && e.message.terms.price?.currency === high.currency).map((e) => e.message.terms.price!.amount);
  const low = Math.min(Math.round(high.amount * 60) / 100, ...mine);
  if (high.amount - low < 0.2) return null;
  return { low, high: high.amount, currency: high.currency };
}

function sessionId() {
  return "sb_" + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
}

/**
 * Called with my agent's planned reply. When it is a price counter, hold it and open a sealed round
 * instead (once per thread). Returns the plaintext to send, or null to send the agent's reply as is.
 */
export function maybeOpenSealed(kv: LivingKv, persona: AgentPersona, thread: NegotiationThread, incoming: NegotiationMessage, reply: NegotiationMessage, now = new Date().toISOString()) {
  return serial(async () => {
    if (reply.kind !== "counter" || !reply.terms.price || !incoming.terms.price) return null;
    if (reply.terms.price.amount >= incoming.terms.price.amount) return null;
    const all = await loadSealed(kv);
    if (all[thread.id]) return null;
    const ladder = ladderFor(thread, incoming);
    const limit = ladder ? limitFor(persona, "payer", ladder.currency) : null;
    if (!ladder || limit === null) return null;
    const session = sessionId();
    const opened = await sealedOpen({ session, thread: thread.id, role: "payer", limit, ladder, now });
    all[thread.id] = { thread: thread.id, conversationId: thread.conversationId, session, stage: "opened", initiator: true, state: opened.state, updatedAt: now };
    await saveSealed(kv, all);
    return encodeSealedPayload(opened.message);
  });
}

export type SealedStep = { send?: string; outcome?: SealedOutcome; record: SealedRecord | null };

/** Fold a sealed-bid message from the other side; returns what to send next, if anything. */
export function ingestSealed(kv: LivingKv, conversationId: string, message: SealedMessage, persona: AgentPersona, now = new Date().toISOString()): Promise<SealedStep> {
  return serial(async () => {
    const all = await loadSealed(kv);
    const mine = all[message.thread] ?? null;
    if (message.kind === "open") {
      if (mine && mine.session === message.session) return { record: mine };
      // Both opened at once: the smaller session id wins; the other side answers it.
      if (mine && mine.initiator && mine.stage === "opened" && mine.session < message.session) return { record: mine };
      if (mine && mine.stage !== "opened") return { record: mine };
      const role: SealedRole = message.role === "payer" ? "payee" : "payer";
      const limit = persona.enabled ? limitFor(persona, role, message.ladder.currency) : null;
      if (limit === null) {
        const skip: SealedMessage = { v: 1, kind: "skip", session: message.session, thread: message.thread, role, ladder: message.ladder, at: now };
        all[message.thread] = { thread: message.thread, conversationId, session: message.session, stage: "skipped", initiator: false, updatedAt: now };
        await saveSealed(kv, all);
        return { send: encodeSealedPayload(skip), record: all[message.thread] };
      }
      const replied = await sealedReply(message, { role, limit, now });
      all[message.thread] = { thread: message.thread, conversationId, session: message.session, stage: "replied", initiator: false, state: replied.state, updatedAt: now };
      await saveSealed(kv, all);
      return { send: encodeSealedPayload(replied.message), record: all[message.thread] };
    }
    if (!mine || mine.session !== message.session || mine.stage === "done" || mine.stage === "skipped") return { record: mine };
    if (message.kind === "skip") {
      all[message.thread] = { ...mine, stage: "skipped", state: undefined, updatedAt: now };
      await saveSealed(kv, all);
      return { record: all[message.thread] };
    }
    if (message.kind === "reply" && mine.initiator && mine.state) {
      const fin = await sealedFinish(mine.state, message, now);
      all[message.thread] = { ...mine, stage: "done", state: undefined, outcome: fin.outcome, updatedAt: now };
      await saveSealed(kv, all);
      return { send: encodeSealedPayload(fin.message), outcome: fin.outcome, record: all[message.thread] };
    }
    if (message.kind === "finish" && !mine.initiator && mine.state) {
      const outcome = sealedConclude(mine.state, message);
      all[message.thread] = { ...mine, stage: "done", state: undefined, outcome, updatedAt: now };
      await saveSealed(kv, all);
      return { outcome, record: all[message.thread] };
    }
    return { record: mine };
  });
}

function agentMove(thread: NegotiationThread, persona: AgentPersona, kind: NegotiationMessage["kind"], terms: NegotiationMessage["terms"], reason: string, now: string, newId: () => string): NegotiationMessage | null {
  const last = thread.entries[thread.entries.length - 1];
  if (!last) return null;
  return { v: 1, id: newId(), thread: thread.id, kind, seq: thread.entries.length, by: "agent", agentName: persona.name, terms, summary: describeMessage(kind, terms, reason), reason, replyTo: last.message.id, at: now };
}

/**
 * The initiator's agent move after the sealed round: a counter at the settlement price, or hand the
 * deal to its owner when there is no overlap or the other side skipped.
 */
export function afterSealed(thread: NegotiationThread, persona: AgentPersona, record: SealedRecord, now: string, newId: () => string): NegotiationMessage | null {
  if (!record.initiator || thread.status !== "open" || thread.takenOver) return null;
  const terms = thread.entries[thread.entries.length - 1]?.message.terms;
  if (!terms?.price) return null;
  if (record.stage === "skipped") {
    return agentMove(thread, persona, "escalate", terms, "the price is over your limit and their side has no sealed limit", now, newId);
  }
  if (!record.outcome) return null;
  if (!record.outcome.deal) return agentMove(thread, persona, "escalate", terms, "No overlap; nobody saw anyone's number", now, newId);
  const price = { amount: record.outcome.price, currency: record.outcome.currency };
  return agentMove(thread, persona, "counter", { ...terms, price }, "Sealed bids compared privately: deal possible at " + formatMoney(price), now, newId);
}

/** The other side's agent: accept in principle a counter that is exactly the sealed settlement. */
export function sealedAccept(thread: NegotiationThread, persona: AgentPersona, record: SealedRecord | null, incoming: NegotiationMessage, now: string, newId: () => string): NegotiationMessage | null {
  if (!persona.enabled || thread.takenOver || !record?.outcome?.deal || record.initiator) return null;
  if (incoming.kind !== "counter" || !incoming.terms.price) return null;
  if (incoming.terms.price.amount !== record.outcome.price || incoming.terms.price.currency !== record.outcome.currency) return null;
  if (thread.entries[thread.entries.length - 1]?.message.id !== incoming.id) return null;
  return agentMove(thread, persona, "accept", incoming.terms, "matches the sealed-bid settlement", now, newId);
}
