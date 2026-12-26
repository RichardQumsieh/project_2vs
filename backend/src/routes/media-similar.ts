import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { env } from "../env.js";
import {
  createDefaultSimilarProvider,
  createDefaultVisionClassifier,
  generateSimilarImage,
  SimilarImageError,
  type SimilarImageDeps,
} from "../media-similar.js";

const bodySchema = z.object({
  image: z.string().min(1),
  aspectRatio: z.enum(["1:1", "16:9", "9:16", "4:3", "3:4"]).optional(),
  hint: z.string().max(240).optional(),
});

export async function mediaSimilarRoutes(app: FastifyInstance) {
  app.post(
    "/media/similar",
    {
      bodyLimit: 5 * 1024 * 1024,
      config: {
        rateLimit: {
          max: 12,
          timeWindow: "1 minute",
        },
      },
    },
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;

      if (!env.SOPHIA_MEDIA_ENABLED) {
        return reply.code(503).send({
          code: "media_unconfigured",
          error: "AI image generation is disabled on this server.",
        });
      }

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: "invalid_image",
          error: "Provide a valid photo to generate a similar image.",
        });
      }

      const deps: SimilarImageDeps = {
        provider: createDefaultSimilarProvider({
          apiKey: env.SOPHIA_MEDIA_API_KEY || env.SOPHIA_MODEL_API_KEY,
          baseUrl: env.SOPHIA_MEDIA_BASE_URL || env.SOPHIA_MODEL_BASE_URL,
        }),
        classifier: createDefaultVisionClassifier(
          {
            apiKey: env.SOPHIA_MODEL_API_KEY,
            baseUrl: env.SOPHIA_MODEL_BASE_URL,
            model: env.SOPHIA_VISION_MODEL || env.SOPHIA_MODEL_NAME,
            reasoningEffort: env.SOPHIA_MODEL_REASONING_EFFORT,
          },
          {
            info: (fields, message) => request.log.info(fields, message),
            warn: (fields, message) => request.log.warn(fields, message),
          },
        ),
      };

      try {
        const result = await generateSimilarImage(session.sub, parsed.data, deps);
        return result;
      } catch (error) {
        if (error instanceof SimilarImageError) {
          return reply.code(error.statusCode).send({
            code: error.code,
            restricted: error.code === "image_restricted",
            error: error.message,
          });
        }
        request.log.warn({ err: error }, "media-similar failed");
        return reply.code(502).send({
          code: "media_failed",
          error: "Could not generate a similar image right now.",
        });
      }
    },
  );
}
