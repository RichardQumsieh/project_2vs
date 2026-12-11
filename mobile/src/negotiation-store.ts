import {
  DEFAULT_TRUST, agentRespond, applyNegotiation, deviceOffsetMinutes, encodeNegotiationPayload, newThreadId, nextTrust, validatePersona,
  type AgentPersona, type NegotiationMessage, type NegotiationThread, type TrustRecord,
} from "../../frontend/lib/agents/negotiation";
import type { LivingKv } from "./living-store";

/**
 * On-device state for negotiating agents, kept in the encrypted chat database (never on the server):
 * the owner's persona and delegation rules, every negotiation thread with its transcript, and the
 * optional per-chat trust scores.
 */

export const PERSONA_KEY = "agent:persona:v1";
export const THREADS_KEY = "agent:threads:v1";
export const TRUST_KEY = "agent:trust:v1";
const MAX_THREADS = 120;
/** The agent only answers fresh messages, never history replayed after a reinstall. */
export const AGENT_FRESH_MS = 30 * 60_000;

const listeners = new Set<() => void>();
export function subscribeNegotiations(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function changed() {
  for (const listener of listeners) {
    try { listener(); } catch { /* a listener failing must not stop the others */ }
  }
}

// One writer at a time: several bubbles can ingest at once.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

async function readJson<T>(kv: LivingKv, key: string, fallback: T): Promise<T> {
  try {
    const raw = await kv.get(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function loadPersona(kv: LivingKv): Promise<AgentPersona> {
  return validatePersona(await readJson<unknown>(kv, PERSONA_KEY, null));
}

export async function savePersona(kv: LivingKv, persona: AgentPersona) {
  const clean = validatePersona(persona);
  await kv.set(PERSONA_KEY, JSON.stringify(clean));
  changed();
  return clean;
}

export async function loadThreads(kv: LivingKv): Promise<Record<string, NegotiationThread>> {
  const value = await readJson<Record<string, NegotiationThread>>(kv, THREADS_KEY, {});
  return value && typeof value === "object" ? value : {};
}

async function saveThreads(kv: LivingKv, threads: Record<string, NegotiationThread>) {
  const list = Object.values(threads).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, MAX_THREADS);
  await kv.set(THREADS_KEY, JSON.stringify(Object.fromEntries(list.map((thread) => [thread.id, thread]))));
}

export async function listThreads(kv: LivingKv) {
  return Object.values(await loadThreads(kv)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function loadTrust(kv: LivingKv): Promise<Record<string, TrustRecord>> {
  return readJson<Record<string, TrustRecord>>(kv, TRUST_KEY, {});
}

export async function trustFor(kv: LivingKv, conversationId: string) {
  return (await loadTrust(kv))[conversationId]?.score ?? DEFAULT_TRUST;
}

export function makeId() {
  return newThreadId().replace("neg_", "m_");
}

export type IngestResult = { thread: NegotiationThread | null; reply: NegotiationMessage | null; error?: string };

/**
 * Fold a negotiation message from the chat into its thread. For the other side's fresh moves, also
 * return the agent's reply (never binding) when the owner's rules allow one.
 */
export function ingestNegotiation(kv: LivingKv, conversationId: string, message: NegotiationMessage, fromMe: boolean, now = Date.now()): Promise<IngestResult> {
  return serial(async () => {
    const threads = await loadThreads(kv);
    const before = threads[message.thread] ?? null;
    const result = applyNegotiation(before, conversationId, message, fromMe);
    if (!result.ok) return { thread: before, reply: null, error: result.error };
    if (result.duplicate) return { thread: result.thread, reply: null };
    let thread = result.thread;
    // A person acting by hand takes the wheel from the agent in this thread.
    if (fromMe && message.by === "human" && message.kind !== "proposal" && message.kind !== "commit") thread = { ...thread, takenOver: true };
    threads[thread.id] = thread;
    await saveThreads(kv, threads);
    if (before && before.status !== thread.status && (thread.status === "committed" || thread.status === "declined")) {
      const trust = await loadTrust(kv);
      trust[conversationId] = nextTrust(trust[conversationId], thread.status, new Date(now).toISOString());
      await kv.set(TRUST_KEY, JSON.stringify(trust));
    }
    changed();
    let reply: NegotiationMessage | null = null;
    if (!fromMe && now - Date.parse(message.at) < AGENT_FRESH_MS && now - Date.parse(message.at) > -AGENT_FRESH_MS && !claimed.has(message.id)) {
      const persona = await loadPersona(kv);
      const trust = persona.trustEnabled ? await trustFor(kv, conversationId) : undefined;
      reply = agentRespond(persona, thread, thread.entries[thread.entries.length - 1], {
        now: new Date(now).toISOString(),
        newId: makeId,
        trust,
        offsetMinutes: deviceOffsetMinutes(now),
      });
      if (reply) claimed.add(message.id);
    }
    return { thread, reply };
  });
}

/**
 * Each incoming move gets at most one agent answer per app run, even when the chat bubble and the
 * thread screen both look at it at once.
 */
const claimed = new Set<string>();
export function resetReplyClaimsForTests() {
  claimed.clear();
}

/**
 * The agent's answer to the latest move when it hasn't answered yet (the chat was closed when it
 * arrived, or the owner just let the agent continue). "force" skips the freshness window: only for
 * an explicit tap. Returns null whenever the rules say the agent should stay quiet.
 */
export function pendingAgentReply(kv: LivingKv, threadId: string, options: { now?: number; force?: boolean; ownerOk?: boolean } = {}) {
  return serial(async () => {
    const now = options.now ?? Date.now();
    const thread = (await loadThreads(kv))[threadId];
    const last = thread?.entries[thread.entries.length - 1];
    if (!thread || !last || last.fromMe) return null;
    const age = now - Date.parse(last.message.at);
    if (!options.force && (age > AGENT_FRESH_MS || age < -AGENT_FRESH_MS)) return null;
    if (claimed.has(last.message.id)) return null;
    const saved = await loadPersona(kv);
    // The owner's explicit tap is the OK to answer a person who stepped in.
    const persona = options.ownerOk ? { ...saved, answerHumans: true } : saved;
    const trust = persona.trustEnabled ? await trustFor(kv, thread.conversationId) : undefined;
    const reply = agentRespond(persona, thread, last, { now: new Date(now).toISOString(), newId: makeId, trust, offsetMinutes: deviceOffsetMinutes(now) });
    if (reply) claimed.add(last.message.id);
    return reply;
  });
}

/** "Let my agent continue": un-pause, then let it answer the latest move if the rules allow. */
export async function resumeAgent(kv: LivingKv, threadId: string, now = Date.now()) {
  await setTakenOver(kv, threadId, false);
  return pendingAgentReply(kv, threadId, { now, force: true, ownerOk: true });
}

export function markNudged(kv: LivingKv, threadId: string, at = new Date().toISOString()) {
  return serial(async () => {
    const threads = await loadThreads(kv);
    const thread = threads[threadId];
    if (!thread) return null;
    threads[threadId] = { ...thread, nudgedAt: at };
    await saveThreads(kv, threads);
    changed();
    return threads[threadId];
  });
}

export function setTakenOver(kv: LivingKv, threadId: string, takenOver: boolean) {
  return serial(async () => {
    const threads = await loadThreads(kv);
    const thread = threads[threadId];
    if (!thread) return null;
    threads[threadId] = { ...thread, takenOver };
    await saveThreads(kv, threads);
    changed();
    return threads[threadId];
  });
}

export function removeThread(kv: LivingKv, threadId: string) {
  return serial(async () => {
    const threads = await loadThreads(kv);
    delete threads[threadId];
    await saveThreads(kv, threads);
    changed();
  });
}

export async function getThread(kv: LivingKv, threadId: string) {
  return (await loadThreads(kv))[threadId] ?? null;
}

export function negotiationPlaintext(message: NegotiationMessage) {
  return encodeNegotiationPayload(message);
}
