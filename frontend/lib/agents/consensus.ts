/**
 * Group consensus: N people's Sophia agents agree on ONE plan (time, place, budget) for a group.
 *
 * Moves travel inside ordinary E2EE chat messages as "PM1GRP:" + JSON, so the server never sees the
 * plan, the options or anyone's scores. Every phone folds the moves into its own copy of the plan.
 *
 * Flow: a person opens a plan (title, candidate time slots, optional places, an optional budget per
 * person). Each member's own agent scores every option on that member's phone from the owner's
 * preferences and calendar and posts only scores and vetoes (never the calendar, the budget cap or
 * the preferences themselves). When every member has answered, or the ballot deadline passes
 * (silent members count as pending), the plan is aggregated deterministically: hard constraints
 * (vetoes, the plan budget, declines) remove options, then the option that maximises the minimum
 * satisfaction wins (ties: higher average, more approvals, earlier start). ONE proposal goes out and
 * each member approves or declines it by hand. A decline (with an optional reason) triggers exactly
 * one re-plan round. Agents never vote: only a human tap can approve.
 *
 * Mirrored byte-for-byte in backend/src/agent-consensus.ts (drift-tested there).
 */

export const GROUP_PREFIX = "PM1GRP:";
export const GROUP_KINDS = ["open", "venues", "ballot", "proposal", "vote", "cancel"] as const;
export type GroupKind = (typeof GROUP_KINDS)[number];
export const GROUP_LIMITS = {
  members: 16, slots: 12, venues: 10, title: 120, goal: 240, name: 60, place: 120, area: 80, reason: 200,
  tags: 6, tag: 24, url: 500, log: 120, maxAmount: 1_000_000, maxSlotHours: 24,
} as const;
/** Ballots: how long agents get before silent members count as pending. Re-plan rounds are shorter. */
export const GROUP_TIMEOUTS = { ballotMs: 10 * 60_000, replanMs: 3 * 60_000, takeoverMs: 2 * 60_000, freshMs: 30 * 60_000 } as const;
export const MAX_REPLANS = 1;
export const APPROVAL_LINE = 0.6;

export type Money = { amount: number; currency: string };
export type GroupMember = { userId: string; name: string };
export type SlotOption = { id: string; start: string; end: string };
export type VenueOrigin = "model" | "web" | "member";
export type VenueOption = { id: string; name: string; area?: string; perPerson?: Money; tags?: string[]; url?: string; origin: VenueOrigin; addedBy?: string };
export type GroupPlanSpec = {
  title: string;
  goal?: string;
  /** Target spend per person; venues above it are ruled out. */
  budget?: Money;
  area?: string;
  members: GroupMember[];
  slots: SlotOption[];
  venues: VenueOption[];
  ballotDeadline: string;
};

/** Short reason codes an agent may share with a score. They never carry the underlying data. */
export const WHY_CODES = ["busy", "off-day", "late", "early", "pref-time", "over-budget", "diet", "dislike", "like", "near", "ok"] as const;
export type WhyCode = (typeof WHY_CODES)[number];
export type OptionScore = { s: number; veto?: boolean; why?: WhyCode };
export type Ballot = { round: number; slots: Record<string, OptionScore>; venues: Record<string, OptionScore> };
export type DeclinePart = "time" | "place" | "budget" | "other";
export type GroupProposal = {
  round: number;
  slotId: string;
  venueId: string | null;
  budget: Money | null;
  minSatisfaction: number;
  meanSatisfaction: number;
  /** Members whose scores counted / members who were silent at aggregation time. */
  counted: string[];
  pending: string[];
  /** Counted members who had to give something up (a veto was overridden because nothing fit everyone). */
  conflicts: string[];
};
export type GroupVote = { round: number; approve: boolean; part?: DeclinePart; reason?: string };

type Base = { v: 1; id: string; plan: string; at: string; from: string; fromName: string; by: "agent" | "human" };
export type GroupMessage =
  | (Base & { kind: "open"; spec: GroupPlanSpec })
  | (Base & { kind: "venues"; venues: VenueOption[] })
  | (Base & { kind: "ballot"; ballot: Ballot })
  | (Base & { kind: "proposal"; proposal: GroupProposal })
  | (Base & { kind: "vote"; vote: GroupVote; approval: { by: "human"; at: string } })
  | (Base & { kind: "cancel"; reason?: string });

export type GroupStatus = "collecting" | "proposed" | "agreed" | "failed" | "cancelled";
export type GroupDecline = { userId: string; round: number; part: DeclinePart; reason?: string; slotId: string; venueId: string | null };
export type GroupLogEntry = { id: string; at: string; from: string; fromName: string; by: "agent" | "human"; kind: GroupKind; text: string };
export type GroupPlan = {
  id: string;
  conversationId: string;
  organizer: string;
  spec: GroupPlanSpec;
  venues: VenueOption[];
  status: GroupStatus;
  round: number;
  /** When silent members stop being waited for in the current round. */
  roundDeadline: string;
  ballots: Record<string, Ballot & { at: string }>;
  proposals: GroupProposal[];
  /** Votes for the current round, by member. */
  votes: Record<string, GroupVote & { at: string }>;
  declines: GroupDecline[];
  log: GroupLogEntry[];
  seen: string[];
  createdAt: string;
  updatedAt: string;
};

const ID = /^[A-Za-z0-9_-]{4,64}$/;
const DECLINE_PARTS: readonly DeclinePart[] = ["time", "place", "budget", "other"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function cleanText(value: unknown, max: number) {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : undefined;
}
function isoOk(value: unknown): value is string {
  return typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value));
}
function idOk(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}
const round2 = (n: number) => Math.round(n * 1000) / 1000;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

export function randomId(prefix: string, random: () => number = Math.random) {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = prefix;
  for (let i = 0; i < 14; i++) out += chars[Math.floor(random() * chars.length)];
  return out;
}
export const newPlanId = (random?: () => number) => randomId("grp_", random);
export const newGroupMessageId = (random?: () => number) => randomId("gm_", random);

// ---------- validation ----------

