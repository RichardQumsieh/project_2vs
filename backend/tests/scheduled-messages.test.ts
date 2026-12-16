import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import Fastify from "fastify";
import { checkSendAt, memoryScheduledStore, parsePayload, runScheduledTick, type DeliverResult, type ScheduledRecord } from "../src/scheduled-messages.ts";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
const { scheduledMessageRoutes } = await import("../src/routes/scheduled-messages.ts");
after(async () => {
  const { prisma } = await import("../src/db.ts");
  await prisma.$disconnect().catch(() => undefined);
});

const u = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const ME = u(1), OTHER = u(2), CHAT = u(100), GROUP = u(101);
const T0 = new Date("2026-12-16T08:00:00Z");
function body(logical = u(500)) {
  return {
    senderDeviceId: u(10), logicalMessageId: logical,
    envelopes: [{ recipientDeviceId: u(20), ciphertext: "Y2lwaGVy", nonce: "bm9uY2U=", ratchetHeader: { recipientDeviceId: u(20), dh: "x", n: 0, pn: 0 } }],
  };
}

async function setup(deliver: (row: ScheduledRecord) => Promise<DeliverResult> = async () => ({ status: 200, body: { ok: true } })) {
  const store = memoryScheduledStore();
  let now = T0;
  const delivered: ScheduledRecord[] = [];
  const app = Fastify();
  let user = ME;
  await app.register(scheduledMessageRoutes, {
    store, now: () => now,
    deliver: async (row) => { delivered.push(row); return deliver(row); },
    canSchedule: async (_userId, conversationId) => (conversationId === CHAT ? "ok" : conversationId === GROUP ? "group" : "not_found"),
    authenticate: async () => ({ sub: user }),
  });
  return { app, store, delivered, setNow: (d: Date) => { now = d; }, as: (id: string) => { user = id; } };
}

describe("scheduled messages: rules", () => {
  it("accepts times between a minute and a year ahead", () => {
    assert.equal(checkSendAt(new Date(T0.getTime() + 10_000), T0), "Pick a time at least a minute from now.");
    assert.equal(checkSendAt(new Date(T0.getTime() + 3_600_000), T0), null);
    assert.equal(checkSendAt(new Date(T0.getTime() + 400 * 86_400_000), T0), "Pick a time within the next year.");
  });
  it("only stores encrypted envelope bodies with a message id", () => {
    assert.equal(parsePayload(body()).ok, true);
    assert.equal(parsePayload({ ...body(), logicalMessageId: undefined }).ok, false);
    assert.equal(parsePayload({ plaintext: "hello" }).ok, false);
  });
});

