import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import Fastify from "fastify";
import { GLOW_LIFETIME_MS, glowDesignSchema, glowMusicSchema, signGlowMusic, verifyGlowMusic } from "../src/glows.js";
import type { GlowStorage } from "../src/glow-storage.js";

type Mod = typeof import("../src/routes/glows.js");
let glowRoutes: Mod["glowRoutes"];
type GlowStore = import("../src/routes/glows.js").GlowStore;
type GlowRecord = import("../src/routes/glows.js").GlowRecord;

before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({ glowRoutes } = await import("../src/routes/glows.js"));
});

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const CARA = "33333333-3333-4333-8333-333333333333";
const DAN = "44444444-4444-4444-8444-444444444444"; // not a contact of Alice
const TRACK = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SECRET = "test-stream-secret-0123456789abcdef";
const AUDIO = new Uint8Array(1000).map((_, i) => i % 251);

function memoryStore(contacts: Array<[string, string]>) {
  const glows = new Map<string, GlowRecord>();
  const picks = new Map<string, Set<string>>();
  const close = new Map<string, Set<string>>();
  const linked = (a: string, b: string) => contacts.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const all = [ALICE, BOB, CARA, DAN];
  const store = {
    async contactIds(userId: string) { return all.filter((id) => id !== userId && linked(id, userId)); },
    async people(ids: string[]) { return ids.map((id) => ({ id, username: "u" + id.slice(0, 4), displayName: null, avatarUrl: null })); },
    async closeFriendIds(owner: string) { return [...(close.get(owner) ?? [])]; },
    async setCloseFriends(owner: string, ids: string[]) { close.set(owner, new Set(ids)); },
    async closeFriendOf(viewer: string, authors: string[]) { return new Set(authors.filter((a) => close.get(a)?.has(viewer))); },
    async countLive(author: string, now: Date) { return [...glows.values()].filter((g) => g.authorUserId === author && g.expiresAt > now).length; },
    async create(data: GlowRecord, custom: string[]) {
      const record = { ...data, createdAt: new Date(Date.now() + glows.size) };
      glows.set(record.id, record);
      picks.set(record.id, new Set(custom));
      return record;
    },
    async find(id: string) { return glows.get(id) ?? null; },
    async update(id: string, patch: Partial<GlowRecord>) { const g = glows.get(id); if (g) glows.set(id, { ...g, ...patch }); },
    async setInline() {},
    async getInline() { return null; },
    async remove(id: string) { glows.delete(id); },
    async live(authors: string[], now: Date) { return [...glows.values()].filter((g) => authors.includes(g.authorUserId) && g.status === "live" && g.expiresAt > now); },
    async customPicksFor(viewer: string, ids: string[]) { return new Set(ids.filter((id) => picks.get(id)?.has(viewer))); },
    async recordView() {},
    async react() {},
    async viewsOf() { return []; },
    async viewsBy() { return new Map(); },
    async viewCounts(ids: string[]) { return new Map(ids.map((id) => [id, 0])); },
    async expired(now: Date) { return [...glows.values()].filter((g) => g.expiresAt <= now); },
  } as unknown as GlowStore;
  return { store, glows, close };
}

const storage = {
  configured: () => true,
  async start() { return "up"; },
  async partUrls() { return []; },
  async listParts() { return []; },
  async complete() {},
  async abort() {},
  async size() { return null; },
  async remove() {},
  async downloadUrl() { return "https://bucket.example/x"; },
  async read() { return new Uint8Array(); },
} as unknown as GlowStorage;

async function build() {
  const mem = memoryStore([[ALICE, BOB], [ALICE, CARA], [BOB, DAN]]);
  let clock = new Date("2026-12-15T10:00:00Z");
  let user = ALICE;
  const accessChecks: Array<[string, string]> = [];
  const app = Fastify();
  await app.register(glowRoutes, {
    store: mem.store,
    storage,
    now: () => clock,
    authenticate: async () => ({ sub: user }),
    streamSecret: SECRET,
    musicTrackAccess: async (trackId, userId) => { accessChecks.push([trackId, userId]); return trackId === TRACK && userId === ALICE; },
    musicTrackAudio: async (trackId) => (trackId === TRACK ? { bytes: AUDIO, mimeType: "audio/mpeg" } : null),
  });
  return {
    app, mem, accessChecks,
    as(next: string) { user = next; },
    advance(ms: number) { clock = new Date(clock.getTime() + ms); },
    now: () => clock,
  };
}

