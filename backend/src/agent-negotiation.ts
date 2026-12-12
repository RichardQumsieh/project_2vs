/**
 * Negotiating agents: a typed, E2EE-carried protocol between two people's Sophia agents.
 *
 * Messages travel inside ordinary encrypted chat messages as "PM1NEG:" + JSON, so the server never
 * sees terms. Each phone keeps its own thread state (encrypted SQLite) and runs its own agent under
 * the owner's delegation rules (hours, days, spending limit, rounds, trust). Agents may propose,
 * counter, accept in principle, decline or escalate; only a human tap can produce a binding "commit".
 *
 * Mirrored byte-for-byte in backend/src/agent-negotiation.ts (drift-tested there).
 */

export const NEGOTIATION_PREFIX = "PM1NEG:";
/** "note" is a person's own free-text message to the other side inside a deal; it never changes the terms. */
export const NEGOTIATION_KINDS = ["proposal", "counter", "accept", "decline", "escalate", "commit", "note"] as const;
export type NegotiationKind = (typeof NEGOTIATION_KINDS)[number];
export const NEGOTIATION_LIMITS = { messages: 24, title: 120, place: 120, note: 500, summary: 200, reason: 200, text: 500, goal: 200, maxAmount: 10_000_000, maxSlotHours: 168 } as const;

export type Money = { amount: number; currency: string };
export type TimeSlot = { start: string; end: string };
export type NegotiationTerms = { title: string; slot?: TimeSlot; price?: Money; place?: string; note?: string };

export type NegotiationMessage = {
  v: 1;
  id: string;
  thread: string;
  kind: NegotiationKind;
  seq: number;
  by: "agent" | "human";
  agentName?: string;
  terms: NegotiationTerms;
  summary: string;
  /** The agent's (or person's) short plain-language reasoning for this move. */
  reason?: string;
  /** Free text from a person (kind "note" only). */
  text?: string;
  /** What the proposer wants out of the deal (proposal only): shown as the scenario at the top of the thread. */
  goal?: string;
  replyTo?: string;
  at: string;
  /** Present only on commit: the human tap that made it binding. */
  approval?: { by: "human"; at: string };
};

export type NegotiationStatus = "open" | "agreed" | "committed" | "declined" | "escalated";

export type ThreadEntry = { message: NegotiationMessage; fromMe: boolean };

export type NegotiationThread = {
  id: string;
  conversationId: string;
  title: string;
  status: NegotiationStatus;
  entries: ThreadEntry[];
  /** The human took the wheel: the agent stops replying in this thread. */
  takenOver: boolean;
  /** Terms both sides agreed on (set by accept). */
  agreed?: NegotiationTerms;
  committedByMe?: boolean;
  committedByThem?: boolean;
  /** When this phone last nudged the other side to open the chat (ISO). */
  nudgedAt?: string;
  updatedAt: string;
};

export type AgentTone = "warm" | "brief" | "formal" | "playful";

export type AgentPersona = {
  v: 1;
  enabled: boolean;
  name: string;
  tone: AgentTone;
  /** Local "HH:MM" window the agent may agree to. */
  hours: { start: string; end: string };
  /** Allowed weekdays, 0 = Sunday. */
  days: number[];
  /** The most the agent may agree to spend; null = never agree to money on its own. */
  spendLimit: Money | null;
  /** The least the agent may settle for when the owner is the one being paid (used only inside sealed bids); null = never. */
  earnFloor: Money | null;
  /** How many counters the agent may make before handing over. */
  maxRounds: number;
  /** Accept in principle (never commit) when the terms fit the rules. */
  autoAccept: boolean;
  trustEnabled: boolean;
  /** Below this trust score the agent always hands over. */
  minTrust: number;
  /**
   * When the other person steps in personally (their own counter), may the agent still answer on its own?
   * Off by default: a person's move is authoritative and waits for the owner.
   */
  answerHumans: boolean;
};

