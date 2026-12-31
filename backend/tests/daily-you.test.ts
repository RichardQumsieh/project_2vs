import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

const {
  DAILY_CATEGORIES,
  DailyYouError,
  categoryForDay,
  getTodayDailyLesson,
  listDailyLessonHistory,
  parseLessonJson,
  toggleDailyLessonBookmark,
  utcDayKey,
} = await import("../src/daily-you.ts");
const { dailyYouRoutes } = await import("../src/routes/daily-you.ts");
const { MemoryMediaVault } = await import("../src/media-vault.ts");

function fakeLessonDb() {
  const rows: any[] = [];
  return {
    rows,
    async findUnique({ where }: any) {
      if (where.id) return rows.find((r) => r.id === where.id) ?? null;
      if (where.dayKey_language) {
        return (
          rows.find(
            (r) => r.dayKey === where.dayKey_language.dayKey && r.language === where.dayKey_language.language,
          ) ?? null
        );
      }
      return null;
    },
    async findMany({ where = {}, orderBy, take }: any = {}) {
      let out = rows.filter((r) => {
        if (where.language && r.language !== where.language) return false;
        if (where.dayKey && typeof where.dayKey === "object" && where.dayKey.lt) {
          if (!(r.dayKey < where.dayKey.lt)) return false;
        }
        return true;
      });
      if (orderBy?.dayKey === "desc") out.sort((a, b) => (a.dayKey < b.dayKey ? 1 : a.dayKey > b.dayKey ? -1 : 0));
      if (take) out = out.slice(0, take);
      return out;
    },
    async create({ data }: any) {
      const dup = rows.find((r) => r.dayKey === data.dayKey && r.language === data.language);
      if (dup) {
        const err: any = new Error("Unique constraint failed");
        err.code = "P2002";
        throw err;
      }
      const row = { ...data, createdAt: new Date() };
      rows.push(row);
      return row;
    },
  };
}

function fakeArtifactDb() {
  const rows: any[] = [];
  return {
    rows,
    async findMany({ where = {} }: any = {}) {
      return rows.filter((r) => {
        if (where.userId && r.userId !== where.userId) return false;
        if (where.slot && r.slot !== where.slot) return false;
        if (where.groupId?.in && !where.groupId.in.includes(r.groupId)) return false;
        return true;
      });
    },
    async findUnique({ where }: any) {
      return rows.find((r) => r.groupId === where.groupId_slot.groupId && r.slot === where.groupId_slot.slot) ?? null;
    },
    async upsert({ where, create, update }: any) {
      const idx = rows.findIndex(
        (r) => r.groupId === where.groupId_slot.groupId && r.slot === where.groupId_slot.slot,
      );
      if (idx >= 0) {
        rows[idx] = { ...rows[idx], ...update };
        return rows[idx];
      }
      const row = { ...create, createdAt: new Date() };
      rows.push(row);
      return row;
    },
  };
}

const VALID_LESSON_JSON = JSON.stringify({
  title: "The Quiet Strength of Unhurried Work",
  hook: "Excellence rarely shouts; it shows up in the craft no one asked you to inspect.",
  paragraphs: [
    "Most days are lost not to lack of talent, but to fragmented attention that treats every ping as urgent.",
    "When you protect one unhurried block for your deepest work, your standards rise without raising your blood pressure.",
    "Treat today's output as a gift of integrity rather than a performance for applause.",
  ],
  actions: [
    "Silence notifications for the first 60 minutes of your main task today.",
    "Finish one small detail on your most important project to a standard you'd proudly sign.",
  ],
  quote: { text: "Whatever you do, work at it with all your heart, as working for the Lord.", source: "Colossians 3:23" },
  imagePrompt: "Warm morning light across a quiet cedar wood desk with a linen notebook",
});

function fakeMediaProvider(opts: { fail?: boolean; delayMs?: number } = {}) {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    id: "fake",
    imageModel: "fake-img",
    videoModel: "fake-vid",
    supports: (kind: string) => kind === "image",
    async generateImage() {
      calls++;
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      if (opts.fail) throw new Error("upstream image provider down");
      return { bytes: new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]), mime: "image/png" };
    },
    async startVideo() {
      throw new Error("unused");
    },
    async pollVideo() {
      throw new Error("unused");
    },
    async download() {
      throw new Error("unused");
    },
  };
}

