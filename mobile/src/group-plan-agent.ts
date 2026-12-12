import {
  GROUP_TIMEOUTS, buildBallot, buildProposal, mergePrefs, newGroupMessageId, prefsFromFacts, shouldBallot, shouldPropose, validateGroupMessage,
  type GroupMessage, type GroupPlan, type GroupPrefs,
} from "../../frontend/lib/agents/consensus";
import { currentUserId } from "../../frontend/lib/session";
import { request } from "./api";
import { listDeviceEvents } from "./device-calendar";
import { loadKnowledge } from "./knowledge-store";
import { nativeLivingKv } from "./living-kv";
import { queueLivingShare } from "./living-store";
import { getGroupPlan, groupPlaintext, ingestGroupMessage, loadGroupPrefs, serialGroup } from "./group-plan-store";
import { threadHandle } from "./thread-bridge";

/**
 * This phone's agent in a group plan. It scores options from the owner's preferences, notes and
 * calendar ON THIS PHONE and sends only scores. It never votes: approving is a human tap.
 */

export function myUserId() {
  return currentUserId();
}

/** Send a group move down the chat's E2EE path (or queue it until the chat opens). */
export async function sendGroup(conversationId: string, message: GroupMessage) {
  const plaintext = groupPlaintext(message);
  await ingestGroupMessage(nativeLivingKv, conversationId, message);
  const handle = threadHandle(conversationId);
  if (handle && !handle.isLocked()) return handle.send(plaintext);
  queueLivingShare(conversationId, plaintext);
  return "queued" as const;
}

export function groupMove(plan: Pick<GroupPlan, "id" | "spec">, me: string, body: Record<string, unknown>, now = Date.now()): GroupMessage {
  const fromName = plan.spec.members.find((m) => m.userId === me)?.name ?? "Me";
  const checked = validateGroupMessage({ v: 1, id: newGroupMessageId(), plan: plan.id, at: new Date(now).toISOString(), from: me, fromName, ...body });
  if (!checked.ok) throw new Error(checked.error);
  return checked.message;
}

type ProfileFact = { label?: string; value: string; share?: string };
let profileCache: { at: number; facts: ProfileFact[] } | null = null;
async function profileFacts(): Promise<ProfileFact[]> {
  if (profileCache && Date.now() - profileCache.at < 10 * 60_000) return profileCache.facts;
  try {
    // Interview facts, when the server has them: only the ones marked "Use in deals".
    const result = await request<{ facts?: ProfileFact[] }>("/sophia/profile");
    const facts = (result.facts ?? []).filter((fact) => fact.share === "deals" && typeof fact.value === "string");
    profileCache = { at: Date.now(), facts };
  } catch {
    profileCache = { at: Date.now(), facts: [] };
  }
  return profileCache.facts;
}

/** Explicit settings first, then what the agent learned from the owner's notes and interview. */
export async function effectivePrefs(): Promise<{ prefs: GroupPrefs; learnedFrom: number }> {
  const [explicit, knowledge, facts] = await Promise.all([
    loadGroupPrefs(nativeLivingKv),
    loadKnowledge(nativeLivingKv).catch(() => []),
    profileFacts(),
  ]);
  const all = [...knowledge.map((item) => ({ label: item.title, value: item.body })), ...facts.map((fact) => ({ label: fact.label, value: fact.value }))];
  return { prefs: mergePrefs(explicit, prefsFromFacts(all)), learnedFrom: all.length };
}

async function busyTimes(plan: GroupPlan) {
  const starts = plan.spec.slots.map((s) => Date.parse(s.start));
  const ends = plan.spec.slots.map((s) => Date.parse(s.end));
  try {
    const events = await listDeviceEvents(new Date(Math.min(...starts)).toISOString(), new Date(Math.max(...ends)).toISOString());
    return events ? events.filter((e) => !e.allDay).map((e) => ({ start: e.start, end: e.end })) : null;
  } catch {
    return null;
  }
}

const inFlight = new Set<string>();

/**
 * One agent step for a plan: score if this phone's agent hasn't (or places changed), and post the
 * proposal when it's this phone's turn. Safe to call often; duplicate sends are suppressed.
 */
export async function runGroupAgent(conversationId: string, planId: string, now = Date.now()) {
  const me = myUserId();
  if (!me || inFlight.has(planId)) return;
  inFlight.add(planId);
  try {
    let plan = await getGroupPlan(nativeLivingKv, planId);
    if (!plan || plan.conversationId !== conversationId) return;
    // Only act on live plans, never on history replayed long after the fact.
    const fresh = now - Date.parse(plan.updatedAt) < GROUP_TIMEOUTS.freshMs || now < Date.parse(plan.roundDeadline) + GROUP_TIMEOUTS.freshMs;
    if (!fresh) return;
    if (shouldBallot(plan, me)) {
      const { prefs } = await effectivePrefs();
      const ballot = buildBallot({ plan, me, prefs, busy: await busyTimes(plan), offsetMinutes: -new Date(now).getTimezoneOffset() });
      await sendGroup(conversationId, groupMove(plan, me, { kind: "ballot", by: "agent", ballot }, now));
      plan = await getGroupPlan(nativeLivingKv, planId);
      if (!plan) return;
    }
    const proposeNow = await serialGroup(async () => {
      const latest = await getGroupPlan(nativeLivingKv, planId);
      return latest && shouldPropose(latest, me, now) ? latest : null;
    });
    if (proposeNow) {
      const proposal = buildProposal(proposeNow);
      if (proposal) await sendGroup(conversationId, groupMove(proposeNow, me, { kind: "proposal", by: "agent", proposal }, now));
    }
  } finally {
    inFlight.delete(planId);
  }
}
