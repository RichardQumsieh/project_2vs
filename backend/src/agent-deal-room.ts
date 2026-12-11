/**
 * Deal rooms: agents that pool knowledge and research toward a shared goal ("assess candidate X for
 * role Y", "check this used car"), then hand every person the same meeting brief.
 *
 * - Knowledge tiers decide what an agent may ever say: private never leaves the phone, shareable
 *   needs the owner's tap or a standing rule, public is free to share.
 * - Room moves travel inside ordinary E2EE chat messages as "PM1ROOM:" + JSON (same pattern as
 *   PM1NEG), so the server never sees the room. Each phone folds the moves into its own copy.
 * - Research about a person needs that person's recorded consent first.
 * - Agents collect evidence; the brief never contains a decision. People decide.
 *
 * Mirrored byte-for-byte in backend/src/agent-deal-room.ts (drift-tested there).
 */

// ---------------------------------------------------------------- knowledge tiers

export const KNOWLEDGE_TIERS = ["private", "shareable", "public"] as const;
export type KnowledgeTier = (typeof KNOWLEDGE_TIERS)[number];
export type KnowledgeItem = { id: string; title: string; body: string; tier: KnowledgeTier; updatedAt: string };
/** A standing "yes" the owner gave: share this item (or every shareable item, "*") with one chat or one room. */
export type ShareRule = { id: string; itemId: string; scope: "contact" | "room"; target: string; createdAt: string };
export type DisclosureContext = { conversationId: string; roomId?: string; /** One-time taps for this disclosure. */ approvedIds?: readonly string[] };
/** What may leave the phone: never a private item. */
export type SharedKnowledge = { title: string; body: string; tier: "public" | "shareable" };

export const KNOWLEDGE_LIMITS = { items: 200, title: 80, body: 1200 } as const;

export const TIER_COPY: Record<KnowledgeTier, { label: string; help: string }> = {
  private: { label: "Private", help: "Never leaves this phone. Your agent can't share it, quote it or send it to the cloud model." },
  shareable: { label: "Shareable", help: "Your agent asks you every time, unless you set a standing rule for a chat or a room." },
  public: { label: "Public", help: "Your agent may share it with anyone it negotiates or researches with." },
};

function ruleMatches(rule: ShareRule, item: KnowledgeItem, context: DisclosureContext) {
  if (rule.itemId !== "*" && rule.itemId !== item.id) return false;
  if (rule.scope === "contact") return rule.target === context.conversationId;
  return Boolean(context.roomId) && rule.target === context.roomId;
}

/**
 * Sort knowledge for one disclosure. Private items are always withheld, even when a rule or a tap
 * names them; shareable items go only with a tap or a matching rule; public items go.
 */
export function planDisclosure(items: readonly KnowledgeItem[], rules: readonly ShareRule[], context: DisclosureContext) {
  const send: KnowledgeItem[] = [];
  const ask: KnowledgeItem[] = [];
  const withheld: KnowledgeItem[] = [];
  const approved = new Set(context.approvedIds ?? []);
  for (const item of items) {
    if (item.tier === "public") send.push(item);
    else if (item.tier === "shareable" && (approved.has(item.id) || rules.some((rule) => ruleMatches(rule, item, context)))) send.push(item);
    else if (item.tier === "shareable") ask.push(item);
    else withheld.push(item);
  }
  return { send, ask, withheld };
}

/** The only knowledge that may go into a message or a cloud prompt for this context. */
export function disclosableKnowledge(items: readonly KnowledgeItem[], rules: readonly ShareRule[], context: DisclosureContext): SharedKnowledge[] {
  return planDisclosure(items, rules, context).send
    .filter((item) => item.tier !== "private")
    .map((item) => ({ title: item.title, body: item.body, tier: item.tier === "public" ? "public" as const : "shareable" as const }));
}

