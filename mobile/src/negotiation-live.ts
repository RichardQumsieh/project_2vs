import {
  NEGOTIATION_LIMITS, currentTerms, isHumanIntervention, lastEntry,
  type NegotiationMessage, type NegotiationThread, type ThreadEntry,
} from "../../frontend/lib/agents/negotiation";

/**
 * The live state of a deal, in plain words, for the card and the thread screen.
 * Agents only run on a phone while its app has the chat open, so a quiet other side usually
 * means their app is closed: we say so instead of looking frozen.
 */

export type LiveState = "negotiating" | "your-turn" | "their-turn" | "paused" | "agreed" | "committed" | "declined" | "stuck";
export type LiveAction = "nudge" | "takeover" | "resume" | "cancel" | "counter" | "accept" | "commit" | "message" | "open-chat";

export type LiveStatus = {
  state: LiveState;
  /** Short headline, e.g. "Negotiating" or "Stuck". */
  label: string;
  /** One plain-language sentence saying why. */
  reason: string;
  turn: "me" | "them" | null;
  lastMoveAt: string | null;
  actions: LiveAction[];
  /** The other person stepped in personally (highlight it). */
  humanStepIn: boolean;
};

export type LiveContext = {
  now: number;
  /** The other person's name (or "them"). */
  peerName: string;
  myAgent: { enabled: boolean; name: string; answerHumans: boolean };
  /** A reply this quick still counts as "agents are talking". */
  activeMs?: number;
  /** No move for this long means stuck. */
  stuckMs?: number;
  /** The agent only answers moves this fresh (matches the store). */
  freshMs?: number;
};

export const LIVE_DEFAULTS = { activeMs: 90_000, stuckMs: 30 * 60_000, freshMs: 30 * 60_000 } as const;

export function formatAgo(ms: number) {
  if (!Number.isFinite(ms) || ms < 45_000) return "just now";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.round(minutes / 60);
  if (hours < 48) return hours + "h ago";
  return Math.round(hours / 24) + "d ago";
}

function lastOf(thread: NegotiationThread, kind: NegotiationMessage["kind"]): ThreadEntry | null {
  for (let i = thread.entries.length - 1; i >= 0; i--) if (thread.entries[i].message.kind === kind) return thread.entries[i];
  return null;
}

function theirOfferOnTable(thread: NegotiationThread) {
  const offer = [...thread.entries].reverse().find((entry) => entry.message.kind === "proposal" || entry.message.kind === "counter");
  return Boolean(offer && !offer.fromMe);
}

