import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { EXCERPT_MAX, PULSE_SOURCES, gatherPulseCandidates, isInnovationStory, itemId, parseFeed, plainText, type FetchLike, type PulseCandidate, type PulseSource } from "../src/pulse-sources.js";
import { acceptEnglishDraft, composeEdition, copyIsGrounded, localizeEdition, type PulseModel } from "../src/pulse-editor.js";
import { computeStreak, ensureEdition, resetPulseForTests, type PulseRepository, type PulseSpark, type SavedPulseItem, type StoredEdition } from "../src/pulse-service.js";

type RoutesMod = typeof import("../src/routes/pulse.js");
let pulseRoutes: RoutesMod["pulseRoutes"];
let pulseLimitsFromEnv: RoutesMod["pulseLimitsFromEnv"];

before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({ pulseRoutes, pulseLimitsFromEnv } = await import("../src/routes/pulse.js"));
});

const NOW = new Date("2026-12-15T06:00:00Z");
const LONG = "Researchers built a new solar cell that converts 31 percent of sunlight. ".repeat(20);

function rss(items: { title: string; link: string; description: string; date?: string }[]) {
  return '<?xml version="1.0"?><rss><channel><title>Feed</title>' + items.map((i) =>
    "<item><title><![CDATA[" + i.title + "]]></title><link>" + i.link + "</link><description><![CDATA[" + i.description + "]]></description><pubDate>" + (i.date ?? "Mon, 14 Dec 2026 10:00:00 +0000") + "</pubDate></item>").join("") + "</channel></rss>";
}

const atom = '<feed><entry><id>tag:x</id><published>2026-12-14T18:55:59Z</published><link rel="alternate" type="text/html" href="https://theconversation.com/robots-learn-to-cook-1"/><title>Robots learn to cook &amp; clean</title><content type="html">&lt;figure&gt;&lt;img src="x.jpg"/&gt;&lt;figcaption&gt;Photo credit&lt;/figcaption&gt;&lt;/figure&gt;&lt;p&gt;A kitchen robot learned 12 recipes by watching videos.&lt;/p&gt;</content></entry></feed>';
const rdf = '<rdf:RDF><items><rdf:Seq><rdf:li rdf:resource="https://www.nature.com/articles/a1"/></rdf:Seq></items><item rdf:about="https://www.nature.com/articles/a1"><title>Gene therapy restores hearing</title><link>https://www.nature.com/articles/a1</link><description>A one-time treatment helped 5 children hear.</description><dc:date>2026-12-14</dc:date></item></rdf:RDF>';

function feedFor(source: PulseSource): string {
  const n = (k: number) => ({
    title: source.name + " breakthrough " + k + " in battery design",
    link: "https://" + source.domain + "/story-" + source.id + "-" + k,
    description: "<p>Engineers in Amman report a battery that lasts " + (k + 1) + " times longer.</p>" + (k === 0 ? LONG : ""),
  });
  if (source.id === "conv-tech") return atom;
  if (source.id === "nature") return rdf;
  return rss([n(0), n(1), n(2), { ...n(3), date: "Mon, 01 Dec 2026 10:00:00 +0000" }]);
}

function makeFetch(options: { failing?: string[]; calls?: string[] } = {}): FetchLike {
  return async (url) => {
    options.calls?.push(url);
    const source = PULSE_SOURCES.find((s) => s.url === url);
    if (source && options.failing?.includes(source.id)) return { ok: false, status: 500, text: async () => "" };
    if (url.endsWith("/topstories.json")) return { ok: true, status: 200, text: async () => JSON.stringify([1, 2, 3]) };
    const hn = url.match(/item\/(\d+)\.json$/);
    if (hn) {
      const stories: Record<string, unknown> = {
        1: { id: 1, type: "story", title: "Open-source robot arm for 100 dollars", url: "https://example.org/arm", score: 420, time: NOW.getTime() / 1000 - 3600 },
        2: { id: 2, type: "story", title: "Ask HN: what are you working on?", url: "https://example.org/ask", score: 900, time: NOW.getTime() / 1000 },
        3: { id: 3, type: "story", title: "Fusion startup hits record", url: "https://example.org/fusion", score: 12, time: NOW.getTime() / 1000 },
      };
      return { ok: true, status: 200, text: async () => JSON.stringify(stories[hn[1]!] ?? null) };
    }
    if (!source) return { ok: false, status: 404, text: async () => "" };
    return { ok: true, status: 200, text: async () => feedFor(source) };
  };
}

