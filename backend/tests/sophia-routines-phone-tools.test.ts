import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ||= "postgresql://test:test@localhost:5432/test";
process.env.REDIS_URL ||= "redis://localhost:6379";
process.env.JWT_SECRET ||= "test-jwt-secret-at-least-32-chars-long";
process.env.TOTP_ENCRYPTION_KEY ||= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ||= "http://localhost:3000";

const { encryptMemoryText, decryptMemoryText } = await import("../src/sophia-memory.js");
const {
  runRoutineWithTools,
  completePhoneCalendarStep,
  listPhoneCalendarSteps,
  parkPhoneCalendarStep,
  resolvePendingRoutineAction,
  routineToolNames,
} = await import("../src/sophia-routine-runner.js");
const { findFreeSlots, routineSources } = await import("../src/sophia-routine-sources.js");
const { CLIENT_TOOL_NAMES } = await import("../src/sophia-tools.js");

const key = process.env.TOTP_ENCRYPTION_KEY!;
const now = new Date("2027-01-01T06:00:00Z");

type Call = { name: string; args: Record<string, unknown> };

function scriptedModel(script: Array<Call[] | string>, seenTools: string[][] = []) {
  let i = 0;
  return async ({ tools }: { tools: Array<{ function: { name: string } }> }) => {
    seenTools.push(tools.map((t) => t.function.name));
    const step = script[Math.min(i, script.length - 1)]!;
    i += 1;
    if (typeof step === "string") return { text: step, toolCalls: [] };
    return {
      text: "",
      toolCalls: step.map((c, idx) => ({ id: `call-${i}-${idx}`, type: "function" as const, function: { name: c.name, arguments: JSON.stringify(c.args) } })),
    };
  };
}

function fakeDb() {
  const pending: Array<Record<string, any>> = [];
  const runs: Array<Record<string, any>> = [];
  const routines: Array<Record<string, any>> = [{ id: "rt-1", userId: "u-1", conversationId: null, title: "Morning agenda" }];
  const memories: Array<Record<string, any>> = [];
  const match = (row: Record<string, any>, where: Record<string, any>) =>
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === "object" && "not" in (v as object)) return row[k] !== (v as any).not;
      return row[k] === v;
    });
  const db = {
    sophiaRoutinePendingAction: {
      create: async ({ data }: any) => { const row = { id: `pa-${pending.length + 1}`, createdAt: now, ...data }; pending.push(row); return row; },
      findFirst: async ({ where }: any) => pending.find((r) => match(r, where)) ?? null,
      findMany: async ({ where }: any) => pending.filter((r) => match(r, where)),
      update: async ({ where, data }: any) => { const row = pending.find((r) => r.id === where.id)!; Object.assign(row, data); return row; },
      updateMany: async ({ where, data }: any) => { const rows = pending.filter((r) => match(r, where)); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; },
    },
    sophiaRoutineRun: {
      updateMany: async ({ where, data }: any) => { runs.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data)); return { count: 1 }; },
    },
    sophiaRoutine: {
      findFirst: async ({ where }: any) => routines.find((r) => match(r, where)) ?? null,
      findMany: async () => routines,
      update: async ({ where, data }: any) => { const row = routines.find((r) => r.id === where.id)!; Object.assign(row, data); return row; },
      updateMany: async ({ where, data }: any) => { routines.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data)); return { count: 1 }; },
    },
    sophiaMemory: {
      findMany: async () => memories,
      deleteMany: async ({ where }: any) => { const ids: string[] = where.id.in; let n = 0; for (const id of ids) { const idx = memories.findIndex((m) => m.id === id); if (idx >= 0) { memories.splice(idx, 1); n++; } } return { count: n }; },
    },
    sophiaDocument: { findMany: async () => [] },
    sophiaConversation: {
      findFirst: async () => ({ id: "conv-1" }),
      findUnique: async () => ({ lastSeq: 1 }),
      update: async () => ({}),
      create: async () => ({ id: "conv-1" }),
    },
    sophiaMessage: { create: async () => ({}) },
  };
  return { db: db as never, pending, runs, routines, memories };
}

const base = { routineId: "rt-1", userId: "u-1", conversationId: null, title: "Morning agenda", memories: [], timeZone: "Asia/Amman" };
const noAccounts = { mail: false, mailBody: false, calendar: null } as const;
const calendarConnected = { mail: false, mailBody: false, calendar: "connected_apps" } as const;

