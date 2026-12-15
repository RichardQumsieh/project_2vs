/**
 * Pulse service: one shared edition per UTC day, reading streaks, saves, "Spark an idea"
 * and "Discuss with Sophia". Storage and the model are injected so tests run without a DB.
 */

import { gatherPulseCandidates, type FetchLike, type PulseSectionId } from "./pulse-sources.js";
import {
  composeEdition,
  localizeEdition,
  parseJsonObject,
  type LocalEdition,
  type PulseEditionDocument,
  type PulseLanguage,
  type PulseModel,
  type PulseStory,
} from "./pulse-editor.js";
import { clip } from "./pulse-sources.js";
import { enrichStoryImages, proxiedImagePath } from "./pulse-image-fetch.js";
import { consumeRateLimit, pruneRateLimits, type RateBucket } from "./rate-limit.js";

export type StoredEdition = {
  date: string;
  mode: "ai" | "sources";
  aiCalls: number;
  generatedAt: Date;
  document: PulseEditionDocument;
};

export type SavedPulseItem = {
  itemId: string;
  editionDate: string;
  title: string;
  headline: string;
  link: string;
  sourceName: string;
  domain: string;
  section: PulseSectionId;
  summary: string | null;
  savedAt: string;
};

export type PulseSpark = { id: string; itemId: string; title: string; idea: string; firstStep: string; language: PulseLanguage; createdAt: string };

export type PulseRepository = {
  findEdition(date: string): Promise<StoredEdition | null>;
  latestEditionBefore(date: string): Promise<StoredEdition | null>;
  saveEdition(edition: StoredEdition): Promise<void>;
  recordRead(userId: string, day: string, itemId: string): Promise<void>;
  readDays(userId: string, sinceDay: string): Promise<{ day: string; itemIds: string[] }[]>;
  listSaved(userId: string): Promise<SavedPulseItem[]>;
  countSaved(userId: string): Promise<number>;
  saveItem(userId: string, item: SavedPulseItem): Promise<void>;
  unsaveItem(userId: string, itemId: string): Promise<void>;
  countSparksSince(userId: string, since: Date): Promise<number>;
  addSpark(userId: string, spark: Omit<PulseSpark, "id" | "createdAt">): Promise<PulseSpark>;
  listSparks(userId: string, limit: number): Promise<PulseSpark[]>;
  userInterests(userId: string): Promise<string[]>;
};

export type PulseLimits = {
  /** Model calls allowed per edition day (English + Arabic = 2 per attempt). */
  aiCallsPerDay: number;
  sparksPerUserPerDay: number;
  discussTurnsPerUserPerDay: number;
  savedMax: number;
};

export const DEFAULT_PULSE_LIMITS: PulseLimits = { aiCallsPerDay: 4, sparksPerUserPerDay: 3, discussTurnsPerUserPerDay: 20, savedMax: 300 };
export const DAILY_READ_GOAL = 3;
const RETRY_FALLBACK_AFTER_MS = 90 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function shiftDay(day: string, delta: number): string {
  return utcDay(new Date(Date.parse(day + "T00:00:00Z") + delta * DAY_MS));
}

/** A client's local day is accepted when it is within a day of the server's UTC day. */
export function acceptLocalDay(value: unknown, now: Date): string {
  const today = utcDay(now);
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return today;
  return value === today || value === shiftDay(today, -1) || value === shiftDay(today, 1) ? value : today;
}

export function computeStreak(days: { day: string; itemIds: string[] }[], today: string) {
  const read = new Map(days.map((d) => [d.day, d.itemIds.length]));
  let cursor = (read.get(today) ?? 0) > 0 ? today : shiftDay(today, -1);
  let streak = 0;
  while ((read.get(cursor) ?? 0) > 0) {
    streak += 1;
    cursor = shiftDay(cursor, -1);
  }
  const week = Array.from({ length: 7 }, (_, i) => {
    const day = shiftDay(today, i - 6);
    return { day, count: read.get(day) ?? 0 };
  });
  const best = (() => {
    let top = 0;
    let run = 0;
    let prev: string | null = null;
    for (const day of [...read.keys()].filter((d) => (read.get(d) ?? 0) > 0).sort()) {
      run = prev && shiftDay(prev, 1) === day ? run + 1 : 1;
      top = Math.max(top, run);
      prev = day;
    }
    return top;
  })();
  return { streak, best, readToday: read.get(today) ?? 0, goal: DAILY_READ_GOAL, week };
}