function copyFor(c: PulseCandidate, ar = false) {
  return ar
    ? { headline: "عنوان " + c.title.slice(0, 20), summary: "ملخص عربي للقصة.", why: "لماذا يهم ذلك.", think: "ماذا ستبني؟" }
    : { headline: "New: " + c.title.slice(0, 60), summary: "A team reports progress on this idea.", why: "It could make devices last longer.", think: "What would you build with it?" };
}

/** A fake editor: picks the first ten candidates, adds a bogus link the server must ignore. */
function fakeModel(options: { failEnglish?: boolean; failArabic?: boolean; invent?: boolean; calls?: string[] } = {}): PulseModel {
  return async ({ purpose, user }) => {
    options.calls?.push(purpose);
    if (purpose === "pulse-editor") {
      if (options.failEnglish) throw new Error("upstream 503");
      const ids = [...user.matchAll(/"id":"([a-z0-9]+)"/g)].map((m) => m[1]!);
      const stories = ids.slice(0, 10).map((id, index) => ({
        id,
        section: index === 0 ? "mena" : index === 1 ? "space" : "ai",
        headline: options.invent && index === 2 ? "Battery lasts 99 times longer" : "Headline " + String.fromCharCode(65 + index),
        summary: "A team reports progress on this idea.",
        why: "It could make devices last longer.",
        think: "What would you build with it?",
        link: "https://evil.example/phish",
      }));
      return JSON.stringify({ editorNote: "Today is about patient builders.", leadId: ids[1], stories });
    }
    if (purpose === "pulse-translate") {
      if (options.failArabic) return "not json";
      const english = JSON.parse(user) as { stories: { id: string }[] };
      return JSON.stringify({ editorNote: "اليوم عن البناة الصبورين.", stories: english.stories.map((s) => ({ id: s.id, headline: "عنوان", summary: "ملخص عربي للقصة.", why: "لماذا يهم ذلك.", think: "ماذا ستبني؟" })) });
    }
    if (purpose === "pulse-spark") return JSON.stringify({ title: "Build a tiny solar charger", idea: "Sketch a charger for your street.", firstStep: "List three parts." });
    if (purpose === "pulse-discuss") return JSON.stringify({ reply: "From this source: the battery lasts longer." });
    throw new Error("unexpected " + purpose);
  };
}

function memoryRepo() {
  const editions = new Map<string, StoredEdition>();
  const reads = new Map<string, Map<string, string[]>>();
  const saves = new Map<string, Map<string, SavedPulseItem>>();
  const sparks: (PulseSpark & { userId: string })[] = [];
  const repo: PulseRepository = {
    async findEdition(date) { return editions.get(date) ?? null; },
    async latestEditionBefore(date) { return [...editions.values()].filter((e) => e.date < date).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null; },
    async saveEdition(e) { editions.set(e.date, structuredClone(e)); },
    async recordRead(userId, day, id) {
      const m = reads.get(userId) ?? new Map<string, string[]>();
      const list = m.get(day) ?? [];
      if (!list.includes(id)) list.push(id);
      m.set(day, list); reads.set(userId, m);
    },
    async readDays(userId, since) { return [...(reads.get(userId) ?? new Map()).entries()].filter(([d]) => d >= since).map(([day, itemIds]) => ({ day, itemIds })); },
    async listSaved(userId) { return [...(saves.get(userId)?.values() ?? [])]; },
    async countSaved(userId) { return saves.get(userId)?.size ?? 0; },
    async saveItem(userId, item) { const m = saves.get(userId) ?? new Map(); m.set(item.itemId, item); saves.set(userId, m); },
    async unsaveItem(userId, id) { saves.get(userId)?.delete(id); },
    async countSparksSince(userId, since) { return sparks.filter((s) => s.userId === userId && Date.parse(s.createdAt) >= since.getTime()).length; },
    async addSpark(userId, value) { const s = { ...value, id: "s" + sparks.length, createdAt: NOW.toISOString(), userId }; sparks.push(s); return s; },
    async listSparks(userId) { return sparks.filter((s) => s.userId === userId); },
    async userInterests() { return ["robotics", "solar"]; },
  };
  return { repo, editions, reads };
}

beforeEach(() => resetPulseForTests());