export const DEFAULT_PERSONA: AgentPersona = {
  v: 1,
  enabled: false,
  name: "Sophia",
  tone: "warm",
  hours: { start: "09:00", end: "21:00" },
  days: [0, 1, 2, 3, 4, 5, 6],
  spendLimit: { amount: 50, currency: "USD" },
  earnFloor: null,
  maxRounds: 3,
  autoAccept: true,
  trustEnabled: false,
  minTrust: 30,
  answerHumans: false,
};

const ID = /^[A-Za-z0-9_-]{4,64}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanText(value: unknown, max: number) {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  return text ? text.slice(0, max) : undefined;
}

function isoOk(value: unknown): value is string {
  return typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value));
}

export function validateMoney(value: unknown): Money | null {
  if (!isRecord(value)) return null;
  const amount = value.amount;
  const currency = typeof value.currency === "string" ? value.currency.toUpperCase() : "";
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || amount > NEGOTIATION_LIMITS.maxAmount) return null;
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  return { amount: Math.round(amount * 100) / 100, currency };
}

export function validateSlot(value: unknown): TimeSlot | null {
  if (!isRecord(value) || !isoOk(value.start) || !isoOk(value.end)) return null;
  const start = Date.parse(value.start);
  const end = Date.parse(value.end);
  if (end <= start || end - start > NEGOTIATION_LIMITS.maxSlotHours * 3_600_000) return null;
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

export function validateTerms(value: unknown): { ok: true; terms: NegotiationTerms } | { ok: false; error: string } {
  if (!isRecord(value)) return { ok: false, error: "terms must be an object" };
  const title = cleanText(value.title, NEGOTIATION_LIMITS.title);
  if (!title) return { ok: false, error: "terms need a title" };
  const terms: NegotiationTerms = { title };
  if (value.slot !== undefined) {
    const slot = validateSlot(value.slot);
    if (!slot) return { ok: false, error: "bad time slot" };
    terms.slot = slot;
  }
  if (value.price !== undefined) {
    const price = validateMoney(value.price);
    if (!price) return { ok: false, error: "bad price" };
    terms.price = price;
  }
  const place = cleanText(value.place, NEGOTIATION_LIMITS.place);
  if (place) terms.place = place;
  const note = cleanText(value.note, NEGOTIATION_LIMITS.note);
  if (note) terms.note = note;
  return { ok: true, terms };
}

export function validateNegotiationMessage(value: unknown): { ok: true; message: NegotiationMessage } | { ok: false; error: string } {
  if (!isRecord(value) || value.v !== 1) return { ok: false, error: "not a v1 negotiation message" };
  if (typeof value.id !== "string" || !ID.test(value.id)) return { ok: false, error: "bad id" };
  if (typeof value.thread !== "string" || !ID.test(value.thread)) return { ok: false, error: "bad thread" };
  if (typeof value.kind !== "string" || !(NEGOTIATION_KINDS as readonly string[]).includes(value.kind)) return { ok: false, error: "bad kind" };
  const kind = value.kind as NegotiationKind;
  if (typeof value.seq !== "number" || !Number.isInteger(value.seq) || value.seq < 0 || value.seq >= NEGOTIATION_LIMITS.messages) return { ok: false, error: "bad seq" };
  if (value.by !== "agent" && value.by !== "human") return { ok: false, error: "bad author" };
  if (!isoOk(value.at)) return { ok: false, error: "bad time" };
  const terms = validateTerms(value.terms);
  if (!terms.ok) return terms;
  const message: NegotiationMessage = {
    v: 1,
    id: value.id,
    thread: value.thread,
    kind,
    seq: value.seq,
    by: value.by,
    terms: terms.terms,
    summary: cleanText(value.summary, NEGOTIATION_LIMITS.summary) ?? describeMessage(kind, terms.terms),
    at: new Date(Date.parse(value.at)).toISOString(),
  };
  const agentName = cleanText(value.agentName, 40);
  if (agentName) message.agentName = agentName;
  const reason = cleanText(value.reason, NEGOTIATION_LIMITS.reason);
  if (reason) message.reason = reason;
  const text = cleanText(value.text, NEGOTIATION_LIMITS.text);
  if (kind === "note") {
    if (message.by !== "human") return { ok: false, error: "only a person can send a note" };
    if (!text) return { ok: false, error: "a note needs text" };
  }
  if (text && kind === "note") message.text = text;
  const goal = cleanText(value.goal, NEGOTIATION_LIMITS.goal);
  if (goal && kind === "proposal") message.goal = goal;
  if (value.replyTo !== undefined) {
    if (typeof value.replyTo !== "string" || !ID.test(value.replyTo)) return { ok: false, error: "bad replyTo" };
    message.replyTo = value.replyTo;
  }
  if (kind === "proposal" && message.seq !== 0) return { ok: false, error: "a proposal opens a thread" };
  if (kind !== "proposal" && !message.replyTo) return { ok: false, error: "replies need replyTo" };
  if (kind === "commit") {
    // Binding: only a person's explicit tap may commit.
    if (message.by !== "human" || !isRecord(value.approval) || value.approval.by !== "human" || !isoOk(value.approval.at)) {
      return { ok: false, error: "commit needs a human approval" };
    }
    message.approval = { by: "human", at: new Date(Date.parse(value.approval.at)).toISOString() };
  }
  return { ok: true, message };
}

export function encodeNegotiationPayload(message: NegotiationMessage) {
  const checked = validateNegotiationMessage(message);
  if (!checked.ok) throw new Error(checked.error);
  return NEGOTIATION_PREFIX + JSON.stringify(checked.message);
}

export function parseNegotiationPayload(plaintext: string): NegotiationMessage | null {
  if (!plaintext.startsWith(NEGOTIATION_PREFIX) || plaintext.length > 8000) return null;
  try {
    const checked = validateNegotiationMessage(JSON.parse(plaintext.slice(NEGOTIATION_PREFIX.length)));
    return checked.ok ? checked.message : null;
  } catch {
    return null;
  }
}

// ---------- human-readable text ----------

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Local wall-clock parts for an instant, given minutes east of UTC. */
function localParts(ms: number, offsetMinutes: number) {
  const d = new Date(ms + offsetMinutes * 60_000);
  return { day: d.getUTCDay(), minutes: d.getUTCHours() * 60 + d.getUTCMinutes(), date: d };
}

export function deviceOffsetMinutes(at = Date.now()) {
  return -new Date(at).getTimezoneOffset();
}

export function formatMoney(money: Money) {
  return (Number.isInteger(money.amount) ? String(money.amount) : money.amount.toFixed(2)) + " " + money.currency;
}

export function formatSlot(slot: TimeSlot, offsetMinutes = deviceOffsetMinutes(Date.parse(slot.start))) {
  const a = localParts(Date.parse(slot.start), offsetMinutes);
  const b = localParts(Date.parse(slot.end), offsetMinutes);
  const hm = (p: { minutes: number }) => pad(Math.floor(p.minutes / 60)) + ":" + pad(p.minutes % 60);
  const day = WEEKDAYS[a.day] + " " + a.date.getUTCDate() + "/" + (a.date.getUTCMonth() + 1);
  return day + " " + hm(a) + "–" + hm(b);
}

export function describeTerms(terms: NegotiationTerms, offsetMinutes?: number) {
  const parts = [terms.title];
  if (terms.slot) parts.push(formatSlot(terms.slot, offsetMinutes));
  if (terms.price) parts.push(formatMoney(terms.price));
  if (terms.place) parts.push(terms.place);
  return parts.join(" · ");
}

export function describeMessage(kind: NegotiationKind, terms: NegotiationTerms, reason?: string, offsetMinutes?: number) {
  const text = describeTerms(terms, offsetMinutes);
  const label =
    kind === "proposal" ? "Proposes: " + text :
    kind === "counter" ? "Counter: " + text :
    kind === "accept" ? "Agrees in principle: " + text :
    kind === "decline" ? "Declines" + (reason ? " — " + reason : "") :
    kind === "escalate" ? "Asks a human to decide" + (reason ? " — " + reason : "") :
    kind === "note" ? "Message" + (reason ? ": " + reason : "") :
    "Committed: " + text;
  return label.slice(0, NEGOTIATION_LIMITS.summary);
}

export function sameTerms(a: NegotiationTerms, b: NegotiationTerms) {
  return a.title === b.title && a.place === b.place &&
    (a.slot?.start ?? "") === (b.slot?.start ?? "") && (a.slot?.end ?? "") === (b.slot?.end ?? "") &&
    (a.price?.amount ?? -1) === (b.price?.amount ?? -1) && (a.price?.currency ?? "") === (b.price?.currency ?? "");
}

// ---------- thread state machine ----------

export function newThreadId(random: () => number = Math.random) {
  let out = "neg_";
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 16; i++) out += chars[Math.floor(random() * chars.length)];
  return out;
}

