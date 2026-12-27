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