export function validateMoney(value: unknown): Money | null {
  if (!isRecord(value)) return null;
  const amount = Number(value.amount);
  const currency = typeof value.currency === "string" ? value.currency.trim().toUpperCase() : "";
  if (!Number.isFinite(amount) || amount < 0 || amount > GROUP_LIMITS.maxAmount || !/^[A-Z]{3}$/.test(currency)) return null;
  return { amount: Math.round(amount * 100) / 100, currency };
}

function validateSlotOption(value: unknown): SlotOption | null {
  if (!isRecord(value) || !idOk(value.id) || !isoOk(value.start) || !isoOk(value.end)) return null;
  const start = Date.parse(value.start);
  const end = Date.parse(value.end);
  if (end <= start || end - start > GROUP_LIMITS.maxSlotHours * 3_600_000) return null;
  return { id: value.id, start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

export function validateVenue(value: unknown): VenueOption | null {
  if (!isRecord(value) || !idOk(value.id)) return null;
  const name = cleanText(value.name, GROUP_LIMITS.place);
  if (!name) return null;
  const origin: VenueOrigin = value.origin === "model" || value.origin === "web" ? value.origin : "member";
  const out: VenueOption = { id: value.id, name, origin };
  const area = cleanText(value.area, GROUP_LIMITS.area);
  if (area) out.area = area;
  const perPerson = value.perPerson === undefined || value.perPerson === null ? null : validateMoney(value.perPerson);
  if (perPerson) out.perPerson = perPerson;
  if (Array.isArray(value.tags)) {
    const tags = value.tags.map((tag) => cleanText(tag, GROUP_LIMITS.tag)?.toLowerCase()).filter((tag): tag is string => Boolean(tag));
    if (tags.length) out.tags = [...new Set(tags)].slice(0, GROUP_LIMITS.tags);
  }
  if (typeof value.url === "string" && /^https:\/\/[^\s]+$/i.test(value.url) && value.url.length <= GROUP_LIMITS.url) out.url = value.url;
  if (idOk(value.addedBy)) out.addedBy = value.addedBy;
  return out;
}

export function validateSpec(value: unknown): { ok: true; spec: GroupPlanSpec } | { ok: false; error: string } {
  if (!isRecord(value)) return { ok: false, error: "bad spec" };
  const title = cleanText(value.title, GROUP_LIMITS.title);
  if (!title) return { ok: false, error: "a plan needs a title" };
  if (!Array.isArray(value.members) || value.members.length < 2 || value.members.length > GROUP_LIMITS.members) return { ok: false, error: "a plan needs 2 to " + GROUP_LIMITS.members + " members" };
  const members: GroupMember[] = [];
  for (const raw of value.members) {
    if (!isRecord(raw) || !idOk(raw.userId)) return { ok: false, error: "bad member" };
    if (members.some((m) => m.userId === raw.userId)) continue;
    members.push({ userId: raw.userId, name: cleanText(raw.name, GROUP_LIMITS.name) ?? "Member" });
  }
  if (members.length < 2) return { ok: false, error: "a plan needs 2 to " + GROUP_LIMITS.members + " members" };
  if (!Array.isArray(value.slots) || value.slots.length < 1 || value.slots.length > GROUP_LIMITS.slots) return { ok: false, error: "a plan needs 1 to " + GROUP_LIMITS.slots + " time options" };
  const slots: SlotOption[] = [];
  for (const raw of value.slots) {
    const slot = validateSlotOption(raw);
    if (!slot) return { ok: false, error: "bad time option" };
    if (!slots.some((s) => s.id === slot.id)) slots.push(slot);
  }
  const venuesRaw = Array.isArray(value.venues) ? value.venues : [];
  if (venuesRaw.length > GROUP_LIMITS.venues) return { ok: false, error: "too many places" };
  const venues: VenueOption[] = [];
  for (const raw of venuesRaw) {
    const venue = validateVenue(raw);
    if (!venue) return { ok: false, error: "bad place" };
    if (!venues.some((v) => v.id === venue.id)) venues.push(venue);
  }
  if (!isoOk(value.ballotDeadline)) return { ok: false, error: "bad deadline" };
  const spec: GroupPlanSpec = { title, members, slots, venues, ballotDeadline: new Date(Date.parse(value.ballotDeadline)).toISOString() };
  const goal = cleanText(value.goal, GROUP_LIMITS.goal);
  if (goal) spec.goal = goal;
  const area = cleanText(value.area, GROUP_LIMITS.area);
  if (area) spec.area = area;
  if (value.budget !== undefined && value.budget !== null) {
    const budget = validateMoney(value.budget);
    if (!budget) return { ok: false, error: "bad budget" };
    spec.budget = budget;
  }
  return { ok: true, spec };
}

function validateScores(value: unknown): Record<string, OptionScore> | null {
  if (!isRecord(value)) return null;
  const out: Record<string, OptionScore> = {};
  let count = 0;
  for (const [key, raw] of Object.entries(value)) {
    if (!ID.test(key) || !isRecord(raw)) return null;
    const s = Number(raw.s);
    if (!Number.isFinite(s)) return null;
    const score: OptionScore = { s: round2(clamp01(s)) };
    if (raw.veto === true) score.veto = true;
    if (typeof raw.why === "string" && (WHY_CODES as readonly string[]).includes(raw.why)) score.why = raw.why as WhyCode;
    out[key] = score;
    if (++count > GROUP_LIMITS.slots + GROUP_LIMITS.venues * 2) return null;
  }
  return out;
}

export function validateGroupMessage(value: unknown): { ok: true; message: GroupMessage } | { ok: false; error: string } {
  if (!isRecord(value) || value.v !== 1) return { ok: false, error: "bad version" };
  if (!idOk(value.id) || !idOk(value.plan) || !idOk(value.from)) return { ok: false, error: "bad id" };
  if (!isoOk(value.at)) return { ok: false, error: "bad time" };
  const by = value.by === "human" ? "human" : value.by === "agent" ? "agent" : null;
  if (!by) return { ok: false, error: "bad author" };
  const base: Base = { v: 1, id: value.id, plan: value.plan, at: new Date(Date.parse(value.at)).toISOString(), from: value.from, fromName: cleanText(value.fromName, GROUP_LIMITS.name) ?? "Member", by };
  switch (value.kind) {
    case "open": {
      if (by !== "human") return { ok: false, error: "only a person opens a plan" };
      const checked = validateSpec(value.spec);
      if (!checked.ok) return checked;
      if (!checked.spec.members.some((m) => m.userId === base.from)) return { ok: false, error: "the organiser must be a member" };
      return { ok: true, message: { ...base, kind: "open", spec: checked.spec } };
    }
    case "venues": {
      if (!Array.isArray(value.venues) || !value.venues.length || value.venues.length > GROUP_LIMITS.venues) return { ok: false, error: "bad places" };
      const venues: VenueOption[] = [];
      for (const raw of value.venues) {
        const venue = validateVenue(raw);
        if (!venue) return { ok: false, error: "bad place" };
        venues.push(venue);
      }
      return { ok: true, message: { ...base, kind: "venues", venues } };
    }
    case "ballot": {
      if (by !== "agent") return { ok: false, error: "ballots come from agents" };
      const ballot = value.ballot;
      if (!isRecord(ballot)) return { ok: false, error: "bad ballot" };
      const round = Number(ballot.round);
      const slots = validateScores(ballot.slots);
      const venues = validateScores(ballot.venues);
      if (!Number.isInteger(round) || round < 1 || round > MAX_REPLANS + 1 || !slots || !venues) return { ok: false, error: "bad ballot" };
      return { ok: true, message: { ...base, kind: "ballot", ballot: { round, slots, venues } } };
    }
    case "proposal": {
      if (by !== "agent") return { ok: false, error: "proposals come from agents" };
      const p = value.proposal;
      if (!isRecord(p)) return { ok: false, error: "bad proposal" };
      const round = Number(p.round);
      if (!Number.isInteger(round) || round < 1 || round > MAX_REPLANS + 1 || !idOk(p.slotId) || !(p.venueId === null || idOk(p.venueId))) return { ok: false, error: "bad proposal" };
      const ids = (list: unknown) => Array.isArray(list) ? list.filter(idOk).slice(0, GROUP_LIMITS.members) : [];
      const budget = p.budget === null || p.budget === undefined ? null : validateMoney(p.budget);
      const proposal: GroupProposal = {
        round, slotId: p.slotId, venueId: p.venueId as string | null, budget,
        minSatisfaction: round2(clamp01(Number(p.minSatisfaction) || 0)), meanSatisfaction: round2(clamp01(Number(p.meanSatisfaction) || 0)),
        counted: ids(p.counted), pending: ids(p.pending), conflicts: ids(p.conflicts),
      };
      return { ok: true, message: { ...base, kind: "proposal", proposal } };
    }
    case "vote": {
      if (by !== "human") return { ok: false, error: "only a person can vote" };
      const vote = value.vote;
      const approval = value.approval;
      if (!isRecord(vote) || typeof vote.approve !== "boolean") return { ok: false, error: "bad vote" };
      if (!isRecord(approval) || approval.by !== "human" || !isoOk(approval.at)) return { ok: false, error: "a vote needs a human approval tap" };
      const round = Number(vote.round);
      if (!Number.isInteger(round) || round < 1 || round > MAX_REPLANS + 1) return { ok: false, error: "bad vote" };
      const out: GroupVote = { round, approve: vote.approve };
      if (!vote.approve) {
        out.part = DECLINE_PARTS.includes(vote.part as DeclinePart) ? vote.part as DeclinePart : "other";
        const reason = cleanText(vote.reason, GROUP_LIMITS.reason);
        if (reason) out.reason = reason;
      }
      return { ok: true, message: { ...base, kind: "vote", vote: out, approval: { by: "human", at: approval.at } } };
    }
    case "cancel": {
      if (by !== "human") return { ok: false, error: "only a person cancels" };
      const reason = cleanText(value.reason, GROUP_LIMITS.reason);
      return { ok: true, message: { ...base, kind: "cancel", ...(reason ? { reason } : {}) } };
    }
    default:
      return { ok: false, error: "unknown kind" };
  }
}

export function encodeGroupPayload(message: GroupMessage) {
  const checked = validateGroupMessage(message);
  if (!checked.ok) throw new Error("Invalid group plan move: " + checked.error);
  return GROUP_PREFIX + JSON.stringify(checked.message);
}

export function parseGroupPayload(plaintext: string): GroupMessage | null {
  if (!plaintext.startsWith(GROUP_PREFIX) || plaintext.length > 64_000) return null;
  try {
    const checked = validateGroupMessage(JSON.parse(plaintext.slice(GROUP_PREFIX.length)));
    return checked.ok ? checked.message : null;
  } catch {
    return null;
  }
}

// ---------- describing ----------

export function formatMoney(money: Money) {
  return (Number.isInteger(money.amount) ? String(money.amount) : money.amount.toFixed(2)) + " " + money.currency;
}

export function formatSlot(slot: { start: string; end: string }, offsetMinutes = -new Date(Date.parse(slot.start)).getTimezoneOffset()) {
  const shift = (iso: string) => new Date(Date.parse(iso) + offsetMinutes * 60_000);
  const start = shift(slot.start);
  const end = shift(slot.end);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const hm = (d: Date) => String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0");
  return days[start.getUTCDay()] + " " + start.getUTCDate() + " " + months[start.getUTCMonth()] + ", " + hm(start) + "–" + hm(end);
}

export function memberName(plan: Pick<GroupPlan, "spec">, userId: string) {
  return plan.spec.members.find((m) => m.userId === userId)?.name ?? "Someone";
}

export function describeProposal(plan: GroupPlan, proposal: GroupProposal, offsetMinutes?: number) {
  const slot = plan.spec.slots.find((s) => s.id === proposal.slotId);
  const venue = proposal.venueId ? plan.venues.find((v) => v.id === proposal.venueId) : null;
  return [
    slot ? formatSlot(slot, offsetMinutes) : null,
    venue ? venue.name + (venue.area ? " (" + venue.area + ")" : "") : plan.spec.area ?? null,
    proposal.budget ? "~" + formatMoney(proposal.budget) + " each" : null,
  ].filter(Boolean).join(" · ");
}

function logText(plan: GroupPlan | null, message: GroupMessage) {
  const who = message.fromName + (message.by === "agent" ? "'s agent" : "");
  switch (message.kind) {
    case "open": return message.fromName + " started the plan “" + message.spec.title + "” for " + message.spec.members.length + " people";
    case "venues": return who + " added " + message.venues.map((v) => v.name).slice(0, 3).join(", ") + (message.venues.length > 3 ? " +" + (message.venues.length - 3) : "");
    case "ballot": {
      const vetoes = Object.values(message.ballot.slots).filter((s) => s.veto).length + Object.values(message.ballot.venues).filter((s) => s.veto).length;
      return who + " scored every option" + (vetoes ? " (" + vetoes + " can't-do" + (vetoes === 1 ? "" : "s") + ")" : "");
    }
    case "proposal": return who + " proposed: " + (plan ? describeProposal(plan, message.proposal) : "a plan");
    case "vote": return message.fromName + (message.vote.approve ? " approved" : " declined" + (message.vote.part && message.vote.part !== "other" ? " (" + message.vote.part + ")" : "") + (message.vote.reason ? ": " + message.vote.reason : ""));
    case "cancel": return message.fromName + " cancelled the plan" + (message.reason ? ": " + message.reason : "");
  }
}

// ---------- state machine ----------

export type GroupApplyResult = { ok: true; plan: GroupPlan; duplicate?: boolean; changed?: "replan" | "agreed" | "failed" | "proposed" } | { ok: false; error: string };

function withLog(plan: GroupPlan, message: GroupMessage): GroupPlan {
  const entry: GroupLogEntry = { id: message.id, at: message.at, from: message.from, fromName: message.fromName, by: message.by, kind: message.kind, text: logText(plan, message) };
  return { ...plan, log: [...plan.log, entry].slice(-GROUP_LIMITS.log), seen: [...plan.seen, message.id].slice(-400), updatedAt: message.at > plan.updatedAt ? message.at : plan.updatedAt };
}

export function isMember(plan: Pick<GroupPlan, "spec">, userId: string) {
  return plan.spec.members.some((m) => m.userId === userId);
}

export function currentProposal(plan: GroupPlan): GroupProposal | null {
  const last = plan.proposals[plan.proposals.length - 1];
  return last && last.round === plan.round ? last : null;
}

/** Fold one move into the plan. Pure; every phone reaches the same state from the same moves. */
export function applyGroupMessage(plan: GroupPlan | null, conversationId: string, message: GroupMessage): GroupApplyResult {
  if (plan && plan.seen.includes(message.id)) return { ok: true, plan, duplicate: true };
  if (message.kind === "open") {
    if (plan) return { ok: false, error: "plan already open" };
    const created: GroupPlan = {
      id: message.plan, conversationId, organizer: message.from, spec: message.spec, venues: message.spec.venues.slice(), status: "collecting", round: 1,
      roundDeadline: message.spec.ballotDeadline, ballots: {}, proposals: [], votes: {}, declines: [], log: [], seen: [], createdAt: message.at, updatedAt: message.at,
    };
    return { ok: true, plan: withLog(created, message) };
  }
  if (!plan) return { ok: false, error: "unknown plan" };
  if (plan.conversationId !== conversationId) return { ok: false, error: "plan belongs to another chat" };
  if (!isMember(plan, message.from)) return { ok: false, error: "not a member of this plan" };
  if (plan.status === "cancelled" || plan.status === "agreed" || plan.status === "failed") return { ok: false, error: "plan is closed" };

  switch (message.kind) {
    case "cancel": {
      if (message.from !== plan.organizer) return { ok: false, error: "only the organiser can cancel" };
      return { ok: true, plan: withLog({ ...plan, status: "cancelled" }, message) };
    }
    case "venues": {
      if (plan.status !== "collecting") return { ok: false, error: "places can only be added while agents are scoring" };
      const fresh = message.venues.filter((v) => !plan.venues.some((x) => x.id === v.id || x.name.toLowerCase() === v.name.toLowerCase()));
      const venues = [...plan.venues, ...fresh.map((v) => v.origin === "member" ? { ...v, addedBy: message.from } : v)].slice(0, GROUP_LIMITS.venues);
      return { ok: true, plan: withLog({ ...plan, venues }, message) };
    }
    case "ballot": {
      if (plan.status !== "collecting") return { ok: false, error: "scoring is over for this round" };
      if (message.ballot.round !== plan.round) return { ok: false, error: "stale round" };
      const prior = plan.ballots[message.from];
      if (prior && prior.at > message.at) return { ok: true, plan: withLog(plan, message) };
      return { ok: true, plan: withLog({ ...plan, ballots: { ...plan.ballots, [message.from]: { ...message.ballot, at: message.at } } }, message) };
    }
    case "proposal": {
      if (plan.status !== "collecting" || message.proposal.round !== plan.round) return { ok: false, error: "no proposal expected now" };
      if (!plan.spec.slots.some((s) => s.id === message.proposal.slotId)) return { ok: false, error: "unknown time option" };
      if (message.proposal.venueId && !plan.venues.some((v) => v.id === message.proposal.venueId)) return { ok: false, error: "unknown place" };
      const next = withLog({ ...plan, status: "proposed", proposals: [...plan.proposals, message.proposal], votes: {} }, message);
      return { ok: true, plan: next, changed: "proposed" };
    }
    case "vote": {
      if (plan.status !== "proposed") return { ok: false, error: "nothing to vote on" };
      if (message.vote.round !== plan.round) return { ok: false, error: "stale round" };
      const proposal = currentProposal(plan);
      if (!proposal) return { ok: false, error: "nothing to vote on" };
      const votes = { ...plan.votes, [message.from]: { ...message.vote, at: message.at } };
      let next: GroupPlan = { ...plan, votes };
      let changed: "replan" | "agreed" | "failed" | undefined;
      if (!message.vote.approve) {
        const decline: GroupDecline = { userId: message.from, round: plan.round, part: message.vote.part ?? "other", slotId: proposal.slotId, venueId: proposal.venueId, ...(message.vote.reason ? { reason: message.vote.reason } : {}) };
        if (plan.round <= MAX_REPLANS) {
          next = { ...next, declines: [...plan.declines, decline], round: plan.round + 1, status: "collecting", votes: {}, roundDeadline: new Date(Date.parse(message.at) + GROUP_TIMEOUTS.replanMs).toISOString() };
          changed = "replan";
        } else {
          next = { ...next, declines: [...plan.declines, decline], status: "failed" };
          changed = "failed";
        }
      } else if (plan.spec.members.every((m) => votes[m.userId]?.approve)) {
        next = { ...next, status: "agreed" };
        changed = "agreed";
      }
      return { ok: true, plan: withLog(next, message), changed };
    }
  }
}

// ---------- aggregation ----------

export type ComboScore = {
  slotId: string;
  venueId: string | null;
  feasible: boolean;
  min: number;
  mean: number;
  approvals: number;
  /** Members (counted) who vetoed something in this combination. */
  vetoes: string[];
  perMember: Record<string, number>;
  blockedBy?: "veto" | "budget" | "declined";
};
export type Aggregate = { combos: ComboScore[]; best: ComboScore | null; counted: string[]; pending: string[]; compromise: boolean };

const NEUTRAL = 0.5;

function scoreOf(map: Record<string, OptionScore> | undefined, id: string): OptionScore {
  return map?.[id] ?? { s: NEUTRAL };
}

function compareCombos(a: ComboScore, b: ComboScore, slotStart: Map<string, number>) {
  return (b.min - a.min) || (b.mean - a.mean) || (b.approvals - a.approvals) || ((slotStart.get(a.slotId) ?? 0) - (slotStart.get(b.slotId) ?? 0))
    || (a.slotId < b.slotId ? -1 : a.slotId > b.slotId ? 1 : 0) || String(a.venueId).localeCompare(String(b.venueId));
}

/**
 * Score every (time, place) pair for the members who answered. Hard constraints remove a pair: any
 * member's veto, a place over the plan's budget, or a decline from an earlier round. The winner
 * maximises the minimum satisfaction (nobody is left miserable), then the average, then how many
 * members clear the approval line. If nothing fits everyone, the pair that blocks the fewest people
 * is offered instead and flagged as a compromise.
 */
export function aggregate(plan: Pick<GroupPlan, "spec" | "venues" | "ballots" | "declines">): Aggregate {
  const counted = plan.spec.members.map((m) => m.userId).filter((id) => plan.ballots[id]);
  const pending = plan.spec.members.map((m) => m.userId).filter((id) => !plan.ballots[id]);
  const venues: (VenueOption | null)[] = plan.venues.length ? plan.venues : [null];
  const slotStart = new Map(plan.spec.slots.map((s) => [s.id, Date.parse(s.start)]));
  const budget = plan.spec.budget;
  const combos: ComboScore[] = [];
  for (const slot of plan.spec.slots) {
    for (const venue of venues) {
      const perMember: Record<string, number> = {};
      const vetoes: string[] = [];
      let blockedBy: ComboScore["blockedBy"];
      if (venue && budget && venue.perPerson && venue.perPerson.currency === budget.currency && venue.perPerson.amount > budget.amount) blockedBy = "budget";
      for (const userId of counted) {
        const ballot = plan.ballots[userId];
        const t = scoreOf(ballot.slots, slot.id);
        const v = venue ? scoreOf(ballot.venues, venue.id) : null;
        let vetoed = Boolean(t.veto || v?.veto);
        for (const d of plan.declines) {
          if (d.userId !== userId) continue;
          if (d.part === "time" && d.slotId === slot.id) vetoed = true;
          if (d.part === "place" && venue && d.venueId === venue.id) vetoed = true;
          if (d.part === "budget" && venue) {
            const was = plan.venues.find((x) => x.id === d.venueId);
            if (d.venueId === venue.id || (was?.perPerson && venue.perPerson && was.perPerson.currency === venue.perPerson.currency && venue.perPerson.amount >= was.perPerson.amount)) vetoed = true;
          }
          if (d.part === "other" && d.slotId === slot.id && d.venueId === (venue?.id ?? null)) vetoed = true;
        }
        if (vetoed) vetoes.push(userId);
        perMember[userId] = round2(vetoed ? 0 : v ? (t.s + v.s) / 2 : t.s);
      }
      // A pair someone declined last round is never offered again, even as a compromise.
      const declinedPair = plan.declines.some((d) => d.slotId === slot.id && d.venueId === (venue?.id ?? null));
      if (!blockedBy && declinedPair) blockedBy = "declined";
      if (!blockedBy && vetoes.length) blockedBy = "veto";
      const values = counted.map((id) => perMember[id]);
      const min = values.length ? Math.min(...values) : NEUTRAL;
      const mean = values.length ? values.reduce((a, b) => a + b, 0) / values.length : NEUTRAL;
      combos.push({ slotId: slot.id, venueId: venue?.id ?? null, feasible: !blockedBy, min: round2(min), mean: round2(mean), approvals: values.filter((x) => x >= APPROVAL_LINE).length, vetoes, perMember, ...(blockedBy ? { blockedBy } : {}) });
    }
  }
  const feasible = combos.filter((c) => c.feasible).sort((a, b) => compareCombos(a, b, slotStart));
  if (feasible.length) return { combos: [...feasible, ...combos.filter((c) => !c.feasible)], best: feasible[0], counted, pending, compromise: false };
  // Nothing fits everyone: never break the plan budget or re-offer a declined pair, block the fewest people.
  const fallback = combos.filter((c) => c.blockedBy === "veto").sort((a, b) => (a.vetoes.length - b.vetoes.length) || (b.mean - a.mean) || compareCombos(a, b, slotStart));
  return { combos: [...fallback, ...combos.filter((c) => c.blockedBy !== "veto")], best: fallback[0] ?? null, counted, pending, compromise: Boolean(fallback.length) };
}

export function buildProposal(plan: GroupPlan): GroupProposal | null {
  const result = aggregate(plan);
  if (!result.best) return null;
  const venue = result.best.venueId ? plan.venues.find((v) => v.id === result.best!.venueId) : null;
  // Recompute min/mean over members who are not blocked so the card's numbers mean "for those it fits".
  return {
    round: plan.round,
    slotId: result.best.slotId,
    venueId: result.best.venueId,
    budget: venue?.perPerson ?? plan.spec.budget ?? null,
    minSatisfaction: result.best.min,
    meanSatisfaction: result.best.mean,
    counted: result.counted,
    pending: result.pending,
    conflicts: result.compromise ? result.best.vetoes : [],
  };
}

// ---------- who does what next ----------

/** The phone that should post this round's proposal: the organiser, or anyone once the organiser is late. */
export function shouldPropose(plan: GroupPlan, me: string, now: number) {
  if (plan.status !== "collecting" || currentProposal(plan) || !isMember(plan, me)) return false;
  if (!Object.keys(plan.ballots).length) return false;
  const everyone = plan.spec.members.every((m) => plan.ballots[m.userId]);
  const deadline = Date.parse(plan.roundDeadline);
  const ready = everyone || now >= deadline;
  if (!ready) return false;
  if (me === plan.organizer) return true;
  const readyAt = everyone ? Math.max(Date.parse(lastBallotAt(plan) ?? plan.updatedAt), 0) : deadline;
  return now >= readyAt + GROUP_TIMEOUTS.takeoverMs;
}

function lastBallotAt(plan: GroupPlan) {
  const times = Object.values(plan.ballots).map((b) => b.at).sort();
  return times[times.length - 1] ?? null;
}

/** My agent should (re)score: it hasn't yet this round, or places were added after its ballot. */
export function shouldBallot(plan: GroupPlan, me: string) {
  if (plan.status !== "collecting" || !isMember(plan, me)) return false;
  const mine = plan.ballots[me];
  if (!mine) return true;
  if (mine.round !== plan.round && plan.declines.some((d) => d.userId === me && d.round === mine.round)) return true;
  return plan.venues.some((v) => !(v.id in mine.venues));
}

/** When this phone should look again (ms epoch), or null when nothing is time-driven. */
export function nextWakeAt(plan: GroupPlan, me: string) {
  if (plan.status !== "collecting" || !isMember(plan, me)) return null;
  const deadline = Date.parse(plan.roundDeadline);
  return me === plan.organizer ? deadline : deadline + GROUP_TIMEOUTS.takeoverMs;
}

// ---------- the member's own agent ----------

export type PartOfDay = "morning" | "afternoon" | "evening" | "late";
export type GroupPrefs = {
  v: 1;
  /** Most this member wants to spend per person; above it the agent vetoes. */
  budgetCap: Money | null;
  /** Hard food rules, e.g. "vegetarian", "halal", "no-alcohol", "no-seafood". */
  diet: string[];
  likes: string[];
  dislikes: string[];
  area: string;
  times: PartOfDay[];
  /** Weekdays (0 = Sunday) this member does not go out. */
  offDays: number[];
};
export const DEFAULT_GROUP_PREFS: GroupPrefs = { v: 1, budgetCap: null, diet: [], likes: [], dislikes: [], area: "", times: [], offDays: [] };

const words = (value: unknown, max = 12) => Array.isArray(value) ? [...new Set(value.map((w) => cleanText(w, 32)?.toLowerCase()).filter((w): w is string => Boolean(w)))].slice(0, max) : [];

export function validateGroupPrefs(value: unknown): GroupPrefs {
  if (!isRecord(value)) return { ...DEFAULT_GROUP_PREFS };
  const times = words(value.times).filter((t): t is PartOfDay => t === "morning" || t === "afternoon" || t === "evening" || t === "late");
  const offDays = Array.isArray(value.offDays) ? [...new Set(value.offDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))] : [];
  return { v: 1, budgetCap: value.budgetCap ? validateMoney(value.budgetCap) : null, diet: words(value.diet), likes: words(value.likes), dislikes: words(value.dislikes), area: cleanText(value.area, GROUP_LIMITS.area) ?? "", times, offDays };
}

/** Prefer the person's explicit settings; fill gaps from what their agent learned. */
export function mergePrefs(explicit: GroupPrefs, learned: Partial<GroupPrefs>): GroupPrefs {
  const union = (a: string[], b?: string[]) => [...new Set([...a, ...(b ?? [])])].slice(0, 12);
  return {
    v: 1,
    budgetCap: explicit.budgetCap ?? learned.budgetCap ?? null,
    diet: union(explicit.diet, learned.diet),
    likes: union(explicit.likes, learned.likes).filter((w) => !explicit.dislikes.includes(w)),
    dislikes: union(explicit.dislikes, learned.dislikes).filter((w) => !explicit.likes.includes(w)),
    area: explicit.area || learned.area || "",
    times: explicit.times.length ? explicit.times : learned.times ?? [],
    offDays: explicit.offDays.length ? explicit.offDays : learned.offDays ?? [],
  };
}

const CUISINES = ["italian", "japanese", "sushi", "chinese", "indian", "lebanese", "mexican", "thai", "burgers", "burger", "pizza", "seafood", "fish", "arabic", "levantine", "korean", "french", "turkish", "greek", "steak", "steakhouse", "bbq", "grill", "shawarma", "mansaf", "falafel", "vegan", "vegetarian", "coffee", "cafe", "dessert", "brunch", "ramen", "kebab", "spicy", "fast food", "fine dining", "rooftop", "quiet", "outdoor", "live music", "shisha", "hookah"];
const DIETS: Array<[RegExp, string]> = [
  [/\bvegan\b/, "vegan"], [/\bvegetarian\b|\bdon'?t eat meat\b|\bno meat\b/, "vegetarian"], [/\bpescatarian\b/, "pescatarian"], [/\bhalal\b/, "halal"], [/\bkosher\b/, "kosher"],
  [/\bgluten[- ]?free\b|\bceliac\b|\bcoeliac\b/, "gluten-free"], [/\bdon'?t drink\b|\bno alcohol\b|\bnon[- ]?drinker\b|\bsober\b/, "no-alcohol"],
];
const NEGATIVE = /\b(hate|hates|dislike|dislikes|don'?t like|doesn'?t like|not a fan|can'?t stand|avoid|avoids|never eat|allergic|allergy)\b/;
const POSITIVE = /\b(love|loves|like|likes|favou?rite|enjoy|enjoys|prefer|prefers|into|fan of)\b/;

/**
 * What the agent can learn for group plans from the owner's own notes and interview facts (on this
 * phone). Only the resulting scores ever leave the phone.
 */
export function prefsFromFacts(facts: readonly { label?: string; value: string }[]): Partial<GroupPrefs> {
  const out: Partial<GroupPrefs> & { diet: string[]; likes: string[]; dislikes: string[] } = { diet: [], likes: [], dislikes: [] };
  for (const fact of facts.slice(0, 200)) {
    const label = (fact.label ?? "").toLowerCase();
    const text = (label + ": " + fact.value).toLowerCase();
    for (const [pattern, tag] of DIETS) if (pattern.test(text) && !out.diet.includes(tag)) out.diet.push(tag);
    const allergy = /allergic to ([a-z ]{3,24})/.exec(text);
    if (allergy) {
      const item = allergy[1].trim().split(/\s+/).slice(0, 2).join(" ").replace(/s$/, "");
      if (item && !out.diet.includes("no-" + item)) out.diet.push("no-" + item);
    }
    const mentioned = CUISINES.filter((c) => new RegExp("\\b" + c + "\\b").test(text));
    if (mentioned.length && /food|cuisine|eat|restaurant|dinner|lunch|place|cafe|coffee|music|like|love|hate|prefer/.test(text)) {
      const list = NEGATIVE.test(text) ? out.dislikes : POSITIVE.test(text) || /favou?rite/.test(label) ? out.likes : null;
      if (list) for (const c of mentioned) if (!list.includes(c)) list.push(c);
    }
    if (/budget|spend/.test(label) && /(dinner|outing|going out|night out|per person|meal|group)/.test(text)) {
      const m = /(\d+(?:[.,]\d+)?)\s*(jod|usd|eur|gbp|aed|sar|\$|€|£)/i.exec(fact.value) ?? /(\$|€|£)\s*(\d+(?:[.,]\d+)?)/.exec(fact.value);
      if (m) {
        const symbol: Record<string, string> = { "$": "USD", "€": "EUR", "£": "GBP" };
        const [amount, cur] = /\d/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]];
        const money = validateMoney({ amount: Number(amount.replace(",", ".")), currency: symbol[cur] ?? cur.toUpperCase() });
        if (money) out.budgetCap = money;
      }
    }
    if (!out.area && /(^|\b)(location|city|area|neighbou?rhood|lives in|live in|based in|home)\b/.test(label + " " + text)) {
      const m = /(?:live|lives|living|based)\s+in\s+([^.,;]{2,60})/i.exec(fact.value);
      const value = m ? m[1] : /(location|city|area|neighbou?rhood)/.test(label) ? fact.value : "";
      const clean = cleanText(value, GROUP_LIMITS.area);
      if (clean) out.area = clean;
    }
    if (/morning person|early bird/.test(text)) out.times = ["morning", "afternoon"];
    if (/night owl|late nights?/.test(text)) out.times = ["evening", "late"];
  }
  return out;
}

const DIET_CONFLICTS: Record<string, string[]> = {
  vegetarian: ["steakhouse", "steak", "bbq", "butcher"], vegan: ["steakhouse", "steak", "bbq", "butcher", "seafood"], pescatarian: ["steakhouse", "steak", "bbq"],
  halal: ["pork", "bar", "pub", "wine bar"], kosher: ["pork", "seafood"], "no-alcohol": ["bar", "pub", "wine bar", "brewery"], "gluten-free": ["bakery", "pizza only"],
};

export type BusyRange = { start: string; end: string };
export type BallotInput = {
  plan: Pick<GroupPlan, "spec" | "venues" | "round" | "declines">;
  me: string;
  prefs: GroupPrefs;
  /** Busy times from the owner's calendar, or null when no calendar is connected. */
  busy: BusyRange[] | null;
  /** Owner's UTC offset in minutes, for "evening" and weekdays. */
  offsetMinutes: number;
};

function partOfDay(hour: number): PartOfDay {
  if (hour < 12 && hour >= 5) return "morning";
  if (hour < 17 && hour >= 5) return "afternoon";
  if (hour < 22 && hour >= 5) return "evening";
  return "late";
}

export function scoreSlot(slot: SlotOption, input: Pick<BallotInput, "prefs" | "busy" | "offsetMinutes">): OptionScore {
  const start = Date.parse(slot.start);
  const end = Date.parse(slot.end);
  if (input.busy?.some((b) => Date.parse(b.start) < end && Date.parse(b.end) > start)) return { s: 0, veto: true, why: "busy" };
  const local = new Date(start + input.offsetMinutes * 60_000);
  if (input.prefs.offDays.includes(local.getUTCDay())) return { s: 0.25, why: "off-day" };
  const part = partOfDay(local.getUTCHours());
  if (!input.prefs.times.length) return { s: input.busy ? 0.8 : 0.7, why: "ok" };
  if (input.prefs.times.includes(part)) return { s: 1, why: "pref-time" };
  const order: PartOfDay[] = ["morning", "afternoon", "evening", "late"];
  const distance = Math.min(...input.prefs.times.map((t) => Math.abs(order.indexOf(t) - order.indexOf(part))));
  return { s: distance <= 1 ? 0.55 : 0.3, why: order.indexOf(part) < order.indexOf(input.prefs.times[0]) ? "early" : "late" };
}

export function scoreVenue(venue: VenueOption, input: Pick<BallotInput, "prefs">): OptionScore {
  const prefs = input.prefs;
  const hay = [venue.name, ...(venue.tags ?? [])].join(" ").toLowerCase();
  const has = (word: string) => new RegExp("\\b" + word.replace(/[.*+?^$()|[\]\\]/g, "\\$&") + "\\b").test(hay);
  if (prefs.budgetCap && venue.perPerson && venue.perPerson.currency === prefs.budgetCap.currency && venue.perPerson.amount > prefs.budgetCap.amount) return { s: 0, veto: true, why: "over-budget" };
  for (const rule of prefs.diet) {
    if (rule.startsWith("no-") && has(rule.slice(3))) return { s: 0, veto: true, why: "diet" };
    if ((DIET_CONFLICTS[rule] ?? []).some(has) && !has(rule) && !has(rule + "-friendly")) return { s: 0, veto: true, why: "diet" };
  }
  let s = 0.6;
  let why: WhyCode = "ok";
  if (prefs.diet.some((rule) => has(rule) || has(rule + "-friendly") || has(rule + " options"))) { s += 0.1; }
  if (prefs.likes.some(has)) { s += 0.25; why = "like"; }
  if (prefs.dislikes.some(has)) { s -= 0.4; why = "dislike"; }
  if (prefs.area && venue.area && (venue.area.toLowerCase().includes(prefs.area.toLowerCase()) || prefs.area.toLowerCase().includes(venue.area.toLowerCase()))) { s += 0.1; if (why === "ok") why = "near"; }
  if (prefs.budgetCap && venue.perPerson && venue.perPerson.currency === prefs.budgetCap.currency && prefs.budgetCap.amount > 0) s += 0.1 * (1 - venue.perPerson.amount / prefs.budgetCap.amount);
  return { s: round2(clamp01(s)), why };
}

/** This member's agent scores every option on the owner's phone. Only the scores are sent. */
export function buildBallot(input: BallotInput): Ballot {
  const slots: Record<string, OptionScore> = {};
  for (const slot of input.plan.spec.slots) slots[slot.id] = scoreSlot(slot, input);
  const venues: Record<string, OptionScore> = {};
  for (const venue of input.plan.venues) venues[venue.id] = scoreVenue(venue, input);
  return { round: input.plan.round, slots, venues };
}

// ---------- building a plan ----------

/**
 * Candidate time slots: each day in the range, starts every step minutes inside the window,
 * spread evenly when there are more than the limit. Local times use the organiser's offset.
 */
export function buildSlots(input: { dates: string[]; from: string; to: string; durationMinutes: number; stepMinutes?: number; offsetMinutes: number; now?: number; random?: () => number }): SlotOption[] {
  const hhmm = (value: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  };
  const from = hhmm(input.from);
  let to = hhmm(input.to);
  const duration = Math.max(15, Math.min(GROUP_LIMITS.maxSlotHours * 60, Math.round(input.durationMinutes)));
  if (!Number.isFinite(from) || !Number.isFinite(to)) return [];
  if (to <= from) to += 24 * 60;
  const step = Math.max(15, input.stepMinutes ?? 60);
  const all: SlotOption[] = [];
  for (const date of [...new Set(input.dates)].sort()) {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!d) continue;
    const midnightUtc = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3])) - input.offsetMinutes * 60_000;
    const starts: number[] = [];
    for (let start = from; start + duration <= to; start += step) starts.push(start);
    if (!starts.length) starts.push(from);
    for (const start of starts) {
      const startMs = midnightUtc + start * 60_000;
      if (input.now !== undefined && startMs < input.now) continue;
      all.push({ id: randomId("s_", input.random), start: new Date(startMs).toISOString(), end: new Date(startMs + duration * 60_000).toISOString() });
    }
  }
  if (all.length <= GROUP_LIMITS.slots) return all;
  const out: SlotOption[] = [];
  for (let i = 0; i < GROUP_LIMITS.slots; i++) out.push(all[Math.round(i * (all.length - 1) / (GROUP_LIMITS.slots - 1))]);
  return out;
}