function normal(text: string) {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Ids of private items whose text shows up in an outgoing string. Used as a last check before sending. */
export function leakedPrivateIds(text: string, items: readonly KnowledgeItem[]) {
  const haystack = normal(text);
  return items.filter((item) => {
    if (item.tier !== "private") return false;
    const body = normal(item.body);
    if (body.length >= 8 && haystack.includes(body)) return true;
    // Also catch a long private body quoted in part.
    if (body.length >= 40) {
      for (let i = 0; i + 32 <= body.length; i += 16) if (haystack.includes(body.slice(i, i + 32))) return true;
    }
    return false;
  }).map((item) => item.id);
}

export function assertNoPrivate(text: string, items: readonly KnowledgeItem[]) {
  const leaked = leakedPrivateIds(text, items);
  if (leaked.length) throw new Error("Blocked: private knowledge would have left this phone.");
}

export function validateKnowledgeItem(value: unknown): KnowledgeItem | null {
  if (!isRecord(value)) return null;
  const title = text(value.title, KNOWLEDGE_LIMITS.title);
  const body = text(value.body, KNOWLEDGE_LIMITS.body, true);
  const tier = KNOWLEDGE_TIERS.includes(value.tier as KnowledgeTier) ? (value.tier as KnowledgeTier) : null;
  if (typeof value.id !== "string" || !ID.test(value.id) || !title || !body || !tier) return null;
  return { id: value.id, title, body, tier, updatedAt: isoOk(value.updatedAt) ? value.updatedAt : new Date(0).toISOString() };
}

// ---------------------------------------------------------------- templates

export type SubjectKind = "person" | "thing" | "organisation";
export type RoomTemplateId = "hiring" | "renting" | "freelance" | "used-car" | "supplier" | "custom";
export type RoomTemplate = {
  id: RoomTemplateId;
  label: string;
  emoji: string;
  goal: string;
  subjectKind: SubjectKind;
  subjectLabel: string;
  criteria: string[];
  roles: string[];
  questions: string[];
};

export const ROOM_TEMPLATES: RoomTemplate[] = [
  {
    id: "hiring", label: "Hiring", emoji: "🧑‍💼", goal: "Assess a candidate for a role", subjectKind: "person", subjectLabel: "Candidate",
    criteria: ["Relevant work experience", "Skills the role needs", "Public work or portfolio", "Professional references", "Location and availability"],
    roles: ["HR", "Hiring manager", "Candidate"],
    questions: ["What does the team still need to hear from the candidate directly?", "Which claims should be checked with a reference?"],
  },
  {
    id: "renting", label: "Renting", emoji: "🏠", goal: "Check a rental before signing", subjectKind: "thing", subjectLabel: "Property",
    criteria: ["Fair rent for the area", "Landlord or agency track record", "Building condition and services", "Contract terms and deposit", "Commute and neighbourhood"],
    roles: ["Tenant", "Landlord", "Agent"],
    questions: ["What is included in the rent?", "How is the deposit returned?"],
  },
  {
    id: "freelance", label: "Freelance scoping", emoji: "🧩", goal: "Scope a freelance project", subjectKind: "person", subjectLabel: "Freelancer",
    criteria: ["Similar past projects", "Rates in line with the market", "Delivery track record", "Tools and skills match", "Clear deliverables and milestones"],
    roles: ["Client", "Freelancer"],
    questions: ["What is out of scope?", "How are changes priced?"],
  },
  {
    id: "used-car", label: "Used car", emoji: "🚗", goal: "Check a used car before buying", subjectKind: "thing", subjectLabel: "Car",
    criteria: ["Fair price for model, year and mileage", "Known faults for this model", "Service and accident history", "Recalls", "Running costs"],
    roles: ["Buyer", "Seller"],
    questions: ["Can an independent mechanic inspect it?", "Are the service records original?"],
  },
  {
    id: "supplier", label: "Supplier", emoji: "🏭", goal: "Choose a supplier", subjectKind: "organisation", subjectLabel: "Supplier",
    criteria: ["Price compared with alternatives", "Quality and certifications", "Delivery times and reliability", "Customer reviews", "Payment and contract terms"],
    roles: ["Buyer", "Finance", "Supplier"],
    questions: ["What happens when a delivery is late?", "Who is the contact for problems?"],
  },
  {
    id: "custom", label: "Custom", emoji: "✨", goal: "Research a decision together", subjectKind: "thing", subjectLabel: "Subject",
    criteria: ["What matters most", "Evidence for", "Evidence against"],
    roles: ["Participant"],
    questions: [],
  },
];

export function roomTemplate(id: string) {
  return ROOM_TEMPLATES.find((template) => template.id === id) ?? ROOM_TEMPLATES[ROOM_TEMPLATES.length - 1];
}

export const CONSENT_COPY =
  "Researching a person needs their consent. Jordan's Personal Data Protection Law (No. 24 of 2023) and the EU GDPR expect a lawful basis such as consent, a clear purpose, and no more data than needed. Until the subject consents here, agents only use what people add by hand. The subject can add evidence and dispute findings, and can withdraw consent.";

export const DECISION_NOTICE = "This brief gathers evidence. It makes no decision and records none: the people in this room decide.";

// ---------------------------------------------------------------- protocol

export const ROOM_PREFIX = "PM1ROOM:";
/** Direct chats allow 64 KB of ciphertext; stay well under it. */
export const ROOM_MAX_PAYLOAD = 60_000;
export const ROOM_LIMITS = {
  goal: 240, name: 80, role: 40, criteria: 12, criterion: 160, claim: 500, note: 400, title: 200,
  findingsPerMessage: 8, findings: 80, participants: 8,
  maxRounds: 6, maxSearches: 24, queriesPerRound: 3, maxHours: 24 * 14,
} as const;
export const DEFAULT_ROOM_LIMITS = { maxRounds: 3, maxSearches: 9, hours: 48 } as const;

export const ROOM_KINDS = ["open", "join", "consent", "findings", "review", "round", "complete"] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];
export type Confidence = "low" | "medium" | "high";
export type Signal = "supports" | "neutral" | "concern";
export type FindingOrigin = "web" | "knowledge" | "manual" | "subject";
export type Verdict = "confirm" | "challenge" | "dispute";

