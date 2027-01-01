import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ||= "postgresql://test:test@localhost:5432/test";
process.env.REDIS_URL ||= "redis://localhost:6379";
process.env.JWT_SECRET ||= "test-jwt-secret-at-least-32-chars-long";
process.env.TOTP_ENCRYPTION_KEY ||= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ||= "http://localhost:3000";

const { parseNaturalSchedule, ROUTINE_LIMITS, assertModestFrequency } = await import("../src/sophia-routines.js");
const {
  evaluateEventTrigger,
  isSideEffectTool,
  parseEventTrigger,
  PENDING_ACTION_EXPIRY_HOURS,
  resolvePendingRoutineAction,
  ROUTINE_MODEL_MAX_TOKENS,
  ROUTINE_TOOL_MAX_STEPS,
  runRoutineWithTools,
} = await import("../src/sophia-routine-runner.js");

test("parseNaturalSchedule parses English and Arabic event triggers (email, calendar, bank spend)", () => {
  const bossEmail = parseNaturalSchedule({ text: "When my boss emails, summarize it and ping me", timeZone: "Asia/Amman" });
  assert.equal(bossEmail.kind, "event");
  assert.equal(bossEmail.eventConfig?.eventType, "email");
  assert.equal(bossEmail.eventConfig?.sender, "boss");
  assert.equal(bossEmail.maxRunsPerDay, ROUTINE_LIMITS.maxRunsPerDayEvent);
  assert.doesNotThrow(() => assertModestFrequency(bossEmail.cronExpr, bossEmail.kind));

  const arEmail = parseNaturalSchedule({ text: "عندما يصلني بريد من أحمد عن الفاتورة لخصه ونبهني", timeZone: "Asia/Amman" });
  assert.equal(arEmail.kind, "event");
  assert.equal(arEmail.eventConfig?.eventType, "email");

  const meeting = parseNaturalSchedule({ text: "15 minutes before my next meeting, send me a brief", timeZone: "Asia/Amman" });
  assert.equal(meeting.kind, "event");
  assert.equal(meeting.eventConfig?.eventType, "calendar");
  assert.equal(meeting.eventConfig?.minutesBefore, 15);

  const bank = parseNaturalSchedule({ text: "Alert me when a bank spend is over 100 JOD", timeZone: "Asia/Amman" });
  assert.equal(bank.kind, "event");
  assert.equal(bank.eventConfig?.eventType, "bank_transaction");
  assert.equal(bank.eventConfig?.minAmount, 100);
  assert.equal(bank.eventConfig?.currency, "JOD");

  assert.equal(ROUTINE_LIMITS.maxEventRoutinesPerUser, 5);
  assert.equal(parseEventTrigger("Every Sunday at 9am plan my week"), null);
});

test("evaluateEventTrigger dedupes events so the same email or bank transaction never fires twice", async () => {
  const firedRuns: Array<{ routineId: string; eventKey: string }> = [];
  const fakeDb = {
    sophiaRoutineRun: {
      findFirst: async ({ where }: { where: { routineId: string; eventKey: string } }) =>
        firedRuns.find((r) => r.routineId === where.routineId && r.eventKey === where.eventKey) ?? null,
    },
    financeTransaction: {
      findMany: async () => [
        { id: "tx-99", merchant: "Royal Jordanian", amountCents: 24500, currency: "JOD", category: "travel", occurredAt: new Date("2026-12-27T10:00:00Z") },
      ],
    },
  };

  const listEmailsFn = async () => [
    { id: "google:m-boss-1", from: "Boss <boss@company.com>", subject: "Q1 Roadmap", date: "2026-12-27T09:00:00Z", snippet: "Please review today" },
  ];

  // First check: fires for google:m-boss-1
  const ev1 = await evaluateEventTrigger(
    { id: "rt-1", userId: "u-1", eventConfig: { eventType: "email", sender: "boss" } },
    { db: fakeDb as never, listEmailsFn },
  );
  assert.ok(ev1);
  assert.equal(ev1.eventKey, "email:google:m-boss-1");

  // Record run and evaluate again -> must return null (deduped)
  firedRuns.push({ routineId: "rt-1", eventKey: ev1.eventKey });
  const ev2 = await evaluateEventTrigger(
    { id: "rt-1", userId: "u-1", eventConfig: { eventType: "email", sender: "boss" } },
    { db: fakeDb as never, listEmailsFn },
  );
  assert.equal(ev2, null);

  // Bank transaction trigger fires once and dedupes
  const tx1 = await evaluateEventTrigger(
    { id: "rt-2", userId: "u-1", eventConfig: { eventType: "bank_transaction", minAmount: 100, currency: "JOD" } },
    { db: fakeDb as never },
  );
  assert.ok(tx1);
  assert.equal(tx1.eventKey, "tx:tx-99");
  firedRuns.push({ routineId: "rt-2", eventKey: tx1.eventKey });
  const tx2 = await evaluateEventTrigger(
    { id: "rt-2", userId: "u-1", eventConfig: { eventType: "bank_transaction", minAmount: 100, currency: "JOD" } },
    { db: fakeDb as never },
  );
  assert.equal(tx2, null);
});