export function liveStatus(thread: NegotiationThread, context: LiveContext): LiveStatus {
  const activeMs = context.activeMs ?? LIVE_DEFAULTS.activeMs;
  const stuckMs = context.stuckMs ?? LIVE_DEFAULTS.stuckMs;
  const freshMs = context.freshMs ?? LIVE_DEFAULTS.freshMs;
  const peer = context.peerName || "them";
  const last = lastEntry(thread);
  const lastMoveAt = last?.message.at ?? null;
  const age = lastMoveAt ? context.now - Date.parse(lastMoveAt) : 0;
  const ago = formatAgo(age);
  const canAccept = theirOfferOnTable(thread) && (thread.status === "open" || thread.status === "escalated");
  const full = thread.entries.length >= NEGOTIATION_LIMITS.messages;
  const base = { lastMoveAt, humanStepIn: false };
  const decide = (extra: LiveAction[] = []): LiveAction[] => [
    ...(canAccept ? ["accept" as const] : []), ...(full ? [] : ["counter" as const, "message" as const]), ...extra, ...(full ? ["open-chat" as const] : ["cancel" as const]),
  ];

  if (thread.status === "committed") return { ...base, state: "committed", label: "Deal done", reason: "Both of you approved it. It's binding.", turn: null, actions: ["open-chat"] };
  if (thread.status === "declined") {
    const decline = lastOf(thread, "decline");
    const who = decline ? (decline.fromMe ? "You" : peer) + (decline.message.by === "agent" ? "'s agent" : "") : "Someone";
    return { ...base, state: "declined", label: "Declined", reason: who + " declined" + (decline?.message.reason ? ": " + decline.message.reason : "") + ".", turn: null, actions: ["open-chat"] };
  }
  if (thread.status === "agreed") {
    if (thread.committedByMe) {
      return age > stuckMs
        ? { ...base, state: "stuck", label: "Waiting", reason: "You approved " + ago + ". Still waiting for " + peer + " to approve. Their app may be closed.", turn: "them", actions: ["nudge", "cancel"] }
        : { ...base, state: "their-turn", label: "Waiting for " + peer, reason: "You approved. Waiting for " + peer + " to approve too.", turn: "them", actions: ["nudge", "cancel"] };
    }
    return { ...base, state: "agreed", label: "Agreed in principle", reason: (thread.committedByThem ? peer + " approved. " : "") + "Nothing is binding until you tap Approve.", turn: "me", actions: ["commit", "cancel"] };
  }
  if (full) return { ...base, state: "stuck", label: "Stuck", reason: "All " + NEGOTIATION_LIMITS.messages + " moves are used up. Settle it in the chat or start a new deal.", turn: null, actions: ["open-chat"] };

  if (thread.status === "escalated") {
    const escalate = lastOf(thread, "escalate");
    const why = escalate?.message.reason ?? "";
    const loop = why.startsWith("stuck on");
    const rounds = why.startsWith("no deal after");
    if (escalate?.fromMe) {
      if (loop) return { ...base, state: "stuck", label: "Stuck", reason: "Loop guard: your agent kept getting the same answer (" + why.replace("stuck on ", "") + "). Your call now.", turn: "me", actions: decide() };
      if (rounds) return { ...base, state: "stuck", label: "Stuck", reason: "Your agent used all its counters (" + why.replace("no deal after ", "") + "). Your call now.", turn: "me", actions: decide() };
      return { ...base, state: "your-turn", label: "Waiting for you", reason: "Your agent handed this to you" + (why ? ": " + why : "") + ".", turn: "me", actions: decide() };
    }
    if (loop || rounds) return { ...base, state: "stuck", label: "Stuck", reason: peer + "'s agent gave up (" + why + "). " + peer + " has to decide by hand.", turn: "them", actions: ["nudge", "counter", "message", "cancel"] };
    return { ...base, state: "their-turn", label: "Waiting for " + peer, reason: peer + "'s agent asked " + peer + " to decide" + (why ? ": " + why : "") + ".", turn: "them", actions: ["nudge", "message", "cancel"] };
  }

  // Open.
  if (!last) return { ...base, state: "negotiating", label: "Starting", reason: "Setting up the deal.", turn: null, actions: [] };
  if (last.fromMe) {
    const mine = last.message.by === "agent" ? context.myAgent.name + " (your agent)" : "You";
    if (age < activeMs) return { ...base, state: "negotiating", label: "Negotiating", reason: mine + " moved " + ago + ". " + peer + "'s side is up.", turn: "them", actions: ["cancel"] };
    if (age < stuckMs) return { ...base, state: "their-turn", label: "Waiting for " + peer, reason: "Waiting for " + peer + "'s app to open. Their agent answers when they open the chat. Last move " + ago + ".", turn: "them", actions: ["nudge", "cancel"] };
    return { ...base, state: "stuck", label: "Stuck", reason: "No move from " + peer + " since " + ago + ". Their app is probably closed, or their agent is off.", turn: "them", actions: ["nudge", "message", "cancel"] };
  }

  // Their move is the latest: my side is up.
  const humanStepIn = isHumanIntervention(last.message);
  if (last.message.kind === "note") return { ...base, humanStepIn, state: "your-turn", label: peer + " wrote to you", reason: peer + " stepped in personally: “" + (last.message.text ?? "") + "”", turn: "me", actions: decide() };
  if (humanStepIn && !context.myAgent.answerHumans) {
    return { ...base, humanStepIn, state: "your-turn", label: peer + " stepped in", reason: peer + " stepped in personally with their own counter. Your agent won't answer a person without your OK.", turn: "me", actions: decide(["resume"]) };
  }
  if (thread.takenOver) return { ...base, humanStepIn, state: "paused", label: "Your agent is paused", reason: "You stepped in, so your agent is waiting. Answer yourself, or let it continue.", turn: "me", actions: decide(["resume"]) };
  if (!context.myAgent.enabled) return { ...base, humanStepIn, state: "your-turn", label: "Your turn", reason: "Your agent is off, so this one is yours to answer.", turn: "me", actions: decide() };
  if (age > freshMs) return { ...base, humanStepIn, state: "stuck", label: "Stuck", reason: "This move is from " + ago + ". Your agent only answers fresh moves, so answer it yourself or let your agent try now.", turn: "me", actions: decide(["resume"]) };
  if (thread.entries.length >= NEGOTIATION_LIMITS.messages - 1) return { ...base, humanStepIn, state: "stuck", label: "Stuck", reason: "Only one move is left, so your agent leaves it to you.", turn: "me", actions: decide() };
  return { ...base, humanStepIn, state: "negotiating", label: "Negotiating", reason: context.myAgent.name + " (your agent) is answering " + peer + "'s move from " + ago + ".", turn: "me", actions: ["takeover", "cancel"] };
}

/** The scenario shown at the top of the thread screen. */
export function threadScenario(thread: NegotiationThread) {
  const opener = thread.entries[0]?.message ?? null;
  return {
    title: thread.title,
    goal: opener?.goal ?? null,
    startedByMe: thread.entries[0]?.fromMe ?? false,
    opening: opener?.terms ?? null,
    onTable: currentTerms(thread),
  };
}
