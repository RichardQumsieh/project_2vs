process.env.DATABASE_URL ??= "postgresql://user:pass@localhost:5432/test";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-that-is-long-enough-123456";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

import assert from "node:assert/strict";
import test from "node:test";
import { encryptMemoryText } from "../src/sophia-memory.js";

const {
  RoutineError,
  assertModestFrequency,
  computeNextCronRun,
  getZonedParts,
  parseNaturalSchedule,
  runDueRoutines,
} = await import("../src/sophia-routines.js");
const TEST_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

test("parseNaturalSchedule parses English weekly, weekday, and watch routines", () => {
  const sunday = parseNaturalSchedule({ text: "Every Sunday, plan my week", timeZone: "Asia/Amman" });
  assert.equal(sunday.kind, "schedule");
  assert.equal(sunday.cronExpr, "0 9 * * 0");
  assert.equal(sunday.timeZone, "Asia/Amman");

  const weekday = parseNaturalSchedule({ text: "Every weekday at 7:30 AM summarize my emails", timeZone: "America/New_York" });
  assert.equal(weekday.kind, "schedule");
  assert.equal(weekday.cronExpr, "30 7 * * 1-5");

  const multi = parseNaturalSchedule({ text: "Every Monday and Thursday at 6pm remind me to train", timeZone: "Asia/Amman" });
  assert.equal(multi.cronExpr, "0 18 * * 1,4");

  const watch = parseNaturalSchedule({ text: "Remind me when that flight drops in price under $450", timeZone: "Asia/Amman" });
  assert.equal(watch.kind, "watch");
  assert.equal(watch.cronExpr, "0 */6 * * *");
  assert.equal(watch.watchConfig?.targetPrice, 450);
  assert.equal(watch.watchConfig?.currency, "USD");
});

test("parseNaturalSchedule parses Arabic routines and ISO date reminders", () => {
  const arWeekly = parseNaturalSchedule({ text: "كل أحد الساعة 9 صباحاً خطّط لأسبوعي", timeZone: "Asia/Amman" });
  assert.equal(arWeekly.kind, "schedule");
  assert.equal(arWeekly.cronExpr, "0 9 * * 0");

  const arWatch = parseNaturalSchedule({ text: "ذكّرني عندما ينخفض سعر تذكرة السفر أقل من 300 دولار", timeZone: "Asia/Amman" });
  assert.equal(arWatch.kind, "watch");
  assert.equal(arWatch.watchConfig?.targetPrice, 300);
  assert.equal(arWatch.watchConfig?.currency, "USD");

  const dateRem = parseNaturalSchedule({ text: "Remind me on 2027-02-01 about Invoice payment", timeZone: "Asia/Amman" });
  assert.equal(dateRem.cronExpr, "0 9 1 2 *");
});

test("assertModestFrequency blocks per-minute spam and overly frequent watches", () => {
  assert.throws(() => assertModestFrequency("* * * * *", "schedule"), RoutineError);
  assert.throws(() => assertModestFrequency("*/15 * * * *", "schedule"), RoutineError);
  assert.throws(() => assertModestFrequency("0 * * * *", "watch"), RoutineError);
  assert.doesNotThrow(() => assertModestFrequency("0 9 * * 0", "schedule"));
  assert.doesNotThrow(() => assertModestFrequency("0 */4 * * *", "watch"));
});

test("computeNextCronRun evaluates wall-clock time accurately in IANA timezones", () => {
  // Sunday 2026-12-27 05:00 UTC is 08:00 in Asia/Amman (UTC+3).
  // Next Sunday 09:00 Asia/Amman should be 06:00 UTC the same day!
  const from = new Date("2026-12-27T05:00:00Z");
  const next = computeNextCronRun("0 9 * * 0", "Asia/Amman", from);
  const zoned = getZonedParts(next, "Asia/Amman");
  assert.equal(zoned.weekday, 0);
  assert.equal(zoned.hour, 9);
  assert.equal(zoned.minute, 0);
  assert.equal(next.toISOString(), "2026-12-27T06:00:00.000Z");

  // Once 06:00 UTC has passed, next run must be the following Sunday (2027-01-03 06:00 UTC).
  const after = computeNextCronRun("0 9 * * 0", "Asia/Amman", new Date("2026-12-27T06:00:00Z"));
  assert.equal(after.toISOString(), "2027-01-03T06:00:00.000Z");
});

