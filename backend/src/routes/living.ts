import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { env } from "../env.js";
import { checkMiniApp, generateLiving, LIVING_KINDS, type LivingCompletion } from "../living-generate.js";
import { validateMiniAppDefinition, validateUiScreen } from "../living-ui-spec.js";
import type { ModelClientConfig } from "../model-provider.js";
import type { RateBucket } from "../rate-limit.js";

export type LivingRouteOptions = {
  requireUser?: typeof requireUser;
  modelConfig?: ModelClientConfig;
  complete?: LivingCompletion;
};

const generateSchema = z.object({
  prompt: z.string().trim().min(2).max(400),
  kind: z.enum(["auto", ...LIVING_KINDS]).optional(),
}).strict();

export async function livingRoutes(app: FastifyInstance, opts: LivingRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const buckets = new Map<string, RateBucket>();
  const modelConfig = opts.modelConfig ?? {
    apiKey: env.SOPHIA_MODEL_API_KEY,
    baseUrl: env.SOPHIA_MODEL_BASE_URL,
    model: env.SOPHIA_MODEL_NAME,
    reasoningEffort: env.SOPHIA_MODEL_REASONING_EFFORT,
  } as ModelClientConfig;

  /** Sophia generates a screen, a theme or a mini-app. Output is validated before it leaves the server. */
  app.post("/living/generate", { bodyLimit: 4 * 1024, config: { rateLimit: { max: 12, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = generateSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Tell Sophia what to build in a few words." });
    const result = await generateLiving({
      userId: session.sub,
      prompt: parsed.data.prompt,
      kind: parsed.data.kind,
      now: Date.now(),
      buckets,
      config: modelConfig,
      complete: opts.complete,
      log: request.log,
    });
    request.log.info({ userId: session.sub, ok: result.ok, kind: result.ok ? result.kind : undefined, source: result.ok ? result.source : undefined }, "living generate");
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return result;
  });

  /** Check a screen or mini-app someone shared, with the same rules the phone uses. */
  app.post("/living/validate", { bodyLimit: 32 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const body = request.body as { screen?: unknown; app?: unknown } | null;
    if (body && body.app !== undefined) {
      const appResult = validateMiniAppDefinition(body.app);
      if (!appResult.ok) return reply.code(422).send({ ok: false, error: appResult.error });
      const run = checkMiniApp(appResult.app);
      if (!run.ok) return reply.code(422).send({ ok: false, error: run.error });
      return { ok: true, app: appResult.app, warnings: run.warnings };
    }
    const screen = validateUiScreen(body?.screen);
    if (!screen.ok) return reply.code(422).send({ ok: false, error: screen.errors[0] });
    return { ok: true, screen: screen.screen, warnings: screen.warnings };
  });
}
