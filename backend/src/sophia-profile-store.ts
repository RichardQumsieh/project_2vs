import { decryptMemoryText, encryptMemoryText } from "./sophia-memory.js";
import { extractDiscoveryTags } from "./discovery-privacy.js";
import { EMPTY_STATE, isCategory, type InterviewState, type ProfileCategory, type ProfileFact, type ProfileShare, type ProfileSource } from "./sophia-interview.js";

/**
 * What Sophia learned about you by asking. Values and questions are AES-256-GCM encrypted at rest
 * with the same key as SophiaMemory. This is your own data with your own agent (server-side like
 * other agent memory); it never touches end-to-end encrypted chats.
 */
export const PROFILE_CAP = 150;

export type FactPatch = { value?: string; share?: ProfileShare; shareForDiscovery?: boolean };

export interface ProfileStore {
  listFacts(userId: string): Promise<ProfileFact[]>;
  upsertFacts(userId: string, facts: ProfileFact[]): Promise<ProfileFact[]>;
  updateFact(userId: string, id: string, patch: FactPatch): Promise<ProfileFact | null>;
  setCategoryDiscovery(userId: string, category: ProfileCategory, shareForDiscovery: boolean): Promise<number>;
  deleteFact(userId: string, id: string): Promise<boolean>;
  deleteAll(userId: string): Promise<number>;
  getState(userId: string): Promise<InterviewState>;
  saveState(userId: string, state: InterviewState): Promise<void>;
}

type FactRow = { id: string; key: string; category: string; valueCiphertext: string; questionCiphertext: string | null; confidence: number; source: string; share: string; shareForDiscovery?: boolean; createdAt: Date; updatedAt: Date };

