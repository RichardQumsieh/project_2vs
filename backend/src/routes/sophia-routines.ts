/**
 * Manage natural-language routines & watch-style alerts for 3D character chats.
 *
 *   GET    /sophia/routines           list user's routines + usage caps
 *   POST   /sophia/routines           create a routine from natural language or cron
 *   PATCH  /sophia/routines/:id       pause/resume or edit schedule/title/prompt
 *   DELETE /sophia/routines/:id       delete a routine
 *   POST   /sophia/routines/:id/run   trigger an immediate run (rate-limited)
 */

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { env } from "../env.js";
import { decryptMemoryText, encryptMemoryText } from "../sophia-memory.js";
import {
  ROUTINE_LIMITS,
  RoutineError,
  assertModestFrequency,
  computeNextCronRun,
  normalizeTimeZone,
  parseNaturalSchedule,
  runDueRoutines,
  type RoutineExecutionDeps,
  type WatchConfig,
} from "../sophia-routines.js";

export type SophiaRoutineRouteOptions = {
  requireUser?: typeof requireUser;
  db?: typeof prisma;
  encryptionKey?: string;
  executionDeps?: RoutineExecutionDeps;
};

const createSchema = z.object({
  text: z.string().trim().min(3).max(600),
  title: z.string().trim().min(1).max(80).optional(),
  timeZone: z.string().trim().max(64).optional(),
  cronExpr: z.string().trim().max(60).optional(),
  kind: z.enum(["schedule", "watch"]).optional(),
  conversationId: z.string().uuid().optional(),
});

const patchSchema = z.object({
  status: z.enum(["active", "paused"]).optional(),
  title: z.string().trim().min(1).max(80).optional(),
  text: z.string().trim().min(3).max(600).optional(),
  timeZone: z.string().trim().max(64).optional(),
  cronExpr: z.string().trim().max(60).optional(),
});