export type PulseDeps = {
  repo: PulseRepository;
  /** null when the model is not configured: editions are source-only and AI actions answer 503. */
  model: PulseModel | null;
  fetchImpl?: FetchLike;
  limits?: PulseLimits;
  log?: (fields: Record<string, unknown>) => void;
  /** Article-page photo lookup; tests pass a fake. null turns lookups off. */
  imageLookup?: ((link: string) => Promise<{ url: string; alt: string | null; credit: string | null } | null>) | null;
  /** Secret for signing photo proxy links. */
  imageSecret?: string;
};

const inflight = new Map<string, Promise<StoredEdition | null>>();

/** Clears the single-flight map (tests). */
export function resetPulseForTests() {
  inflight.clear();
  imageBackfill.clear();
  discussBuckets.clear();
}

async function generate(deps: PulseDeps, date: string, now: Date, previous: StoredEdition | null): Promise<StoredEdition | null> {
  const limits = deps.limits ?? DEFAULT_PULSE_LIMITS;
  const gathered = await gatherPulseCandidates({ fetchImpl: deps.fetchImpl, now });
  if (gathered.candidates.length === 0) {
    deps.log?.({ pulse: true, outcome: "no_sources", sources: gathered.sources });
    return null;
  }
  const used = previous?.aiCalls ?? 0;
  const result = await composeEdition({
    candidates: gathered.candidates,
    date,
    now,
    model: deps.model,
    callsLeft: Math.max(0, limits.aiCallsPerDay - used),
  });
  if (deps.imageLookup !== null) {
    const images = await enrichStoryImages(result.document.stories, deps.imageLookup ? { lookup: async (link) => {
      const found = await deps.imageLookup!(link);
      return found ? { ...found, via: "og" as const } : null;
    } } : {});
    deps.log?.({ pulse: true, outcome: "images", ...images, withImage: result.document.stories.filter((s) => s.imageUrl).length });
  }
  const edition: StoredEdition = {
    date,
    mode: result.document.mode,
    aiCalls: used + result.modelCalls,
    generatedAt: now,
    document: result.document,
  };
  await deps.repo.saveEdition(edition);
  deps.log?.({
    pulse: true,
    outcome: result.document.mode,
    failure: result.failure,
    stories: result.document.stories.length,
    candidates: gathered.candidates.length,
    modelCalls: result.modelCalls,
    sourcesOk: gathered.sources.filter((s) => s.ok).length,
    sourcesFailed: gathered.sources.filter((s) => !s.ok).map((s) => s.id),
  });
  return edition;
}

/**
 * Today's edition, generating it at most once per day across concurrent requests.
 * With retryFallback (the scheduler), a source-only edition is retried with the AI after a while,
 * still inside the daily model-call budget.
 */
export async function ensureEdition(deps: PulseDeps, now: Date, options: { retryFallback?: boolean } = {}): Promise<StoredEdition | null> {
  const date = utcDay(now);
  const existing = await deps.repo.findEdition(date);
  const limits = deps.limits ?? DEFAULT_PULSE_LIMITS;
  const retry = Boolean(
    options.retryFallback && existing && existing.mode === "sources" && deps.model
      && existing.aiCalls < limits.aiCallsPerDay && now.getTime() - existing.generatedAt.getTime() >= RETRY_FALLBACK_AFTER_MS,
  );
  if (existing && !retry) return existing;
  const running = inflight.get(date);
  if (running) return running;
  const job = generate(deps, date, now, existing)
    .catch((error: unknown) => {
      deps.log?.({ pulse: true, outcome: "error", reason: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
      return null;
    })
    .finally(() => inflight.delete(date));
  inflight.set(date, job);
  const made = await job;
  return made ?? existing ?? null;
}

export type TodayResponse = {
  edition: LocalEdition;
  stale: boolean;
  me: ReturnType<typeof computeStreak> & { savedIds: string[] };
};

const imageBackfill = new Map<string, Promise<void>>();

/**
 * Editions stored before photos existed have stories with no imageUrl field. Look their photos
 * up in the background (once per edition at a time) and save them for the next load.
 */
export function backfillImages(deps: PulseDeps, edition: StoredEdition) {
  if (deps.imageLookup === null || imageBackfill.has(edition.date)) return;
  if (!edition.document.stories.some((s) => s.imageUrl === undefined)) return;
  const job = (async () => {
    const stories = edition.document.stories.map((s) => ({ ...s }));
    const result = await enrichStoryImages(stories, deps.imageLookup ? { lookup: async (link) => {
      const found = await deps.imageLookup!(link);
      return found ? { ...found, via: "og" as const } : null;
    } } : {});
    if (result.changed === 0) return;
    const current = await deps.repo.findEdition(edition.date);
    if (!current || current.generatedAt.getTime() !== edition.generatedAt.getTime()) return;
    const byId = new Map(stories.map((s) => [s.id, s]));
    const merged = current.document.stories.map((s) => {
      const found = byId.get(s.id);
      return found && s.imageUrl === undefined && found.imageUrl !== undefined
        ? { ...s, imageUrl: found.imageUrl, imageAlt: found.imageAlt ?? null, imageCredit: found.imageCredit ?? null }
        : s;
    });
    await deps.repo.saveEdition({ ...current, document: { ...current.document, stories: merged } });
    deps.log?.({ pulse: true, outcome: "images_backfill", date: edition.date, ...result });
  })()
    .catch(() => undefined)
    .finally(() => imageBackfill.delete(edition.date));
  imageBackfill.set(edition.date, job);
}

export async function todayFor(deps: PulseDeps, input: { userId: string; language: PulseLanguage; now: Date; localDay?: unknown }): Promise<TodayResponse | null> {
  const fresh = await ensureEdition(deps, input.now);
  const edition = fresh ?? await deps.repo.latestEditionBefore(utcDay(input.now));
  if (!edition) return null;
  backfillImages(deps, edition);
  const today = acceptLocalDay(input.localDay, input.now);
  const [days, saved] = await Promise.all([
    deps.repo.readDays(input.userId, shiftDay(today, -60)),
    deps.repo.listSaved(input.userId),
  ]);
  return {
    edition: localizeEdition(edition.document, input.language, (url) => proxiedImagePath(url, deps.imageSecret)),
    stale: edition.date !== utcDay(input.now),
    me: { ...computeStreak(days, today), savedIds: saved.map((s) => s.itemId) },
  };
}

export async function findStory(repo: PulseRepository, editionDate: string, itemId: string): Promise<PulseStory | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(editionDate)) return null;
  const edition = await repo.findEdition(editionDate);
  return edition?.document.stories.find((s) => s.id === itemId) ?? null;
}