test("Approval gate: side-effecting tools NEVER execute unattended, queue 24h pending action, and respect approve/decline/expiry", async () => {
  assert.equal(isSideEffectTool("send_email"), true);
  assert.equal(isSideEffectTool("send_message"), true);
  assert.equal(isSideEffectTool("create_event"), true);
  assert.equal(isSideEffectTool("propose_payment"), true);
  assert.equal(isSideEffectTool("list_emails"), false);
  assert.equal(isSideEffectTool("money_overview"), false);
  assert.equal(ROUTINE_TOOL_MAX_STEPS, 4);
  assert.equal(ROUTINE_MODEL_MAX_TOKENS, 900);
  assert.equal(PENDING_ACTION_EXPIRY_HOURS, 24);

  const pendingRows: Array<Record<string, unknown>> = [];
  let sideEffectExecuted = 0;

  const fakeDb = {
    sophiaRoutinePendingAction: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `pa-${pendingRows.length + 1}`, ...data };
        pendingRows.push(row);
        return row;
      },
      findFirst: async ({ where }: { where: { id: string; userId: string } }) =>
        pendingRows.find((r) => r.id === where.id && r.userId === where.userId) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = pendingRows.find((r) => r.id === where.id)!;
        Object.assign(row, data);
        return row;
      },
    },
  };

  let step = 0;
  const now = new Date("2026-12-27T12:00:00Z");
  const run = await runRoutineWithTools(
    {
      routineId: "rt-1",
      userId: "u-1",
      conversationId: null,
      title: "Boss email reply",
      prompt: "Reply to boss@company.com confirming tomorrow at 10am",
      memories: [],
    },
    {
      db: fakeDb as never,
      now,
      // Sending email needs a connected mailbox; without one the routine now ends honestly instead of queueing.
      sources: { mail: true, mailBody: true, calendar: null },
      callModel: async ({ maxTokens }) => {
        assert.equal(maxTokens, 900);
        step += 1;
        if (step === 1) {
          return {
            text: "",
            toolCalls: [
              {
                id: "call-1",
                type: "function",
                function: {
                  name: "send_email",
                  arguments: JSON.stringify({ to: ["boss@company.com"], subject: "Re: Q1", body: "Confirmed for 10am." }),
                },
              },
            ],
          };
        }
        return { text: "I prepared the email reply and queued it for your approval.", toolCalls: [] };
      },
    },
  );

  // Side effect must NOT have executed unattended
  assert.equal(sideEffectExecuted, 0);
  assert.equal(run.pendingActions.length, 1);
  assert.equal(run.pendingActions[0]!.actionType, "send_email");
  assert.equal(pendingRows.length, 1);
  assert.equal(pendingRows[0]!.status, "pending");

  // Approving after 24h expiry must fail and mark expired
  await assert.rejects(
    () =>
      resolvePendingRoutineAction(
        { actionId: "pa-1", userId: "u-1", decision: "approve" },
        {
          db: fakeDb as never,
          now: new Date(now.getTime() + 25 * 3600 * 1000),
          executeApproved: async () => {
            sideEffectExecuted += 1;
            return "sent";
          },
        },
      ),
    /expired after 24 hours/i,
  );
  assert.equal(sideEffectExecuted, 0);
  assert.equal(pendingRows[0]!.status, "expired");

  // Reset status to pending and approve within 24h -> executes once
  pendingRows[0]!.status = "pending";
  const approved = await resolvePendingRoutineAction(
    { actionId: "pa-1", userId: "u-1", decision: "approve" },
    {
      db: fakeDb as never,
      now: new Date(now.getTime() + 2 * 3600 * 1000),
      executeApproved: async () => {
        sideEffectExecuted += 1;
        return "Email sent.";
      },
    },
  );
  assert.equal(approved.status, "approved");
  assert.equal(sideEffectExecuted, 1);
});

