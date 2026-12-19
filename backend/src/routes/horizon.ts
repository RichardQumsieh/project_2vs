import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { env } from "../env.js";
import { isSophiaModelConfigured, type ModelClientConfig } from "../model-provider.js";
import { callSophiaModel } from "../sophia-model.js";
import { searchWeb } from "../sophia-search.js";
import { prismaProfileStore } from "../sophia-profile-store.js";
import { createPlacesService } from "../places-service.js";
import { askAboutPlace, chatSmartPlan } from "../horizon-ai.js";
import {
  applyPersonalisation,
  buildSmartPlan,
  ensureHorizonEdition,
  isPlaceHidden,
  KNOWN_CITIES,
  normalizePlaceKey,
  serializeCity,
  type HorizonDeps,
  type HorizonModel,
  type HorizonNeeds,
  type HorizonRepository,
  type LiveSearchFn,
} from "../horizon-service.js";

export function horizonModelFrom(config: ModelClientConfig): HorizonModel | null {
  if (!isSophiaModelConfigured(config)) return null;
  return async ({ purpose, system, user, maxTokens }) => {
    const result = await callSophiaModel({
      config: { ...config, reasoningEffort: "low" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      responseFormat: { type: "json_object" },
      temperature: 0.35,
      maxTokens,
      timeoutMs: 90_000,
      purpose,
    });
    return result.text;
  };
}

function defaultLiveSearch(): LiveSearchFn | null {
  const braveKey = process.env.BRAVE_SEARCH_API_KEY?.trim() || null;
  const xaiKey = env.SOPHIA_MODEL_API_KEY?.trim() || null;
  if (!braveKey && !xaiKey) return null;
  return async (query) => {
    try {
      const res = await searchWeb({ query }, {
        provider: "auto",
        xai: xaiKey ? { apiKey: xaiKey, baseUrl: env.SOPHIA_MODEL_BASE_URL, model: env.SOPHIA_SEARCH_MODEL || env.SOPHIA_MODEL_NAME } : null,
        braveKey,
        timeoutMs: 12_000,
      });
      return res.items;
    } catch {
      return [];
    }
  };
}

async function lazyRepo(): Promise<HorizonRepository> {
  const { prismaHorizonRepository } = await import("../horizon-store.js");
  return prismaHorizonRepository();
}

async function loadSharedInterestKeywords(userId: string): Promise<string[]> {
  try {
    const store = prismaProfileStore(env.TOTP_ENCRYPTION_KEY);
    const facts = await store.listFacts(userId);
    const keywords: string[] = [];
    for (const fact of facts) {
      if (fact.category === "preferences" || fact.category === "life" || fact.category === "goals") {
        const parts = fact.value
          .split(/[,;/·\n]+/)
          .map((p) => p.trim())
          .filter((p) => p.length >= 3 && p.length <= 30);
        keywords.push(...parts);
      }
    }
    return keywords.slice(0, 12);
  } catch {
    return [];
  }
}

export type HorizonRouteOptions = {
  repo?: HorizonRepository;
  model?: HorizonModel | null;
  liveSearch?: LiveSearchFn | null;
  placesService?: ReturnType<typeof createPlacesService>;
  weatherFetch?: HorizonDeps["weatherFetch"];
  enabled?: boolean;
  now?: () => Date;
  loadInterests?: (userId: string) => Promise<string[]>;
  authenticate?: (request: Parameters<typeof requireUser>[0], reply: FastifyReply) => Promise<{ sub: string } | null>;
};

const editionQuerySchema = z.object({
  city: z.string().max(80).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  personalise: z.enum(["0", "1", "true", "false"]).optional(),
  mood: z.enum(["any", "calm", "lively", "cozy", "outdoors"]).optional(),
  social: z.enum(["any", "solo", "date", "friends", "meet_people"]).optional(),
  time: z.enum(["any", "quick", "half_day", "explore"]).optional(),
  preference: z.enum(["any", "halal", "vegetarian", "quiet_wifi", "accessible"]).optional(),
  budget: z.enum(["any", "free", "budget", "moderate"]).optional(),
  refresh: z.enum(["0", "1", "true", "false"]).optional(),
});

const planBodySchema = z.object({
  city: z.string().max(80).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  budget: z.number().min(0).max(100_000).nullable().optional(),
  scope: z.enum(["all", "city", "country"]).default("all"),
  preferIndoor: z.boolean().optional(),
  personalise: z.boolean().optional(),
}).strict();

const planChatBodySchema = z.object({
  city: z.string().max(80).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  message: z.string().trim().min(1).max(400),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(500) }))
    .max(10)
    .optional(),
  lang: z.enum(["en", "ar"]).default("en"),
}).strict();