function calendarConnector(events: Array<Record<string, unknown>>, opts: { fail?: boolean } = {}) {
  return {
    db: {
      sophiaConnectedAccount: {
        findMany: async () => [{ id: "a1", userId: "u-1", provider: "google", accountEmail: "me@example.com", scopes: ["https://www.googleapis.com/auth/calendar.readonly"], status: "connected", createdAt: now }],
        findFirst: async () => ({ id: "a1", userId: "u-1", provider: "google", accountEmail: "me@example.com", scopes: ["https://www.googleapis.com/auth/calendar.readonly"], status: "connected", createdAt: now, accessCiphertext: encryptMemoryText("token", key), accessExpiresAt: new Date(now.getTime() + 3600_000), refreshCiphertext: encryptMemoryText("refresh", key) }),
        update: async () => ({}),
      },
    },
    key,
    config: { enabled: true } as never,
    fetch: (async () => {
      if (opts.fail) return new Response("nope", { status: 500 });
      return new Response(JSON.stringify({ items: events }), { status: 200, headers: { "content-type": "application/json" } });
    }) as never,
  };
}

test("routine tool list never offers phone-only tools, and offers calendar reads so the model's request can be detected", () => {
  const none = routineToolNames(noAccounts);
  for (const name of CLIENT_TOOL_NAMES) {
    if (name === "list_events" || name === "find_free_time") continue;
    assert.equal(none.has(name), false, `${name} must not be offered without a connection`);
  }
  assert.equal(none.has("list_events"), true);
  assert.equal(none.has("send_message"), false);
  assert.equal(none.has("propose_payment"), false);
  const all = routineToolNames({ mail: true, mailBody: true, calendar: "connected_apps" });
  assert.equal(all.has("send_email"), true);
  assert.equal(all.has("create_event"), true);
  assert.equal(all.has("read_chat"), false);
});

test("list_events in a routine runs on the server against the connected Google calendar (regression: phone-only error)", async () => {
  const { db } = fakeDb();
  const seen: string[][] = [];
  let toolResultSeen = "";
  let step = 0;
  const run = await runRoutineWithTools(
    { ...base, prompt: "Tell me my meetings today" },
    {
      db,
      now,
      sources: calendarConnected,
      connectorDeps: calendarConnector([
        { id: "e1", summary: "Dentist", start: { dateTime: "2027-01-01T10:00:00+03:00" }, end: { dateTime: "2027-01-01T11:00:00+03:00" } },
      ]) as never,
      callModel: async ({ messages, tools }) => {
        seen.push(tools.map((t) => t.function.name));
        step += 1;
        if (step === 1) {
          return { text: "", toolCalls: [{ id: "c1", type: "function", function: { name: "list_events", arguments: JSON.stringify({ from: "2027-01-01T00:00:00+03:00", to: "2027-01-02T00:00:00+03:00" }) } }] };
        }
        toolResultSeen = JSON.stringify(messages.filter((m) => m.role === "tool"));
        return { text: "You have Dentist at 10:00.", toolCalls: [] };
      },
    },
  );
  assert.equal(run.text, "You have Dentist at 10:00.");
  assert.equal(run.needsPhone, undefined);
  assert.match(toolResultSeen, /Dentist/);
  assert.ok(seen[0]!.includes("list_events"));
});

test("a connected calendar that fails to read ends with an honest error, not an empty agenda", async () => {
  const { db } = fakeDb();
  await assert.rejects(
    () => runRoutineWithTools(
      { ...base, prompt: "Tell me my meetings today" },
      {
        db,
        now,
        sources: calendarConnected,
        connectorDeps: calendarConnector([], { fail: true }) as never,
        callModel: scriptedModel([
          [{ name: "list_events", args: { from: "2027-01-01T00:00:00+03:00", to: "2027-01-02T00:00:00+03:00" } }],
          "You have nothing today.",
        ]),
      },
    ),
    /couldn't be read/,
  );
});