test("runRoutineWithTools throws honest errors on unconfigured model or model failure (no fallback templates)", async () => {
  await assert.rejects(
    () =>
      runRoutineWithTools(
        {
          routineId: "rt-unconf",
          userId: "u-1",
          conversationId: null,
          title: "Morning brief",
          prompt: "Summarize my day",
          memories: [],
        },
        { modelConfig: () => null },
      ),
    /not configured/i,
  );

  await assert.rejects(
    () =>
      runRoutineWithTools(
        {
          routineId: "rt-fail",
          userId: "u-1",
          conversationId: null,
          title: "Morning brief",
          prompt: "Summarize my day",
          memories: [],
        },
        {
          callModel: async () => {
            throw new Error("Upstream 503 service unavailable");
          },
        },
      ),
    /Upstream 503 service unavailable/i,
  );
});

test("runDueRoutines persists eventKey, triggerKind, full result (>600 chars), awaiting_approval status, and error reasons", async () => {
  const { encryptMemoryText, decryptMemoryText } = await import("../src/sophia-memory.js");
  const { runDueRoutines, runRoutineNow } = await import("../src/sophia-routines.js");
  const key = process.env.TOTP_ENCRYPTION_KEY!;
  const now = new Date("2026-12-27T09:00:00Z");

  const longResult = "Detailed Weekly Plan:\n" + "Item ".repeat(220) + "END_MARKER";
  assert.ok(longResult.length > 1000);

  const routines: Array<Record<string, unknown>> = [
    {
      id: "rt-ev",
      userId: "u-1",
      conversationId: "conv-1",
      title: "Boss email watcher",
      kind: "event",
      scheduleText: "When boss emails",
      cronExpr: "*/15 * * * *",
      timeZone: "Asia/Amman",
      promptCiphertext: encryptMemoryText("Summarize boss email", key),
      watchConfig: null,
      eventConfig: { eventType: "email", sender: "boss" },
      status: "active",
      nextRunAt: new Date(now.getTime() - 1000),
      lastRunAt: null,
      lastStatus: null,
      lastResultCiphertext: null,
      runCount: 0,
      maxRunsPerDay: 10,
      runsToday: 0,
      runsTodayDate: null,
      createdAt: now,
    },
    {
      id: "rt-paused",
      userId: "u-1",
      conversationId: "conv-1",
      title: "Paused routine",
      kind: "schedule",
      scheduleText: "Daily at 9:00 AM",
      cronExpr: "0 9 * * *",
      timeZone: "Asia/Amman",
      promptCiphertext: encryptMemoryText("Plan my priorities", key),
      watchConfig: null,
      eventConfig: null,
      status: "paused",
      nextRunAt: new Date(now.getTime() + 3600_000),
      lastRunAt: null,
      lastStatus: null,
      lastResultCiphertext: null,
      runCount: 0,
      maxRunsPerDay: 4,
      runsToday: 4,
      runsTodayDate: "2026-12-27",
      createdAt: now,
    },
  ];
  const runs: Array<Record<string, unknown>> = [];
  const messages: Array<Record<string, unknown>> = [];

  const fakeDb = {
    sophiaRoutine: {
      findMany: async ({ where }: { where: { status?: string; nextRunAt?: { lte?: Date } } }) =>
        routines.filter((r) =>
          (!where.status || r.status === where.status) &&
          (!where.nextRunAt?.lte || (r.nextRunAt as Date).getTime() <= where.nextRunAt.lte.getTime()),
        ),
      findFirst: async ({ where }: { where: { id: string; userId: string } }) =>
        routines.find((r) => r.id === where.id && r.userId === where.userId) ?? null,
      updateMany: async ({ where, data }: { where: { id: string; status: string; nextRunAt: Date }; data: Record<string, unknown> }) => {
        const r = routines.find((x) => x.id === where.id && x.status === where.status && (x.nextRunAt as Date).getTime() === where.nextRunAt.getTime());
        if (!r) return { count: 0 };
        Object.assign(r, data);
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const r = routines.find((x) => x.id === where.id)!;
        for (const [k, v] of Object.entries(data)) {
          if (k === "runCount" && v && typeof v === "object" && "increment" in v) {
            r.runCount = Number(r.runCount) + Number((v as { increment: number }).increment);
          } else {
            r[k] = v;
          }
        }
        return r;
      },
    },
    sophiaRoutineRun: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `run-${runs.length + 1}`, ...data };
        runs.push(row);
        return row;
      },
      findFirst: async ({ where }: { where: { routineId: string; eventKey: string } }) =>
        runs.find((r) => r.routineId === where.routineId && r.eventKey === where.eventKey) ?? null,
    },
    sophiaMemory: { findMany: async () => [] },
    sophiaConversation: {
      findFirst: async ({ where }: { where: { id?: string; userId: string } }) => ({ id: where.id ?? "conv-1" }),
      findUnique: async () => ({ lastSeq: messages.length }),
      update: async () => ({}),
    },
    sophiaMessage: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        messages.push(data);
        return data;
      },
    },
  };

  const listEmailsFn = async () => [
    { id: "msg-42", from: "Boss <boss@co.com>", subject: "Urgent", date: "2026-12-27T08:50:00Z", snippet: "Check deck" },
  ];

  // First tick: fires event routine and stores full result + eventKey + triggerKind="event"
  const tick1 = await runDueRoutines({
    db: fakeDb as never,
    encryptionKey: key,
    now: () => now,
    eventPollDeps: { listEmailsFn },
    sendPush: async () => 1,
    runPrompt: async () => ({ text: longResult, shouldNotify: true }),
  });
  assert.equal(tick1.processed, 1);
  assert.equal(tick1.notified, 1);
  assert.equal(runs.length, 1);
  assert.equal(runs[0]!.status, "ok");
  assert.equal(runs[0]!.triggerKind, "event");
  assert.equal(runs[0]!.eventKey, "email:msg-42");
  assert.equal(runs[0]!.notified, true);
  assert.ok(decryptMemoryText(runs[0]!.summaryCiphertext as string, key).includes("END_MARKER"));

  // Second tick with same email: must dedupe via persisted eventKey and NOT fire again
  routines[0]!.nextRunAt = new Date(now.getTime() - 1000);
  const tick2 = await runDueRoutines({
    db: fakeDb as never,
    encryptionKey: key,
    now: () => now,
    eventPollDeps: { listEmailsFn },
    sendPush: async () => 1,
    runPrompt: async () => ({ text: "Should not run", shouldNotify: true }),
  });
  assert.equal(tick2.processed, 0);
  assert.equal(tick2.skipped, 1);
  assert.equal(runs.length, 1);

  // Manual "Run now" on paused routine: executes even when paused & at daily cap, stays paused, records triggerKind="manual"
  const manualRun = await runRoutineNow(
    { routineId: "rt-paused", userId: "u-1" },
    {
      db: fakeDb as never,
      encryptionKey: key,
      now: () => now,
      sendPush: async () => 1,
      runPrompt: async () => ({ text: "Manual test output", shouldNotify: true }),
    },
  );
  assert.equal(manualRun.status, "ok");
  assert.equal(manualRun.triggerKind, "manual");
  assert.equal(manualRun.summary, "Manual test output");
  assert.equal(routines[1]!.status, "paused"); // remained paused!

  // Error path records honest error on both SophiaRoutine and SophiaRoutineRun
  const errorRun = await runRoutineNow(
    { routineId: "rt-paused", userId: "u-1" },
    {
      db: fakeDb as never,
      encryptionKey: key,
      now: () => now,
      sendPush: async () => 0,
      runPrompt: async () => {
        throw new Error("Model quota exceeded");
      },
    },
  );
  assert.equal(errorRun.status, "error");
  assert.equal(errorRun.summary, "Model quota exceeded");
  assert.equal(routines[1]!.lastStatus, "error");
  assert.equal(decryptMemoryText(routines[1]!.lastResultCiphertext as string, key), "Model quota exceeded");
});

