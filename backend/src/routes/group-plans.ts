import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { GROUP_LIMITS } from "../agent-consensus.js";
import { suggestVenues, type VenueDeps } from "../group-venues.js";
import { env } from "../env.js";
import { resolveModelMode, type ModelClientConfig } from "../model-provider.js";
import { consumeRateLimit, type RateBucket } from "../rate-limit.js";
import { callSophiaModel } from "../sophia-model.js";
import { searchAvailability, searchWeb, type SearchConfig } from "../sophia-search.js";

/**
 * Group plans travel E2EE between phones (PM1GRP). The server only helps with place ideas, from the
 * plan's title, goal, area and budget. It never sees members, preferences, scores or votes.
 */

export type GroupPlanRouteOptions = {
  requireUser?: typeof requireUser;
  search?: SearchConfig;
  modelConfig?: ModelClientConfig;
  deps?: Partial<VenueDeps>;
};

const text = (max: number) => z.string().trim().min(1).max(max);
const venuesSchema = z.object({
  title: text(GROUP_LIMITS.title),
  goal: text(GROUP_LIMITS.goal).optional(),
  area: text(GROUP_LIMITS.area).optional(),
  budget: z.object({ amount: z.number().min(0).max(GROUP_LIMITS.maxAmount), currency: z.string().regex(/^[A-Za-z]{3}$/) }).strict().nullable().optional(),
  exclude: z.array(text(GROUP_LIMITS.place)).max(GROUP_LIMITS.venues).optional(),
}).strict();

const HOUR = 60 * 60 * 1000;
export const VENUE_RATE = { perHour: 20 } as const;

export async function groupPlanRoutes(app: FastifyInstance, opts: GroupPlanRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const buckets = new Map<string, RateBucket>();
  const searchConfig: SearchConfig = opts.search ?? {
    provider: env.SOPHIA_SEARCH_PROVIDER,
    xai: { apiKey: env.SOPHIA_MODEL_API_KEY, baseUrl: env.SOPHIA_MODEL_BASE_URL, model: env.SOPHIA_SEARCH_MODEL || env.SOPHIA_MODEL_NAME },
    braveKey: env.BRAVE_SEARCH_API_KEY ?? null,
  };
  const modelConfig = opts.modelConfig ?? {
    apiKey: env.SOPHIA_MODEL_API_KEY,
    baseUrl: env.SOPHIA_MODEL_BASE_URL,
    model: env.SOPHIA_MODEL_NAME,
    reasoningEffort: env.SOPHIA_MODEL_REASONING_EFFORT,
  } as ModelClientConfig;
  const modelReal = () => resolveModelMode(modelConfig) === "real";

  app.get("/group-plans/capabilities", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    return { venues: Boolean(opts.deps?.complete) || modelReal(), search: opts.deps?.searchAvailable ? opts.deps.searchAvailable() : searchAvailability(searchConfig).web };
  });

  app.post("/group-plans/venues", { bodyLimit: 16 * 1024, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = venuesSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "That place request isn't valid." });
    const rate = consumeRateLimit(buckets, session.sub, VENUE_RATE.perHour, HOUR, Date.now());
    if (!rate.ok) return reply.code(429).send({ error: "Place ideas limit reached for now. Add places by hand or try later.", retryAfterMs: rate.retryAfterMs });
    const deps: VenueDeps = {
      searchAvailable: opts.deps?.searchAvailable ?? (() => searchAvailability(searchConfig).web),
      search: opts.deps?.search ?? ((input) => searchWeb(input, searchConfig)),
      complete: opts.deps?.complete ?? (modelReal()
        ? async ({ system, user }) => (await callSophiaModel({
          purpose: "group-plan",
          config: modelConfig,
          log: request.log,
          temperature: 0.3,
          maxTokens: 1_500,
          responseFormat: { type: "json_object" },
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
        })).text
        : undefined),
      random: opts.deps?.random,
    };
    const body = parsed.data;
    const result = await suggestVenues({ ...body, budget: body.budget ? { amount: body.budget.amount, currency: body.budget.currency.toUpperCase() } : null }, deps);
    request.log.info({ userId: session.sub, venues: result.venues.length, mode: result.mode }, "group plan venues");
    return result;
  });
}