test("find_free_time computes free slots on the server", async () => {
  const slots = findFreeSlots({
    from: "2027-01-01T09:00:00+03:00",
    to: "2027-01-01T18:00:00+03:00",
    events: [{ start: "2027-01-01T10:00:00+03:00", end: "2027-01-01T11:00:00+03:00" }],
    timeZone: "Asia/Amman",
  });
  assert.deepEqual(slots.map((s) => s.minutes), [60, 420]);

  const { db } = fakeDb();
  let toolResult = "";
  let step = 0;
  await runRoutineWithTools(
    { ...base, prompt: "Find free time today" },
    {
      db, now, sources: calendarConnected,
      connectorDeps: calendarConnector([{ id: "e1", summary: "Dentist", start: { dateTime: "2027-01-01T10:00:00+03:00" }, end: { dateTime: "2027-01-01T11:00:00+03:00" } }]) as never,
      callModel: async ({ messages }) => {
        step += 1;
        if (step === 1) return { text: "", toolCalls: [{ id: "c1", type: "function", function: { name: "find_free_time", arguments: JSON.stringify({ from: "2027-01-01T09:00:00+03:00", to: "2027-01-01T18:00:00+03:00" }) } }] };
        toolResult = JSON.stringify(messages.filter((m) => m.role === "tool"));
        return { text: "You are free 09:00-10:00 and 11:00-18:00.", toolCalls: [] };
      },
    },
  );
  assert.match(toolResult, /free/);
  assert.match(toolResult, /busy_count\\":1/);
});

test("no connected calendar: the model's list_events request parks a phone step instead of failing with the phone-only error", async () => {
  const { db } = fakeDb();
  const run = await runRoutineWithTools(
    { ...base, prompt: "لخص مواعيدي اليوم" },
    {
      db, now, sources: noAccounts,
      callModel: scriptedModel([
        [{ name: "list_events", args: { from: "2027-01-01T00:00:00+03:00", to: "2027-01-02T00:00:00+03:00" } }],
        "لا توجد مواعيد.",
      ]),
    },
  );
  assert.ok(run.needsPhone, "expected a parked phone step");
  assert.equal(run.needsPhone!.pending.length, 1);
  assert.equal(run.needsPhone!.pending[0]!.name, "list_events");
  assert.equal(run.needsPhone!.pending[0]!.id, "call-1-0");
  assert.equal(run.text, "", "the model's guess must not be used");
});

test("no connected calendar and the model never asks for it: no keyword guess, the routine just runs", async () => {
  const { db } = fakeDb();
  const run = await runRoutineWithTools(
    { ...base, prompt: "Write a short motivational quote about meetings and calendars" },
    { db, now, sources: noAccounts, callModel: scriptedModel(["Keep going."]) },
  );
  assert.equal(run.text, "Keep going.");
  assert.equal(run.needsPhone, undefined);
});

test("phone step: the app sends phone calendar events and the routine finishes with them", async () => {
  const f = fakeDb();
  f.runs.push({ id: "run-1", userId: "u-1", status: "needs_phone" });
  const parked = await runRoutineWithTools(
    { ...base, prompt: "Summarize my meetings today" },
    {
      db: f.db, now, sources: noAccounts,
      callModel: scriptedModel([
        [{ name: "list_events", args: { from: "2027-01-01T00:00:00+03:00", to: "2027-01-02T00:00:00+03:00" } }],
        "ignored",
      ]),
    },
  );
  const stepId = await parkPhoneCalendarStep(f.db, key, {
    routineId: "rt-1", userId: "u-1", conversationId: null,
    step: { ...parked.needsPhone!, runId: "run-1", triggerKind: "schedule" },
    now,
  });
  const listed = await listPhoneCalendarSteps(f.db, key, "u-1", now);
  assert.equal(listed.length, 1);

  let sawPhoneData = false;
  const done = await completePhoneCalendarStep(
    { stepId, userId: "u-1", available: true, events: [{ id: "device:1", title: "Team standup", start: "2027-01-01T09:00:00+03:00", end: "2027-01-01T09:30:00+03:00" }] },
    {
      db: f.db, now, sources: noAccounts,
      callModel: async ({ messages }) => {
        const toolMsgs = messages.filter((m) => m.role === "tool");
        sawPhoneData = JSON.stringify(toolMsgs).includes("Team standup") && !JSON.stringify(toolMsgs).includes("No connected calendar");
        return { text: "Today: Team standup at 09:00.", toolCalls: [] };
      },
    },
  );
  assert.equal(sawPhoneData, true);
  assert.equal(done.status, "ok");
  assert.equal(done.result, "Today: Team standup at 09:00.");
  assert.equal(f.runs[0]!.status, "ok");
  assert.equal(decryptMemoryText(f.runs[0]!.summaryCiphertext, key), "Today: Team standup at 09:00.");
});

test("phone step: phone calendar not allowed ends with the honest connect-calendar message", async () => {
  const f = fakeDb();
  f.runs.push({ id: "run-1", userId: "u-1", status: "needs_phone" });
  const parked = await runRoutineWithTools(
    { ...base, title: "مواعيدي", prompt: "لخص مواعيدي اليوم" },
    { db: f.db, now, sources: noAccounts, callModel: scriptedModel([[{ name: "list_events", args: { from: "2027-01-01T00:00:00+03:00", to: "2027-01-02T00:00:00+03:00" } }]]) },
  );
  const stepId = await parkPhoneCalendarStep(f.db, key, { routineId: "rt-1", userId: "u-1", conversationId: null, step: { ...parked.needsPhone!, runId: "run-1", triggerKind: "schedule" }, now });
  const done = await completePhoneCalendarStep({ stepId, userId: "u-1", available: false, events: [] }, { db: f.db, now, sources: noAccounts });
  assert.equal(done.status, "needs_connection");
  assert.match(done.result, /اربط تقويم Google أو Outlook/);
  assert.equal(f.routines[0]!.lastStatus, "needs_connection");
});

test("mail requested with no connected mailbox ends honestly; encrypted chat tools end honestly", async () => {
  const { db } = fakeDb();
  const mail = await runRoutineWithTools(
    { ...base, prompt: "Summarize my unread email" },
    { db, now, sources: noAccounts, callModel: scriptedModel([[{ name: "list_emails", args: {} }], "You have 3 emails."]) },
  );
  assert.equal(mail.blocked?.reason, "mail_unavailable");
  assert.equal(mail.blocked?.connect, "mail");

  const chat = await runRoutineWithTools(
    { ...base, prompt: "Summarize my chats" },
    { db, now, sources: noAccounts, callModel: scriptedModel([[{ name: "read_chat", args: { chat: "Ada" } }], "Ada said hi."]) },
  );
  assert.equal(chat.blocked?.reason, "chats_phone_only");
  assert.equal(chat.text, "");
});

test("approving forget_memory really deletes; unsupported approvals fail instead of claiming success", async () => {
  const f = fakeDb();
  f.memories.push({ id: "m1", ciphertext: encryptMemoryText("Likes tea", key) });
  f.pending.push({
    id: "pa-f", routineId: "rt-1", userId: "u-1", actionType: "delete", status: "pending",
    expiresAt: new Date(now.getTime() + 3600_000),
    payloadCiphertext: encryptMemoryText(JSON.stringify({ tool: "forget_memory", args: { query: "tea" } }), key),
  });
  const ok = await resolvePendingRoutineAction({ actionId: "pa-f", userId: "u-1", decision: "approve" }, { db: f.db, now });
  assert.equal(ok.status, "approved");
  assert.equal(f.memories.length, 0);

  f.pending.push({
    id: "pa-p", routineId: "rt-1", userId: "u-1", actionType: "pay", status: "pending",
    expiresAt: new Date(now.getTime() + 3600_000),
    payloadCiphertext: encryptMemoryText(JSON.stringify({ tool: "propose_payment", args: {} }), key),
  });
  await assert.rejects(() => resolvePendingRoutineAction({ actionId: "pa-p", userId: "u-1", decision: "approve" }, { db: f.db, now }), /isn't supported/);
});

test("routineSources: synced calendar integration counts, unsynced does not", async () => {
  const mk = (lastSyncAt: Date | null) => ({
    sophiaConnectedAccount: { findMany: async () => [] },
    integrationConnection: { findMany: async () => [{ provider: "GOOGLE_CALENDAR", lastSyncAt }] },
  });
  const conn = (db: unknown) => ({ db: db as never, key, config: { enabled: true } as never });
  const synced = mk(now);
  assert.equal((await routineSources(synced as never, "u-1", conn(synced))).calendar, "integration_mirror");
  const unsynced = mk(null);
  assert.equal((await routineSources(unsynced as never, "u-1", conn(unsynced))).calendar, null);
});