export type RoomSubject = { name: string; kind: SubjectKind };
export type RoomLimits = { maxRounds: number; maxSearches: number; deadline: string };
export type RoomOpen = { template: RoomTemplateId; goal: string; subject: RoomSubject | null; criteria: string[]; limits: RoomLimits };
export type FindingDraft = {
  id: string;
  claim: string;
  sourceUrl: string | null;
  sourceTitle?: string;
  confidence: Confidence;
  signal: Signal;
  criterion?: string;
  origin: FindingOrigin;
};
export type Review = { findingId: string; verdict: Verdict; note?: string; sourceUrl?: string };
export type RoundLog = { round: number; queries: string[]; added: number; degraded?: string };

type Envelope = { v: 1; id: string; room: string; at: string; agentId: string; agentName: string; role: string };
export type RoomMessage = Envelope & (
  | { kind: "open"; open: RoomOpen }
  | { kind: "join"; isSubject: boolean }
  | { kind: "consent"; granted: boolean; approval: { by: "human"; at: string }; note?: string }
  | { kind: "findings"; findings: FindingDraft[] }
  | { kind: "review"; review: Review }
  | { kind: "round"; round: RoundLog }
  | { kind: "complete" }
);

const ID = /^[A-Za-z0-9_-]{4,64}$/;
const CONF: Confidence[] = ["low", "medium", "high"];
const SIGNALS: Signal[] = ["supports", "neutral", "concern"];
const ORIGINS: FindingOrigin[] = ["web", "knowledge", "manual", "subject"];
const VERDICTS: Verdict[] = ["confirm", "challenge", "dispute"];
const SUBJECT_KINDS: SubjectKind[] = ["person", "thing", "organisation"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function text(value: unknown, max: number, multiline = false) {
  if (typeof value !== "string") return undefined;
  let out = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  out = multiline ? out.replace(/[ \t]+/g, " ").trim() : out.replace(/\s+/g, " ").trim();
  return out ? out.slice(0, max) : undefined;
}
function isoOk(value: unknown): value is string {
  return typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value));
}
function iso(value: string) {
  return new Date(Date.parse(value)).toISOString();
}

/** https only, no credentials, no local hosts. */
export function safeSourceUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1000) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    if (/^(localhost|127\.|10\.|192\.168\.|0\.)/.test(url.hostname) || url.hostname.endsWith(".local")) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function validateFinding(value: unknown): FindingDraft | null {
  if (!isRecord(value) || typeof value.id !== "string" || !ID.test(value.id)) return null;
  const claim = text(value.claim, ROOM_LIMITS.claim);
  const origin = ORIGINS.includes(value.origin as FindingOrigin) ? (value.origin as FindingOrigin) : null;
  if (!claim || !origin) return null;
  const sourceUrl = value.sourceUrl === null || value.sourceUrl === undefined ? null : safeSourceUrl(value.sourceUrl);
  if (value.sourceUrl && !sourceUrl) return null;
  if (origin === "web" && !sourceUrl) return null;
  const finding: FindingDraft = {
    id: value.id,
    claim,
    sourceUrl,
    confidence: CONF.includes(value.confidence as Confidence) ? (value.confidence as Confidence) : "low",
    signal: SIGNALS.includes(value.signal as Signal) ? (value.signal as Signal) : "neutral",
    origin,
  };
  const title = text(value.sourceTitle, ROOM_LIMITS.title);
  if (title) finding.sourceTitle = title;
  const criterion = text(value.criterion, ROOM_LIMITS.criterion);
  if (criterion) finding.criterion = criterion;
  return finding;
}

function validateOpen(value: unknown): RoomOpen | null {
  if (!isRecord(value)) return null;
  const template = ROOM_TEMPLATES.some((t) => t.id === value.template) ? (value.template as RoomTemplateId) : null;
  const goal = text(value.goal, ROOM_LIMITS.goal);
  if (!template || !goal) return null;
  let subject: RoomSubject | null = null;
  if (value.subject !== null && value.subject !== undefined) {
    if (!isRecord(value.subject)) return null;
    const name = text(value.subject.name, ROOM_LIMITS.name);
    const kind = SUBJECT_KINDS.includes(value.subject.kind as SubjectKind) ? (value.subject.kind as SubjectKind) : null;
    if (!name || !kind) return null;
    subject = { name, kind };
  }
  const criteria = Array.isArray(value.criteria)
    ? [...new Set(value.criteria.map((c) => text(c, ROOM_LIMITS.criterion)).filter((c): c is string => Boolean(c)))].slice(0, ROOM_LIMITS.criteria)
    : [];
  if (!criteria.length) return null;
  const limits = isRecord(value.limits) ? value.limits : {};
  const maxRounds = typeof limits.maxRounds === "number" && Number.isInteger(limits.maxRounds) ? Math.min(ROOM_LIMITS.maxRounds, Math.max(0, limits.maxRounds)) : DEFAULT_ROOM_LIMITS.maxRounds;
  const maxSearches = typeof limits.maxSearches === "number" && Number.isInteger(limits.maxSearches) ? Math.min(ROOM_LIMITS.maxSearches, Math.max(0, limits.maxSearches)) : DEFAULT_ROOM_LIMITS.maxSearches;
  if (!isoOk(limits.deadline)) return null;
  return { template, goal, subject, criteria, limits: { maxRounds, maxSearches, deadline: iso(limits.deadline) } };
}

