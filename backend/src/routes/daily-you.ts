/**
 * Authenticated "Daily You" routes:
 *   GET  /daily-you/today          Today's shared lesson + hero image (lazy-generated once per day/lang)
 *   GET  /daily-you/history        Past days' cached lessons (paginated by dayKey cursor)
 *   GET  /daily-you/:id/image      Streams or redirects to the lesson's cached image
 *   POST /daily-you/:id/bookmark   Saves/toggles the lesson in the user's SophiaArtifact / My files library
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { requireUser as RequireUserFn } from "../auth.js";
import {
  DailyYouError,
  getTodayDailyLesson,
  listDailyLessonHistory,
  normalizeDailyLanguage,
  readDailyLessonImage,
  toggleDailyLessonBookmark,
  type DailyYouDeps,
} from "../daily-you.js";

export type DailyYouRouteOptions = {
  requireUser?: typeof RequireUserFn;
  deps?: DailyYouDeps;
};

export async function dailyYouRoutes(app: FastifyInstance, options: DailyYouRouteOptions = {}) {
  const auth =
    options.requireUser ??
    (async (req: FastifyRequest, rep: FastifyReply) => (await import("../auth.js")).requireUser(req, rep));

  app.get<{ Querystring: { lang?: string } }>("/daily-you/today", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const lang = normalizeDailyLanguage(request.query?.lang);
    try {
      return await getTodayDailyLesson(session.sub, lang, { ...options.deps, log: request.log });
    } catch (err) {
      if (err instanceof DailyYouError) {
        return reply.code(err.statusCode).send({ error: err.message, code: err.code });
      }
      request.log.warn({ err }, "[daily-you] failed to load today's lesson");
      return reply.code(502).send({ error: "Could not load today's lesson right now. Please try again.", code: "generation_failed" });
    }
  });

  app.get<{ Querystring: { lang?: string; limit?: string; cursor?: string; includeToday?: string } }>(
    "/daily-you/history",
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const lang = normalizeDailyLanguage(request.query?.lang);
      const parsedLimit = request.query?.limit ? Number(request.query.limit) : undefined;
      try {
        return await listDailyLessonHistory(
          session.sub,
          lang,
          {
            limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
            cursor: typeof request.query?.cursor === "string" ? request.query.cursor : undefined,
            includeToday: request.query?.includeToday === "1" || request.query?.includeToday === "true",
          },
          options.deps,
        );
      } catch (err) {
        if (err instanceof DailyYouError) {
          return reply.code(err.statusCode).send({ error: err.message, code: err.code });
        }
        return reply.code(502).send({ error: "Could not load past lessons right now.", code: "storage_failed" });
      }
    },
  );

  app.get<{ Params: { id: string } }>("/daily-you/:id/image", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const id = request.params.id?.trim();
    if (!id || id.length > 80) return reply.code(400).send({ error: "Invalid lesson id." });
    try {
      const media = await readDailyLessonImage(id, options.deps);
      if (!media) return reply.code(404).send({ error: "Image not found." });
      if (media.signedUrl) {
        reply.header("Cache-Control", "private, max-age=300");
        return reply.redirect(media.signedUrl);
      }
      if (media.bytes) {
        reply.header("Content-Type", media.mimeType);
        reply.header("Cache-Control", "private, max-age=86400");
        return reply.send(Buffer.from(media.bytes));
      }
      return reply.code(404).send({ error: "Image not found." });
    } catch (err) {
      if (err instanceof DailyYouError) {
        return reply.code(err.statusCode).send({ error: err.message, code: err.code });
      }
      return reply.code(502).send({ error: "Could not load lesson image." });
    }
  });

  app.post<{ Params: { id: string }; Body: { bookmarked?: boolean } }>(
    "/daily-you/:id/bookmark",
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;
      const id = request.params.id?.trim();
      if (!id || id.length > 80) return reply.code(400).send({ error: "Invalid lesson id." });
      const desired = typeof request.body?.bookmarked === "boolean" ? request.body.bookmarked : undefined;
      try {
        return await toggleDailyLessonBookmark(session.sub, id, desired, options.deps);
      } catch (err) {
        if (err instanceof DailyYouError) {
          return reply.code(err.statusCode).send({ error: err.message, code: err.code });
        }
        return reply.code(502).send({ error: "Could not update bookmark." });
      }
    },
  );
}