const placeAskBodySchema = z.object({
  placeId: z.string().max(120).nullable().optional(),
  googlePlaceId: z.string().max(200).nullable().optional(),
  name: z.string().trim().min(1).max(160),
  address: z.string().max(240).nullable().optional(),
  city: z.string().max(100).nullable().optional(),
  category: z.string().max(60).nullable().optional(),
  website: z.string().max(400).nullable().optional(),
  mapsUrl: z.string().max(500).nullable().optional(),
  rating: z.number().min(0).max(5).nullable().optional(),
  priceLevel: z.number().min(0).max(4).nullable().optional(),
  openingHours: z.string().max(400).nullable().optional(),
  question: z.string().trim().min(2).max(280),
  lang: z.enum(["en", "ar"]).default("en"),
}).strict();

const hideBodySchema = z.object({
  placeKey: z.string().trim().min(1).max(120).optional(),
  googlePlaceId: z.string().max(200).nullable().optional(),
  placeId: z.string().max(120).nullable().optional(),
  id: z.string().max(120).nullable().optional(),
  name: z.string().trim().min(1).max(160),
  category: z.string().max(40).nullable().optional(),
  reason: z.enum(["not_for_me", "visited_wont_return", "too_far", "other"]).default("not_for_me"),
}).strict();

const saveBodySchema = z.object({
  cityKey: z.string().min(2).max(80),
  editionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  itemId: z.string().min(2).max(60),
}).strict();

let schedulerStarted = false;

/** Pre-warms daily Horizon editions for default cities once a day. */
export function startHorizonScheduler(log: (fields: Record<string, unknown>) => void = () => undefined) {
  if (schedulerStarted || !env.HORIZON_ENABLED) return;
  schedulerStarted = true;
  const targets = env.HORIZON_DEFAULT_CITIES.includes(";")
    ? env.HORIZON_DEFAULT_CITIES.split(";").map((s) => s.trim()).filter(Boolean)
    : [env.HORIZON_DEFAULT_CITIES.trim()].filter(Boolean);

  const runWarm = async () => {
    try {
      const repo = await lazyRepo();
      const model = horizonModelFrom({
        apiKey: env.SOPHIA_MODEL_API_KEY,
        baseUrl: env.SOPHIA_MODEL_BASE_URL,
        model: env.SOPHIA_MODEL_NAME,
      });
      const liveSearch = defaultLiveSearch();
      const placesService = createPlacesService({ googleApiKey: env.GOOGLE_PLACES_API_KEY, photoSigningSecret: env.JWT_SECRET });
      for (const city of targets.slice(0, 5)) {
        const res = await ensureHorizonEdition({ repo, model, liveSearch, placesService }, { city });
        log({ event: "horizon_warm", cityKey: res.edition.cityKey, date: res.edition.date, mode: res.edition.mode, cached: res.cached });
      }
    } catch (error) {
      log({ event: "horizon_warm_failed", error: error instanceof Error ? error.message : String(error) });
    }
  };

  const timer = setInterval(() => { void runWarm(); }, 60 * 60_000);
  timer.unref?.();
}

