import {
  ROOM_LIMITS, assertNoPrivate, disclosableKnowledge, encodeRoomPayload, planDisclosure, planResearchRound, researchRequest, validateRoomMessage,
  type DealRoom, type FindingDraft, type KnowledgeItem, type ResearchRequest, type RoomMessage,
} from "../../frontend/lib/agents/deal-room";
import { addShareRule, loadKnowledge, loadShareRules } from "./knowledge-store";
import type { LivingKv } from "./living-store";
import { newMessageId } from "./room-store";

/** Deal-room moves with no UI: building messages, a research round, and sharing knowledge. */

export type AgentIdentity = { agentId: string; agentName: string; role: string };
export type ShareDecision = "none" | "once" | "always";
export type ResearchResult = { findings: FindingDraft[]; degraded: string | null; notice: string | null; searches: number };

type Body =
  | { kind: "open"; open: Extract<RoomMessage, { kind: "open" }>["open"] }
  | { kind: "join"; isSubject: boolean }
  | { kind: "consent"; granted: boolean; approval: { by: "human"; at: string }; note?: string }
  | { kind: "findings"; findings: FindingDraft[] }
  | { kind: "review"; review: Extract<RoomMessage, { kind: "review" }>["review"] }
  | { kind: "round"; round: Extract<RoomMessage, { kind: "round" }>["round"] }
  | { kind: "complete" };

export function roomMessage(me: AgentIdentity, roomId: string, body: Body, now = Date.now()): RoomMessage {
  const checked = validateRoomMessage({ v: 1, id: newMessageId(), room: roomId, at: new Date(now).toISOString(), agentId: me.agentId, agentName: me.agentName, role: me.role, ...body });
  if (!checked.ok) throw new Error(checked.error);
  return checked.message;
}

/** Encode a move and refuse it outright if any private knowledge text is inside. */
export function safeRoomPayload(message: RoomMessage, knowledge: readonly KnowledgeItem[]) {
  const payload = encodeRoomPayload(message);
  assertNoPrivate(payload, knowledge);
  return payload;
}

export function chunkFindings(findings: readonly FindingDraft[]) {
  const out: FindingDraft[][] = [];
  for (let i = 0; i < findings.length; i += ROOM_LIMITS.findingsPerMessage) out.push(findings.slice(i, i + ROOM_LIMITS.findingsPerMessage));
  return out;
}

/**
 * One research round for this phone's agent. Shareable knowledge goes into the research request
 * only after the owner's tap (or a standing rule); in an automatic round (the room was just
 * opened) the agent never asks and simply leaves shareable items out. Private items never go.
 */
export async function runResearchRound(input: {
  room: DealRoom;
  me: AgentIdentity;
  kv: LivingKv;
  now: number;
  auto: boolean;
  askShare: (items: KnowledgeItem[]) => Promise<ShareDecision>;
  research: (request: ResearchRequest) => Promise<ResearchResult>;
  send: (message: RoomMessage, knowledge: readonly KnowledgeItem[]) => Promise<void>;
}): Promise<{ ran: boolean; added: number; notice: string | null }> {
  const plan = planResearchRound(input.room, input.me.agentId, input.now);
  if (!plan.ok) return { ran: false, added: 0, notice: plan.reason };
  const knowledge = await loadKnowledge(input.kv);
  let rules = await loadShareRules(input.kv);
  const context = { conversationId: input.room.conversationId, roomId: input.room.id };
  const pending = planDisclosure(knowledge, rules, context).ask;
  let approvedIds: string[] = [];
  if (pending.length && !input.auto) {
    const decision = await input.askShare(pending);
    if (decision === "once") approvedIds = pending.map((item) => item.id);
    if (decision === "always") {
      for (const item of pending) await addShareRule(input.kv, { itemId: item.id, scope: "room", target: input.room.id });
      rules = await loadShareRules(input.kv);
    }
  }
  const shared = disclosableKnowledge(knowledge, rules, { ...context, approvedIds });
  const request = researchRequest(input.room, plan, shared);
  assertNoPrivate(JSON.stringify(request), knowledge);
  const result = await input.research(request);
  if (result.degraded === "search_unconfigured") return { ran: false, added: 0, notice: result.notice };
  for (const batch of chunkFindings(result.findings)) {
    await input.send(roomMessage(input.me, input.room.id, { kind: "findings", findings: batch }, input.now), knowledge);
  }
  const round = { round: plan.round, queries: plan.queries, added: result.findings.length, ...(result.degraded ? { degraded: result.degraded } : {}) };
  await input.send(roomMessage(input.me, input.room.id, { kind: "round", round }, input.now), knowledge);
  return { ran: true, added: result.findings.length, notice: result.notice };
}

/** Share one knowledge item into a room as a finding. Private items are refused; shareable ones need a decision. */
export async function shareKnowledgeItem(input: {
  room: DealRoom; me: AgentIdentity; kv: LivingKv; item: KnowledgeItem; decision: ShareDecision; now: number;
  send: (message: RoomMessage, knowledge: readonly KnowledgeItem[]) => Promise<void>;
}) {
  if (input.item.tier === "private") throw new Error("Private knowledge never leaves this phone.");
  if (input.item.tier === "shareable" && input.decision === "none") return false;
  if (input.item.tier === "shareable" && input.decision === "always") await addShareRule(input.kv, { itemId: input.item.id, scope: "room", target: input.room.id });
  const knowledge = await loadKnowledge(input.kv);
  const finding: FindingDraft = {
    id: newMessageId().replace("rm_", "f_"),
    claim: (input.item.title + ": " + input.item.body).slice(0, ROOM_LIMITS.claim),
    sourceUrl: null,
    sourceTitle: input.me.agentName + "'s knowledge",
    confidence: "high",
    signal: "neutral",
    origin: "knowledge",
  };
  await input.send(roomMessage(input.me, input.room.id, { kind: "findings", findings: [finding] }, input.now), knowledge);
  return true;
}
