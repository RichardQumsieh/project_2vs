import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import {
  canFindUser,
  DailyCapLimiter,
  extractDiscoveryTags,
  formatSuggestionReason,
} from "../src/discovery-privacy.js";
import { canListConversation, isIncomingMessageRequest } from "../src/conversation-visibility.js";
import {
  encodeGeohash,
  geohashNeighbors,
  isNearbyActive,
  NEARBY_TTL_MS,
  normalizeRoomCode,
} from "../src/nearby.js";
import { memoryProfileStore } from "../src/sophia-profile-store.js";
import type { BlockStore } from "../src/routes/blocks.js";
import type { NearbyPerson, NearbySessionRecord, NearbyStore } from "../src/routes/nearby.js";

type BlockMod = typeof import("../src/routes/blocks.js");
type NearbyMod = typeof import("../src/routes/nearby.js");
type InterviewMod = typeof import("../src/routes/sophia-interview.js");

let blockRoutes: BlockMod["blockRoutes"];
let nearbyRoutes: NearbyMod["nearbyRoutes"];
let sophiaInterviewRoutes: InterviewMod["sophiaInterviewRoutes"];

before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({ blockRoutes } = await import("../src/routes/blocks.js"));
  ({ nearbyRoutes } = await import("../src/routes/nearby.js"));
  ({ sophiaInterviewRoutes } = await import("../src/routes/sophia-interview.js"));
});

const authAs = (userId: string) => async (request: { headers: Record<string, unknown> }) => ({
  sub: (typeof request.headers["x-test-user"] === "string" ? request.headers["x-test-user"] : userId),
  sid: "test-session",
  username: "test",
});

describe("discovery privacy & anti-scraping", () => {
  const alice = { id: "u1", username: "alice_j", displayName: "Alice Jordan", discoverability: "everyone" };
  const bob = { id: "u2", username: "bob_exact", displayName: "Bob Exact", discoverability: "exact" };
  const carol = { id: "u3", username: "carol_hidden", displayName: "Carol Hidden", discoverability: "nobody" };

  it("enforces everyone, exact username only, and nobody", () => {
    assert.equal(canFindUser(alice, "ali"), true);
    assert.equal(canFindUser(alice, "Jordan"), true);

    assert.equal(canFindUser(bob, "bob"), false);
    assert.equal(canFindUser(bob, "Bob Exact"), false);
    assert.equal(canFindUser(bob, "@bob_exact"), true);
    assert.equal(canFindUser(bob, "BOB_EXACT"), true);

    assert.equal(canFindUser(carol, "carol_hidden"), false);
    assert.equal(canFindUser(carol, "Carol"), false);
  });

  it("never returns blocked users regardless of discoverability", () => {
    assert.equal(canFindUser(alice, "alice_j", { isBlocked: true }), false);
    assert.equal(canFindUser(bob, "bob_exact", { isBlocked: true }), false);
  });

  it("enforces daily anti-scraping caps and resets on the next UTC day", () => {
    let clock = new Date("2026-12-18T10:00:00.000Z");
    const limiter = new DailyCapLimiter(() => clock);
    assert.equal(limiter.consume("lookup", "u1", 2).allowed, true);
    assert.equal(limiter.consume("lookup", "u1", 2).allowed, true);
    assert.equal(limiter.consume("lookup", "u1", 2).allowed, false);
    // Different user still has quota
    assert.equal(limiter.consume("lookup", "u2", 2).allowed, true);
    // Next day resets
    clock = new Date("2026-12-19T00:01:00.000Z");
    assert.equal(limiter.consume("lookup", "u1", 2).allowed, true);
  });

  it("extracts clean non-PII discovery tags from Sophia facts", () => {
    const tags = extractDiscoveryTags("life", "I love specialty coffee, hiking in Wadi Rum, email me at test@example.com or +962 79 123 4567 https://example.com");
    assert.equal(tags.includes("coffee"), true);
    assert.equal(tags.includes("hiking"), true);
    assert.equal(tags.includes("wadi"), true);
    assert.equal(tags.some((t) => t.includes("@") || t.includes("example") || t.includes("962")), false);
  });

  it("formats clear suggestion reasons", () => {
    assert.equal(formatSuggestionReason({ kind: "mutual", mutualCount: 3, mutualNames: ["Maya"] }), "Friends with Maya and 2 others");
    assert.equal(formatSuggestionReason({ kind: "interests", sharedInterests: ["hiking", "coffee"] }), "You both like hiking and coffee");
    assert.equal(formatSuggestionReason({ kind: "sophia", sharedTopics: ["photography"] }), "Sophia noticed you both share photography");
  });
});