describe("pulse sources", () => {
  it("parses RSS, Atom and RDF and keeps only short excerpts", () => {
    const source = PULSE_SOURCES.find((s) => s.id === "mittr")!;
    const items = parseFeed(feedFor(source), source);
    assert.equal(items.length, 4);
    assert.ok(items[0]!.excerpt.length <= EXCERPT_MAX);
    assert.ok(!items[0]!.excerpt.includes("<p>"));
    assert.equal(items[0]!.id, itemId(items[0]!.link));

    const conv = parseFeed(atom, PULSE_SOURCES.find((s) => s.id === "conv-tech")!);
    assert.equal(conv[0]!.link, "https://theconversation.com/robots-learn-to-cook-1");
    assert.equal(conv[0]!.title, "Robots learn to cook & clean");
    assert.equal(conv[0]!.excerpt, "A kitchen robot learned 12 recipes by watching videos.");

    const nature = parseFeed(rdf, PULSE_SOURCES.find((s) => s.id === "nature")!);
    assert.equal(nature.length, 1);
    assert.equal(nature[0]!.publishedAt, "2026-12-14T00:00:00.000Z");
  });

  it("drops unsafe links and strips markup", () => {
    const source = PULSE_SOURCES[0]!;
    const items = parseFeed(rss([{ title: "x", link: "javascript:alert(1)", description: "" }]), source);
    assert.equal(items.length, 0);
    assert.equal(plainText("&lt;b&gt;Hi&lt;/b&gt; &amp; <i>there</i>"), "Hi & there");
  });

  it("keeps only real innovation stories from Hacker News", () => {
    assert.equal(isInnovationStory({ type: "story", title: "New battery chemistry", url: "https://x.org", score: 300 }), true);
    assert.equal(isInnovationStory({ type: "story", title: "Ask HN: battery advice", url: "https://x.org", score: 300 }), false);
    assert.equal(isInnovationStory({ type: "story", title: "New battery chemistry", url: "https://x.org", score: 10 }), false);
  });

  it("skips failing sources, old items and duplicates", async () => {
    const gathered = await gatherPulseCandidates({ fetchImpl: makeFetch({ failing: ["ieee"] }), now: NOW });
    const ieee = gathered.sources.find((s) => s.id === "ieee")!;
    assert.equal(ieee.ok, false);
    assert.ok(gathered.candidates.length > 20);
    assert.ok(gathered.candidates.every((c) => !c.link.includes("-3")), "the December 1 item is too old");
    assert.equal(new Set(gathered.candidates.map((c) => c.id)).size, gathered.candidates.length);
    const hn = gathered.candidates.filter((c) => c.sourceId === "hn");
    assert.deepEqual(hn.map((c) => c.link), ["https://example.org/arm"]);
  });
});

describe("pulse editor", () => {
  async function candidates() {
    return (await gatherPulseCandidates({ fetchImpl: makeFetch(), now: NOW })).candidates;
  }

  it("writes a bilingual edition from real items and keeps source links", async () => {
    const list = await candidates();
    const result = await composeEdition({ candidates: list, date: "2026-12-15", now: NOW, model: fakeModel(), callsLeft: 4 });
    const doc = result.document;
    assert.equal(doc.mode, "ai");
    assert.equal(result.modelCalls, 2);
    assert.ok(doc.stories.length >= 8 && doc.stories.length <= 12);
    assert.equal(doc.stories[0]!.id, doc.leadId);
    const links = new Set(list.map((c) => c.link));
    assert.ok(doc.stories.every((s) => links.has(s.link) && !s.link.includes("evil")));
    assert.ok(doc.stories.every((s) => s.en && s.ar));
    assert.equal(doc.editorNote.ar, "اليوم عن البناة الصبورين.");
    const ar = localizeEdition(doc, "ar");
    assert.equal(ar.stories[0]!.copyLanguage, "ar");
    assert.ok(ar.sections.length >= 2);
  });

  it("only allows the MENA section for regional stories", async () => {
    const list = await candidates();
    const doc = (await composeEdition({ candidates: list, date: "2026-12-15", now: NOW, model: fakeModel(), callsLeft: 4 })).document;
    for (const story of doc.stories.filter((s) => s.section === "mena")) {
      const c = list.find((x) => x.id === story.id)!;
      assert.ok(c.hint === "mena" || /amman|jordan/i.test(c.title + c.excerpt));
    }
  });

  it("drops copy with numbers the source never mentioned", async () => {
    const list = await candidates();
    const c = list[0]!;
    assert.equal(copyIsGrounded({ headline: "Lasts 1 times longer, 31 percent", summary: "", why: "", think: "" }, c), true);
    assert.equal(copyIsGrounded({ headline: "Lasts 99 times longer", summary: "", why: "", think: "" }, c), false);
    const doc = (await composeEdition({ candidates: list, date: "2026-12-15", now: NOW, model: fakeModel({ invent: true }), callsLeft: 4 })).document;
    assert.equal(doc.stories.filter((s) => s.en === null).length, 1);
  });

  it("falls back to source items when the AI fails or is off", async () => {
    const list = await candidates();
    const failed = await composeEdition({ candidates: list, date: "2026-12-15", now: NOW, model: fakeModel({ failEnglish: true }), callsLeft: 4 });
    assert.equal(failed.document.mode, "sources");
    assert.ok(failed.document.stories.length >= 8);
    assert.ok(failed.document.stories.every((s) => s.en === null && s.link.startsWith("https://")));
    const off = await composeEdition({ candidates: list, date: "2026-12-15", now: NOW, model: null, callsLeft: 4 });
    assert.equal(off.modelCalls, 0);
    assert.equal(acceptEnglishDraft("{\"stories\": []}", list), null);
  });

  it("keeps English when the Arabic pass fails", async () => {
    const list = await candidates();
    const doc = (await composeEdition({ candidates: list, date: "2026-12-15", now: NOW, model: fakeModel({ failArabic: true }), callsLeft: 4 })).document;
    assert.equal(doc.mode, "ai");
    assert.ok(doc.stories.every((s) => s.ar === null));
    const ar = localizeEdition(doc, "ar");
    assert.equal(ar.stories[0]!.copyLanguage, "en");
    assert.equal(ar.editorNote, "Today is about patient builders.");
  });
});