function fromRow(row: FactRow, keyHex: string): ProfileFact | null {
  if (!isCategory(row.category)) return null;
  try {
    return {
      id: row.id,
      key: row.key,
      category: row.category,
      value: decryptMemoryText(row.valueCiphertext, keyHex),
      question: row.questionCiphertext ? decryptMemoryText(row.questionCiphertext, keyHex) : null,
      confidence: row.confidence,
      source: (["interview", "edit", "chat"].includes(row.source) ? row.source : "interview") as ProfileSource,
      share: row.share === "deals" ? "deals" : "private",
      shareForDiscovery: Boolean(row.shareForDiscovery),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  } catch {
    return null;
  }
}

export function prismaProfileStore(keyHex: string): ProfileStore {
  const db = async () => (await import("./db.js")).prisma;
  return {
    async listFacts(userId) {
      const rows = await (await db()).sophiaProfileFact.findMany({ where: { userId }, orderBy: { updatedAt: "desc" }, take: PROFILE_CAP });
      return rows.map((row) => fromRow(row, keyHex)).filter((fact): fact is ProfileFact => Boolean(fact));
    },
    async upsertFacts(userId, facts) {
      const prisma = await db();
      const saved: ProfileFact[] = [];
      for (const fact of facts) {
        const shareForDiscovery = Boolean(fact.shareForDiscovery);
        const data = {
          category: fact.category,
          valueCiphertext: encryptMemoryText(fact.value, keyHex),
          questionCiphertext: fact.question ? encryptMemoryText(fact.question, keyHex) : null,
          confidence: fact.confidence,
          source: fact.source,
          share: fact.share,
          shareForDiscovery,
          discoveryTags: shareForDiscovery ? extractDiscoveryTags(fact.category, fact.value) : [],
        };
        const row = await prisma.sophiaProfileFact.upsert({ where: { userId_key: { userId, key: fact.key } }, create: { userId, key: fact.key, ...data }, update: data });
        const back = fromRow(row, keyHex);
        if (back) saved.push(back);
      }
      const overflow = await prisma.sophiaProfileFact.findMany({ where: { userId }, orderBy: { updatedAt: "desc" }, skip: PROFILE_CAP, select: { id: true } });
      if (overflow.length) await prisma.sophiaProfileFact.deleteMany({ where: { id: { in: overflow.map((row) => row.id) } } });
      return saved;
    },
    async updateFact(userId, id, patch) {
      const prisma = await db();
      const existing = await prisma.sophiaProfileFact.findFirst({ where: { id, userId } });
      if (!existing) return null;
      const nextShareForDiscovery = patch.shareForDiscovery !== undefined ? patch.shareForDiscovery : Boolean(existing.shareForDiscovery);
      const effectiveValue = patch.value !== undefined ? patch.value : decryptMemoryText(existing.valueCiphertext, keyHex);
      const row = await prisma.sophiaProfileFact.update({
        where: { id },
        data: {
          ...(patch.value !== undefined ? { valueCiphertext: encryptMemoryText(patch.value, keyHex), source: "edit", confidence: 1 } : {}),
          ...(patch.share ? { share: patch.share } : {}),
          ...(patch.shareForDiscovery !== undefined || patch.value !== undefined ? {
            shareForDiscovery: nextShareForDiscovery,
            discoveryTags: nextShareForDiscovery ? extractDiscoveryTags(existing.category, effectiveValue) : [],
          } : {}),
        },
      });
      return fromRow(row, keyHex);
    },
    async setCategoryDiscovery(userId, category, shareForDiscovery) {
      const prisma = await db();
      const rows = await prisma.sophiaProfileFact.findMany({ where: { userId, category } });
      if (!rows.length) return 0;
      await Promise.all(rows.map((row) => {
        let tags: string[] = [];
        if (shareForDiscovery) {
          try { tags = extractDiscoveryTags(row.category, decryptMemoryText(row.valueCiphertext, keyHex)); } catch { tags = []; }
        }
        return prisma.sophiaProfileFact.update({
          where: { id: row.id },
          data: { shareForDiscovery, discoveryTags: tags },
        });
      }));
      return rows.length;
    },
    async deleteFact(userId, id) {
      const result = await (await db()).sophiaProfileFact.deleteMany({ where: { id, userId } });
      return result.count > 0;
    },
    async deleteAll(userId) {
      const prisma = await db();
      const result = await prisma.sophiaProfileFact.deleteMany({ where: { userId } });
      await prisma.sophiaInterviewState.deleteMany({ where: { userId } });
      return result.count;
    },
    async getState(userId) {
      const row = await (await db()).sophiaInterviewState.findUnique({ where: { userId } });
      if (!row) return { ...EMPTY_STATE, skippedKeys: {} };
      let skippedKeys: Record<string, string> = {};
      try { skippedKeys = row.skippedJson ? JSON.parse(row.skippedJson) as Record<string, string> : {}; } catch { skippedKeys = {}; }
      let lastQuestion: string | null = null;
      try { lastQuestion = row.lastQuestionCiphertext ? decryptMemoryText(row.lastQuestionCiphertext, keyHex) : null; } catch { lastQuestion = null; }
      return {
        status: (["new", "active", "paused", "done"].includes(row.status) ? row.status : "new") as InterviewState["status"],
        asked: row.asked, answered: row.answered, skipped: row.skipped, skippedKeys,
        lastQuestionKey: row.lastQuestionKey, lastQuestion,
        lastAskedAt: row.lastAskedAt?.toISOString() ?? null,
        snoozeUntil: row.snoozeUntil?.toISOString() ?? null,
        firstRunDoneAt: row.firstRunDoneAt?.toISOString() ?? null,
      };
    },
    async saveState(userId, state) {
      const data = {
        status: state.status, asked: state.asked, answered: state.answered, skipped: state.skipped,
        skippedJson: JSON.stringify(state.skippedKeys),
        lastQuestionKey: state.lastQuestionKey,
        lastQuestionCiphertext: state.lastQuestion ? encryptMemoryText(state.lastQuestion, keyHex) : null,
        lastAskedAt: state.lastAskedAt ? new Date(state.lastAskedAt) : null,
        snoozeUntil: state.snoozeUntil ? new Date(state.snoozeUntil) : null,
        firstRunDoneAt: state.firstRunDoneAt ? new Date(state.firstRunDoneAt) : null,
      };
      await (await db()).sophiaInterviewState.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    },
  };
}

/** Tests and local fallbacks. */
export function memoryProfileStore(): ProfileStore {
  const facts = new Map<string, ProfileFact[]>();
  const states = new Map<string, InterviewState>();
  let seq = 0;
  const list = (userId: string) => facts.get(userId) ?? [];
  return {
    async listFacts(userId) { return list(userId).map((fact) => ({ ...fact })); },
    async upsertFacts(userId, incoming) {
      const now = new Date().toISOString();
      const current = list(userId);
      const saved: ProfileFact[] = [];
      for (const fact of incoming) {
        const existing = current.find((item) => item.key === fact.key);
        const next = { ...fact, id: existing?.id ?? "00000000-0000-4000-8000-" + String(++seq).padStart(12, "0"), createdAt: existing?.createdAt ?? now, updatedAt: now };
        if (existing) current.splice(current.indexOf(existing), 1, next); else current.unshift(next);
        saved.push({ ...next });
      }
      facts.set(userId, current.slice(0, PROFILE_CAP));
      return saved;
    },
    async updateFact(userId, id, patch) {
      const fact = list(userId).find((item) => item.id === id);
      if (!fact) return null;
      if (patch.value !== undefined) { fact.value = patch.value; fact.source = "edit"; fact.confidence = 1; }
      if (patch.share) fact.share = patch.share;
      if (patch.shareForDiscovery !== undefined) fact.shareForDiscovery = patch.shareForDiscovery;
      fact.updatedAt = new Date().toISOString();
      return { ...fact };
    },
    async setCategoryDiscovery(userId, category, shareForDiscovery) {
      let count = 0;
      for (const fact of list(userId)) {
        if (fact.category === category) {
          fact.shareForDiscovery = shareForDiscovery;
          fact.updatedAt = new Date().toISOString();
          count += 1;
        }
      }
      return count;
    },
    async deleteFact(userId, id) {
      const current = list(userId);
      const index = current.findIndex((item) => item.id === id);
      if (index < 0) return false;
      current.splice(index, 1);
      return true;
    },
    async deleteAll(userId) { const count = list(userId).length; facts.delete(userId); states.delete(userId); return count; },
    async getState(userId) { const state = states.get(userId); return state ? structuredClone(state) : { ...EMPTY_STATE, skippedKeys: {} }; },
    async saveState(userId, state) { states.set(userId, structuredClone(state)); },
  };
}

let shared: ProfileStore | null = null;
/** The live store, created on first use (reads TOTP_ENCRYPTION_KEY lazily). */
export async function liveProfileStore(): Promise<ProfileStore> {
  if (!shared) {
    const { env } = await import("./env.js");
    shared = prismaProfileStore(env.TOTP_ENCRYPTION_KEY);
  }
  return shared;
}

/** Facts for prompts; never throws (a missing table just means no profile yet). */
export async function profileForPrompt(userId: string, store?: ProfileStore): Promise<ProfileFact[]> {
  try {
    return await (store ?? await liveProfileStore()).listFacts(userId);
  } catch {
    return [];
  }
}