describe("message request visibility", () => {
  it("routes pending incoming 1:1 chats to Requests while keeping outgoing visible to sender", () => {
    const pending = { type: "DIRECT" as const, requestStatus: "pending" as const, initiatedByUserId: "alice", hasMessages: true };
    assert.equal(canListConversation({ ...pending, userId: "alice" }), true);
    assert.equal(canListConversation({ ...pending, userId: "bob" }), false);
    assert.equal(isIncomingMessageRequest({ ...pending, userId: "bob" }), true);
    assert.equal(isIncomingMessageRequest({ ...pending, userId: "alice" }), false);
  });

  it("hides declined chats and keeps accepted chats visible to both", () => {
    const declined = { type: "DIRECT" as const, requestStatus: "declined" as const, initiatedByUserId: "alice", hasMessages: true };
    assert.equal(canListConversation({ ...declined, userId: "alice" }), false);
    assert.equal(canListConversation({ ...declined, userId: "bob" }), false);
    assert.equal(isIncomingMessageRequest({ ...declined, userId: "bob" }), false);

    const accepted = { type: "DIRECT" as const, requestStatus: "accepted" as const, initiatedByUserId: "alice", hasMessages: true };
    assert.equal(canListConversation({ ...accepted, userId: "bob" }), true);
    assert.equal(isIncomingMessageRequest({ ...accepted, userId: "bob" }), false);
  });
});

describe("blocking routes", () => {
  function memoryBlockStore(): BlockStore {
    const users = new Map([
      ["alice", { id: "alice", username: "alice", displayName: "Alice", avatarUrl: null }],
      ["bob", { id: "bob", username: "bob", displayName: "Bob", avatarUrl: null }],
    ]);
    const blocks = new Map<string, Set<string>>();
    return {
      async userExists(id) { return users.has(id); },
      async block(a, b) {
        const set = blocks.get(a) ?? new Set();
        set.add(b);
        blocks.set(a, set);
      },
      async unblock(a, b) { blocks.get(a)?.delete(b); },
      async hasBlocked(a, b) { return blocks.get(a)?.has(b) ?? false; },
      async listMine(a) {
        return [...(blocks.get(a) ?? [])].map((id) => ({
          user: users.get(id)!,
          blockedAt: "2026-12-18T12:00:00.000Z",
        }));
      },
    };
  }

  it("blocks, lists, checks status, unblocks, and rejects self-block", async () => {
    const app = Fastify();
    await app.register(rateLimit, { max: 100, timeWindow: "1 minute" });
    await app.register(blockRoutes, { requireUser: authAs("alice") as any, store: memoryBlockStore() });

    const selfRes = await app.inject({ method: "POST", url: "/blocks/alice" });
    assert.equal(selfRes.statusCode, 400);

    const unknownRes = await app.inject({ method: "POST", url: "/blocks/ghost" });
    assert.equal(unknownRes.statusCode, 404);

    const blockRes = await app.inject({ method: "POST", url: "/blocks/bob" });
    assert.equal(blockRes.statusCode, 200);
    assert.equal(blockRes.json().blocked, true);

    const statusRes = await app.inject({ method: "GET", url: "/blocks/bob/status" });
    assert.equal(statusRes.json().blockedByMe, true);

    const listRes = await app.inject({ method: "GET", url: "/blocks" });
    assert.equal(listRes.json().blocks.length, 1);
    assert.equal(listRes.json().blocks[0].user.username, "bob");

    const unblockRes = await app.inject({ method: "DELETE", url: "/blocks/bob" });
    assert.equal(unblockRes.statusCode, 200);
    assert.equal(unblockRes.json().blocked, false);

    const afterStatus = await app.inject({ method: "GET", url: "/blocks/bob/status" });
    assert.equal(afterStatus.json().blockedByMe, false);
  });
});

