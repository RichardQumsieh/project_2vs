import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { env } from "../env.js";
import type { ModelClientConfig } from "../model-provider.js";
import type { RateBucket } from "../rate-limit.js";
import { generateStudio, type StudioCompletion } from "../studio-generate.js";
import { SKETCH_IMAGE_MAX_CHARS, generateSketch3d, type SketchCompletion } from "../studio-sketch.js";

export type StudioRouteOptions = {
  requireUser?: typeof requireUser;
  modelConfig?: ModelClientConfig;
  complete?: StudioCompletion;
  completeSketch?: SketchCompletion;
  visionModel?: string;
};

const generateSchema = z.object({
  prompt: z.string().trim().min(2).max(2_000),
  name: z.string().max(60).optional(),
  files: z.record(z.string(), z.string()).optional(),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(4_000) }).strict()).max(40).optional(),
}).strict();

const sketchSchema = z.object({
  prompt: z.string().max(2_000).optional(),
  image: z.string().max(SKETCH_IMAGE_MAX_CHARS).nullish(),
}).strict();

export async function studioRoutes(app: FastifyInstance, opts: StudioRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const buckets = new Map<string, RateBucket>();
  const modelConfig = opts.modelConfig ?? {
    apiKey: env.SOPHIA_MODEL_API_KEY,
    baseUrl: env.SOPHIA_MODEL_BASE_URL,
    model: env.SOPHIA_MODEL_NAME,
    reasoningEffort: env.SOPHIA_MODEL_REASONING_EFFORT,
  } as ModelClientConfig;

  /** Living Studio: Sophia writes or edits a whole web app. Output is validated before it leaves the server. */
  app.post("/studio/generate", { bodyLimit: 1024 * 1024, config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = generateSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Tell Sophia what to build or change in a few words." });
    const result = await generateStudio({
      userId: session.sub,
      prompt: parsed.data.prompt,
      name: parsed.data.name,
      files: parsed.data.files,
      history: parsed.data.history,
      now: Date.now(),
      buckets,
      config: modelConfig,
      complete: opts.complete,
      log: request.log,
    });
    request.log.info({ userId: session.sub, ok: result.ok, mode: result.ok ? result.mode : undefined, source: result.ok ? result.source : undefined, bytes: result.ok ? result.bytes : undefined }, "studio generate");
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return result;
  });

  /** Sketch to 3D: a finger sketch and/or a prompt become a live three.js scene (a Studio app). Never just fails. */
  app.post("/studio/sketch3d", { bodyLimit: 2 * 1024 * 1024, config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = sketchSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Draw something or describe it first." });
    const result = await generateSketch3d({
      userId: session.sub,
      prompt: parsed.data.prompt,
      image: parsed.data.image,
      now: Date.now(),
      buckets,
      config: { ...modelConfig, visionModel: opts.visionModel ?? env.SOPHIA_VISION_MODEL },
      complete: opts.completeSketch,
      log: request.log,
    });
    request.log.info({ userId: session.sub, ok: result.ok, source: result.ok ? result.source : undefined, bytes: result.ok ? result.bytes : undefined }, "studio sketch3d");
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return result;
  });
}
