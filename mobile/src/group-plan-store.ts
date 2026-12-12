import {
  applyGroupMessage, encodeGroupPayload, validateGroupPrefs, DEFAULT_GROUP_PREFS,
  type GroupMessage, type GroupPlan, type GroupPrefs,
} from "../../frontend/lib/agents/consensus";
import type { LivingKv } from "./living-store";

/** Group plans as this phone sees them, folded from PM1GRP chat messages, kept in encrypted SQLite. */

export const GROUP_PLANS_KEY = "agent:group-plans:v1";
export const GROUP_PREFS_KEY = "agent:group-prefs:v1";
const MAX_PLANS = 60;

const listeners = new Set<() => void>();
export function subscribeGroupPlans(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function changed() {
  for (const listener of listeners) {
    try { listener(); } catch { /* keep going */ }
  }
}

let queue: Promise<unknown> = Promise.resolve();
export function serialGroup<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

export async function loadGroupPlans(kv: LivingKv): Promise<Record<string, GroupPlan>> {
  try {
    const raw = await kv.get(GROUP_PLANS_KEY);
    const value = raw ? JSON.parse(raw) as unknown : {};
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, GroupPlan> : {};
  } catch {
    return {};
  }
}

async function savePlans(kv: LivingKv, plans: Record<string, GroupPlan>) {
  const list = Object.values(plans).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, MAX_PLANS);
  await kv.set(GROUP_PLANS_KEY, JSON.stringify(Object.fromEntries(list.map((plan) => [plan.id, plan]))));
}

export async function getGroupPlan(kv: LivingKv, planId: string) {
  return (await loadGroupPlans(kv))[planId] ?? null;
}

export async function listGroupPlans(kv: LivingKv) {
  return Object.values(await loadGroupPlans(kv)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export type GroupIngest = { plan: GroupPlan | null; error?: string; duplicate?: boolean; changed?: string };

export function ingestGroupMessage(kv: LivingKv, conversationId: string, message: GroupMessage): Promise<GroupIngest> {
  return serialGroup(async () => {
    const plans = await loadGroupPlans(kv);
    const before = plans[message.plan] ?? null;
    const result = applyGroupMessage(before, conversationId, message);
    if (!result.ok) return { plan: before, error: result.error };
    if (result.duplicate) return { plan: result.plan, duplicate: true };
    plans[result.plan.id] = result.plan;
    await savePlans(kv, plans);
    changed();
    return { plan: result.plan, changed: result.changed };
  });
}

export async function removeGroupPlan(kv: LivingKv, planId: string) {
  await serialGroup(async () => {
    const plans = await loadGroupPlans(kv);
    delete plans[planId];
    await savePlans(kv, plans);
  });
  changed();
}

export function groupPlaintext(message: GroupMessage) {
  return encodeGroupPayload(message);
}

export async function loadGroupPrefs(kv: LivingKv): Promise<GroupPrefs> {
  try {
    const raw = await kv.get(GROUP_PREFS_KEY);
    return raw ? validateGroupPrefs(JSON.parse(raw)) : { ...DEFAULT_GROUP_PREFS };
  } catch {
    return { ...DEFAULT_GROUP_PREFS };
  }
}

export async function saveGroupPrefs(kv: LivingKv, prefs: GroupPrefs) {
  const clean = validateGroupPrefs(prefs);
  await kv.set(GROUP_PREFS_KEY, JSON.stringify(clean));
  changed();
  return clean;
}