describe("Daily You — category rotation", () => {
  it("rotates cleanly through all 8 categories across 8 consecutive days", () => {
    const seen = new Set<string>();
    const start = Date.UTC(2026, 11, 31);
    for (let i = 0; i < DAILY_CATEGORIES.length; i++) {
      const key = utcDayKey(new Date(start + i * 86_400_000));
      seen.add(categoryForDay(key).id);
    }
    assert.equal(seen.size, DAILY_CATEGORIES.length);
    assert.equal(categoryForDay("2026-12-31").id, categoryForDay("2027-01-08").id);
  });

  it("parses valid JSON and rejects incomplete payloads without fallback", () => {
    const parsed = parseLessonJson(VALID_LESSON_JSON);
    assert.equal(parsed.title, "The Quiet Strength of Unhurried Work");
    assert.equal(parsed.paragraphs.length, 3);
    assert.equal(parsed.actions.length, 2);
    assert.equal(parsed.quote?.source, "Colossians 3:23");

    assert.throws(() => parseLessonJson("{}"), DailyYouError);
    assert.throws(() => parseLessonJson("not json at all"), DailyYouError);
  });
});

describe("Daily You — generation, caching, deduplication & zero-fallback", () => {
  it("generates once per day/language and caches for all subsequent users", async () => {
    const lessonDb = fakeLessonDb();
    const artifactDb = fakeArtifactDb();
    const vault = new MemoryMediaVault();
    const media = fakeMediaProvider();
    let modelCalls = 0;

    const deps = {
      lessonDb,
      artifactDb,
      vault,
      modelConfig: { apiKey: "test-key", baseUrl: "https://example.test/v1", model: "test-model" },
      mediaProvider: media as any,
      now: () => new Date("2026-12-31T08:00:00Z"),
      callModel: async () => {
        modelCalls++;
        return { text: VALID_LESSON_JSON, model: "test-model" };
      },
    };

    const first = await getTodayDailyLesson("user-a", "en", deps);
    const second = await getTodayDailyLesson("user-b", "en", deps);
    assert.equal(modelCalls, 1);
    assert.equal(media.calls, 1);
    assert.equal(first.lesson.id, second.lesson.id);
    assert.equal(first.todayKey, "2026-12-31");
    assert.equal(first.categories.filter((c) => c.active).length, 1);

    // Arabic generates separately once and caches
    const ar = await getTodayDailyLesson("user-a", "ar", deps);
    assert.equal(modelCalls, 2);
    assert.equal(media.calls, 2);
    assert.equal(ar.lesson.language, "ar");
    assert.notEqual(ar.lesson.id, first.lesson.id);
  });

  it("deduplicates concurrent requests for the same day/language", async () => {
    const lessonDb = fakeLessonDb();
    const artifactDb = fakeArtifactDb();
    const vault = new MemoryMediaVault();
    const media = fakeMediaProvider({ delayMs: 25 });
    let modelCalls = 0;

    const deps = {
      lessonDb,
      artifactDb,
      vault,
      modelConfig: { apiKey: "test-key", baseUrl: "https://example.test/v1", model: "test-model" },
      mediaProvider: media as any,
      now: () => new Date("2027-01-02T09:00:00Z"),
      callModel: async () => {
        modelCalls++;
        await new Promise((r) => setTimeout(r, 25));
        return { text: VALID_LESSON_JSON, model: "test-model" };
      },
    };

    const results = await Promise.all([
      getTodayDailyLesson("u1", "en", deps),
      getTodayDailyLesson("u2", "en", deps),
      getTodayDailyLesson("u3", "en", deps),
      getTodayDailyLesson("u4", "en", deps),
    ]);
    assert.equal(modelCalls, 1);
    assert.equal(media.calls, 1);
    assert.equal(new Set(results.map((r) => r.lesson.id)).size, 1);
  });

  it("returns honest error and stores nothing when model or image fails", async () => {
    const lessonDb = fakeLessonDb();
    const vault = new MemoryMediaVault();

    await assert.rejects(
      () =>
        getTodayDailyLesson("u1", "en", {
          lessonDb,
          vault,
          modelConfig: { apiKey: "test-key", baseUrl: "https://example.test/v1", model: "test-model" },
          mediaProvider: fakeMediaProvider({ fail: true }) as any,
          now: () => new Date("2027-01-03T10:00:00Z"),
          callModel: async () => ({ text: VALID_LESSON_JSON, model: "test-model" }),
        }),
      (err: any) => err instanceof DailyYouError && err.code === "image_failed",
    );
    assert.equal(lessonDb.rows.length, 0);
  });
});