describe("Add nearby geohash, room codes, blocking, and 15-minute expiry", () => {
  it("encodes coarse ~1 km geohash cells and computes neighbors", () => {
    const amman = encodeGeohash(31.9539, 35.9106);
    assert.equal(amman.length, 6);
    const neighbors = geohashNeighbors(amman);
    assert.equal(neighbors.includes(amman), true);
    assert.equal(neighbors.length, 9);
    assert.equal(normalizeRoomCode(" 4821 "), "4821");
    assert.equal(normalizeRoomCode("12"), null);
  });

  it("matches only active nearby users, respects blocks, and purges expired sessions", async () => {
    let clock = new Date("2026-12-18T12:00:00.000Z");
    const sessions = new Map<string, NearbySessionRecord>();
    const blocked = new Map<string, Set<string>>();
    const users = new Map<string, { id: string; username: string; displayName: string; avatarUrl: null }>([
      ["alice", { id: "alice", username: "alice", displayName: "Alice", avatarUrl: null }],
      ["bob", { id: "bob", username: "bob", displayName: "Bob", avatarUrl: null }],
      ["carol", { id: "carol", username: "carol", displayName: "Carol", avatarUrl: null }],
    ]);

    const store: NearbyStore = {
      async purgeExpired(now) {
        let count = 0;
        for (const [uid, row] of sessions) {
          if (!isNearbyActive(row.expiresAt, now)) { sessions.delete(uid); count += 1; }
        }
        return count;
      },
      async upsert(userId, input) {
        const rec: NearbySessionRecord = { userId, ...input };
        sessions.set(userId, rec);
        return rec;
      },
      async remove(userId) { sessions.delete(userId); },
      async get(userId) { return sessions.get(userId) ?? null; },
      async blockedIds(userId) { return blocked.get(userId) ?? new Set(); },
      async findMatches(userId, me, blockedIds, now) {
        const myCells = me.cell ? new Set(geohashNeighbors(me.cell)) : new Set<string>();
        const out: NearbyPerson[] = [];
        for (const [uid, other] of sessions) {
          if (uid === userId || blockedIds.has(uid) || !isNearbyActive(other.expiresAt, now)) continue;
          const roomMatch = Boolean(me.roomCode && other.roomCode === me.roomCode);
          const areaMatch = Boolean(other.cell && myCells.has(other.cell));
          if (!roomMatch && !areaMatch) continue;
          out.push({ ...users.get(uid)!, matchKind: roomMatch ? "room" : "area", conversationId: null });
        }
        return out;
      },
    };

    const app = Fastify();
    await app.register(rateLimit, { max: 100, timeWindow: "1 minute" });
    await app.register(nearbyRoutes, {
      requireUser: authAs("alice") as any,
      store,
      now: () => clock,
    });

    // Alice starts with exact lat/lng — server stores only coarse cell, never coordinates
    const aStart = await app.inject({
      method: "POST",
      url: "/nearby/start",
      headers: { "x-test-user": "alice" },
      payload: { lat: 31.9539, lng: 35.9106 },
    });
    assert.equal(aStart.statusCode, 200);
    assert.equal(aStart.json().hasArea, true);
    assert.equal(sessions.get("alice")?.cell?.length, 6);

    // Bob starts nearby (~200 m away)
    await app.inject({
      method: "POST",
      url: "/nearby/start",
      headers: { "x-test-user": "bob" },
      payload: { lat: 31.955, lng: 35.911 },
    });

    // Carol starts with a 4-digit room code only (no location)
    await app.inject({
      method: "POST",
      url: "/nearby/start",
      headers: { "x-test-user": "carol" },
      payload: { roomCode: "4821" },
    });

    // Alice sees Bob (area) but not Carol (different room, no area)
    const aPoll = await app.inject({ method: "GET", url: "/nearby", headers: { "x-test-user": "alice" } });
    assert.equal(aPoll.json().active, true);
    assert.deepEqual(aPoll.json().people.map((p: any) => p.username), ["bob"]);

    // Blocking Bob hides him from Alice's nearby list
    blocked.set("alice", new Set(["bob"]));
    const aPollBlocked = await app.inject({ method: "GET", url: "/nearby", headers: { "x-test-user": "alice" } });
    assert.equal(aPollBlocked.json().people.length, 0);

    // Advance 16 minutes -> sessions expire and are purged on read
    clock = new Date(clock.getTime() + NEARBY_TTL_MS + 60_000);
    const aExpired = await app.inject({ method: "GET", url: "/nearby", headers: { "x-test-user": "alice" } });
    assert.equal(aExpired.json().active, false);
    assert.equal(aExpired.json().people.length, 0);
    assert.equal(sessions.size, 0);
  });
});

describe("Sophia profile shareForDiscovery toggles", () => {
  it("defaults facts to off and supports per-fact and per-category opt-in", async () => {
    const store = memoryProfileStore();
    const saved = await store.upsertFacts("alice", [
      { key: "hobbies", category: "life", value: "Trail running and coffee", confidence: 0.9, source: "interview", share: "private" },
      { key: "city", category: "life", value: "Amman", confidence: 0.9, source: "interview", share: "private" },
    ]);
    assert.equal(Boolean(saved[0]!.shareForDiscovery), false);

    const app = Fastify();
    await app.register(rateLimit, { max: 100, timeWindow: "1 minute" });
    await app.register(sophiaInterviewRoutes, { requireUser: authAs("alice") as any, store, complete: null });

    const toggleOne = await app.inject({
      method: "PATCH",
      url: `/sophia/profile/${saved[0]!.id}`,
      payload: { shareForDiscovery: true },
    });
    assert.equal(toggleOne.statusCode, 200);
    assert.equal(toggleOne.json().fact.shareForDiscovery, true);

    const toggleCat = await app.inject({
      method: "PATCH",
      url: "/sophia/profile/category/life",
      payload: { shareForDiscovery: false },
    });
    assert.equal(toggleCat.statusCode, 200);
    assert.equal(toggleCat.json().updated, 2);

    const after = await store.listFacts("alice");
    assert.equal(after.every((f) => f.shareForDiscovery === false), true);
  });
});
