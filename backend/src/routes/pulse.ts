import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { env } from "../env.js";
import { isSophiaModelConfigured, type ModelClientConfig } from "../model-provider.js";
import { callSophiaModel } from "../sophia-model.js";
import type { PulseLanguage, PulseModel } from "../pulse-editor.js";
import { PULSE_SOURCES, type FetchLike } from "../pulse-sources.js";
import { decodeProxiedUrl, loadProxiedImage, verifyImageSignature } from "../pulse-image-fetch.js";
import type { LookupLike, NetFetch } from "../pulse-image-net.js";
import {
  DEFAULT_PULSE_LIMITS,
  discussStory,
  ensureEdition,
  markRead,
  saveStory,
  sparkIdea,
  todayFor,
  type PulseDeps,
  type PulseLimits,
  type PulseRepository,
} from "../pulse-service.js";

function intFrom(value: string | undefined, fallback: number, min: number, max: number) {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/** Env overrides for the cost caps. All optional. */
export function pulseLimitsFromEnv(source: Record<string, string | undefined> = process.env): PulseLimits {
  return {
    aiCallsPerDay: intFrom(source.PULSE_AI_MAX_CALLS_PER_DAY, DEFAULT_PULSE_LIMITS.aiCallsPerDay, 0, 12),
    sparksPerUserPerDay: intFrom(source.PULSE_SPARKS_PER_DAY, DEFAULT_PULSE_LIMITS.sparksPerUserPerDay, 0, 50),
    discussTurnsPerUserPerDay: intFrom(source.PULSE_DISCUSS_PER_DAY, DEFAULT_PULSE_LIMITS.discussTurnsPerUserPerDay, 0, 200),
    savedMax: DEFAULT_PULSE_LIMITS.savedMax,
  };
}

/** On unless PULSE_ENABLED is exactly "false". */
export function pulseEnabledFromEnv(source: Record<string, string | undefined> = process.env) {
  return (source.PULSE_ENABLED ?? "").trim().toLowerCase() !== "false";
}

/** The Sophia model helper as a Pulse model: JSON answers, low reasoning effort, bounded tokens. */
export function pulseModelFrom(config: ModelClientConfig): PulseModel | null {
  if (!isSophiaModelConfigured(config)) return null;
  return async ({ purpose, system, user, maxTokens }) => {
    const result = await callSophiaModel({
      config: { ...config, reasoningEffort: "low" },
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      responseFormat: { type: "json_object" },
      temperature: 0.4,
      maxTokens,
      timeoutMs: 120_000,
      purpose,
    });
    return result.text;
  };
}

function defaultModelConfig(): ModelClientConfig {
  return {
    apiKey: env.SOPHIA_MODEL_API_KEY,
    baseUrl: env.SOPHIA_MODEL_BASE_URL,
    model: env.SOPHIA_MODEL_NAME,
  };
}

type PulseRouteImageLookup = NonNullable<PulseDeps["imageLookup"]>;

export type PulseRouteOptions = {
  repo?: PulseRepository;
  model?: PulseModel | null;
  fetchImpl?: FetchLike;
  limits?: PulseLimits;
  enabled?: boolean;
  now?: () => Date;
  /** Network for the photo proxy (tests). */
  imageNet?: { fetchImpl?: NetFetch; lookupImpl?: LookupLike };
  imageSecret?: string;
  imageLookup?: PulseRouteImageLookup | null;
  authenticate?: (request: Parameters<typeof requireUser>[0], reply: FastifyReply) => Promise<{ sub: string } | null>;
};

const language = z.enum(["en", "ar"]).default("en");
const itemRef = {
  editionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  itemId: z.string().regex(/^[a-z0-9]{2,40}$/),
};
const readSchema = z.object({ ...itemRef, day: z.string().max(10).optional() }).strict();
const saveSchema = z.object({ ...itemRef, lang: language }).strict();
const sparkSchema = z.object({ ...itemRef, lang: language }).strict();
const discussSchema = z.object({
  ...itemRef,
  lang: language,
  turns: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(2000) }).strict()).min(1).max(16),
}).strict();

async function lazyRepo(): Promise<PulseRepository> {
  const { prismaPulseRepository } = await import("../pulse-store.js");
  return prismaPulseRepository();
}

let schedulerStarted = false;

/** Prepares the day's edition shortly after start and then checks every 20 minutes. */
export function startPulseScheduler(log: (fields: object) => void, options: PulseRouteOptions = {}) {
  if (schedulerStarted || !(options.enabled ?? pulseEnabledFromEnv())) return;
  schedulerStarted = true;
  const tick = async () => {
    try {
      const deps: PulseDeps = {
        repo: options.repo ?? await lazyRepo(),
        model: options.model !== undefined ? options.model : pulseModelFrom(defaultModelConfig()),
        fetchImpl: options.fetchImpl,
        limits: options.limits ?? pulseLimitsFromEnv(),
        imageSecret: options.imageSecret ?? env.JWT_SECRET,
        imageLookup: options.imageLookup,
        log,
      };
      await ensureEdition(deps, new Date(), { retryFallback: true });
    } catch {
      log({ pulse: true, outcome: "scheduler_error" });
    }
  };
  setTimeout(() => void tick(), 45_000).unref?.();
  setInterval(() => void tick(), 20 * 60 * 1000).unref?.();
}