const song = { source: "generated", trackId: TRACK, title: "Night Drive", artist: "Sophia Studio", clipStartMs: 30_000, clipDurationMs: 20_000, placement: "full" };

async function postMusicGlow(t: Awaited<ReturnType<typeof build>>, extra: Record<string, unknown> = {}) {
  const res = await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", design: { music: song }, ...extra } });
  return res;
}

async function linkFor(t: Awaited<ReturnType<typeof build>>, glowId: string) {
  const res = await t.app.inject({ method: "POST", url: "/glows/" + glowId + "/music" });
  return res;
}

describe("Glow music design", () => {
  it("accepts a song on a text Glow without text, and a sticker only on photo Glows", () => {
    assert.equal(glowDesignSchema.parse({ music: song }).music?.clipDurationMs, 20_000);
    assert.equal(glowDesignSchema.parse({}).music, null);
    assert.equal(glowDesignSchema.safeParse({ music: { ...song, clipDurationMs: 10_000 } }).success, false);
    assert.equal(glowDesignSchema.safeParse({ music: { ...song, clipDurationMs: 45_000 } }).success, false);
    assert.equal(glowDesignSchema.safeParse({ music: { ...song, trackId: undefined } }).success, false);
    assert.equal(glowDesignSchema.safeParse({ music: { source: "youtube", title: "x", artist: "y" } }).success, false);
  });

  it("signs links bound to the Glow, the viewer and the expiry", () => {
    const exp = 2_000_000_000;
    const sig = signGlowMusic("g1", BOB, exp, SECRET);
    assert.equal(verifyGlowMusic("g1", BOB, exp, sig, SECRET, 1_000), true);
    assert.equal(verifyGlowMusic("g2", BOB, exp, sig, SECRET, 1_000), false);
    assert.equal(verifyGlowMusic("g1", CARA, exp, sig, SECRET, 1_000), false);
    assert.equal(verifyGlowMusic("g1", BOB, exp + 1, sig, SECRET, 1_000), false);
    assert.equal(verifyGlowMusic("g1", BOB, exp, sig, SECRET, exp * 1000), false);
  });
});