describe("scheduled messages: routes and delivery", () => {
  it("schedules, lists without ciphertext, and delivers when due", async () => {
    const { app, store, delivered, setNow } = await setup();
    const created = await app.inject({ method: "POST", url: "/scheduled-messages", payload: { conversationId: CHAT, sendAt: new Date(T0.getTime() + 3_600_000).toISOString(), message: body() } });
    assert.equal(created.statusCode, 201);
    const listed = (await app.inject({ method: "GET", url: "/scheduled-messages?conversationId=" + CHAT })).json() as { scheduled: Record<string, unknown>[] };
    assert.equal(listed.scheduled.length, 1);
    assert.equal(listed.scheduled[0]!.status, "pending");
    assert.equal("payload" in listed.scheduled[0]!, false);
    assert.deepEqual(await runScheduledTick({ store, deliver: async () => ({ status: 200, body: {} }), now: () => T0 }), { due: 0, sent: 0, failed: 0 });
    setNow(new Date(T0.getTime() + 3_700_000));
    const tick = await runScheduledTick({ store, deliver: async (row) => { delivered.push(row); return { status: 200, body: {} }; }, now: () => new Date(T0.getTime() + 3_700_000) });
    assert.equal(tick.sent, 1);
    assert.equal(delivered[0]!.logicalMessageId, u(500));
    const row = [...store.rows.values()][0]!;
    assert.equal(row.status, "sent");
    assert.deepEqual(row.payload, {}, "ciphertext is dropped once delivered");
    // A second tick never sends it twice.
    assert.equal((await runScheduledTick({ store, deliver: async () => ({ status: 200, body: {} }), now: () => new Date(T0.getTime() + 3_800_000) })).sent, 0);
    await app.close();
  });

  it("refuses groups, strangers, bad times and other people's items", async () => {
    const { app, as } = await setup();
    const at = new Date(T0.getTime() + 3_600_000).toISOString();
    assert.equal((await app.inject({ method: "POST", url: "/scheduled-messages", payload: { conversationId: GROUP, sendAt: at, message: body() } })).statusCode, 409);
    assert.equal((await app.inject({ method: "POST", url: "/scheduled-messages", payload: { conversationId: u(999), sendAt: at, message: body() } })).statusCode, 404);
    assert.equal((await app.inject({ method: "POST", url: "/scheduled-messages", payload: { conversationId: CHAT, sendAt: T0.toISOString(), message: body() } })).statusCode, 400);
    const created = (await app.inject({ method: "POST", url: "/scheduled-messages", payload: { conversationId: CHAT, sendAt: at, message: body() } })).json() as { scheduled: { id: string } };
    as(OTHER);
    assert.equal((await app.inject({ method: "DELETE", url: "/scheduled-messages/" + created.scheduled.id })).statusCode, 404);
    await app.close();
  });

  it("edits, cancels and sends now", async () => {
    const { app, store, delivered } = await setup();
    const at = new Date(T0.getTime() + 3_600_000).toISOString();
    const a = (await app.inject({ method: "POST", url: "/scheduled-messages", payload: { conversationId: CHAT, sendAt: at, message: body(u(501)) } })).json() as { scheduled: { id: string } };
    const later = new Date(T0.getTime() + 7_200_000).toISOString();
    const edited = await app.inject({ method: "PUT", url: "/scheduled-messages/" + a.scheduled.id, payload: { sendAt: later, message: body(u(502)) } });
    assert.equal(edited.statusCode, 200);
    assert.equal((edited.json() as { scheduled: { logicalMessageId: string; sendAt: string } }).scheduled.logicalMessageId, u(502));
    const now = await app.inject({ method: "POST", url: "/scheduled-messages/" + a.scheduled.id + "/send-now", payload: {} });
    assert.equal(now.statusCode, 200);
    assert.equal(delivered.length, 1);
    assert.equal((await app.inject({ method: "DELETE", url: "/scheduled-messages/" + a.scheduled.id })).statusCode, 409, "already sent");
    const b = (await app.inject({ method: "POST", url: "/scheduled-messages", payload: { conversationId: CHAT, sendAt: at, message: body(u(503)) } })).json() as { scheduled: { id: string } };
    assert.equal((await app.inject({ method: "DELETE", url: "/scheduled-messages/" + b.scheduled.id })).statusCode, 200);
    assert.equal(store.rows.get(b.scheduled.id)!.status, "cancelled");
    await app.close();
  });

  it("marks a refused delivery failed and retries server errors later", async () => {
    const store = memoryScheduledStore();
    const base = { senderUserId: ME, conversationId: CHAT, payload: body(), status: "pending" as const, attempts: 0, error: null, sentAt: null, sendAt: T0 };
    await store.create({ ...base, id: u(601), logicalMessageId: u(601) });
    await store.create({ ...base, id: u(602), logicalMessageId: u(602) });
    const result = await runScheduledTick({ store, now: () => T0, deliver: async (row) => (row.id === u(601) ? { status: 409, body: { error: "The active device list changed. Refresh and retry sending." } } : { status: 503, body: {} }) });
    assert.equal(result.failed, 1);
    assert.equal(store.rows.get(u(601))!.status, "failed");
    assert.match(store.rows.get(u(601))!.error ?? "", /device list/);
    assert.equal(store.rows.get(u(602))!.status, "pending");
    assert.ok(store.rows.get(u(602))!.sendAt.getTime() > T0.getTime());
  });
});