export async function horizonRoutes(app: FastifyInstance, options: HorizonRouteOptions = {}) {
  const enabled = options.enabled ?? env.HORIZON_ENABLED;
  const auth = options.authenticate ?? requireUser;
  const loadInterests = options.loadInterests ?? loadSharedInterestKeywords;
  const placesService = options.placesService ?? createPlacesService({ googleApiKey: env.GOOGLE_PLACES_API_KEY, photoSigningSecret: env.JWT_SECRET });

  const getDeps = async (): Promise<HorizonDeps> => ({
    repo: options.repo ?? (await lazyRepo()),
    model: options.model !== undefined
      ? options.model
      : horizonModelFrom({
          apiKey: env.SOPHIA_MODEL_API_KEY,
          baseUrl: env.SOPHIA_MODEL_BASE_URL,
          model: env.SOPHIA_SEARCH_MODEL || env.SOPHIA_MODEL_NAME,
        }),
    liveSearch: options.liveSearch !== undefined ? options.liveSearch : defaultLiveSearch(),
    placesService,
    weatherFetch: options.weatherFetch,
    now: options.now,
  });

  app.get("/horizon/cities", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    return { cities: KNOWN_CITIES.map((c) => serializeCity(c)) };
  });

  app.get(
    "/horizon/edition",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      if (!enabled) return reply.code(404).send({ error: "Horizon is disabled on this server" });
      const session = await auth(request, reply);
      if (!session) return;
      const parsed = editionQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid query" });

      const deps = await getDeps();
      const host = (request.headers["x-forwarded-host"] ?? request.headers.host ?? "") as string;
      const firstHost = host.split(",")[0]?.trim();
      const proto = ((request.headers["x-forwarded-proto"] ?? "") as string).split(",")[0]?.trim() || "https";
      const publicOrigin = env.API_PUBLIC_ORIGIN || (firstHost ? `${proto}://${firstHost}` : null);
      const { edition, cached } = await ensureHorizonEdition(deps, {
        city: parsed.data.city,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        forceRefresh: parsed.data.refresh === "1" || parsed.data.refresh === "true",
        publicOrigin,
      });

      const wantPersonal = parsed.data.personalise === "1" || parsed.data.personalise === "true";
      const [interests, saved, hiddenPlaces] = await Promise.all([
        wantPersonal ? loadInterests(session.sub) : Promise.resolve([]),
        deps.repo.listSaved(session.sub),
        deps.repo.listHidden ? deps.repo.listHidden(session.sub).catch(() => []) : Promise.resolve([]),
      ]);
      const needs: HorizonNeeds = {
        mood: parsed.data.mood,
        social: parsed.data.social,
        time: parsed.data.time,
        preference: parsed.data.preference,
        budget: parsed.data.budget,
      };
      const items = applyPersonalisation(edition.document.items, interests, needs, hiddenPlaces);

      return {
        date: edition.date,
        cityKey: edition.cityKey,
        mode: edition.mode,
        cached,
        personalised: wantPersonal && interests.length > 0,
        generatedAt: edition.generatedAt.toISOString(),
        document: {
          ...edition.document,
          city: serializeCity(edition.document.city),
          items,
        },
        savedIds: saved.map((s) => s.itemId),
        hiddenPlaces,
        cities: KNOWN_CITIES.map((c) => serializeCity(c)),
      };
    },
  );

  app.post(
    "/horizon/plan",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      if (!enabled) return reply.code(404).send({ error: "Horizon is disabled on this server" });
      const session = await auth(request, reply);
      if (!session) return;
      const parsed = planBodySchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid plan request" });

      const deps = await getDeps();
      const { edition } = await ensureHorizonEdition(deps, {
        city: parsed.data.city,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
      });
      const [interests, hiddenPlaces] = await Promise.all([
        parsed.data.personalise ? loadInterests(session.sub) : Promise.resolve([]),
        deps.repo.listHidden ? deps.repo.listHidden(session.sub).catch(() => []) : Promise.resolve([]),
      ]);
      const visibleDoc = hiddenPlaces.length
        ? { ...edition.document, items: edition.document.items.filter((i) => !isPlaceHidden(i, hiddenPlaces)) }
        : edition.document;
      return buildSmartPlan(visibleDoc, {
        budget: parsed.data.budget,
        scope: parsed.data.scope,
        preferIndoor: parsed.data.preferIndoor,
        interestKeywords: interests,
      });
    },
  );

  app.post(
    "/horizon/plan/chat",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      if (!enabled) return reply.code(404).send({ error: "Horizon is disabled on this server" });
      const session = await auth(request, reply);
      if (!session) return;
      const parsed = planChatBodySchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid plan chat request" });

      const deps = await getDeps();
      const { edition } = await ensureHorizonEdition(deps, {
        city: parsed.data.city,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
      });
      const hiddenPlaces = deps.repo.listHidden ? await deps.repo.listHidden(session.sub).catch(() => []) : [];
      return chatSmartPlan(deps, {
        userId: session.sub,
        document: edition.document,
        hiddenPlaces,
        message: parsed.data.message,
        history: parsed.data.history,
        lang: parsed.data.lang,
      });
    },
  );

  app.post(
    "/horizon/place/ask",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      if (!enabled) return reply.code(404).send({ error: "Horizon is disabled on this server" });
      const session = await auth(request, reply);
      if (!session) return;
      const parsed = placeAskBodySchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid place question" });

      const deps = await getDeps();
      return askAboutPlace(deps, {
        userId: session.sub,
        ...parsed.data,
      });
    },
  );

  app.get("/horizon/hidden", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const deps = await getDeps();
    const hidden = deps.repo.listHidden ? await deps.repo.listHidden(session.sub) : [];
    return { hidden };
  });

  app.post("/horizon/hidden", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const parsed = hideBodySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid hide place request" });
    const deps = await getDeps();
    if (!deps.repo.hidePlace) return reply.code(501).send({ error: "Hide place not supported" });
    const placeKey = parsed.data.placeKey || normalizePlaceKey(parsed.data);
    const hidden = await deps.repo.hidePlace(session.sub, {
      placeKey,
      name: parsed.data.name,
      category: parsed.data.category ?? null,
      reason: parsed.data.reason,
    });
    return { hidden };
  });

  app.delete("/horizon/hidden/:placeKey", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const placeKey = decodeURIComponent((request.params as { placeKey?: string }).placeKey ?? "");
    if (!placeKey) return reply.code(400).send({ error: "Missing placeKey" });
    const deps = await getDeps();
    const removed = deps.repo.unhidePlace ? await deps.repo.unhidePlace(session.sub, placeKey) : false;
    return { removed };
  });

  app.get("/horizon/saved", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const deps = await getDeps();
    return { saved: await deps.repo.listSaved(session.sub) };
  });

  app.post("/horizon/save", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const parsed = saveBodySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid save request" });

    const deps = await getDeps();
    const edition = await deps.repo.findEdition(parsed.data.cityKey, parsed.data.editionDate);
    const item = edition?.document.items.find((i) => i.id === parsed.data.itemId);
    if (!item) return reply.code(404).send({ error: "Activity not found in that edition" });

    const saved = await deps.repo.saveItem(session.sub, {
      itemId: item.id,
      cityKey: parsed.data.cityKey,
      editionDate: parsed.data.editionDate,
      item,
    });
    return { saved };
  });

  app.delete("/horizon/save/:itemId", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const itemId = (request.params as { itemId?: string }).itemId ?? "";
    if (!itemId) return reply.code(400).send({ error: "Missing itemId" });
    const deps = await getDeps();
    const removed = await deps.repo.deleteSaved(session.sub, itemId);
    return { removed };
  });
}
