import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import {
  TtsCache,
  TtsError,
  resolveTtsConfig,
  synthesizeSpeech,
  ttsAvailable,
  type DailyBudget,
  type TtsConfig,
} from "../voice-tts.js";
import {
  SttError,
  resolveSttConfig,
  sttAvailable,
  transcribeSpeech,
  type DailySttBudget,
  type SttConfig,
} from "../voice-stt.js";

export type VoiceRouteOptions = {
  requireUser?: typeof requireUser;
  config?: TtsConfig;
  sttConfig?: SttConfig;
  cache?: TtsCache;
};

const ttsSchema = z.object({
  text: z.string().min(1).max(1_500),
  language: z.string().max(12).optional(),
  persona: z.enum(["masculine", "feminine"]).optional(),
  emotion: z.string().max(24).optional(),
}).strict();

const sttSchema = z.object({
  audio: z.string().min(16).max(14_000_000),
  mime: z.string().max(64).optional(),
  language: z.string().max(12).optional(),
}).strict();

/** Cloud neural TTS and STT for Sophia & Oscar. */
export async function voiceRoutes(app: FastifyInstance, opts: VoiceRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const config = opts.config ?? resolveTtsConfig(process.env);
  const sttConfig = opts.sttConfig ?? resolveSttConfig(process.env);
  const cache = opts.cache ?? new TtsCache();
  const budget: DailyBudget = new Map();
  const sttBudget: DailySttBudget = new Map();

  app.get("/voice/status", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    return {
      available: ttsAvailable(config),
      provider: ttsAvailable(config) ? config.provider : "off",
      sttAvailable: sttAvailable(sttConfig),
      sttProvider: sttAvailable(sttConfig) ? sttConfig.provider : "off",
    };
  });

  app.post("/voice/tts", { bodyLimit: 16 * 1024, config: { rateLimit: { max: 90, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = ttsSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Send up to 1500 characters of text to speak.", code: "tts_bad_request" });
    try {
      const audio = await synthesizeSpeech({ ...parsed.data, userId: session.sub, config, cache, budget });
      return {
        audio: audio.audio.toString("base64"),
        mime: audio.mime,
        chars: audio.chars,
        times: audio.times,
        duration: audio.duration,
        voice: audio.voice,
        language: audio.language,
        style: audio.style,
        provider: audio.provider,
        cached: audio.cached,
      };
    } catch (error) {
      if (error instanceof TtsError) {
        if (error.status >= 500) request.log.warn({ code: error.code, userId: session.sub }, "voice tts failed");
        return reply.code(error.status).send({ error: error.message, code: error.code });
      }
      request.log.error({ err: error }, "voice tts crashed");
      return reply.code(502).send({ error: "Sophia's voice failed.", code: "tts_failed" });
    }
  });

  app.post("/voice/stt", { bodyLimit: 15 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = sttSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Send a valid base64 audio recording.", code: "stt_bad_request" });
    try {
      const result = await transcribeSpeech({ ...parsed.data, userId: session.sub, config: sttConfig, budget: sttBudget });
      return result;
    } catch (error) {
      if (error instanceof SttError) {
        if (error.status >= 500) request.log.warn({ code: error.code, userId: session.sub }, "voice stt failed");
        return reply.code(error.status).send({ error: error.message, code: error.code });
      }
      request.log.error({ err: error }, "voice stt crashed");
      return reply.code(502).send({ error: "Voice transcription failed.", code: "stt_failed" });
    }
  });
}
