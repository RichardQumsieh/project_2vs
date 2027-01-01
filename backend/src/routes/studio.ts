import type { FastifyInstance } from "fastify";
import crypto from "node:crypto";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { env } from "../env.js";
import type { ModelClientConfig } from "../model-provider.js";
import type { RateBucket } from "../rate-limit.js";
import { generateStudio, type StudioCompletion } from "../studio-generate.js";
import { SKETCH_IMAGE_MAX_CHARS, generateSketch3d, type SketchCompletion } from "../studio-sketch.js";
import {
  PrismaUsageLedgerStore,
  actualChatTurnCredits,
  estimateChatTurnCost,
  type UsageLedgerStore,
} from "../usage-ledger.js";
import { estimateTokens } from "../usage-meter.js";

export type StudioRouteOptions = {
  requireUser?: typeof requireUser;
  modelConfig?: ModelClientConfig;
  complete?: StudioCompletion;
  completeSketch?: SketchCompletion;
  visionModel?: string;
  ledger?: UsageLedgerStore;
  db?: typeof prisma;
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
  const db = opts.db ?? prisma;
  const explicitLedger = Boolean(opts.ledger);
  const ledger: UsageLedgerStore = opts.ledger ?? new PrismaUsageLedgerStore(db);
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

    const isEdit = Boolean(parsed.data.files);
    const filesChars = parsed.data.files ? Object.values(parsed.data.files).reduce((sum, v) => sum + v.length, 0) : 0;
    const historyChars = (parsed.data.history ?? []).reduce((sum, h) => sum + h.text.length, 0);
    const estimatedInputTokens = estimateTokens(parsed.data.prompt.length + filesChars + historyChars + 4_000);
    const estimate = estimateChatTurnCost({
      estimatedInputTokens,
      maxOutputTokens: isEdit ? 6_000 : 12_000,
      maxContinuations: 0,
    });

    let reservationId: string | null = null;
    let reservedCredits = 0;
    try {
      const reserved = await ledger.reserve({
        userId: session.sub,
        kind: "chat",
        referenceId: "studio:" + crypto.randomUUID(),
        estimatedCredits: estimate.estimatedCredits,
        meta: { feature: "living-studio", mode: isEdit ? "edit" : "create" },
        now: new Date(),
      });
      if (!reserved.ok) {
        return reply.code(402).send({
          error: reserved.message,
          code: reserved.code,
          availableCredits: reserved.availableCredits,
          requiredCredits: reserved.requiredCredits,
        });
      }
      reservationId = reserved.reservation.id;
      reservedCredits = reserved.reservation.estimatedCredits;
    } catch (err) {
      if (explicitLedger) throw err;
      request.log.warn({ err }, "studio usage reserve skipped (usage tables unavailable)");
    }

    let aborted = false;
    const onClose = () => { if (!reply.sent) aborted = true; };
    request.raw.on("close", onClose);

    try {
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

      const shouldRefund = !result.ok || aborted;
      let creditsCharged = 0;
      if (reservationId) {
        const inputTokens = result.ok && result.usage ? result.usage.inputTokens : estimatedInputTokens;
        const outputTokens = result.ok && result.usage ? result.usage.outputTokens : (result.ok ? estimateTokens(result.bytes) : 0);
        const actual = shouldRefund ? 0 : Math.min(reservedCredits, actualChatTurnCredits({ inputTokens, outputTokens }));
        creditsCharged = actual;
        await ledger.settle({
          reservationId,
          actualCredits: actual,
          status: shouldRefund ? "refunded" : "settled",
          summary: shouldRefund ? "Living Studio generation failed (refunded)" : `Living Studio ${isEdit ? "edit" : "app build"} (${actual} credits)`,
          now: new Date(),
        }).catch((err) => request.log.warn({ err, reservationId }, "studio usage settle failed"));
      }

      if (!result.ok) return reply.code(result.status).send({ error: result.error });
      return { ...result, creditsCharged };
    } catch (err) {
      if (reservationId) {
        await ledger.settle({
          reservationId,
          actualCredits: 0,
          status: "refunded",
          summary: "Living Studio generation error (refunded)",
          now: new Date(),
        }).catch(() => undefined);
      }
      throw err;
    } finally {
      request.raw.off("close", onClose);
    }
  });

  /** Sketch to 3D: a finger sketch and/or a prompt become a live three.js scene (a Studio app). */
  app.post("/studio/sketch3d", { bodyLimit: 2 * 1024 * 1024, config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = sketchSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Draw something or describe it first." });

    const estimatedInputTokens = estimateTokens((parsed.data.prompt?.length ?? 0) + 5_000);
    const estimate = estimateChatTurnCost({
      estimatedInputTokens,
      maxOutputTokens: 10_000,
      maxContinuations: 0,
    });

    let reservationId: string | null = null;
    let reservedCredits = 0;
    try {
      const reserved = await ledger.reserve({
        userId: session.sub,
        kind: "chat",
        referenceId: "sketch3d:" + crypto.randomUUID(),
        estimatedCredits: estimate.estimatedCredits,
        meta: { feature: "living-studio-sketch3d" },
        now: new Date(),
      });
      if (!reserved.ok) {
        return reply.code(402).send({
          error: reserved.message,
          code: reserved.code,
          availableCredits: reserved.availableCredits,
          requiredCredits: reserved.requiredCredits,
        });
      }
      reservationId = reserved.reservation.id;
      reservedCredits = reserved.reservation.estimatedCredits;
    } catch (err) {
      if (explicitLedger) throw err;
      request.log.warn({ err }, "sketch3d usage reserve skipped (usage tables unavailable)");
    }

    let aborted = false;
    const onClose = () => { if (!reply.sent) aborted = true; };
    request.raw.on("close", onClose);

    try {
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

      const shouldRefund = !result.ok || aborted;
      let creditsCharged = 0;
      if (reservationId) {
        const inputTokens = result.ok && result.usage ? result.usage.inputTokens : estimatedInputTokens;
        const outputTokens = result.ok && result.usage ? result.usage.outputTokens : (result.ok ? estimateTokens(result.bytes) : 0);
        const actual = shouldRefund ? 0 : Math.min(reservedCredits, actualChatTurnCredits({ inputTokens, outputTokens }));
        creditsCharged = actual;
        await ledger.settle({
          reservationId,
          actualCredits: actual,
          status: shouldRefund ? "refunded" : "settled",
          summary: shouldRefund ? "Living Studio 3D scene failed (refunded)" : `Living Studio 3D scene (${actual} credits)`,
          now: new Date(),
        }).catch((err) => request.log.warn({ err, reservationId }, "sketch3d usage settle failed"));
      }

      if (!result.ok) return reply.code(result.status).send({ error: result.error });
      return { ...result, creditsCharged };
    } catch (err) {
      if (reservationId) {
        await ledger.settle({
          reservationId,
          actualCredits: 0,
          status: "refunded",
          summary: "Living Studio 3D scene error (refunded)",
          now: new Date(),
        }).catch(() => undefined);
      }
      throw err;
    } finally {
      request.raw.off("close", onClose);
    }
  });
}