export async function pulseRoutes(app: FastifyInstance, options: PulseRouteOptions = {}) {
  const enabled = options.enabled ?? pulseEnabledFromEnv();
  const authenticate = options.authenticate ?? requireUser;
  const now = options.now ?? (() => new Date());
  let repo: PulseRepository | null = options.repo ?? null;
  const model = options.model !== undefined ? options.model : pulseModelFrom(defaultModelConfig());
  const limits = options.limits ?? pulseLimitsFromEnv();

  async function deps(log: (fields: Record<string, unknown>) => void): Promise<PulseDeps> {
    repo ??= await lazyRepo();
    return { repo, model, fetchImpl: options.fetchImpl, limits, imageSecret: options.imageSecret ?? env.JWT_SECRET, imageLookup: options.imageLookup, log };
  }

  async function gate(request: Parameters<typeof requireUser>[0], reply: FastifyReply) {
    if (!enabled) {
      reply.code(404).send({ error: "Pulse is turned off on this server.", code: "pulse_disabled" });
      return null;
    }
    return authenticate(request, reply);
  }

  app.get("/pulse/sources", async (_request, reply) => {
    reply.header("Cache-Control", "public, max-age=3600");
    return { sources: PULSE_SOURCES.map((s) => ({ id: s.id, name: s.name, domain: s.domain, url: s.url })) };
  });

  /**
   * Story photo proxy. Public like the photos themselves (image tags can't send the session),
   * but only URLs Sophia signed into an edition are served, and only from public https hosts.
   */
  app.get("/pulse/image", { config: { rateLimit: { max: 240, timeWindow: "1 minute" } } }, async (request, reply) => {
    if (!enabled) return reply.code(404).send({ error: "Pulse is turned off on this server.", code: "pulse_disabled" });
    const query = request.query as { u?: string; s?: string };
    const url = typeof query.u === "string" ? decodeProxiedUrl(query.u) : null;
    if (!url || typeof query.s !== "string" || !verifyImageSignature(url, query.s, options.imageSecret ?? env.JWT_SECRET)) {
      return reply.code(404).send({ error: "No such photo." });
    }
    const image = await loadProxiedImage(url, options.imageNet ?? {});
    if (!image) {
      reply.header("Cache-Control", "public, max-age=600");
      return reply.code(404).send({ error: "This photo isn't available." });
    }
    reply.header("Content-Type", image.type);
    reply.header("Cache-Control", "public, max-age=86400, immutable");
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Content-Security-Policy", "default-src 'none'; sandbox");
    reply.header("Cross-Origin-Resource-Policy", "cross-origin");
    return reply.send(image.body);
  });

  app.get("/pulse/today", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await gate(request, reply);
    if (!session) return;
    const query = request.query as { lang?: string; day?: string };
    const lang: PulseLanguage = query.lang === "ar" ? "ar" : "en";
    const result = await todayFor(await deps((fields) => request.log.info(fields, "pulse edition")), {
      userId: session.sub,
      language: lang,
      now: now(),
      localDay: query.day,
    });
    reply.header("Cache-Control", "no-store");
    if (!result) {
      return reply.code(503).send({ error: "Today's Pulse is still being printed. Pull to refresh in a minute.", code: "pulse_unavailable" });
    }
    return result;
  });

  app.post("/pulse/read", { bodyLimit: 1024, config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await gate(request, reply);
    if (!session) return;
    const parsed = readSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "That story reference isn't valid." });
    const streak = await markRead(await deps(() => undefined), { userId: session.sub, ...parsed.data, localDay: parsed.data.day, now: now() });
    if (!streak) return reply.code(404).send({ error: "That story is no longer in Pulse.", code: "pulse_not_found" });
    return { streak };
  });

  app.get("/pulse/saved", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await gate(request, reply);
    if (!session) return;
    const d = await deps(() => undefined);
    return { items: await d.repo.listSaved(session.sub) };
  });

  app.put("/pulse/saved", { bodyLimit: 1024, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await gate(request, reply);
    if (!session) return;
    const parsed = saveSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "That story reference isn't valid." });
    const result = await saveStory(await deps(() => undefined), { userId: session.sub, editionDate: parsed.data.editionDate, itemId: parsed.data.itemId, language: parsed.data.lang, now: now() });
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return { item: result.item };
  });

  app.delete("/pulse/saved/:itemId", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await gate(request, reply);
    if (!session) return;
    const { itemId } = request.params as { itemId: string };
    if (!/^[a-z0-9]{2,40}$/.test(itemId)) return reply.code(400).send({ error: "That story reference isn't valid." });
    const d = await deps(() => undefined);
    await d.repo.unsaveItem(session.sub, itemId);
    return { ok: true };
  });

  app.post("/pulse/spark", { bodyLimit: 1024, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await gate(request, reply);
    if (!session) return;
    const parsed = sparkSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "That story reference isn't valid." });
    const result = await sparkIdea(await deps(() => undefined), { userId: session.sub, editionDate: parsed.data.editionDate, itemId: parsed.data.itemId, language: parsed.data.lang, now: now() });
    if (!result.ok) return reply.code(result.status).send({ error: result.error, code: result.code });
    return { spark: result.spark, remaining: result.remaining };
  });

  app.get("/pulse/sparks", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await gate(request, reply);
    if (!session) return;
    const d = await deps(() => undefined);
    return { sparks: await d.repo.listSparks(session.sub, 30) };
  });

  app.post("/pulse/discuss", { bodyLimit: 40 * 1024, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await gate(request, reply);
    if (!session) return;
    const parsed = discussSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Ask Sophia something about this story." });
    const result = await discussStory(await deps(() => undefined), {
      userId: session.sub,
      editionDate: parsed.data.editionDate,
      itemId: parsed.data.itemId,
      language: parsed.data.lang,
      turns: parsed.data.turns,
      now: now(),
    });
    if (!result.ok) return reply.code(result.status).send({ error: result.error, code: result.code });
    return { reply: result.reply, remaining: result.remaining };
  });
}