export function sophiaRoutineRoutes(options: SophiaRoutineRouteOptions = {}) {
  const authenticate = options.requireUser ?? requireUser;
  const db = options.db ?? prisma;
  const key = options.encryptionKey ?? env.TOTP_ENCRYPTION_KEY;

  function enc(text: string): string { return encryptMemoryText(text, key); }
  function dec(cipher: string | null): string | null {
    if (!cipher) return null;
    try { return decryptMemoryText(cipher, key); } catch { return null; }
  }

  function present(row: {
    id: string;
    title: string;
    kind: string;
    scheduleText: string;
    cronExpr: string;
    timeZone: string;
    promptCiphertext: string;
    watchConfig: unknown;
    status: string;
    nextRunAt: Date;
    lastRunAt: Date | null;
    lastStatus: string | null;
    lastResultCiphertext: string | null;
    runCount: number;
    maxRunsPerDay: number;
    runsToday: number;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      title: row.title,
      kind: row.kind === "watch" ? "watch" : "schedule",
      scheduleText: row.scheduleText,
      cronExpr: row.cronExpr,
      timeZone: row.timeZone,
      prompt: dec(row.promptCiphertext) ?? "",
      watchConfig: row.watchConfig as WatchConfig | null,
      status: row.status === "paused" ? "paused" : "active",
      nextRunAt: row.nextRunAt.toISOString(),
      lastRunAt: row.lastRunAt ? row.lastRunAt.toISOString() : null,
      lastStatus: row.lastStatus,
      lastResult: dec(row.lastResultCiphertext),
      runCount: row.runCount,
      maxRunsPerDay: row.maxRunsPerDay,
      runsToday: row.runsToday,
      createdAt: row.createdAt.toISOString(),
    };
  }

  return async function register(app: FastifyInstance) {
    app.get("/sophia/routines", async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const rows = await db.sophiaRoutine.findMany({
        where: { userId: session.sub },
        orderBy: [{ status: "asc" }, { nextRunAt: "asc" }],
        take: ROUTINE_LIMITS.maxRoutinesPerUser + 5,
      });
      const watchCount = rows.filter((r) => r.kind === "watch").length;
      return {
        routines: rows.map(present),
        limits: {
          count: rows.length,
          maxRoutines: ROUTINE_LIMITS.maxRoutinesPerUser,
          watchCount,
          maxWatchRoutines: ROUTINE_LIMITS.maxWatchRoutinesPerUser,
        },
      };
    });

    app.post(
      "/sophia/routines",
      { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
      async (request, reply) => {
        const session = await authenticate(request, reply);
        if (!session) return;
        reply.header("Cache-Control", "no-store");

        const parsed = createSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({ error: "Describe the routine and when it should run." });
        }

        try {
          const schedule = parseNaturalSchedule({
            text: parsed.data.text,
            title: parsed.data.title,
            timeZone: parsed.data.timeZone,
            cronExpr: parsed.data.cronExpr,
            kind: parsed.data.kind,
          });
          assertModestFrequency(schedule.cronExpr, schedule.kind);

          const [totalCount, watchCount] = await Promise.all([
            db.sophiaRoutine.count({ where: { userId: session.sub } }),
            schedule.kind === "watch"
              ? db.sophiaRoutine.count({ where: { userId: session.sub, kind: "watch" } })
              : Promise.resolve(0),
          ]);

          if (totalCount >= ROUTINE_LIMITS.maxRoutinesPerUser) {
            return reply.code(409).send({
              error: `You can have up to ${ROUTINE_LIMITS.maxRoutinesPerUser} routines at once. Delete or edit an existing routine first.`,
            });
          }
          if (schedule.kind === "watch" && watchCount >= ROUTINE_LIMITS.maxWatchRoutinesPerUser) {
            return reply.code(409).send({
              error: `You can have up to ${ROUTINE_LIMITS.maxWatchRoutinesPerUser} price/watch routines at once.`,
            });
          }

          const nextRunAt = computeNextCronRun(schedule.cronExpr, schedule.timeZone, new Date());
          const row = await db.sophiaRoutine.create({
            data: {
              userId: session.sub,
              conversationId: parsed.data.conversationId ?? null,
              title: schedule.title,
              kind: schedule.kind,
              scheduleText: schedule.scheduleText,
              cronExpr: schedule.cronExpr,
              timeZone: schedule.timeZone,
              promptCiphertext: enc(schedule.prompt),
              watchConfig: schedule.watchConfig ? (schedule.watchConfig as object) : undefined,
              status: "active",
              nextRunAt,
              maxRunsPerDay: schedule.maxRunsPerDay,
            },
          });

          return { routine: present(row) };
        } catch (error) {
          const msg = error instanceof RoutineError ? error.message : "Could not parse that routine schedule.";
          return reply.code(400).send({ error: msg });
        }
      },
    );

    app.patch("/sophia/routines/:id", async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const id = (request.params as { id: string }).id;
      const parsed = patchSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid routine update." });

      const existing = await db.sophiaRoutine.findFirst({ where: { id, userId: session.sub } });
      if (!existing) return reply.code(404).send({ error: "Routine not found." });

      const kind = existing.kind === "watch" ? "watch" : "schedule";
      let cronExpr = existing.cronExpr;
      let scheduleText = existing.scheduleText;
      let timeZone = parsed.data.timeZone ? normalizeTimeZone(parsed.data.timeZone) : existing.timeZone;
      let promptCiphertext = existing.promptCiphertext;
      let title = parsed.data.title ?? existing.title;
      let nextRunAt = existing.nextRunAt;

      try {
        if (parsed.data.text) {
          const re = parseNaturalSchedule({
            text: parsed.data.text,
            title: parsed.data.title ?? existing.title,
            timeZone,
            cronExpr: parsed.data.cronExpr,
            kind,
          });
          assertModestFrequency(re.cronExpr, re.kind);
          cronExpr = re.cronExpr;
          scheduleText = re.scheduleText;
          promptCiphertext = enc(re.prompt);
          if (!parsed.data.title) title = re.title;
          nextRunAt = computeNextCronRun(cronExpr, timeZone, new Date());
        } else if (parsed.data.cronExpr || parsed.data.timeZone) {
          if (parsed.data.cronExpr) {
            assertModestFrequency(parsed.data.cronExpr, kind);
            cronExpr = parsed.data.cronExpr;
            scheduleText = `Cron ${cronExpr} (${timeZone})`;
          }
          nextRunAt = computeNextCronRun(cronExpr, timeZone, new Date());
        } else if (parsed.data.status === "active" && existing.status === "paused") {
          nextRunAt = computeNextCronRun(cronExpr, timeZone, new Date());
        }
      } catch (error) {
        const msg = error instanceof RoutineError ? error.message : "Invalid schedule update.";
        return reply.code(400).send({ error: msg });
      }

      const updated = await db.sophiaRoutine.update({
        where: { id: existing.id },
        data: {
          status: parsed.data.status ?? existing.status,
          title,
          cronExpr,
          scheduleText,
          timeZone,
          promptCiphertext,
          nextRunAt,
        },
      });
      return { routine: present(updated) };
    });

    app.delete("/sophia/routines/:id", async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      const id = (request.params as { id: string }).id;
      const deleted = await db.sophiaRoutine.deleteMany({ where: { id, userId: session.sub } });
      if (deleted.count === 0) return reply.code(404).send({ error: "Routine not found." });
      return { deleted: deleted.count };
    });

    app.post(
      "/sophia/routines/:id/run",
      { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
      async (request, reply) => {
        const session = await authenticate(request, reply);
        if (!session) return;
        const id = (request.params as { id: string }).id;
        const existing = await db.sophiaRoutine.findFirst({ where: { id, userId: session.sub } });
        if (!existing) return reply.code(404).send({ error: "Routine not found." });

        // Temporarily mark due right now so runDueRoutines executes it cleanly
        const past = new Date(Date.now() - 1000);
        await db.sophiaRoutine.update({ where: { id: existing.id }, data: { status: "active", nextRunAt: past } });
        const summary = await runDueRoutines({ ...(options.executionDeps ?? {}), db, encryptionKey: key }, 5);
        const refreshed = await db.sophiaRoutine.findUnique({ where: { id: existing.id } });
        return { ok: true, summary, routine: refreshed ? present(refreshed) : null };
      },
    );
  };
}