describe("Daily You — history, bookmarks & Fastify routes", () => {
  it("serves today, history, image bytes, and My files bookmark toggle", async () => {
    const lessonDb = fakeLessonDb();
    const artifactDb = fakeArtifactDb();
    const vault = new MemoryMediaVault();
    const media = fakeMediaProvider();

    const makeDeps = (isoDate: string) => ({
      lessonDb,
      artifactDb,
      vault,
      modelConfig: { apiKey: "test-key", baseUrl: "https://example.test/v1", model: "test-model" },
      mediaProvider: media as any,
      now: () => new Date(isoDate),
      callModel: async () => ({ text: VALID_LESSON_JSON, model: "test-model" }),
    });

    // Seed two past days
    await getTodayDailyLesson("u1", "en", makeDeps("2026-12-29T10:00:00Z"));
    await getTodayDailyLesson("u1", "en", makeDeps("2026-12-30T10:00:00Z"));

    const app = Fastify();
    await app.register(dailyYouRoutes, {
      requireUser: async () => ({ sub: "u1", email: "u1@test.local" } as any),
      deps: makeDeps("2026-12-31T10:00:00Z"),
    });

    const todayRes = await app.inject({ method: "GET", url: "/daily-you/today?lang=en" });
    assert.equal(todayRes.statusCode, 200);
    const todayBody = todayRes.json();
    assert.equal(todayBody.todayKey, "2026-12-31");
    assert.equal(todayBody.lesson.bookmarked, false);

    // Stream image bytes
    const imgRes = await app.inject({ method: "GET", url: `/daily-you/${todayBody.lesson.id}/image` });
    assert.equal(imgRes.statusCode, 200);
    assert.equal(imgRes.headers["content-type"], "image/png");
    assert.ok(imgRes.rawPayload.length > 0);

    // Toggle bookmark -> creates SophiaArtifact in My files
    const bmOn = await app.inject({ method: "POST", url: `/daily-you/${todayBody.lesson.id}/bookmark`, payload: {} });
    assert.equal(bmOn.statusCode, 200);
    assert.equal(bmOn.json().bookmarked, true);
    assert.equal(artifactDb.rows.length, 1);
    assert.equal(artifactDb.rows[0].kind, "image");
    assert.equal(artifactDb.rows[0].bookmarked, true);

    // Toggle off
    const bmOff = await app.inject({ method: "POST", url: `/daily-you/${todayBody.lesson.id}/bookmark`, payload: {} });
    assert.equal(bmOff.statusCode, 200);
    assert.equal(bmOff.json().bookmarked, false);

    // History returns past 2 days newest first
    const histRes = await app.inject({ method: "GET", url: "/daily-you/history?lang=en&limit=10" });
    assert.equal(histRes.statusCode, 200);
    const histBody = histRes.json();
    assert.equal(histBody.items.length, 2);
    assert.equal(histBody.items[0].dayKey, "2026-12-30");
    assert.equal(histBody.items[1].dayKey, "2026-12-29");

    // Helper direct call check
    const bmDirect = await toggleDailyLessonBookmark("u1", histBody.items[0].id, true, makeDeps("2026-12-31T10:00:00Z"));
    assert.equal(bmDirect.bookmarked, true);
    const histAfter = await listDailyLessonHistory("u1", "en", { limit: 10 }, makeDeps("2026-12-31T10:00:00Z"));
    assert.equal(histAfter.items[0]!.bookmarked, true);

    await app.close();
  });
});
