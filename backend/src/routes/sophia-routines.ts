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
import { PHONE_CALENDAR_ACTION, completePhoneCalendarStep, listPhoneCalendarSteps, resolvePendingRoutineAction } from "../sophia-routine-runner.js";
import {
  ROUTINE_LIMITS,
  RoutineError,
  assertModestFrequency,
  computeNextCronRun,
  normalizeTimeZone,
  parseNaturalSchedule,
  runRoutineNow,
  type EventConfig,
  type RoutineExecutionDeps,
  type RoutineKind,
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
  kind: z.enum(["schedule", "watch", "event"]).optional(),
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
  const phoneStepBody = z.object({
    available: z.boolean(),
    events: z.array(z.object({
      id: z.string().max(500).optional(),
      title: z.string().max(500).optional(),
      start: z.string().min(10).max(40),
      end: z.string().min(10).max(40),
      allDay: z.boolean().optional(),
      location: z.string().max(500).nullable().optional(),
    })).max(300).optional(),
  });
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
    eventConfig?: unknown;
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
      kind: (row.kind === "watch" ? "watch" : row.kind === "event" ? "event" : "schedule") as RoutineKind,
      scheduleText: row.scheduleText,
      cronExpr: row.cronExpr,
      timeZone: row.timeZone,
      prompt: dec(row.promptCiphertext) ?? "",
      watchConfig: row.watchConfig as WatchConfig | null,
      eventConfig: (row.eventConfig ?? null) as EventConfig | null,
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
      const eventCount = rows.filter((r) => r.kind === "event").length;
      const now = new Date();
      const [recentRuns, pendingRows] = await Promise.all([
        db.sophiaRoutineRun.findMany({
          where: { userId: session.sub },
          orderBy: { ranAt: "desc" },
          take: 100,
        }),
        db.sophiaRoutinePendingAction.findMany({
          where: { userId: session.sub, status: "pending", expiresAt: { gt: now }, actionType: { not: PHONE_CALENDAR_ACTION } },
          orderBy: { createdAt: "desc" },
          take: 20,
        }),
      ]);
      const runsByRoutine = new Map<string, Array<{ id: string; status: string; triggerKind: string; summary: string; toolSteps: number; notified: boolean; ranAt: string }>>();
      for (const run of recentRuns) {
        const list = runsByRoutine.get(run.routineId) ?? [];
        if (list.length < 5) {
          list.push({
            id: run.id,
            status: run.status,
            triggerKind: run.triggerKind,
            summary: dec(run.summaryCiphertext) ?? "",
            toolSteps: run.toolSteps,
            notified: run.notified,
            ranAt: run.ranAt.toISOString(),
          });
          runsByRoutine.set(run.routineId, list);
        }
      }
      return {
        routines: rows.map((row) => ({ ...present(row), recentRuns: runsByRoutine.get(row.id) ?? [] })),
        pendingActions: pendingRows.map((a) => ({
          id: a.id,
          routineId: a.routineId,
          actionType: a.actionType,
          title: a.title,
          summary: dec(a.summaryCiphertext) ?? "",
          status: a.status,
          expiresAt: a.expiresAt.toISOString(),
          createdAt: a.createdAt.toISOString(),
        })),
        limits: {
          count: rows.length,
          maxRoutines: ROUTINE_LIMITS.maxRoutinesPerUser,
          watchCount,
          maxWatchRoutines: ROUTINE_LIMITS.maxWatchRoutinesPerUser,
          eventCount,
          maxEventRoutines: ROUTINE_LIMITS.maxEventRoutinesPerUser,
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

          const [totalCount, watchCount, eventCount] = await Promise.all([
            db.sophiaRoutine.count({ where: { userId: session.sub } }),
            schedule.kind === "watch"
              ? db.sophiaRoutine.count({ where: { userId: session.sub, kind: "watch" } })
              : Promise.resolve(0),
            schedule.kind === "event"
              ? db.sophiaRoutine.count({ where: { userId: session.sub, kind: "event" } })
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
          if (schedule.kind === "event" && eventCount >= ROUTINE_LIMITS.maxEventRoutinesPerUser) {
            return reply.code(409).send({
              error: `You can have up to ${ROUTINE_LIMITS.maxEventRoutinesPerUser} event routines at once.`,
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
              eventConfig: schedule.eventConfig ? (schedule.eventConfig as object) : undefined,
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

      const kind: RoutineKind = existing.kind === "watch" ? "watch" : existing.kind === "event" ? "event" : "schedule";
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


    app.get("/sophia/routines/:id/runs", async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      const id = (request.params as { id: string }).id;
      const routine = await db.sophiaRoutine.findFirst({ where: { id, userId: session.sub }, select: { id: true } });
      if (!routine) return reply.code(404).send({ error: "Routine not found." });
      const runs = await db.sophiaRoutineRun.findMany({
        where: { routineId: id, userId: session.sub },
        orderBy: { ranAt: "desc" },
        take: 30,
      });
      return {
        runs: runs.map((r) => ({
          id: r.id,
          status: r.status,
          triggerKind: r.triggerKind,
          eventKey: r.eventKey ?? null,
          summary: dec(r.summaryCiphertext) ?? "",
          toolSteps: r.toolSteps,
          notified: r.notified,
          ranAt: r.ranAt.toISOString(),
        })),
      };
    });

    app.get("/sophia/routines/phone-steps", async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      return { steps: await listPhoneCalendarSteps(db, key, session.sub) };
    });

    app.post(
      "/sophia/routines/phone-steps/:id/complete",
      { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
      async (request, reply) => {
        const session = await authenticate(request, reply);
        if (!session) return;
        const id = (request.params as { id: string }).id;
        const parsed = phoneStepBody.safeParse(request.body ?? {});
        if (!parsed.success) return reply.code(400).send({ error: "Invalid phone step result." });
        try {
          return await completePhoneCalendarStep(
            { stepId: id, userId: session.sub, available: parsed.data.available, events: parsed.data.events ?? [] },
            {
              db,
              encryptionKey: key,
              modelConfig: options.executionDeps?.modelConfig,
              searchConfig: options.executionDeps?.searchConfig,
              now: options.executionDeps?.now?.() ?? new Date(),
              log: options.executionDeps?.log ?? request.log,
            },
          );
        } catch (err) {
          return reply.code(400).send({ error: err instanceof Error ? err.message : "Could not finish the phone step." });
        }
      },
    );

    app.post("/sophia/routines/pending-actions/:id/approve", async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      const id = (request.params as { id: string }).id;
      try {
        return await resolvePendingRoutineAction(
          { actionId: id, userId: session.sub, decision: "approve" },
          { db, encryptionKey: key },
        );
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : "Could not approve action." });
      }
    });

    app.post("/sophia/routines/pending-actions/:id/decline", async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      const id = (request.params as { id: string }).id;
      try {
        return await resolvePendingRoutineAction(
          { actionId: id, userId: session.sub, decision: "decline" },
          { db, encryptionKey: key },
        );
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : "Could not decline action." });
      }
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

        const run = await runRoutineNow(
          { routineId: existing.id, userId: session.sub },
          { ...(options.executionDeps ?? {}), db, encryptionKey: key, log: options.executionDeps?.log ?? request.log },
        );
        const refreshed = await db.sophiaRoutine.findUnique({ where: { id: existing.id } });
        return {
          ok: run.status !== "error",
          run,
          routine: refreshed ? present(refreshed) : null,
        };
      },
    );
  };
}
