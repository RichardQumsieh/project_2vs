import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { ROOM_LIMITS, ROOM_TEMPLATES } from "../agent-deal-room.js";
import { runResearch, ResearchRefused, type ResearchDeps } from "../deal-room-research.js";
import { env } from "../env.js";
import { resolveModelMode, type ModelClientConfig } from "../model-provider.js";
import { consumeRateLimit, type RateBucket } from "../rate-limit.js";
import { callSophiaModel } from "../sophia-model.js";
import { profilePromptBlock } from "../sophia-interview.js";
import { profileForPrompt, type ProfileStore } from "../sophia-profile-store.js";
import { searchAvailability, searchWeb, type SearchConfig } from "../sophia-search.js";

export type DealRoomRouteOptions = {
  requireUser?: typeof requireUser;
  search?: SearchConfig;
  modelConfig?: ModelClientConfig;
  /** Tests: replace search and/or the model completion. */
  deps?: Partial<ResearchDeps>;
  /** Tests: the owner's profile store (facts marked "deals" join the research prompt). */
  profileStore?: ProfileStore;
};

const text = (max: number) => z.string().trim().min(1).max(max);
const researchSchema = z.object({
  roomId: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
  template: z.enum(ROOM_TEMPLATES.map((t) => t.id) as [string, ...string[]]),
  goal: text(ROOM_LIMITS.goal),
  subject: z.object({ name: text(ROOM_LIMITS.name), kind: z.enum(["person", "thing", "organisation"]) }).strict().nullable(),
  consent: z.boolean(),
  criteria: z.array(text(ROOM_LIMITS.criterion)).min(1).max(ROOM_LIMITS.criteria),
  queries: z.array(text(200)).max(ROOM_LIMITS.queriesPerRound),
  knownUrls: z.array(z.string().max(1000)).max(120),
  // There is deliberately no "private" tier here: private knowledge can't even be expressed.
  knowledge: z.array(z.object({ title: text(80), body: text(1200), tier: z.enum(["public", "shareable"]) }).strict()).max(20),
}).strict();

const HOUR = 60 * 60 * 1000;
export const RESEARCH_RATE = { perHour: 20 } as const;

export async function dealRoomRoutes(app: FastifyInstance, opts: DealRoomRouteOptions = {}) {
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

  /** What research can do on this server, so the app can say so up front. */
  app.get("/deal-rooms/capabilities", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    return { search: opts.deps?.searchAvailable ? opts.deps.searchAvailable() : searchAvailability(searchConfig).web, model: Boolean(opts.deps?.complete) || modelReal() };
  });

  /** One bounded research round. The phone decides when (only while someone has the room open). */
  app.post("/deal-rooms/research", { bodyLimit: 48 * 1024, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = researchSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "That research request isn't valid." });
    const rate = consumeRateLimit(buckets, session.sub, RESEARCH_RATE.perHour, HOUR, Date.now());
    if (!rate.ok) return reply.code(429).send({ error: "Research limit reached for now. Try again later.", retryAfterMs: rate.retryAfterMs });
    // Only facts the owner marked "deals" may shape research; private profile facts never leave their own Sophia.
    const owner = profilePromptBlock(await profileForPrompt(session.sub, opts.profileStore), "deals");
    const withOwner = (system: string) => owner ? system + "\n\n" + owner + "\nUse this only to judge what matters to the person you work for. Do not quote it in findings." : system;
    const deps: ResearchDeps = {
      searchAvailable: opts.deps?.searchAvailable ?? (() => searchAvailability(searchConfig).web),
      search: opts.deps?.search ?? ((input) => searchWeb(input, searchConfig)),
      complete: opts.deps?.complete ? (prompt) => opts.deps!.complete!({ ...prompt, system: withOwner(prompt.system) }) : (modelReal()
        ? async ({ system, user }) => (await callSophiaModel({
          purpose: "deal-room",
          config: modelConfig,
          log: request.log,
          temperature: 0.2,
          maxTokens: 2_000,
          responseFormat: { type: "json_object" },
          messages: [{ role: "system", content: withOwner(system) }, { role: "user", content: user }],
        })).text
        : undefined),
    };
    try {
      const body = parsed.data as Parameters<typeof runResearch>[0];
      const result = await runResearch(body, deps);
      request.log.info({ userId: session.sub, searches: result.searches, findings: result.findings.length, degraded: result.degraded }, "deal room research");
      return result;
    } catch (error) {
      if (error instanceof ResearchRefused) return reply.code(error.status).send({ error: error.message });
      throw error;
    }
  });
}