describe("Glow music access", () => {
  it("posts a music Glow only with a song the author may use", async () => {
    const t = await build();
    const created = await postMusicGlow(t);
    assert.equal(created.statusCode, 201);
    assert.equal(created.json().glow.design.music.trackId, TRACK);
    assert.deepEqual(t.accessChecks, [[TRACK, ALICE]]);

    t.as(BOB);
    const stolen = await postMusicGlow(t);
    assert.equal(stolen.statusCode, 404);

    t.as(ALICE);
    const stickerOnText = await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", design: { text: "hi", music: { ...song, placement: "sticker" } } } });
    assert.equal(stickerOnText.statusCode, 400);
  });

  it("lets an allowed viewer stream the song, with Range support", async () => {
    const t = await build();
    const glow = (await postMusicGlow(t)).json().glow;
    t.as(BOB);
    const link = await linkFor(t, glow.id);
    assert.equal(link.statusCode, 200);
    const { url, expiresAt } = link.json();
    assert.ok(new Date(expiresAt).getTime() <= new Date(glow.expiresAt).getTime());
    assert.ok(new Date(expiresAt).getTime() - t.now().getTime() <= 10 * 60 * 1000);

    const full = await t.app.inject({ method: "GET", url });
    assert.equal(full.statusCode, 200);
    assert.equal(full.headers["content-type"], "audio/mpeg");
    assert.equal(full.rawPayload.byteLength, AUDIO.byteLength);

    const part = await t.app.inject({ method: "GET", url, headers: { range: "bytes=100-199" } });
    assert.equal(part.statusCode, 206);
    assert.equal(part.headers["content-range"], "bytes 100-199/1000");
    assert.equal(part.rawPayload.byteLength, 100);

    // The author can listen too.
    t.as(ALICE);
    const own = await linkFor(t, glow.id);
    assert.equal((await t.app.inject({ method: "GET", url: own.json().url })).statusCode, 200);
  });

  it("refuses viewers outside the audience, both for the link and the stream", async () => {
    const t = await build();
    const glow = (await postMusicGlow(t)).json().glow;
    t.as(BOB);
    const url = (await linkFor(t, glow.id)).json().url as string;

    t.as(DAN);
    assert.equal((await linkFor(t, glow.id)).statusCode, 404);

    // A link signed for Bob cannot be replayed by swapping in Dan as the viewer.
    const forged = url.replace("u=" + BOB, "u=" + DAN);
    assert.equal((await t.app.inject({ method: "GET", url: forged })).statusCode, 403);

    // Close-friends Glow: a contact who isn't a close friend can't get the song.
    t.as(ALICE);
    t.mem.close.set(ALICE, new Set([CARA]));
    const closeGlow = (await postMusicGlow(t, { audience: "close" })).json().glow;
    t.as(BOB);
    assert.equal((await linkFor(t, closeGlow.id)).statusCode, 404);
    t.as(CARA);
    assert.equal((await linkFor(t, closeGlow.id)).statusCode, 200);
  });

  it("stops streaming once the viewer is removed from the audience or the Glow is deleted", async () => {
    const t = await build();
    const glow = (await postMusicGlow(t)).json().glow;
    t.as(BOB);
    const url = (await linkFor(t, glow.id)).json().url as string;
    assert.equal((await t.app.inject({ method: "GET", url })).statusCode, 200);
    t.as(ALICE);
    assert.equal((await t.app.inject({ method: "DELETE", url: "/glows/" + glow.id })).statusCode, 200);
    assert.equal((await t.app.inject({ method: "GET", url })).statusCode, 404);
  });

  it("stops streaming after the Glow expires, and never issues a link past the Glow's expiry", async () => {
    const t = await build();
    const glow = (await postMusicGlow(t)).json().glow;
    t.advance(GLOW_LIFETIME_MS - 2 * 60 * 1000);
    t.as(BOB);
    const link = await linkFor(t, glow.id);
    assert.equal(link.statusCode, 200);
    assert.equal(new Date(link.json().expiresAt).getTime(), new Date(glow.expiresAt).getTime());
    const url = link.json().url as string;
    assert.equal((await t.app.inject({ method: "GET", url })).statusCode, 200);
    t.advance(3 * 60 * 1000);
    assert.equal((await linkFor(t, glow.id)).statusCode, 404);
    // The link expired together with the Glow, so the stream refuses it.
    assert.equal((await t.app.inject({ method: "GET", url })).statusCode, 403);
  });

  it("rejects a bad, tampered or expired signature", async () => {
    const t = await build();
    const glow = (await postMusicGlow(t)).json().glow;
    t.as(BOB);
    const url = (await linkFor(t, glow.id)).json().url as string;
    const parsed = new URL("http://x" + url);
    const bad = new URL(parsed);
    bad.searchParams.set("s", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    assert.equal((await t.app.inject({ method: "GET", url: bad.pathname + bad.search })).statusCode, 403);
    const later = new URL(parsed);
    later.searchParams.set("e", String(Number(parsed.searchParams.get("e")) + 3600));
    assert.equal((await t.app.inject({ method: "GET", url: later.pathname + later.search })).statusCode, 403);
    const missing = new URL(parsed);
    missing.searchParams.delete("s");
    assert.equal((await t.app.inject({ method: "GET", url: missing.pathname + missing.search })).statusCode, 403);
    t.advance(11 * 60 * 1000);
    assert.equal((await t.app.inject({ method: "GET", url })).statusCode, 403);
  });

  it("has no audio link for a YouTube song Glow or a Glow without music", async () => {
    const t = await build();
    const yt = await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", design: { music: { source: "youtube", videoId: "dQw4w9WgXcQ", title: "Song", artist: "Artist" } } } });
    assert.equal(yt.statusCode, 201);
    assert.equal((await linkFor(t, yt.json().glow.id)).statusCode, 404);
    const plain = await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", design: { text: "hello" } } });
    assert.equal((await linkFor(t, plain.json().glow.id)).statusCode, 404);
  });
  it("persists optional sticker x/y position and rejects out-of-range coordinates", () => {
    const valid = glowMusicSchema.parse({
      source: "youtube",
      videoId: "dQw4w9WgXcQ",
      title: "Never Gonna Give You Up",
      artist: "Rick Astley",
      clipStartMs: 0,
      clipDurationMs: 15_000,
      placement: "sticker",
      x: 0.32,
      y: 0.64,
    });
    assert.equal(valid.x, 0.32);
    assert.equal(valid.y, 0.64);

    assert.throws(() =>
      glowMusicSchema.parse({
        source: "youtube",
        videoId: "dQw4w9WgXcQ",
        title: "Bad",
        artist: "Pos",
        clipStartMs: 0,
        clipDurationMs: 15_000,
        placement: "sticker",
        x: 1.5,
        y: 0.5,
      }),
    );
  });
});
