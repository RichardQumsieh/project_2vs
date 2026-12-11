import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
  currentUsageUser, estimateTokens, meterUsage, normalizeUsageEvent, setUsageSinkForTests, setUsageUser, tokensFromPayload, usageContext, usageDay,
  type UsageRecord,
} from "../src/usage-meter.js";
import { featureLabel, parseAdminIds, rankUsers, shiftDay, summarizeUsage, type UsageRow } from "../src/usage-summary.js";

const NOW = new Date("2026-12-11T10:00:00Z");
const row = (over: Partial<UsageRow>): UsageRow => ({ userId: "user-aaaa", day: "2026-12-11", feature: "ai:studio", kind: "ai", calls: 1, inputTokens: 100, outputTokens: 50, estimatedCalls: 0, bytes: 0, ...over });
const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("usage metering", () => {
  it("buckets by UTC day and estimates tokens", () => {
    assert.equal(usageDay(new Date("2026-12-11T23:59:59Z")), "2026-12-11");
    assert.equal(usageDay(new Date("2026-12-12T00:00:00+03:00")), "2026-12-11");
    assert.equal(estimateTokens(10), 3);
    assert.equal(estimateTokens(-1), 0);
  });

  it("prefers provider token counts, otherwise estimates", () => {
    assert.deepEqual(tokensFromPayload({ usage: { prompt_tokens: 12, completion_tokens: 7 } }, 999, 999), { inputTokens: 12, outputTokens: 7, estimated: false });
    assert.deepEqual(tokensFromPayload({ usage: { input_tokens: 3, output_tokens: 4 } }, 0, 0), { inputTokens: 3, outputTokens: 4, estimated: false });
    assert.deepEqual(tokensFromPayload({}, 40, 8), { inputTokens: 10, outputTokens: 2, estimated: true });
  });

  it("normalises events and drops bad or empty ones", () => {
    const record = normalizeUsageEvent({ feature: "AI:Studio Sketch", kind: "ai", inputTokens: 10.4, outputTokens: -5, estimated: true }, "u1", NOW);
    assert.deepEqual(record, { userId: "u1", day: "2026-12-11", feature: "ai:studio-sketch", kind: "ai", calls: 1, inputTokens: 10, outputTokens: 0, estimatedCalls: 1, bytes: 0 });
    assert.equal(normalizeUsageEvent({ feature: "ai:x", kind: "ai" }, undefined, NOW), null);
    assert.equal(normalizeUsageEvent({ feature: "", kind: "ai" }, "u1", NOW), null);
    assert.equal(normalizeUsageEvent({ feature: "x", kind: "bogus" as never }, "u1", NOW), null);
    assert.equal(normalizeUsageEvent({ feature: "x", kind: "ai", calls: 0 }, "u1", NOW), null);
  });

  it("attributes to the signed-in user of the request context, fire-and-forget", async () => {
    const seen: UsageRecord[] = [];
    setUsageSinkForTests(async (record) => { seen.push(record); }, () => NOW);
    try {
      meterUsage({ feature: "ai:studio", kind: "ai" });
      await usageContext.run({}, async () => {
        meterUsage({ feature: "ai:studio", kind: "ai" });
        setUsageUser("user-1");
        setUsageUser("someone-else");
        assert.equal(currentUsageUser(), "user-1");
        meterUsage({ feature: "search:web", kind: "search" });
      });
      meterUsage({ feature: "upload:media", kind: "upload", bytes: 2048, userId: "user-2" });
      await flush();
      assert.deepEqual(seen.map((r) => r.userId + " " + r.feature), ["user-1 search:web", "user-2 upload:media"]);
    } finally {
      setUsageSinkForTests(null);
    }
  });

  it("never throws or rejects into the caller when the database fails", async () => {
    setUsageSinkForTests(async () => { throw new Error("db down"); }, () => NOW);
    const warn = console.warn;
    let warned = 0;
    console.warn = () => { warned += 1; };
    try {
      assert.doesNotThrow(() => meterUsage({ feature: "ai:agent", kind: "ai", userId: "u1" }));
      setUsageSinkForTests(() => { throw new Error("sync boom"); }, () => NOW);
      assert.doesNotThrow(() => meterUsage({ feature: "ai:agent", kind: "ai", userId: "u1" }));
      await flush();
      assert.equal(warned, 2);
    } finally {
      console.warn = warn;
      setUsageSinkForTests(null);
    }
  });
});

