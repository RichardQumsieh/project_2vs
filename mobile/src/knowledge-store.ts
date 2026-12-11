import { KNOWLEDGE_LIMITS, newRoomId, validateKnowledgeItem, type KnowledgeItem, type KnowledgeTier, type ShareRule } from "../../frontend/lib/agents/deal-room";
import type { LivingKv } from "./living-store";

/**
 * The agent's knowledge, kept only in the encrypted chat database on this phone. Each item has a
 * tier (private, shareable, public); standing share rules say which shareable items may go to one
 * chat or one room without asking again.
 */

export const KNOWLEDGE_KEY = "agent:knowledge:v1";
export const SHARE_RULES_KEY = "agent:share-rules:v1";

const listeners = new Set<() => void>();
export function subscribeKnowledge(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function changed() {
  for (const listener of listeners) {
    try { listener(); } catch { /* keep going */ }
  }
}

async function readList<T>(kv: LivingKv, key: string): Promise<unknown[]> {
  try {
    const raw = await kv.get(key);
    const value = raw ? JSON.parse(raw) as unknown : [];
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export async function loadKnowledge(kv: LivingKv): Promise<KnowledgeItem[]> {
  return (await readList(kv, KNOWLEDGE_KEY)).map(validateKnowledgeItem).filter((item): item is KnowledgeItem => Boolean(item));
}

export function newKnowledgeId() {
  return newRoomId(Math.random, "k_");
}

export async function saveKnowledgeItem(kv: LivingKv, input: { id?: string; title: string; body: string; tier: KnowledgeTier }) {
  const item = validateKnowledgeItem({ id: input.id ?? newKnowledgeId(), title: input.title, body: input.body, tier: input.tier, updatedAt: new Date().toISOString() });
  if (!item) throw new Error("Give the item a title and some text.");
  const items = await loadKnowledge(kv);
  const next = items.some((existing) => existing.id === item.id) ? items.map((existing) => existing.id === item.id ? item : existing) : [item, ...items];
  if (next.length > KNOWLEDGE_LIMITS.items) throw new Error("Your agent can hold up to " + KNOWLEDGE_LIMITS.items + " items.");
  await kv.set(KNOWLEDGE_KEY, JSON.stringify(next));
  // A private item can never keep a standing rule.
  if (item.tier !== "shareable") {
    const rules = await loadShareRules(kv);
    const kept = rules.filter((rule) => rule.itemId !== item.id);
    if (kept.length !== rules.length) await kv.set(SHARE_RULES_KEY, JSON.stringify(kept));
  }
  changed();
  return item;
}

export async function removeKnowledgeItem(kv: LivingKv, id: string) {
  const items = await loadKnowledge(kv);
  await kv.set(KNOWLEDGE_KEY, JSON.stringify(items.filter((item) => item.id !== id)));
  const rules = await loadShareRules(kv);
  await kv.set(SHARE_RULES_KEY, JSON.stringify(rules.filter((rule) => rule.itemId !== id)));
  changed();
}

export async function loadShareRules(kv: LivingKv): Promise<ShareRule[]> {
  return (await readList(kv, SHARE_RULES_KEY)).filter((rule): rule is ShareRule => {
    if (!rule || typeof rule !== "object") return false;
    const r = rule as Record<string, unknown>;
    return typeof r.id === "string" && typeof r.itemId === "string" && (r.scope === "contact" || r.scope === "room") && typeof r.target === "string" && typeof r.createdAt === "string";
  });
}

export async function addShareRule(kv: LivingKv, rule: { itemId: string; scope: "contact" | "room"; target: string }) {
  const rules = await loadShareRules(kv);
  if (rules.some((r) => r.itemId === rule.itemId && r.scope === rule.scope && r.target === rule.target)) return rules;
  const items = await loadKnowledge(kv);
  if (rule.itemId !== "*" && items.find((item) => item.id === rule.itemId)?.tier !== "shareable") throw new Error("Only shareable items can have a standing rule.");
  const next = [...rules, { ...rule, id: newRoomId(Math.random, "r_"), createdAt: new Date().toISOString() }];
  await kv.set(SHARE_RULES_KEY, JSON.stringify(next));
  changed();
  return next;
}

export async function removeShareRule(kv: LivingKv, id: string) {
  const rules = await loadShareRules(kv);
  await kv.set(SHARE_RULES_KEY, JSON.stringify(rules.filter((rule) => rule.id !== id)));
  changed();
}