test("runDueRoutines executes due routines, delivers chat + push, advances nextRunAt, and respects daily cap", async () => {
  const now = new Date("2026-12-27T06:00:00Z");
  const routines = new Map<string, Record<string, unknown>>();
  const routineRuns: Array<Record<string, unknown>> = [];
  const chatMessages: Array<Record<string, unknown>> = [];
  const pushes: Array<{ userId: string; title: string; body: string }> = [];

  routines.set("r-1", {
    id: "r-1",
    userId: "user-1",
    conversationId: "conv-1",
    title: "Plan my week",
    kind: "schedule",
    scheduleText: "Every Sunday at 9:00 AM",
    cronExpr: "0 9 * * 0",
    timeZone: "Asia/Amman",
    promptCiphertext: encryptMemoryText("Every Sunday, plan my week", TEST_KEY),
    watchConfig: null,
    status: "active",
    nextRunAt: new Date("2026-12-27T05:59:00Z"),
    lastRunAt: null,
    lastStatus: null,
    lastResultCiphertext: null,
    runCount: 0,
    maxRunsPerDay: 2,
    runsToday: 0,
    runsTodayDate: null,
  });

  routines.set("r-capped", {
    id: "r-capped",
    userId: "user-1",
    conversationId: "conv-1",
    title: "Already capped",
    kind: "schedule",
    scheduleText: "Every hour",
    cronExpr: "0 * * * *",
    timeZone: "Asia/Amman",
    promptCiphertext: encryptMemoryText("Hourly check", TEST_KEY),
    watchConfig: null,
    status: "active",
    nextRunAt: new Date("2026-12-27T05:59:00Z"),
    lastRunAt: null,
    lastStatus: null,
    lastResultCiphertext: null,
    runCount: 4,
    maxRunsPerDay: 4,
    runsToday: 4,
    runsTodayDate: "2026-12-27",
  });

  const fakeDb = {
    sophiaRoutine: {
      findMany: async () =>
        [...routines.values()].filter((r) => r.status === "active" && (r.nextRunAt as Date).getTime() <= now.getTime()),
      updateMany: async ({ where, data }: { where: { id: string; nextRunAt: Date }; data: { nextRunAt: Date } }) => {
        const row = routines.get(where.id);
        if (!row || (row.nextRunAt as Date).getTime() !== where.nextRunAt.getTime()) return { count: 0 };
        row.nextRunAt = data.nextRunAt;
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = routines.get(where.id)!;
        const runCount = typeof data.runCount === "object" ? (row.runCount as number) + 1 : row.runCount;
        Object.assign(row, data, { runCount });
        return row;
      },
    },
    sophiaRoutineRun: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        routineRuns.push(data);
        return data;
      },
    },
    sophiaMemory: {
      findMany: async () => [{ ciphertext: encryptMemoryText("Lives in Amman", TEST_KEY) }],
    },
    sophiaConversation: {
      findFirst: async () => ({ id: "conv-1" }),
      findUnique: async () => ({ lastSeq: chatMessages.length }),
      update: async () => ({}),
    },
    sophiaMessage: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        chatMessages.push(data);
        return data;
      },
    },
  };

  const result = await runDueRoutines({
    db: fakeDb as never,
    encryptionKey: TEST_KEY,
    now: () => now,
    runPrompt: async ({ prompt, memories }) => {
      assert.equal(prompt, "Every Sunday, plan my week");
      assert.deepEqual(memories, ["Lives in Amman"]);
      return { text: "Here is your weekly plan for Amman.", shouldNotify: true };
    },
    sendPush: async (p) => {
      pushes.push({ userId: p.userId, title: p.title, body: p.body });
      return 1;
    },
  });

  assert.equal(result.processed, 1);
  assert.equal(result.notified, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.errors, 0);
  assert.equal(chatMessages.length, 1);
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0]!.title, "Plan my week");

  // Running a second time immediately at the same timestamp must NOT double-fire (restart-safe!)
  const secondRun = await runDueRoutines({
    db: fakeDb as never,
    encryptionKey: TEST_KEY,
    now: () => now,
    runPrompt: async () => ({ text: "Should not run", shouldNotify: true }),
    sendPush: async () => 1,
  });
  assert.equal(secondRun.processed, 0);
  assert.equal(secondRun.notified, 0);
});
