import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import Fastify from "fastify";
import { bookmarkBodySchema, type BookmarkRecord, type BookmarkStore } from "../src/saved-bookmarks.ts";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
const { bookmarkRoutes } = await import("../src/routes/bookmarks.ts");
after(async () => {
  const { prisma } = await import("../src/db.ts");
  await prisma.$disconnect().catch(() => undefined);
});

const u = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const ALICE = u(1), BOB = u(2), CHAT = u(100), OTHER = u(101);

function memoryStore() {
  const rows: BookmarkRecord[] = [];
  const members = new Map([[CHAT, [ALICE]], [OTHER, [BOB]]]);
  let seq = 0;
  const store: BookmarkStore = {
    async isMember(c, user) { return (members.get(c) ?? []).includes(user); },
    async list(user) { return rows.filter((r) => r.userId === user).map((r) => ({ ...r })); },
    async count(user) { return rows.filter((r) => r.userId === user).length; },
    async upsert(input) {
      const found = rows.find((r) => r.userId === input.userId && r.conversationId === input.conversationId && r.messageKey === input.messageKey);
      if (found) return { ...found };
      const row = { id: "b" + ++seq, ...input, createdAt: new Date(Date.now() + seq) };
      rows.push(row);
      return { ...row };
    },
    async remove(user, c, k) {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i]!.userId === user && rows[i]!.conversationId === c && rows[i]!.messageKey === k) rows.splice(i, 1);
      return before - rows.length;
    },
  };
  return { store, rows };
}

async function appFor(user: string, store: BookmarkStore) {
  const app = Fastify({ logger: false });
  await app.register(bookmarkRoutes, {
    store,
    requireUser: async () => ({ sub: user, username: "x", sessionId: "s", expiresAt: new Date(Date.now() + 60_000) }) as never,
  });
  return app;
}

describe("starred message bookmarks", () => {
  it("rejects anything but ids", () => {
    assert.equal(bookmarkBodySchema.safeParse({ conversationId: CHAT, messageKey: "m1", starred: true }).success, true);
    assert.equal(bookmarkBodySchema.safeParse({ conversationId: CHAT, messageKey: "m1", starred: true, text: "hello" }).success, false);
    assert.equal(bookmarkBodySchema.safeParse({ conversationId: CHAT, messageKey: "hello world", starred: true }).success, false);
  });

  it("stars, lists and unstars per user", async () => {
    const { store } = memoryStore();
    const app = await appFor(ALICE, store);
    assert.equal((await app.inject({ method: "PUT", url: "/bookmarks", payload: { conversationId: CHAT, messageKey: "m1", starred: true } })).statusCode, 200);
    await app.inject({ method: "PUT", url: "/bookmarks", payload: { conversationId: CHAT, messageKey: "m1", starred: true } });
    const list = await app.inject({ method: "GET", url: "/bookmarks" });
    assert.deepEqual(list.json().bookmarks.map((b: { messageKey: string }) => b.messageKey), ["m1"]);
    const bob = await appFor(BOB, store);
    assert.equal((await bob.inject({ method: "GET", url: "/bookmarks" })).json().bookmarks.length, 0);
    await app.inject({ method: "PUT", url: "/bookmarks", payload: { conversationId: CHAT, messageKey: "m1", starred: false } });
    assert.equal((await app.inject({ method: "GET", url: "/bookmarks" })).json().bookmarks.length, 0);
  });

  it("refuses to star in a chat the person isn't in", async () => {
    const { store } = memoryStore();
    const app = await appFor(ALICE, store);
    const res = await app.inject({ method: "PUT", url: "/bookmarks", payload: { conversationId: OTHER, messageKey: "m1", starred: true } });
    assert.equal(res.statusCode, 403);
  });

  it("sync uploads older device stars and skips chats the person left", async () => {
    const { store } = memoryStore();
    const app = await appFor(ALICE, store);
    const res = await app.inject({ method: "POST", url: "/bookmarks/sync", payload: { items: [
      { conversationId: CHAT, messageKey: "a" },
      { conversationId: CHAT, messageKey: "b" },
      { conversationId: OTHER, messageKey: "c" },
    ] } });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().bookmarks.map((b: { messageKey: string }) => b.messageKey).sort(), ["a", "b"]);
  });
});