export async function markRead(deps: PulseDeps, input: { userId: string; editionDate: string; itemId: string; now: Date; localDay?: unknown }) {
  const story = await findStory(deps.repo, input.editionDate, input.itemId);
  if (!story) return null;
  const today = acceptLocalDay(input.localDay, input.now);
  await deps.repo.recordRead(input.userId, today, input.itemId);
  return computeStreak(await deps.repo.readDays(input.userId, shiftDay(today, -60)), today);
}

export async function saveStory(deps: PulseDeps, input: { userId: string; editionDate: string; itemId: string; language: PulseLanguage; now: Date }) {
  const limits = deps.limits ?? DEFAULT_PULSE_LIMITS;
  const story = await findStory(deps.repo, input.editionDate, input.itemId);
  if (!story) return { ok: false as const, status: 404, error: "That story is no longer in Pulse." };
  if (await deps.repo.countSaved(input.userId) >= limits.savedMax) {
    return { ok: false as const, status: 409, error: "Your saved list is full. Remove a few stories first." };
  }
  const copy = input.language === "ar" ? (story.ar ?? story.en) : story.en;
  const item: SavedPulseItem = {
    itemId: story.id,
    editionDate: input.editionDate,
    title: story.title,
    headline: copy?.headline ?? story.title,
    link: story.link,
    sourceName: story.sourceName,
    domain: story.domain,
    section: story.section,
    summary: copy?.summary ?? (story.excerpt || null),
    savedAt: input.now.toISOString(),
  };
  await deps.repo.saveItem(input.userId, item);
  return { ok: true as const, item };
}

function storyContext(story: PulseStory) {
  const copy = story.en;
  return [
    "Story title: " + story.title,
    "Source: " + story.sourceName + " (" + story.link + ")",
    "Source excerpt: " + (story.excerpt || "(none)"),
    copy ? "Pulse summary: " + copy.summary + "\nWhy it matters: " + copy.why : "",
  ].filter(Boolean).join("\n");
}

const languageName = (language: PulseLanguage) => (language === "ar" ? "Modern Standard Arabic" : "English");

export const SPARK_SYSTEM = [
  "You are Sophia, a warm, inventive companion inside the Pulse innovation magazine.",
  "Turn the given story into ONE personal idea the reader could explore this week, inspired by the story and, when given, their interests.",
  "Stay faithful to the story: do not claim anything about it beyond the provided text. The idea itself is yours and should be practical, kind and safe.",
  "Return only JSON: {\"title\": string (max 8 words), \"idea\": string (max 60 words), \"firstStep\": string (one concrete step for today, max 25 words)}",
].join("\n");