// ---------- live view ----------

export type MemberState = "organiser-waiting" | "scoring" | "scored" | "pending" | "approved" | "declined" | "to-vote";
export type GroupLive = {
  phase: "collecting" | "replanning" | "voting" | "agreed" | "failed" | "cancelled" | "expired";
  headline: string;
  detail: string;
  members: Array<{ userId: string; name: string; state: MemberState; note?: string }>;
  msLeft: number | null;
  approved: number;
  total: number;
};

export function groupLive(plan: GroupPlan, now: number, offsetMinutes?: number): GroupLive {
  const total = plan.spec.members.length;
  const proposal = currentProposal(plan);
  const approved = Object.values(plan.votes).filter((v) => v.approve).length;
  const deadline = Date.parse(plan.roundDeadline);
  const slot = proposal ? plan.spec.slots.find((s) => s.id === proposal.slotId) : null;
  const expired = plan.status === "proposed" && slot && now > Date.parse(slot.start);
  const members = plan.spec.members.map((m) => {
    const vote = plan.votes[m.userId];
    if (plan.status === "proposed" || plan.status === "agreed" || plan.status === "failed") {
      if (vote) return { userId: m.userId, name: m.name, state: (vote.approve ? "approved" : "declined") as MemberState, ...(vote.reason ? { note: vote.reason } : {}) };
      const lastDecline = plan.declines.filter((d) => d.userId === m.userId).pop();
      if (plan.status === "failed" && lastDecline) return { userId: m.userId, name: m.name, state: "declined" as MemberState, ...(lastDecline.reason ? { note: lastDecline.reason } : {}) };
      return { userId: m.userId, name: m.name, state: "to-vote" as MemberState };
    }
    const ballot = plan.ballots[m.userId];
    if (ballot) {
      const cant = Object.values(ballot.slots).filter((s) => s.veto).length;
      return { userId: m.userId, name: m.name, state: "scored" as MemberState, ...(cant ? { note: cant + " time" + (cant === 1 ? "" : "s") + " don't work" } : {}) };
    }
    return { userId: m.userId, name: m.name, state: (now >= deadline ? "pending" : "scoring") as MemberState };
  });
  const scored = Object.keys(plan.ballots).length;
  const base = { members, approved, total };
  if (plan.status === "cancelled") return { ...base, phase: "cancelled", headline: "Cancelled", detail: "The organiser called this plan off.", msLeft: null };
  if (plan.status === "agreed") return { ...base, phase: "agreed", headline: "Everyone's in", detail: proposal ? describeProposal(plan, proposal, offsetMinutes) : "", msLeft: null };
  if (plan.status === "failed") return { ...base, phase: "failed", headline: "No plan this time", detail: "The re-plan was declined too. Start a new plan with other times or places.", msLeft: null };
  if (expired) return { ...base, phase: "expired", headline: approved + " of " + total + " going", detail: "The time has passed. Only people who approved were in.", msLeft: null };
  if (plan.status === "proposed") return { ...base, phase: "voting", headline: approved + " of " + total + " approved", detail: (proposal ? describeProposal(plan, proposal, offsetMinutes) : "") + ". Nobody is in until they tap Approve.", msLeft: null };
  const replanning = plan.round > 1;
  const left = Math.max(0, deadline - now);
  return {
    ...base,
    phase: replanning ? "replanning" : "collecting",
    headline: replanning ? "Re-planning after a decline" : "Agents are comparing options",
    detail: scored + " of " + total + " agents answered" + (left > 0 ? "" : "; silent members count as pending"),
    msLeft: left,
  };
}
