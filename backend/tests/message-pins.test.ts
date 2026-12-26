import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import Fastify from "fastify";
import {
  MAX_ACTIVE_PINS,
  activePins,
  pinExpiresAt,
  type MessagePinRecord,
  type MessagePinStore,
} from "../src/message-pins.ts";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
const { messagePinRoutes } = await import("../src/routes/message-pins.ts");
after(async () => {
  const { prisma } = await import("../src/db.ts");
  await prisma.$disconnect().catch(() => undefined);
});

const u = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const ALICE = u(1), BOB = u(2), STRANGER = u(3), CHAT = u(100);
const M = (n: number) => u(500 + n);
const T0 = new Date("2026-12-26T12:00:00Z");
const HOUR = 3_600_000;

function memoryStore() {
  const rows = new Map<string, MessagePinRecord>();
  const members = new Map<string, string[]>([[CHAT, [ALICE, BOB]]]);
  const deleted = new Set<string>();
  let seq = 0;
  const store: MessagePinStore = {
    async isMember(conversationId, userId) {
      return (members.get(conversationId) ?? []).includes(userId);
    },
    async isDeleted(conversationId, messageKey) {
      return deleted.has(conversationId + ":" + messageKey);
    },
    async listAll(conversationId) {
      return [...rows.values()].filter((row) => row.conversationId === conversationId).map((row) => ({ ...row }));
    },
    async upsert(input) {
      const key = input.conversationId + ":" + input.messageKey;
      const existing = rows.get(key);
      const row: MessagePinRecord = { id: existing?.id ?? "pin-" + ++seq, ...input };
      rows.set(key, row);
      return { ...row };
    },
    async deleteByIds(ids) {
      for (const [key, row] of rows) if (ids.includes(row.id)) rows.delete(key);
    },
    async deleteByKey(conversationId, messageKey) {
      return rows.delete(conversationId + ":" + messageKey) ? 1 : 0;
    },
    async memberIds(conversationId) {
      return [...(members.get(conversationId) ?? [])];
    },
  };
  return { store, rows, deleted };
}

async function setup() {
  const mem = memoryStore();
  let now = T0;
  let user: string | null = ALICE;
  const published: { userId: string; frame: { type: string; conversationId: string; pins: { messageKey: string }[]; reason: string } }[] = [];
  const app = Fastify();
  await app.register(messagePinRoutes, {
    store: mem.store,
    now: () => now,
    authenticate: async (_req, reply) => {
      if (!user) {
        reply.code(401).send({ error: "Unauthorized" });
        return null;
      }
      return { sub: user };
    },
    publish: async (userId, frame) => {
      published.push({ userId, frame: JSON.parse(frame) });
    },
  });
  return {
    app, ...mem, published,
    setNow: (d: Date) => { now = d; },
    as: (id: string | null) => { user = id; },
  };
}

type PinList = { pins: { messageKey: string; expiresAt: string | null; pinnedByUserId: string }[]; dropped?: string[] };

describe("message pins: duration rules", () => {
  it("computes expiry for 24h, 7d, 30d and forever", () => {
    assert.equal(pinExpiresAt("24h", T0)!.getTime() - T0.getTime(), 24 * HOUR);
    assert.equal(pinExpiresAt("7d", T0)!.getTime() - T0.getTime(), 7 * 24 * HOUR);
    assert.equal(pinExpiresAt("30d", T0)!.getTime() - T0.getTime(), 30 * 24 * HOUR);
    assert.equal(pinExpiresAt("forever", T0), null);
  });
  it("filters expired pins and keeps forever pins, newest first", () => {
    const base = { conversationId: CHAT, pinnedByUserId: ALICE };
    const pins: MessagePinRecord[] = [
      { ...base, id: "a", messageKey: M(1), createdAt: new Date(T0.getTime() - 3 * HOUR), expiresAt: new Date(T0.getTime() - 1) },
      { ...base, id: "b", messageKey: M(2), createdAt: new Date(T0.getTime() - 2 * HOUR), expiresAt: null },
      { ...base, id: "c", messageKey: M(3), createdAt: new Date(T0.getTime() - HOUR), expiresAt: new Date(T0.getTime() + HOUR) },
    ];
    assert.deepEqual(activePins(pins, T0).map((p) => p.messageKey), [M(3), M(2)]);
  });
});