describe("pulse edition caching and budget", () => {
  it("generates once per day for everyone, even when requests race", async () => {
    const { repo } = memoryRepo();
    const calls: string[] = [];
    const deps = { repo, model: fakeModel({ calls }), fetchImpl: makeFetch(), imageLookup: null };
    const [a, b, c] = await Promise.all([ensureEdition(deps, NOW), ensureEdition(deps, NOW), ensureEdition(deps, NOW)]);
    assert.ok(a && b && c);
    assert.deepEqual(calls, ["pulse-editor", "pulse-translate"]);
    await ensureEdition(deps, new Date(NOW.getTime() + 3_600_000));
    assert.equal(calls.length, 2);
  });

  it("retries a source-only edition later but never beyond the daily model budget", async () => {
    const { repo, editions } = memoryRepo();
    const calls: string[] = [];
    const failing = { repo, model: fakeModel({ failEnglish: true, calls }), fetchImpl: makeFetch(), limits: { aiCallsPerDay: 2, sparksPerUserPerDay: 3, discussTurnsPerUserPerDay: 20, savedMax: 300 }, imageLookup: null };
    await ensureEdition(failing, NOW);
    assert.equal(editions.get("2026-12-15")!.mode, "sources");
    await ensureEdition(failing, new Date(NOW.getTime() + 2 * 3_600_000), { retryFallback: true });
    await ensureEdition(failing, new Date(NOW.getTime() + 4 * 3_600_000), { retryFallback: true });
    assert.equal(calls.length, 2);
    assert.equal(editions.get("2026-12-15")!.aiCalls, 2);
  });

  it("reads cost caps from the environment", () => {
    assert.deepEqual(pulseLimitsFromEnv({ PULSE_AI_MAX_CALLS_PER_DAY: "2", PULSE_SPARKS_PER_DAY: "5" }).aiCallsPerDay, 2);
    assert.equal(pulseLimitsFromEnv({ PULSE_AI_MAX_CALLS_PER_DAY: "999" }).aiCallsPerDay, 12);
    assert.equal(pulseLimitsFromEnv({}).sparksPerUserPerDay, 3);
  });
});

describe("pulse streaks", () => {
  it("counts consecutive reading days and keeps yesterday's streak alive", () => {
    const days = [{ day: "2026-12-12", itemIds: ["a"] }, { day: "2026-12-13", itemIds: ["a"] }, { day: "2026-12-14", itemIds: ["b", "c"] }];
    const s = computeStreak(days, "2026-12-15");
    assert.equal(s.streak, 3);
    assert.equal(s.readToday, 0);
    assert.equal(s.week.length, 7);
    assert.equal(computeStreak([...days, { day: "2026-12-15", itemIds: ["x"] }], "2026-12-15").streak, 4);
    assert.equal(computeStreak([{ day: "2026-12-10", itemIds: ["a"] }], "2026-12-15").streak, 0);
    assert.equal(computeStreak(days, "2026-12-15").best, 3);
  });
});