describe("usage summaries", () => {
  it("rolls up today, 7 days and 30 days with a per-feature breakdown and daily series", () => {
    const rows = [
      row({}),
      row({ day: "2026-12-08", feature: "search:web", kind: "search", inputTokens: 0, outputTokens: 0, calls: 3 }),
      row({ day: "2026-12-01", feature: "upload:media", kind: "upload", inputTokens: 0, outputTokens: 0, bytes: 5000 }),
      row({ day: "2026-11-12", feature: "message:sent", kind: "message", inputTokens: 0, outputTokens: 0, calls: 4 }),
      row({ day: "2026-11-11", inputTokens: 999999 }),
      row({ day: "2026-12-12", inputTokens: 999999 }),
    ];
    const summary = summarizeUsage(rows, "2026-12-11");
    assert.equal(summary.today.tokens, 150);
    assert.equal(summary.today.aiCalls, 1);
    assert.equal(summary.week.searches, 3);
    assert.equal(summary.week.uploads, 0);
    assert.equal(summary.month.uploads, 1);
    assert.equal(summary.month.uploadBytes, 5000);
    assert.equal(summary.month.messages, 4);
    assert.equal(summary.month.tokens, 150);
    assert.equal(summary.daily.length, 30);
    assert.equal(summary.daily[0]!.day, "2026-11-12");
    assert.equal(summary.daily[29]!.day, "2026-12-11");
    assert.equal(summary.daily[29]!.tokens, 150);
    assert.deepEqual(summary.features.map((f) => f.feature), ["ai:studio", "message:sent", "search:web", "upload:media"]);
    assert.equal(summary.features[0]!.label, "Studio apps");
  });

  it("ranks users heaviest first", () => {
    const rows = [row({ userId: "light-user" }), row({ userId: "heavy-user", inputTokens: 5000 }), row({ userId: "heavy-user", day: "2026-12-01", feature: "search:web", kind: "search" })];
    const ranked = rankUsers(rows, new Map([["heavy-user", "rich"]]), "2026-12-11");
    assert.deepEqual(ranked.map((u) => u.userId), ["heavy-user", "light-user"]);
    assert.equal(ranked[0]!.username, "rich");
    assert.equal(ranked[0]!.month.searches, 1);
    assert.equal(ranked[0]!.lastActiveDay, "2026-12-11");
    assert.equal(ranked[1]!.username, null);
  });

  it("helpers", () => {
    assert.equal(shiftDay("2026-03-01", 1), "2026-02-28");
    assert.equal(featureLabel("ai:new-thing"), "New thing");
    assert.deepEqual([...parseAdminIds(" abc-123456, def_7890123 bad ")], ["abc-123456", "def_7890123"]);
    assert.equal(parseAdminIds(undefined).size, 0);
  });
});

describe("usage routes", () => {
  async function server(adminIds = new Set(["admin-user-1"])) {
    process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
    process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
    process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
    process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
    const { usageRoutes } = await import("../src/routes/usage.js");
    const app = Fastify();
    const filters: { userId?: string; sinceDay: string }[] = [];
    await app.register(usageRoutes, {
      requireUser: (async (request: { headers: Record<string, unknown> }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
        const user = request.headers["x-test-user"];
        if (typeof user !== "string") { reply.code(401).send({ error: "Sign in" }); return null; }
        return { sub: user };
      }) as never,
      adminIds,
      now: () => NOW,
      loadRows: async (filter) => {
        filters.push(filter);
        const all = [row({ userId: "admin-user-1" }), row({ userId: "member-user-2", inputTokens: 9000 })];
        return filter.userId ? all.filter((r) => r.userId === filter.userId) : all;
      },
      loadUsernames: async (ids) => new Map(ids.map((id) => [id, id.split("-")[0]!] as [string, string])),
    });
    return { app, filters };
  }

  it("shows each user only their own usage", async () => {
    const { app, filters } = await server();
    assert.equal((await app.inject({ url: "/usage/me" })).statusCode, 401);
    const me = await app.inject({ url: "/usage/me", headers: { "x-test-user": "member-user-2" } });
    assert.equal(me.statusCode, 200);
    assert.equal(me.json().userId, "member-user-2");
    assert.equal(me.json().admin, false);
    assert.equal(me.json().asOf, "2026-12-11");
    assert.equal(me.json().today.tokens, 9050);
    assert.deepEqual(filters[0], { userId: "member-user-2", sinceDay: "2026-11-12" });
    await app.close();
  });

  it("the all-users view is owner-only and ranked", async () => {
    const { app } = await server();
    assert.equal((await app.inject({ url: "/admin/usage", headers: { "x-test-user": "member-user-2" } })).statusCode, 404);
    assert.equal((await app.inject({ url: "/admin/usage/admin-user-1", headers: { "x-test-user": "member-user-2" } })).statusCode, 404);
    const all = await app.inject({ url: "/admin/usage", headers: { "x-test-user": "admin-user-1" } });
    assert.equal(all.statusCode, 200);
    assert.deepEqual(all.json().users.map((u: { userId: string }) => u.userId), ["member-user-2", "admin-user-1"]);
    assert.equal(all.json().users[0].username, "member");
    const me = await app.inject({ url: "/usage/me", headers: { "x-test-user": "admin-user-1" } });
    assert.equal(me.json().admin, true);
    const detail = await app.inject({ url: "/admin/usage/member-user-2", headers: { "x-test-user": "admin-user-1" } });
    assert.equal(detail.statusCode, 200);
    assert.equal(detail.json().month.tokens, 9050);
    assert.equal((await app.inject({ url: "/admin/usage/bad%20id", headers: { "x-test-user": "admin-user-1" } })).statusCode, 400);
    await app.close();
  });

  it("nobody is admin when SOPHIA_ADMIN_USER_IDS is empty", async () => {
    const { app } = await server(new Set());
    assert.equal((await app.inject({ url: "/admin/usage", headers: { "x-test-user": "admin-user-1" } })).statusCode, 404);
    await app.close();
  });
});