export function lastEntry(thread: NegotiationThread) {
  return thread.entries[thread.entries.length - 1] ?? null;
}

/** The terms currently on the table (the latest proposal/counter/accept). */
export function currentTerms(thread: NegotiationThread): NegotiationTerms | null {
  for (let i = thread.entries.length - 1; i >= 0; i--) {
    const { message } = thread.entries[i];
    if (message.kind === "proposal" || message.kind === "counter" || message.kind === "accept") return message.terms;
  }
  return null;
}

export type ApplyResult = { ok: true; thread: NegotiationThread; duplicate?: boolean } | { ok: false; error: string };

/** Fold one message (sent by me or received) into a thread, enforcing the protocol. */
export function applyNegotiation(thread: NegotiationThread | null, conversationId: string, message: NegotiationMessage, fromMe: boolean): ApplyResult {
  if (!thread) {
    if (message.kind !== "proposal") return { ok: false, error: "unknown thread" };
    return {
      ok: true,
      thread: { id: message.thread, conversationId, title: message.terms.title, status: "open", entries: [{ message, fromMe }], takenOver: false, updatedAt: message.at },
    };
  }
  if (thread.id !== message.thread) return { ok: false, error: "wrong thread" };
  if (thread.conversationId !== conversationId) return { ok: false, error: "thread belongs to another chat" };
  if (thread.entries.some((entry) => entry.message.id === message.id)) return { ok: true, thread, duplicate: true };
  if (message.kind === "proposal") return { ok: false, error: "thread already open" };
  if (thread.entries.length >= NEGOTIATION_LIMITS.messages) return { ok: false, error: "thread is full" };
  if (thread.status === "declined" || thread.status === "committed") return { ok: false, error: "thread is closed" };
  if (!thread.entries.some((entry) => entry.message.id === message.replyTo)) return { ok: false, error: "reply to an unknown message" };

  const next: NegotiationThread = { ...thread, entries: [...thread.entries, { message, fromMe }], updatedAt: message.at };
  const onTable = currentTerms(thread);
  switch (message.kind) {
    case "counter":
      if (thread.status === "agreed") return { ok: false, error: "already agreed; decline or commit" };
      next.status = "open";
      break;
    case "accept": {
      if (thread.status === "agreed") return { ok: false, error: "already agreed" };
      const last = [...thread.entries].reverse().find((entry) => entry.message.kind === "proposal" || entry.message.kind === "counter");
      if (!last || last.fromMe === fromMe) return { ok: false, error: "you can only accept the other side's terms" };
      if (!onTable || !sameTerms(onTable, message.terms)) return { ok: false, error: "accept must repeat the terms on the table" };
      next.status = "agreed";
      next.agreed = message.terms;
      break;
    }
    case "decline":
      next.status = "declined";
      break;
    case "note":
      // A person's message: the terms and the status stay as they were.
      break;
    case "escalate":
      next.status = "escalated";
      break;
    case "commit":
      if (thread.status !== "agreed" || !thread.agreed) return { ok: false, error: "commit needs agreed terms" };
      if (!sameTerms(thread.agreed, message.terms)) return { ok: false, error: "commit must match the agreed terms" };
      if (fromMe) next.committedByMe = true;
      else next.committedByThem = true;
      next.status = next.committedByMe && next.committedByThem ? "committed" : "agreed";
      break;
  }
  return { ok: true, thread: next };
}