describe("pulse routes", () => {
  async function server(options: { userId?: string | null; model?: PulseModel | null; enabled?: boolean; sparks?: number } = {}) {
    const memory = memoryRepo();
    const app = Fastify();
    await app.register(rateLimit, { global: false });
    const userId = options.userId === undefined ? "u1" : options.userId;
    await app.register(pulseRoutes, {
      repo: memory.repo,
      model: options.model === undefined ? fakeModel() : options.model,
      fetchImpl: makeFetch(),
      imageLookup: null,
      enabled: options.enabled ?? true,
      now: () => NOW,
      limits: { aiCallsPerDay: 4, sparksPerUserPerDay: options.sparks ?? 2, discussTurnsPerUserPerDay: 2, savedMax: 300 },
      authenticate: async (_request, reply) => {
        if (!userId) { reply.code(401).send({ error: "Unauthorized" }); return null; }
        return { sub: userId };
      },
    });
    return { app, memory };
  }

  it("serves today's edition in the requested language", async () => {
    const { app } = await server();
    const res = await app.inject({ method: "GET", url: "/pulse/today?lang=ar&day=2026-12-15" });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.edition.date, "2026-12-15");
    assert.equal(body.edition.mode, "ai");
    assert.equal(body.edition.stories[0].summary, "ملخص عربي للقصة.");
    assert.equal(body.me.streak, 0);
    assert.equal(body.stale, false);
  });

  it("requires sign-in and honours PULSE_ENABLED", async () => {
    assert.equal((await (await server({ userId: null })).app.inject({ method: "GET", url: "/pulse/today" })).statusCode, 401);
    assert.equal((await (await server({ enabled: false })).app.inject({ method: "GET", url: "/pulse/today" })).statusCode, 404);
    const sources = await (await server()).app.inject({ method: "GET", url: "/pulse/sources" });
    assert.equal(sources.json().sources.length, PULSE_SOURCES.length);
  });

  it("tracks reads, saves and unsaves", async () => {
    const { app } = await server();
    const today = (await app.inject({ method: "GET", url: "/pulse/today" })).json();
    const itemId = today.edition.stories[0].id;
    const read = await app.inject({ method: "POST", url: "/pulse/read", payload: { editionDate: "2026-12-15", itemId, day: "2026-12-15" } });
    assert.equal(read.json().streak.streak, 1);
    assert.equal(read.json().streak.readToday, 1);
    const saved = await app.inject({ method: "PUT", url: "/pulse/saved", payload: { editionDate: "2026-12-15", itemId, lang: "en" } });
    assert.equal(saved.statusCode, 200);
    assert.equal(saved.json().item.link, today.edition.stories[0].link);
    assert.equal((await app.inject({ method: "GET", url: "/pulse/saved" })).json().items.length, 1);
    await app.inject({ method: "DELETE", url: "/pulse/saved/" + itemId });
    assert.equal((await app.inject({ method: "GET", url: "/pulse/saved" })).json().items.length, 0);
    const missing = await app.inject({ method: "POST", url: "/pulse/read", payload: { editionDate: "2026-12-15", itemId: "nope1" } });
    assert.equal(missing.statusCode, 404);
  });

  it("caps sparks and discussion per user per day", async () => {
    const { app } = await server({ sparks: 2 });
    const today = (await app.inject({ method: "GET", url: "/pulse/today" })).json();
    const ref = { editionDate: "2026-12-15", itemId: today.edition.stories[1].id, lang: "en" };
    const first = await app.inject({ method: "POST", url: "/pulse/spark", payload: ref });
    assert.equal(first.statusCode, 200);
    assert.equal(first.json().spark.title, "Build a tiny solar charger");
    assert.equal(first.json().remaining, 1);
    assert.equal((await app.inject({ method: "POST", url: "/pulse/spark", payload: ref })).statusCode, 200);
    const third = await app.inject({ method: "POST", url: "/pulse/spark", payload: ref });
    assert.equal(third.statusCode, 429);
    assert.equal(third.json().code, "pulse_spark_limit");

    const turn = { ...ref, turns: [{ role: "user", content: "How does it work?" }] };
    const talk = await app.inject({ method: "POST", url: "/pulse/discuss", payload: turn });
    assert.equal(talk.statusCode, 200);
    assert.match(talk.json().reply, /battery/);
    await app.inject({ method: "POST", url: "/pulse/discuss", payload: turn });
    assert.equal((await app.inject({ method: "POST", url: "/pulse/discuss", payload: turn })).statusCode, 429);
  });

  it("serves a source-only edition and refuses AI actions when the model is off", async () => {
    const { app } = await server({ model: null });
    const today = (await app.inject({ method: "GET", url: "/pulse/today" })).json();
    assert.equal(today.edition.mode, "sources");
    assert.equal(today.edition.stories[0].summary, null);
    const spark = await app.inject({ method: "POST", url: "/pulse/spark", payload: { editionDate: "2026-12-15", itemId: today.edition.stories[0].id } });
    assert.equal(spark.statusCode, 503);
  });
});