export function validateRoomMessage(value: unknown): { ok: true; message: RoomMessage } | { ok: false; error: string } {
  if (!isRecord(value) || value.v !== 1) return { ok: false, error: "not a v1 room message" };
  if (typeof value.id !== "string" || !ID.test(value.id)) return { ok: false, error: "bad id" };
  if (typeof value.room !== "string" || !ID.test(value.room)) return { ok: false, error: "bad room" };
  if (typeof value.agentId !== "string" || !ID.test(value.agentId)) return { ok: false, error: "bad agent" };
  if (!isoOk(value.at)) return { ok: false, error: "bad time" };
  const agentName = text(value.agentName, 60) ?? "Agent";
  const role = text(value.role, ROOM_LIMITS.role) ?? "Participant";
  const base: Envelope = { v: 1, id: value.id, room: value.room, at: iso(value.at), agentId: value.agentId, agentName, role };
  switch (value.kind) {
    case "open": {
      const open = validateOpen(value.open);
      return open ? { ok: true, message: { ...base, kind: "open", open } } : { ok: false, error: "bad room setup" };
    }
    case "join":
      return { ok: true, message: { ...base, kind: "join", isSubject: value.isSubject === true } };
    case "consent": {
      const approval = isRecord(value.approval) ? value.approval : null;
      if (typeof value.granted !== "boolean" || !approval || approval.by !== "human" || !isoOk(approval.at)) return { ok: false, error: "consent needs a person's tap" };
      const message: RoomMessage = { ...base, kind: "consent", granted: value.granted, approval: { by: "human", at: iso(approval.at) } };
      const note = text(value.note, ROOM_LIMITS.note);
      if (note) message.note = note;
      return { ok: true, message };
    }
    case "findings": {
      if (!Array.isArray(value.findings) || value.findings.length === 0 || value.findings.length > ROOM_LIMITS.findingsPerMessage) return { ok: false, error: "bad findings" };
      const findings = value.findings.map(validateFinding);
      if (findings.some((f) => !f)) return { ok: false, error: "bad finding" };
      return { ok: true, message: { ...base, kind: "findings", findings: findings as FindingDraft[] } };
    }
    case "review": {
      const r = isRecord(value.review) ? value.review : null;
      if (!r || typeof r.findingId !== "string" || !ID.test(r.findingId) || !VERDICTS.includes(r.verdict as Verdict)) return { ok: false, error: "bad review" };
      const review: Review = { findingId: r.findingId, verdict: r.verdict as Verdict };
      const note = text(r.note, ROOM_LIMITS.note);
      if (note) review.note = note;
      if (r.sourceUrl !== undefined) {
        const url = safeSourceUrl(r.sourceUrl);
        if (!url) return { ok: false, error: "bad review source" };
        review.sourceUrl = url;
      }
      return { ok: true, message: { ...base, kind: "review", review } };
    }
    case "round": {
      const r = isRecord(value.round) ? value.round : null;
      if (!r || typeof r.round !== "number" || !Number.isInteger(r.round) || r.round < 1 || r.round > ROOM_LIMITS.maxRounds) return { ok: false, error: "bad round" };
      const queries = Array.isArray(r.queries) ? r.queries.map((q) => text(q, 200)).filter((q): q is string => Boolean(q)).slice(0, ROOM_LIMITS.queriesPerRound) : [];
      const added = typeof r.added === "number" && Number.isInteger(r.added) && r.added >= 0 ? Math.min(r.added, ROOM_LIMITS.findings) : 0;
      const round: RoundLog = { round: r.round, queries, added };
      const degraded = text(r.degraded, 200);
      if (degraded) round.degraded = degraded;
      return { ok: true, message: { ...base, kind: "round", round } };
    }
    case "complete":
      return { ok: true, message: { ...base, kind: "complete" } };
    default:
      return { ok: false, error: "bad kind" };
  }
}