describe("message pins: routes", () => {
  it("pins with a duration, lists it, and notifies every member in realtime", async () => {
    const { app, published } = await setup();
    const created = await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(1), duration: "24h" } });
    assert.equal(created.statusCode, 201);
    const body = created.json() as PinList;
    assert.equal(body.pins.length, 1);
    assert.equal(body.pins[0]!.expiresAt, new Date(T0.getTime() + 24 * HOUR).toISOString());
    assert.equal(body.pins[0]!.pinnedByUserId, ALICE);
    assert.deepEqual(published.map((p) => p.userId).sort(), [ALICE, BOB].sort());
    assert.equal(published[0]!.frame.type, "pins:updated");
    assert.equal(published[0]!.frame.reason, "pinned");
    const listed = (await app.inject({ method: "GET", url: `/conversations/${CHAT}/pins` })).json() as PinList;
    assert.deepEqual(listed.pins.map((p) => p.messageKey), [M(1)]);
    assert.equal(JSON.stringify(listed).includes("plaintext"), false);
    await app.close();
  });

  it("forever pins have no expiry", async () => {
    const { app } = await setup();
    const created = await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(1), duration: "forever" } });
    assert.equal((created.json() as PinList).pins[0]!.expiresAt, null);
    await app.close();
  });

  it("only conversation members can list, pin or unpin", async () => {
    const { app, as } = await setup();
    as(STRANGER);
    assert.equal((await app.inject({ method: "GET", url: `/conversations/${CHAT}/pins` })).statusCode, 403);
    assert.equal((await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(1), duration: "7d" } })).statusCode, 403);
    assert.equal((await app.inject({ method: "DELETE", url: `/conversations/${CHAT}/pins/${M(1)}` })).statusCode, 403);
    as(null);
    assert.equal((await app.inject({ method: "GET", url: `/conversations/${CHAT}/pins` })).statusCode, 401);
    as(BOB);
    assert.equal((await app.inject({ method: "GET", url: "/conversations/not-a-uuid/pins" })).statusCode, 400);
    await app.close();
  });

  it("rejects bad durations and non-uuid message keys", async () => {
    const { app } = await setup();
    assert.equal((await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(1), duration: "1h" } })).statusCode, 400);
    assert.equal((await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: "hello world", duration: "7d" } })).statusCode, 400);
    assert.equal((await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(1), duration: "7d", text: "secret" } })).statusCode, 201);
    await app.close();
  });

  it("refuses to pin a message deleted for everyone", async () => {
    const { app, deleted } = await setup();
    deleted.add(CHAT + ":" + M(1));
    assert.equal((await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(1), duration: "7d" } })).statusCode, 410);
    await app.close();
  });

  it("keeps at most 3 active pins and drops the oldest", async () => {
    const { app, setNow } = await setup();
    for (let i = 1; i <= MAX_ACTIVE_PINS; i++) {
      setNow(new Date(T0.getTime() + i * 1000));
      assert.equal((await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(i), duration: "forever" } })).statusCode, 201);
    }
    setNow(new Date(T0.getTime() + 10_000));
    const fourth = (await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(4), duration: "30d" } })).json() as PinList;
    assert.deepEqual(fourth.dropped, [M(1)]);
    assert.deepEqual(fourth.pins.map((p) => p.messageKey), [M(4), M(3), M(2)]);
    await app.close();
  });

  it("re-pinning a message changes its duration instead of adding a duplicate", async () => {
    const { app, rows, setNow } = await setup();
    await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(1), duration: "24h" } });
    setNow(new Date(T0.getTime() + HOUR));
    const again = (await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(1), duration: "forever" } })).json() as PinList;
    assert.equal(again.pins.length, 1);
    assert.equal(again.pins[0]!.expiresAt, null);
    assert.equal(rows.size, 1);
    await app.close();
  });

  it("expired pins disappear from the list and free their slot", async () => {
    const { app, rows, setNow } = await setup();
    await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(1), duration: "24h" } });
    await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(2), duration: "forever" } });
    setNow(new Date(T0.getTime() + 24 * HOUR + 1));
    const listed = (await app.inject({ method: "GET", url: `/conversations/${CHAT}/pins` })).json() as PinList;
    assert.deepEqual(listed.pins.map((p) => p.messageKey), [M(2)]);
    assert.equal(rows.size, 1, "expired rows are cleaned up");
    // An expired message can be pinned again.
    const again = await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(1), duration: "7d" } });
    assert.equal(again.statusCode, 201);
    assert.deepEqual((again.json() as PinList).pins.map((p) => p.messageKey), [M(1), M(2)]);
    await app.close();
  });

  it("expired pins do not count toward the limit", async () => {
    const { app, setNow } = await setup();
    await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(1), duration: "24h" } });
    await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(2), duration: "forever" } });
    await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(3), duration: "forever" } });
    setNow(new Date(T0.getTime() + 25 * HOUR));
    const next = (await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(4), duration: "forever" } })).json() as PinList;
    assert.deepEqual(next.dropped, []);
    assert.deepEqual(next.pins.map((p) => p.messageKey).sort(), [M(2), M(3), M(4)].sort());
    await app.close();
  });

  it("unpins and tells the other members", async () => {
    const { app, published, as } = await setup();
    await app.inject({ method: "POST", url: `/conversations/${CHAT}/pins`, payload: { messageKey: M(1), duration: "7d" } });
    published.length = 0;
    as(BOB);
    const removed = await app.inject({ method: "DELETE", url: `/conversations/${CHAT}/pins/${M(1)}` });
    assert.equal(removed.statusCode, 200);
    assert.deepEqual((removed.json() as PinList).pins, []);
    assert.equal(published.length, 2);
    assert.equal(published[0]!.frame.reason, "unpinned");
    // Unpinning something that is not pinned is harmless.
    assert.equal((await app.inject({ method: "DELETE", url: `/conversations/${CHAT}/pins/${M(9)}` })).statusCode, 200);
    assert.equal((await app.inject({ method: "DELETE", url: `/conversations/${CHAT}/pins/nope` })).statusCode, 400);
    await app.close();
  });
});