test("computeNextCronRun does not skip day 1 early hours across month transitions in Asia/Amman", async () => {
  const { computeNextCronRun, getZonedParts } = await import("../src/sophia-routines.js");
  // Jan 31, 2027 14:30 Asia/Amman (11:30 UTC) -> target Feb 1 at 09:00 Asia/Amman
  const from = new Date("2027-01-31T11:30:00Z");
  const next = computeNextCronRun("0 9 1 2 *", "Asia/Amman", from);
  const parts = getZonedParts(next, "Asia/Amman");
  assert.equal(parts.year, 2027);
  assert.equal(parts.month, 2);
  assert.equal(parts.day, 1);
  assert.equal(parts.hour, 9);
  assert.equal(parts.minute, 0);
});

test("sophiaRoutineRoutes preserves event kind, runs single routine with executionDeps on POST /:id/run, and returns full run history", async () => {
  const Fastify = (await import("fastify")).default;
  const { sophiaRoutineRoutes } = await import("../src/routes/sophia-routines.js");
  const { encryptMemoryText } = await import("../src/sophia-memory.js");
  const key = process.env.TOTP_ENCRYPTION_KEY!;
  const now = new Date("2026-12-27T10:00:00Z");

  const routineRows: Array<Record<string, unknown>> = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      userId: "u-route",
      conversationId: "conv-r",
      title: "Morning Plan",
      kind: "event",
      scheduleText: "When boss emails",
      cronExpr: "*/15 * * * *",
      timeZone: "Asia/Amman",
      promptCiphertext: encryptMemoryText("When boss emails, summarize", key),
      watchConfig: null,
      eventConfig: { eventType: "email", sender: "boss" },
      status: "active",
      nextRunAt: new Date(now.getTime() + 60_000),
      lastRunAt: null,
      lastStatus: null,
      lastResultCiphertext: null,
      runCount: 0,
      maxRunsPerDay: 10,
      runsToday: 0,
      runsTodayDate: null,
      createdAt: now,
    },
  ];
  const runRows: Array<Record<string, unknown>> = [];

  const fakeDb = {
    sophiaRoutine: {
      findMany: async () => routineRows,
      findFirst: async ({ where }: { where: { id: string; userId: string } }) =>
        routineRows.find((r) => r.id === where.id && r.userId === where.userId) ?? null,
      findUnique: async ({ where }: { where: { id: string } }) =>
        routineRows.find((r) => r.id === where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = routineRows.find((r) => r.id === where.id)!;
        for (const [k, v] of Object.entries(data)) {
          if (k === "runCount" && v && typeof v === "object" && "increment" in v) {
            row.runCount = Number(row.runCount) + Number((v as { increment: number }).increment);
          } else {
            row[k] = v;
          }
        }
        return row;
      },
    },
    sophiaRoutineRun: {
      findMany: async () => [...runRows].reverse(),
      findFirst: async ({ where }: { where: { routineId: string; eventKey: string } }) =>
        runRows.find((r) => r.routineId === where.routineId && r.eventKey === where.eventKey) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `run-${runRows.length + 1}`, ...data };
        runRows.push(row);
        return row;
      },
    },
    sophiaRoutinePendingAction: {
      findMany: async () => [],
    },
    sophiaMemory: { findMany: async () => [] },
    sophiaConversation: {
      findFirst: async () => ({ id: "conv-r" }),
      findUnique: async () => ({ lastSeq: 0 }),
      update: async () => ({}),
    },
    sophiaMessage: { create: async () => ({}) },
  };

  const app = Fastify();
  await app.register(
    sophiaRoutineRoutes({
      requireUser: (async () => ({ sub: "u-route", username: "richard" })) as never,
      db: fakeDb as never,
      encryptionKey: key,
      executionDeps: {
        now: () => now,
        eventPollDeps: {
          listEmailsFn: async () => [
            { id: "m-1", from: "boss@co.com", subject: "Status", date: "2026-12-27T09:50:00Z", snippet: "Need update" },
          ],
        },
        sendPush: async () => 1,
        runPrompt: async () => ({ text: "Full route test AI result with details.", shouldNotify: true }),
      },
    }),
  );

  // GET /sophia/routines preserves kind: "event"
  const listRes = await app.inject({ method: "GET", url: "/sophia/routines" });
  assert.equal(listRes.statusCode, 200);
  const listBody = listRes.json() as { routines: Array<{ kind: string; eventConfig: unknown }> };
  assert.equal(listBody.routines[0]!.kind, "event");
  assert.ok(listBody.routines[0]!.eventConfig);

  // POST /sophia/routines/:id/run executes cleanly and returns run + routine
  const runRes = await app.inject({
    method: "POST",
    url: "/sophia/routines/11111111-1111-4111-8111-111111111111/run",
  });
  assert.equal(runRes.statusCode, 200);
  const runBody = runRes.json() as { ok: boolean; run: { status: string; triggerKind: string; summary: string; notified: boolean } };
  assert.equal(runBody.ok, true);
  assert.equal(runBody.run.status, "ok");
  assert.equal(runBody.run.triggerKind, "manual");
  assert.equal(runBody.run.notified, true);
  assert.equal(runBody.run.summary, "Full route test AI result with details.");

  // GET /sophia/routines/:id/runs returns the recorded run
  const historyRes = await app.inject({
    method: "GET",
    url: "/sophia/routines/11111111-1111-4111-8111-111111111111/runs",
  });
  assert.equal(historyRes.statusCode, 200);
  const historyBody = historyRes.json() as { runs: Array<{ status: string; triggerKind: string; summary: string; notified: boolean }> };
  assert.equal(historyBody.runs.length, 1);
  assert.equal(historyBody.runs[0]!.status, "ok");
  assert.equal(historyBody.runs[0]!.triggerKind, "manual");
  assert.equal(historyBody.runs[0]!.notified, true);
  assert.equal(historyBody.runs[0]!.summary, "Full route test AI result with details.");

  await app.close();
});