export async function sparkIdea(deps: PulseDeps, input: { userId: string; editionDate: string; itemId: string; language: PulseLanguage; now: Date }) {
  const limits = deps.limits ?? DEFAULT_PULSE_LIMITS;
  if (!deps.model) return { ok: false as const, status: 503, code: "pulse_ai_off", error: "Sophia's AI is not set up on this server yet." };
  const story = await findStory(deps.repo, input.editionDate, input.itemId);
  if (!story) return { ok: false as const, status: 404, code: "pulse_not_found", error: "That story is no longer in Pulse." };
  const since = new Date(Date.parse(utcDay(input.now) + "T00:00:00Z"));
  const used = await deps.repo.countSparksSince(input.userId, since);
  if (used >= limits.sparksPerUserPerDay) {
    return { ok: false as const, status: 429, code: "pulse_spark_limit", error: "You've used today's sparks. New ones arrive tomorrow." };
  }
  const interests = (await deps.repo.userInterests(input.userId)).slice(0, 8).map((i) => clip(i.replace(/\s+/g, " "), 40));
  let raw: string;
  try {
    raw = await deps.model({
      purpose: "pulse-spark",
      system: SPARK_SYSTEM,
      user: storyContext(story) + "\nReader's interests: " + (interests.length ? interests.join(", ") : "(unknown)") + "\nWrite in " + languageName(input.language) + ".",
      maxTokens: 700,
    });
  } catch {
    return { ok: false as const, status: 503, code: "pulse_ai_unavailable", error: "Sophia couldn't spark an idea right now. Try again in a moment." };
  }
  const data = parseJsonObject(raw);
  const title = typeof data?.title === "string" ? clip(data.title.trim(), 80) : "";
  const idea = typeof data?.idea === "string" ? clip(data.idea.trim(), 480) : "";
  const firstStep = typeof data?.firstStep === "string" ? clip(data.firstStep.trim(), 220) : "";
  if (!title || !idea) return { ok: false as const, status: 503, code: "pulse_ai_unavailable", error: "Sophia couldn't spark an idea right now. Try again in a moment." };
  const spark = await deps.repo.addSpark(input.userId, { itemId: story.id, title, idea, firstStep, language: input.language });
  return { ok: true as const, spark, remaining: Math.max(0, limits.sparksPerUserPerDay - used - 1) };
}

export const DISCUSS_SYSTEM = [
  "You are Sophia, discussing one Pulse innovation story with the reader like a curious, kind friend.",
  "Ground every factual statement about the story in the provided text. If they ask something the text does not cover, say you don't know from this source and suggest reading the full article.",
  "You may share general background knowledge clearly marked as general, ask good questions and help them imagine what to build. Keep answers under 120 words.",
].join("\n");

const discussBuckets = new Map<string, RateBucket>();

export type DiscussTurn = { role: "user" | "assistant"; content: string };

export async function discussStory(deps: PulseDeps, input: { userId: string; editionDate: string; itemId: string; language: PulseLanguage; turns: DiscussTurn[]; now: Date }) {
  const limits = deps.limits ?? DEFAULT_PULSE_LIMITS;
  if (!deps.model) return { ok: false as const, status: 503, code: "pulse_ai_off", error: "Sophia's AI is not set up on this server yet." };
  const story = await findStory(deps.repo, input.editionDate, input.itemId);
  if (!story) return { ok: false as const, status: 404, code: "pulse_not_found", error: "That story is no longer in Pulse." };
  pruneRateLimits(discussBuckets, DAY_MS, input.now.getTime());
  const decision = consumeRateLimit(discussBuckets, "pulse-discuss:" + input.userId + ":" + utcDay(input.now), limits.discussTurnsPerUserPerDay, DAY_MS, input.now.getTime());
  if (!decision.ok) return { ok: false as const, status: 429, code: "pulse_discuss_limit", error: "That's a lot of great questions for one day. Let's continue tomorrow." };
  const history = input.turns.slice(-8).map((t) => (t.role === "user" ? "Reader: " : "Sophia: ") + clip(t.content.replace(/\s+/g, " "), 600)).join("\n");
  try {
    const reply = await deps.model({
      purpose: "pulse-discuss",
      system: DISCUSS_SYSTEM + "\nReply in " + languageName(input.language) + ". Return only JSON: {\"reply\": string}",
      user: storyContext(story) + "\n\nConversation so far:\n" + history,
      maxTokens: 600,
    });
    const data = parseJsonObject(reply);
    const text = typeof data?.reply === "string" ? data.reply.trim() : reply.trim().startsWith("{") ? "" : reply.trim();
    if (!text) throw new Error("empty");
    return { ok: true as const, reply: clip(text, 1200), remaining: decision.remaining };
  } catch {
    return { ok: false as const, status: 503, code: "pulse_ai_unavailable", error: "Sophia couldn't answer right now. Try again in a moment." };
  }
}