// ---------- delegation rules ----------

function hhmm(value: string) {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

export function validatePersona(value: unknown): AgentPersona {
  const base = DEFAULT_PERSONA;
  if (!isRecord(value)) return { ...base };
  const hours = isRecord(value.hours) && typeof value.hours.start === "string" && typeof value.hours.end === "string" && HHMM.test(value.hours.start) && HHMM.test(value.hours.end) && hhmm(value.hours.end) > hhmm(value.hours.start)
    ? { start: value.hours.start, end: value.hours.end } : { ...base.hours };
  const days = Array.isArray(value.days) ? [...new Set(value.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [...base.days];
  const tones: AgentTone[] = ["warm", "brief", "formal", "playful"];
  return {
    v: 1,
    enabled: value.enabled === true,
    name: cleanText(value.name, 40) ?? base.name,
    tone: tones.includes(value.tone as AgentTone) ? (value.tone as AgentTone) : base.tone,
    hours,
    days,
    spendLimit: value.spendLimit === null ? null : validateMoney(value.spendLimit) ?? base.spendLimit,
    earnFloor: value.earnFloor === null || value.earnFloor === undefined ? null : validateMoney(value.earnFloor),
    maxRounds: typeof value.maxRounds === "number" && Number.isInteger(value.maxRounds) ? Math.min(8, Math.max(0, value.maxRounds)) : base.maxRounds,
    autoAccept: value.autoAccept !== false,
    trustEnabled: value.trustEnabled === true,
    minTrust: typeof value.minTrust === "number" && Number.isFinite(value.minTrust) ? Math.min(100, Math.max(0, Math.round(value.minTrust))) : base.minTrust,
    answerHumans: value.answerHumans === true,
  };
}

export function slotFits(persona: AgentPersona, slot: TimeSlot, offsetMinutes = deviceOffsetMinutes(Date.parse(slot.start))) {
  const start = localParts(Date.parse(slot.start), offsetMinutes);
  const end = localParts(Date.parse(slot.end), offsetMinutes);
  const sameDay = Date.parse(slot.end) - Date.parse(slot.start) < 86_400_000 && start.date.getUTCDate() === end.date.getUTCDate();
  return persona.days.includes(start.day) && sameDay && start.minutes >= hhmm(persona.hours.start) && end.minutes <= hhmm(persona.hours.end);
}

/** The first slot of the same length, at or after the asked start, inside the persona's hours. */
export function nearestFittingSlot(persona: AgentPersona, slot: TimeSlot, offsetMinutes = deviceOffsetMinutes(Date.parse(slot.start))): TimeSlot | null {
  const duration = Date.parse(slot.end) - Date.parse(slot.start);
  const open = hhmm(persona.hours.start);
  const close = hhmm(persona.hours.end);
  if (duration > (close - open) * 60_000 || persona.days.length === 0) return null;
  let cursor = Date.parse(slot.start);
  for (let i = 0; i < 15; i++) {
    const local = localParts(cursor, offsetMinutes);
    const dayStart = cursor - local.minutes * 60_000 - (local.date.getUTCSeconds() * 1000 + local.date.getUTCMilliseconds());
    if (persona.days.includes(local.day)) {
      const startMinutes = Math.max(local.minutes, open);
      const candidate = dayStart + startMinutes * 60_000;
      if (startMinutes * 60_000 + duration <= close * 60_000) {
        return { start: new Date(candidate).toISOString(), end: new Date(candidate + duration).toISOString() };
      }
    }
    cursor = dayStart + 86_400_000 + open * 60_000;
  }
  return null;
}

export type DelegationCheck =
  | { ok: true }
  | { ok: false; reason: string; counter?: NegotiationTerms };

/** Can the agent agree to these terms on its own? If not, can it counter, or must a human decide? */
export function checkDelegation(persona: AgentPersona, terms: NegotiationTerms, options: { trust?: number; offsetMinutes?: number } = {}): DelegationCheck {
  if (!persona.enabled) return { ok: false, reason: "your agent is off" };
  if (persona.trustEnabled && (options.trust ?? 50) < persona.minTrust) return { ok: false, reason: "trust is below your minimum" };
  let counter: NegotiationTerms | null = null;
  const reasons: string[] = [];
  if (terms.slot && !slotFits(persona, terms.slot, options.offsetMinutes)) {
    const better = nearestFittingSlot(persona, terms.slot, options.offsetMinutes);
    if (!better) return { ok: false, reason: "no time inside your hours" };
    counter = { ...(counter ?? terms), slot: better };
    reasons.push("outside your hours");
  }
  if (terms.price) {
    const limit = persona.spendLimit;
    if (!limit) return { ok: false, reason: "money needs your OK" };
    if (limit.currency !== terms.price.currency) return { ok: false, reason: "different currency (" + terms.price.currency + ")" };
    if (terms.price.amount > limit.amount) {
      counter = { ...(counter ?? terms), price: { ...limit } };
      reasons.push("over your " + formatMoney(limit) + " limit");
    }
  }
  if (counter) return { ok: false, reason: reasons.join(", "), counter };
  return { ok: true };
}

// ---------- the agent ----------

export type AgentContext = { now: string; trust?: number; offsetMinutes?: number; newId: () => string };

function reply(thread: NegotiationThread, to: NegotiationMessage, persona: AgentPersona, kind: NegotiationKind, terms: NegotiationTerms, context: AgentContext, reason?: string): NegotiationMessage {
  const message: NegotiationMessage = {
    v: 1,
    id: context.newId(),
    thread: thread.id,
    kind,
    seq: thread.entries.length,
    by: "agent",
    agentName: persona.name,
    terms,
    summary: describeMessage(kind, terms, reason, context.offsetMinutes),
    replyTo: to.id,
    at: context.now,
  };
  if (reason) message.reason = reason;
  return message;
}

/**
 * The agent's move after the other side's message, or null when it must stay quiet.
 * It never commits; anything binding waits for the owner's tap.
 */
export function agentRespond(persona: AgentPersona, thread: NegotiationThread, incoming: ThreadEntry, context: AgentContext): NegotiationMessage | null {
  if (!persona.enabled || thread.takenOver || incoming.fromMe) return null;
  if (thread.status === "declined" || thread.status === "committed" || thread.status === "escalated") return null;
  if (lastEntry(thread)?.message.id !== incoming.message.id) return null;
  if (thread.entries.length >= NEGOTIATION_LIMITS.messages - 1) return null;
  const { message } = incoming;
  if (message.kind !== "proposal" && message.kind !== "counter") return null;
  // A person who steps in personally is authoritative: without the owner's OK the agent waits.
  if (isHumanIntervention(message) && !persona.answerHumans) return null;
  const myCounters = thread.entries.filter((entry) => entry.fromMe && entry.message.kind === "counter").length;
  const check = checkDelegation(persona, message.terms, { trust: context.trust, offsetMinutes: context.offsetMinutes });
  if (check.ok) {
    if (persona.autoAccept) return reply(thread, message, persona, "accept", message.terms, context);
    return reply(thread, message, persona, "escalate", message.terms, context, "fits your rules; waiting for your OK");
  }
  if (!check.counter) return reply(thread, message, persona, "escalate", message.terms, context, check.reason);
  if (myCounters >= persona.maxRounds) return reply(thread, message, persona, "escalate", message.terms, context, "no deal after " + myCounters + " rounds");
  const repeated = thread.entries.some((entry) => entry.fromMe && entry.message.kind === "counter" && sameTerms(entry.message.terms, check.counter as NegotiationTerms));
  if (repeated) return reply(thread, message, persona, "escalate", message.terms, context, "stuck on " + check.reason);
  return reply(thread, message, persona, "counter", check.counter, context, check.reason);
}

/**
 * A person stepping into a negotiation themselves: their own counter or a free-text note.
 * (A proposal by hand is just how a deal starts; accept/decline/commit are decisions, not moves to answer.)
 */
export function isHumanIntervention(message: NegotiationMessage) {
  return message.by === "human" && (message.kind === "counter" || message.kind === "note");
}

export type TermChange = { field: "title" | "time" | "price" | "place" | "note"; from?: string; to?: string };

/** What changed between two sets of terms, in plain words (for the timeline's diff chips). */
export function diffTerms(before: NegotiationTerms | null, after: NegotiationTerms, offsetMinutes?: number): TermChange[] {
  if (!before) return [];
  const out: TermChange[] = [];
  const add = (field: TermChange["field"], from: string | undefined, to: string | undefined) => {
    if ((from ?? "") !== (to ?? "")) out.push({ field, ...(from ? { from } : {}), ...(to ? { to } : {}) });
  };
  add("title", before.title, after.title);
  add("time", before.slot ? formatSlot(before.slot, offsetMinutes) : undefined, after.slot ? formatSlot(after.slot, offsetMinutes) : undefined);
  add("price", before.price ? formatMoney(before.price) : undefined, after.price ? formatMoney(after.price) : undefined);
  add("place", before.place, after.place);
  add("note", before.note, after.note);
  return out;
}

/** A person's own move (proposal or any reply); commit carries the approval tap. */
export function humanMessage(thread: NegotiationThread | null, kind: NegotiationKind, terms: NegotiationTerms, context: { now: string; newId: () => string; threadId?: string; reason?: string; offsetMinutes?: number; text?: string; goal?: string }): NegotiationMessage {
  const last = thread ? lastEntry(thread) : null;
  const message: NegotiationMessage = {
    v: 1,
    id: context.newId(),
    thread: thread?.id ?? context.threadId ?? context.newId(),
    kind,
    seq: thread?.entries.length ?? 0,
    by: "human",
    terms,
    summary: describeMessage(kind, terms, context.reason, context.offsetMinutes),
    at: context.now,
  };
  if (last && kind !== "proposal") message.replyTo = last.message.id;
  if (context.reason) message.reason = context.reason;
  if (kind === "note" && context.text) {
    message.text = context.text.slice(0, NEGOTIATION_LIMITS.text);
    message.summary = ("Message: " + message.text).slice(0, NEGOTIATION_LIMITS.summary);
  }
  if (kind === "proposal" && context.goal) message.goal = context.goal.slice(0, NEGOTIATION_LIMITS.goal);
  if (kind === "commit") message.approval = { by: "human", at: context.now };
  return message;
}

// ---------- trust ----------

export type TrustOutcome = "committed" | "declined" | "escalated" | "broken";
export type TrustRecord = { score: number; deals: number; broken: number; updatedAt: string };
export const DEFAULT_TRUST = 50;

export function nextTrust(record: TrustRecord | null | undefined, outcome: TrustOutcome, now: string): TrustRecord {
  const base = record ?? { score: DEFAULT_TRUST, deals: 0, broken: 0, updatedAt: now };
  const delta = outcome === "committed" ? 8 : outcome === "declined" ? -2 : outcome === "broken" ? -25 : 0;
  return {
    score: Math.min(100, Math.max(0, base.score + delta)),
    deals: base.deals + (outcome === "committed" ? 1 : 0),
    broken: base.broken + (outcome === "broken" ? 1 : 0),
    updatedAt: now,
  };
}