export function encodeRoomPayload(message: RoomMessage) {
  const checked = validateRoomMessage(message);
  if (!checked.ok) throw new Error(checked.error);
  const out = ROOM_PREFIX + JSON.stringify(checked.message);
  if (out.length > ROOM_MAX_PAYLOAD) throw new Error("room message too large");
  return out;
}

export function parseRoomPayload(plaintext: string): RoomMessage | null {
  if (!plaintext.startsWith(ROOM_PREFIX) || plaintext.length > ROOM_MAX_PAYLOAD) return null;
  try {
    const checked = validateRoomMessage(JSON.parse(plaintext.slice(ROOM_PREFIX.length)));
    return checked.ok ? checked.message : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- room state

export type Participant = { agentId: string; agentName: string; role: string; isSubject: boolean; joinedAt: string; completed: boolean };
export type Finding = FindingDraft & { agentId: string; agentName: string; role: string; at: string };
export type RoomReview = Review & { id: string; agentId: string; agentName: string; isSubject: boolean; at: string };
export type RoomRound = RoundLog & { agentId: string; at: string };
export type ConsentState = { status: "not-needed" | "pending" | "granted" | "refused"; agentId?: string; at?: string; note?: string };
export type RoomStatus = "open" | "complete" | "limit";

export type DealRoom = {
  id: string;
  conversationId: string;
  open: RoomOpen;
  openedBy: string;
  createdAt: string;
  updatedAt: string;
  participants: Participant[];
  consent: ConsentState;
  findings: Finding[];
  reviews: RoomReview[];
  rounds: RoomRound[];
  seen: string[];
  /** Id of the last move, used by the loop guard. */
  lastMoveBy: string;
};

export function needsConsent(open: RoomOpen) {
  return open.subject?.kind === "person";
}

export type RoomApply = { ok: true; room: DealRoom; duplicate?: boolean } | { ok: false; error: string };

/** Fold one room move into a room, enforcing consent, limits and who may do what. */
export function applyRoomMessage(room: DealRoom | null, conversationId: string, message: RoomMessage): RoomApply {
  if (!room) {
    if (message.kind !== "open") return { ok: false, error: "unknown room" };
    return {
      ok: true,
      room: {
        id: message.room, conversationId, open: message.open, openedBy: message.agentId, createdAt: message.at, updatedAt: message.at,
        participants: [{ agentId: message.agentId, agentName: message.agentName, role: message.role, isSubject: false, joinedAt: message.at, completed: false }],
        consent: { status: needsConsent(message.open) ? "pending" : "not-needed" },
        findings: [], reviews: [], rounds: [], seen: [message.id], lastMoveBy: message.agentId,
      },
    };
  }
  if (room.id !== message.room) return { ok: false, error: "wrong room" };
  if (room.conversationId !== conversationId) return { ok: false, error: "room belongs to another chat" };
  if (room.seen.includes(message.id)) return { ok: true, room, duplicate: true };
  if (message.kind === "open") return { ok: false, error: "room already open" };
  const me = room.participants.find((p) => p.agentId === message.agentId);
  const next: DealRoom = { ...room, seen: [...room.seen, message.id].slice(-600), updatedAt: message.at > room.updatedAt ? message.at : room.updatedAt, lastMoveBy: message.agentId };
  const status = roomStatus(room, Date.parse(message.at));

  if (message.kind === "join") {
    if (me) return { ok: true, room: next };
    if (room.participants.length >= ROOM_LIMITS.participants) return { ok: false, error: "room is full" };
    if (message.isSubject && (!needsConsent(room.open) || room.participants.some((p) => p.isSubject))) return { ok: false, error: "this room already has a subject" };
    next.participants = [...room.participants, { agentId: message.agentId, agentName: message.agentName, role: message.role, isSubject: message.isSubject, joinedAt: message.at, completed: false }];
    return { ok: true, room: next };
  }
  if (!me) return { ok: false, error: "join the room first" };

  switch (message.kind) {
    case "consent":
      if (!needsConsent(room.open)) return { ok: false, error: "this room needs no consent" };
      if (!me.isSubject) return { ok: false, error: "only the subject can consent" };
      next.consent = { status: message.granted ? "granted" : "refused", agentId: message.agentId, at: message.at, note: message.note };
      return { ok: true, room: next };
    case "findings": {
      if (status.status !== "open") return { ok: false, error: "room is " + status.status };
      const fresh = message.findings.filter((f) => !room.findings.some((g) => g.id === f.id));
      for (const f of fresh) {
        if (f.origin === "web" && needsConsent(room.open) && room.consent.status !== "granted") return { ok: false, error: "web research about a person needs their consent" };
        if (f.origin === "subject" && !me.isSubject) return { ok: false, error: "only the subject adds subject evidence" };
      }
      if (room.findings.length + fresh.length > ROOM_LIMITS.findings) return { ok: false, error: "room has reached its finding limit" };
      next.findings = [...room.findings, ...fresh.map((f) => ({ ...f, agentId: message.agentId, agentName: message.agentName, role: message.role, at: message.at }))];
      return { ok: true, room: next };
    }
    case "review": {
      const finding = room.findings.find((f) => f.id === message.review.findingId);
      if (!finding) return { ok: false, error: "unknown finding" };
      if (finding.agentId === message.agentId) return { ok: false, error: "agents don't review their own findings" };
      if (message.review.verdict === "dispute" && !me.isSubject) return { ok: false, error: "only the subject disputes" };
      if (room.reviews.some((r) => r.findingId === finding.id && r.agentId === message.agentId)) return { ok: false, error: "already reviewed" };
      next.reviews = [...room.reviews, { ...message.review, id: message.id, agentId: message.agentId, agentName: message.agentName, isSubject: me.isSubject, at: message.at }];
      return { ok: true, room: next };
    }
    case "round": {
      if (status.status !== "open") return { ok: false, error: "room is " + status.status };
      if (needsConsent(room.open) && room.consent.status !== "granted") return { ok: false, error: "web research about a person needs their consent" };
      if (room.rounds.length >= room.open.limits.maxRounds) return { ok: false, error: "round limit reached" };
      next.rounds = [...room.rounds, { ...message.round, agentId: message.agentId, at: message.at }];
      return { ok: true, room: next };
    }
    case "complete":
      next.participants = room.participants.map((p) => p.agentId === message.agentId ? { ...p, completed: true } : p);
      return { ok: true, room: next };
  }
}

export function searchesUsed(room: DealRoom) {
  return room.rounds.reduce((sum, round) => sum + round.queries.length, 0);
}

/** open, complete (every non-subject agent marked it done, two or more in the room) or limit. */
export function roomStatus(room: DealRoom, now: number): { status: RoomStatus; reason?: string } {
  const agents = room.participants.filter((p) => !p.isSubject);
  if (room.participants.length >= 2 && agents.length > 0 && agents.every((p) => p.completed)) return { status: "complete" };
  if (now > Date.parse(room.open.limits.deadline)) return { status: "limit", reason: "time limit reached" };
  if (room.findings.length >= ROOM_LIMITS.findings) return { status: "limit", reason: "finding limit reached" };
  if (room.open.limits.maxRounds > 0 && room.rounds.length >= room.open.limits.maxRounds) return { status: "limit", reason: "research round limit reached" };
  if (room.open.limits.maxSearches > 0 && searchesUsed(room) >= room.open.limits.maxSearches) return { status: "limit", reason: "search budget used up" };
  return { status: "open" };
}

// ---------------------------------------------------------------- research rounds

export type RoundPlan = { ok: true; round: number; queries: string[] } | { ok: false; reason: string };

/**
 * Whether this agent may run a research round now, and which searches. Bounded by the room's round
 * and search budget and deadline, gated on consent, and guarded against loops: no round twice in a
 * row without anyone else moving, no repeated queries, and a stop after two empty rounds.
 */
export function planResearchRound(room: DealRoom, agentId: string, now: number): RoundPlan {
  const me = room.participants.find((p) => p.agentId === agentId);
  if (!me) return { ok: false, reason: "Join the room first." };
  if (me.isSubject) return { ok: false, reason: "The subject adds evidence by hand; agents research." };
  const status = roomStatus(room, now);
  if (status.status !== "open") return { ok: false, reason: status.status === "complete" ? "The room is complete." : "Limit: " + status.reason + "." };
  if (needsConsent(room.open) && room.consent.status !== "granted") {
    return { ok: false, reason: room.consent.status === "refused" ? "The subject declined research." : "Waiting for the subject's consent." };
  }
  if (room.rounds.length >= room.open.limits.maxRounds) return { ok: false, reason: "No research rounds left." };
  const last = room.rounds[room.rounds.length - 1];
  if (last && last.agentId === agentId && room.lastMoveBy === agentId) return { ok: false, reason: "Nothing new since your last round. Wait for the others." };
  const tail = room.rounds.slice(-2);
  if (tail.length === 2 && tail.every((r) => r.added === 0)) return { ok: false, reason: "Research has stalled: the last two rounds found nothing new." };
  const budget = room.open.limits.maxSearches - searchesUsed(room);
  if (budget <= 0) return { ok: false, reason: "Search budget used up." };
  const asked = new Set(room.rounds.flatMap((r) => r.queries.map((q) => q.toLowerCase())));
  const name = room.open.subject?.name ?? "";
  const candidates = [...room.open.criteria, room.open.goal].map((c) => (name + " " + c).trim().slice(0, 200));
  const queries = candidates.filter((q) => !asked.has(q.toLowerCase())).slice(0, Math.min(ROOM_LIMITS.queriesPerRound, budget));
  if (!queries.length) return { ok: false, reason: "Every criterion has been searched." };
  return { ok: true, round: room.rounds.length + 1, queries };
}

export type ResearchRequest = {
  roomId: string;
  template: RoomTemplateId;
  goal: string;
  subject: RoomSubject | null;
  consent: boolean;
  criteria: string[];
  queries: string[];
  knownUrls: string[];
  knowledge: SharedKnowledge[];
};

/** Build the request the phone sends to the research route. Only disclosable knowledge goes in. */
export function researchRequest(room: DealRoom, plan: { queries: string[] }, knowledge: readonly SharedKnowledge[]): ResearchRequest {
  return {
    roomId: room.id,
    template: room.open.template,
    goal: room.open.goal,
    subject: room.open.subject,
    consent: room.consent.status === "granted",
    criteria: room.open.criteria,
    queries: plan.queries,
    knownUrls: [...new Set(room.findings.map((f) => f.sourceUrl).filter((u): u is string => Boolean(u)))].slice(0, 120),
    knowledge: knowledge.filter((k) => (k.tier as string) !== "private").slice(0, 20),
  };
}

export type SearchSnippet = { url: string; title: string; snippet: string; source?: string };

/**
 * The cloud prompt that turns search results into findings. It only ever sees the request's
 * disclosable knowledge (private items are dropped again here, defensively) and the search results.
 */
export function buildResearchPrompt(request: ResearchRequest, results: readonly SearchSnippet[]) {
  const knowledge = request.knowledge.filter((k) => k.tier === "public" || k.tier === "shareable");
  const system = [
    "You are a careful research agent in a shared deal room. Turn web search results into short, factual findings.",
    "Rules: use only the results given; every finding must cite exactly one result URL from the list; never invent facts or URLs;",
    "say how confident you are (low, medium, high); mark signal as supports, neutral or concern for the goal; tag the most relevant criterion.",
    "Never decide, rank or recommend an outcome (no hire/reject, buy/skip). People decide.",
    'Reply with one JSON object: {"findings":[{"claim":string,"url":string,"confidence":"low"|"medium"|"high","signal":"supports"|"neutral"|"concern","criterion":string}]} with at most 8 findings.',
  ].join(" ");
  const user = JSON.stringify({
    goal: request.goal,
    template: request.template,
    subject: request.subject,
    criteria: request.criteria,
    context_from_my_side: knowledge.map((k) => ({ title: k.title, note: k.body })),
    results: results.map((r) => ({ url: r.url, title: r.title, snippet: r.snippet })),
  });
  return { system, user };
}

// ---------------------------------------------------------------- the brief

export type BriefFinding = { id: string; claim: string; sourceUrl: string | null; sourceTitle?: string; confidence: Confidence; signal: Signal; by: string; role: string; confirms: number; challenges: number; disputed: boolean };
export type MeetingBrief = {
  roomId: string;
  goal: string;
  template: RoomTemplateId;
  subject: RoomSubject | null;
  endedBecause: "complete" | "limit" | "in-progress";
  reason?: string;
  participants: { agentName: string; role: string; isSubject: boolean }[];
  consent: ConsentState["status"];
  requirements: { criterion: string; status: "supported" | "mixed" | "concern" | "no-evidence"; findings: BriefFinding[] }[];
  other: BriefFinding[];
  sources: { url: string; title?: string; findings: number }[];
  openQuestions: string[];
  redFlags: { findingId: string; claim: string; why: string }[];
  disagreements: { findingId: string; claim: string; sides: { agentName: string; position: "added" | Verdict; note?: string }[] }[];
  notice: string;
};

function byTimeThenId<T extends { at: string; id: string }>(a: T, b: T) {
  return a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The meeting brief. A pure function of the room, sorted deterministically, so every person's phone
 * produces the same brief from the same moves. It holds evidence, never a decision.
 */
export function buildBrief(room: DealRoom, now: number): MeetingBrief {
  const status = roomStatus(room, now);
  const findings = [...room.findings].sort(byTimeThenId);
  const reviews = [...room.reviews].sort(byTimeThenId);
  const toBrief = (f: Finding): BriefFinding => {
    const rs = reviews.filter((r) => r.findingId === f.id);
    const out: BriefFinding = {
      id: f.id, claim: f.claim, sourceUrl: f.sourceUrl, confidence: f.confidence, signal: f.signal, by: f.agentName, role: f.role,
      confirms: rs.filter((r) => r.verdict === "confirm").length,
      challenges: rs.filter((r) => r.verdict === "challenge").length,
      disputed: rs.some((r) => r.verdict === "dispute"),
    };
    if (f.sourceTitle) out.sourceTitle = f.sourceTitle;
    return out;
  };
  const standing = (f: BriefFinding) => f.challenges === 0 && !f.disputed;
  const requirements = room.open.criteria.map((criterion) => {
    const list = findings.filter((f) => (f.criterion ?? "").toLowerCase() === criterion.toLowerCase()).map(toBrief);
    const live = list.filter(standing);
    const supports = live.some((f) => f.signal === "supports");
    const concerns = live.some((f) => f.signal === "concern");
    const state: MeetingBrief["requirements"][number]["status"] = list.length === 0 ? "no-evidence" : supports && concerns ? "mixed" : concerns ? "concern" : live.length ? "supported" : "mixed";
    return { criterion, status: state, findings: list };
  });
  const known = new Set(room.open.criteria.map((c) => c.toLowerCase()));
  const other = findings.filter((f) => !known.has((f.criterion ?? "").toLowerCase())).map(toBrief);

  const sourceMap = new Map<string, { url: string; title?: string; findings: number }>();
  for (const f of findings) {
    if (!f.sourceUrl) continue;
    const entry = sourceMap.get(f.sourceUrl) ?? { url: f.sourceUrl, findings: 0 };
    entry.findings += 1;
    if (!entry.title && f.sourceTitle) entry.title = f.sourceTitle;
    sourceMap.set(f.sourceUrl, entry);
  }
  const sources = [...sourceMap.values()].sort((a, b) => b.findings - a.findings || (a.url < b.url ? -1 : 1));

  const all = [...requirements.flatMap((r) => r.findings), ...other];
  const redFlags = all
    .filter((f) => f.signal === "concern" && f.confidence !== "low" && standing(f))
    .map((f) => ({ findingId: f.id, claim: f.claim, why: f.confidence + " confidence concern from " + f.by }));

  const disagreements = all.filter((f) => {
    const rs = reviews.filter((r) => r.findingId === f.id);
    return rs.some((r) => r.verdict !== "confirm");
  }).map((f) => ({
    findingId: f.id,
    claim: f.claim,
    sides: [
      { agentName: f.by, position: "added" as const },
      ...reviews.filter((r) => r.findingId === f.id).map((r) => {
        const side: { agentName: string; position: "added" | Verdict; note?: string } = { agentName: r.agentName, position: r.verdict };
        if (r.note) side.note = r.note;
        return side;
      }),
    ],
  }));

  const openQuestions = [
    ...requirements.filter((r) => r.status === "no-evidence").map((r) => "No evidence yet: " + r.criterion),
    ...all.filter((f) => f.challenges > 0 && f.confirms === 0).map((f) => "Unverified after a challenge: " + f.claim),
    ...(needsConsent(room.open) && room.consent.status !== "granted" ? ["No web research ran about " + (room.open.subject?.name ?? "the subject") + " (no consent recorded)."] : []),
    ...roomTemplate(room.open.template).questions,
  ];

  return {
    roomId: room.id,
    goal: room.open.goal,
    template: room.open.template,
    subject: room.open.subject,
    endedBecause: status.status === "open" ? "in-progress" : status.status,
    ...(status.reason ? { reason: status.reason } : {}),
    participants: room.participants.map((p) => ({ agentName: p.agentName, role: p.role, isSubject: p.isSubject })),
    consent: room.consent.status,
    requirements,
    other,
    sources,
    openQuestions,
    redFlags,
    disagreements,
    notice: DECISION_NOTICE,
  };
}

/** Plain-text version of the brief for copying into notes or an email. */
export function briefText(brief: MeetingBrief) {
  const lines: string[] = [];
  lines.push("Meeting brief: " + brief.goal + (brief.subject ? " — " + brief.subject.name : ""));
  lines.push(brief.notice);
  lines.push("");
  lines.push("Requirements and evidence");
  for (const r of brief.requirements) {
    lines.push("• " + r.criterion + " [" + r.status + "]");
    for (const f of r.findings) lines.push("   - " + f.claim + " (" + f.confidence + ", " + f.by + (f.sourceUrl ? ", " + f.sourceUrl : "") + ")");
  }
  if (brief.other.length) {
    lines.push("Other findings");
    for (const f of brief.other) lines.push("   - " + f.claim + (f.sourceUrl ? " (" + f.sourceUrl + ")" : ""));
  }
  if (brief.redFlags.length) {
    lines.push("", "Red flags");
    for (const flag of brief.redFlags) lines.push("• " + flag.claim + " — " + flag.why);
  }
  if (brief.disagreements.length) {
    lines.push("", "Where the agents disagreed");
    for (const d of brief.disagreements) lines.push("• " + d.claim + ": " + d.sides.map((s) => s.agentName + " " + s.position + (s.note ? " (" + s.note + ")" : "")).join("; "));
  }
  if (brief.openQuestions.length) {
    lines.push("", "Open questions");
    for (const q of brief.openQuestions) lines.push("• " + q);
  }
  if (brief.sources.length) {
    lines.push("", "Sources");
    for (const s of brief.sources) lines.push("• " + (s.title ? s.title + " — " : "") + s.url);
  }
  return lines.join("\n");
}

export function newRoomId(random: () => number = Math.random, prefix = "room_") {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = prefix;
  for (let i = 0; i < 16; i++) out += chars[Math.floor(random() * chars.length)];
  return out;
}
