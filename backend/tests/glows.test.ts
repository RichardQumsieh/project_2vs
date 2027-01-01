import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import Fastify from "fastify";
import {
  GLOW_LIFETIME_MS,
  MAX_GLOW_VIDEO_BYTES,
  MAX_GLOW_VIDEO_SECONDS,
  canViewGlow,
  createGlowSchema,
  glowMediaUrlSeconds,
  glowPartCount,
  glowUploadSizeOk,
  isSafeGlowLink,
} from "../src/glows.js";
import type { GlowStorage } from "../src/glow-storage.js";

type Mod = typeof import("../src/routes/glows.js");
let glowRoutes: Mod["glowRoutes"];
let runGlowCleanup: Mod["runGlowCleanup"];
type GlowStore = import("../src/routes/glows.js").GlowStore;
type GlowRecord = import("../src/routes/glows.js").GlowRecord;

before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({ glowRoutes, runGlowCleanup } = await import("../src/routes/glows.js"));
});

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const CARA = "33333333-3333-4333-8333-333333333333";
const DAN = "44444444-4444-4444-8444-444444444444"; // not a contact of Alice

function memoryStore(contacts: Array<[string, string]>) {
  const glows = new Map<string, GlowRecord>();
  const inline = new Map<string, Uint8Array>();
  const picks = new Map<string, Set<string>>();
  const close = new Map<string, Set<string>>();
  const views = new Map<string, Map<string, { viewerUserId: string; viewedAt: Date; reaction: string | null }>>();
  const linked = (a: string, b: string) => contacts.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const all = [ALICE, BOB, CARA, DAN];
  const store: GlowStore = {
    async contactIds(userId) { return all.filter((id) => id !== userId && linked(id, userId)); },
    async people(ids) { return ids.map((id) => ({ id, username: "u" + id.slice(0, 4), displayName: null, avatarUrl: null })); },
    async closeFriendIds(owner) { return [...(close.get(owner) ?? [])]; },
    async setCloseFriends(owner, ids) { close.set(owner, new Set(ids)); },
    async closeFriendOf(viewer, authors) { return new Set(authors.filter((a) => close.get(a)?.has(viewer))); },
    async countLive(author, now) { return [...glows.values()].filter((g) => g.authorUserId === author && g.expiresAt > now).length; },
    async create(data, custom) {
      const record = { ...data, createdAt: new Date(Date.now() + glows.size) };
      glows.set(record.id, record);
      picks.set(record.id, new Set(custom));
      return record;
    },
    async find(id) { return glows.get(id) ?? null; },
    async update(id, patch) { const g = glows.get(id); if (g) glows.set(id, { ...g, ...patch }); },
    async setInline(id, bytes) { inline.set(id, bytes); },
    async getInline(id) { return inline.get(id) ?? null; },
    async remove(id) { glows.delete(id); inline.delete(id); views.delete(id); },
    async live(authors, now) { return [...glows.values()].filter((g) => authors.includes(g.authorUserId) && g.status === "live" && g.expiresAt > now); },
    async customPicksFor(viewer, ids) { return new Set(ids.filter((id) => picks.get(id)?.has(viewer))); },
    async recordView(glowId, viewer, now) {
      const map = views.get(glowId) ?? new Map();
      if (!map.has(viewer)) map.set(viewer, { viewerUserId: viewer, viewedAt: now, reaction: null });
      views.set(glowId, map);
    },
    async react(glowId, viewer, emoji, now) {
      const map = views.get(glowId) ?? new Map();
      map.set(viewer, { viewerUserId: viewer, viewedAt: map.get(viewer)?.viewedAt ?? now, reaction: emoji });
      views.set(glowId, map);
    },
    async viewsOf(glowId) { return [...(views.get(glowId)?.values() ?? [])]; },
    async viewsBy(viewer, ids) {
      const out = new Map();
      for (const id of ids) { const v = views.get(id)?.get(viewer); if (v) out.set(id, v); }
      return out;
    },
    async viewCounts(ids) { return new Map(ids.map((id) => [id, views.get(id)?.size ?? 0])); },
    async expired(now) { return [...glows.values()].filter((g) => g.expiresAt <= now); },
  };
  return { store, glows, inline };
}

function fakeStorage(configured = true) {
  const objects = new Map<string, number>();
  const uploads = new Map<string, { key: string; parts: Map<number, number> }>();
  const removed: string[] = [];
  const aborted: string[] = [];
  const reads: { key: string; start: number; end: number }[] = [];
  let nextUpload = 1;
  let forceSize: number | null = null;
  const storage: GlowStorage = {
    configured: () => configured,
    async start(key) { const id = "up-" + nextUpload++; uploads.set(id, { key, parts: new Map() }); return id; },
    async partUrls(key, uploadId, parts) { return parts.map((partNumber) => ({ partNumber, url: "https://bucket.example/" + key + "?part=" + partNumber + "&upload=" + uploadId })); },
    async listParts(_key, uploadId) { return [...(uploads.get(uploadId)?.parts ?? new Map()).entries()].map(([partNumber, size]) => ({ partNumber, etag: '"e' + partNumber + '"', size })); },
    async complete(key, uploadId) {
      const up = uploads.get(uploadId);
      const total = [...(up?.parts.values() ?? [])].reduce((a, b) => a + b, 0);
      objects.set(key, forceSize ?? total);
      uploads.delete(uploadId);
    },
    async abort(_key, uploadId) { aborted.push(uploadId); uploads.delete(uploadId); },
    async size(key) { return objects.get(key) ?? null; },
    async remove(key) { removed.push(key); objects.delete(key); },
    async downloadUrl(key, seconds) { return "https://bucket.example/" + key + "?signed=" + seconds; },
    async read(key, range) {
      const size = objects.get(key) ?? 0;
      const start = range?.start ?? 0;
      const end = range?.end ?? size - 1;
      reads.push({ key, start, end });
      return new Uint8Array(end - start + 1).fill(7);
    },
  };
  return {
    storage, objects, removed, aborted, reads,
    putPart(uploadId: string, part: number, size: number) { uploads.get(uploadId)!.parts.set(part, size); },
    forceSize(size: number | null) { forceSize = size; },
  };
}

async function build(opts: { contacts?: Array<[string, string]>; configured?: boolean } = {}) {
  const mem = memoryStore(opts.contacts ?? [[ALICE, BOB], [ALICE, CARA], [BOB, DAN]]);
  const bucket = fakeStorage(opts.configured ?? true);
  let clock = new Date("2026-12-15T10:00:00Z");
  let user = ALICE;
  const app = Fastify();
  await app.register(glowRoutes, {
    store: mem.store,
    storage: bucket.storage,
    now: () => clock,
    authenticate: async () => ({ sub: user }),
    streamSecret: "test-stream-secret-0123456789abcdef",
  });
  return {
    app, mem, bucket,
    as(next: string) { user = next; },
    advance(ms: number) { clock = new Date(clock.getTime() + ms); },
    now: () => clock,
  };
}

const textDesign = { text: "Good morning ✨", font: "neon", background: "vice-city", captionAnimation: "wave" };

describe("glow rules", () => {
  it("lets only the owner and allowed contacts view", () => {
    const base = { viewerId: BOB, authorId: ALICE, isContact: true, isCloseFriend: false, isCustomPick: false };
    assert.equal(canViewGlow({ ...base, audience: "contacts" }), true);
    assert.equal(canViewGlow({ ...base, audience: "contacts", isContact: false }), false);
    assert.equal(canViewGlow({ ...base, audience: "close" }), false);
    assert.equal(canViewGlow({ ...base, audience: "close", isCloseFriend: true }), true);
    assert.equal(canViewGlow({ ...base, audience: "custom", isCustomPick: true }), true);
    assert.equal(canViewGlow({ ...base, audience: "custom", isCustomPick: true, isContact: false }), false);
    assert.equal(canViewGlow({ ...base, viewerId: ALICE, audience: "custom" }), true);
  });

  it("enforces the 60 second video and size limits", () => {
    assert.equal(MAX_GLOW_VIDEO_SECONDS, 60);
    assert.ok(MAX_GLOW_VIDEO_BYTES <= 64_000_000);
    const ok = createGlowSchema.safeParse({ kind: "video", design: {}, media: { mime: "video/mp4", byteSize: 19_000_000, durationSec: MAX_GLOW_VIDEO_SECONDS } });
    assert.equal(ok.success, true);
    // Recorders round up a little: 60.4 s is still a 60 second Glow.
    assert.equal(createGlowSchema.safeParse({ kind: "video", design: {}, media: { mime: "video/mp4", byteSize: 1000, durationSec: 60.4 } }).success, true);
    assert.equal(createGlowSchema.safeParse({ kind: "video", design: {}, media: { mime: "video/mp4", byteSize: 1000, durationSec: MAX_GLOW_VIDEO_SECONDS + 2 } }).success, false);
    assert.equal(createGlowSchema.safeParse({ kind: "video", design: {}, media: { mime: "video/mp4", byteSize: 1000, durationSec: 50 * 60 } }).success, false);
    assert.equal(createGlowSchema.safeParse({ kind: "video", design: {}, media: { mime: "video/mp4", byteSize: MAX_GLOW_VIDEO_BYTES + 1, durationSec: 60 } }).success, false);
    assert.equal(createGlowSchema.safeParse({ kind: "video", design: {}, media: { mime: "video/mp4", byteSize: 1000 } }).success, false);
    assert.equal(createGlowSchema.safeParse({ kind: "photo", design: {}, media: { mime: "video/mp4", byteSize: 1000, durationSec: 3 } }).success, false);
    assert.equal(createGlowSchema.safeParse({ kind: "text", design: { text: "  " } }).success, false);
    assert.equal(createGlowSchema.safeParse({ kind: "text", design: { text: "hi", font: "comic-sans" } }).success, false);
    assert.equal(glowUploadSizeOk("video", 100, 101), false);
    assert.equal(glowUploadSizeOk("photo", 20_000_000, 16_000_000), false);
    assert.equal(glowUploadSizeOk("video", 500, 400), true);
  });

  it("plans parts, links and signed URL lifetimes", () => {
    assert.equal(glowPartCount(1), 1);
    assert.equal(glowPartCount(16 * 1024 * 1024 + 1), 2);
    assert.ok(glowPartCount(MAX_GLOW_VIDEO_BYTES) <= 4);
    assert.equal(isSafeGlowLink("https://example.com/x"), true);
    assert.equal(isSafeGlowLink("javascript:alert(1)"), false);
    assert.equal(isSafeGlowLink("http://example.com"), false);
    assert.equal(glowMediaUrlSeconds("image/jpeg"), 600);
    assert.ok(glowMediaUrlSeconds("video/mp4", 3000) >= 3000 * 2);
  });
});

describe("glow routes", () => {
  it("posts a text Glow that contacts see and strangers don't", async () => {
    const t = await build();
    const created = await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", design: textDesign } });
    assert.equal(created.statusCode, 201);
    const glow = created.json().glow;
    assert.equal(glow.status, "live");
    assert.equal(new Date(glow.expiresAt).getTime() - t.now().getTime(), GLOW_LIFETIME_MS);

    t.as(BOB);
    const feed = (await t.app.inject({ method: "GET", url: "/glows" })).json();
    assert.equal(feed.people.length, 1);
    assert.equal(feed.people[0].person.id, ALICE);
    assert.equal(feed.people[0].glows[0].seen, false);
    assert.equal(feed.people[0].glows[0].design.font, "neon");

    t.as(DAN);
    assert.equal((await t.app.inject({ method: "GET", url: "/glows" })).json().people.length, 0);
    assert.equal((await t.app.inject({ method: "POST", url: "/glows/" + glow.id + "/view" })).statusCode, 404);
  });

  it("keeps a free caption placement, drawing and inline @mentions (only of contacts)", async () => {
    const t = await build();
    const design = {
      ...textDesign,
      text: "Ride with @bob and @dan · sophia.app",
      textTransform: { x: 0.31, y: 0.22, scale: 1.8, rotate: -12.5 },
      captionTransform: { x: 0.5, y: 0.8, scale: 1, rotate: 0 },
      textAnimation: "wave",
      strokes: [{ color: "#FF2D95", width: 22, points: [0, 0, 500, 500, 1000, 1000] }],
      mentions: [{ userId: BOB, username: "bob" }, { userId: DAN, username: "dan" }, { userId: BOB, username: "bob" }],
    };
    const created = await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", design } });
    assert.equal(created.statusCode, 201);
    t.as(BOB);
    const seen = (await t.app.inject({ method: "GET", url: "/glows" })).json().people[0].glows[0].design;
    assert.deepEqual(seen.textTransform, design.textTransform);
    assert.equal(seen.textAnimation, "wave");
    assert.deepEqual(seen.strokes, design.strokes);
    assert.deepEqual(seen.mentions, [{ userId: BOB, username: "bob" }]);
  });

  it("validates placements and drawings, and fills defaults for older app builds and drops unknown fields", () => {
    const base = { kind: "text", design: { text: "hi" } };
    const legacy = createGlowSchema.parse(base);
    assert.equal(legacy.design.textTransform, null);
    assert.equal(legacy.design.captionTransform, null);
    assert.equal(legacy.design.textAnimation, "none");
    assert.deepEqual(legacy.design.strokes, []);
    assert.deepEqual(legacy.design.mentions, []);
    const bad = (design: object) => createGlowSchema.safeParse({ ...base, design: { text: "hi", ...design } }).success;
    assert.equal(bad({ textTransform: { x: 1.2, y: 0.5, scale: 1, rotate: 0 } }), false);
    assert.equal(bad({ captionTransform: { x: 0.5, y: 0.5, scale: 9, rotate: 0 } }), false);
    assert.equal(bad({ strokes: [{ color: "red", width: 10, points: [1, 2] }] }), false);
    assert.equal(bad({ strokes: [{ color: "#FFFFFF", width: 10, points: [1, 2000] }] }), false);
    assert.equal(bad({ strokes: Array.from({ length: 20 }, () => ({ color: "#FFFFFF", width: 10, points: Array.from({ length: 500 }, () => 1) })) }), false);
    const future = createGlowSchema.parse({ ...base, design: { text: "hi", unknownField: true, textTransform: { x: 0.5, y: 0.5, scale: 1, rotate: 0, skew: 3 } } });
    assert.equal("unknownField" in future.design, false);
    assert.deepEqual(future.design.textTransform, { x: 0.5, y: 0.5, scale: 1, rotate: 0 });
    assert.equal(bad({ textTransform: { x: 0.5, y: 0.5, scale: 1, rotate: 30 }, strokes: [{ color: "#FFFFFF", width: 10, points: [1, 2] }] }), true);
  });

  it("respects close friends and custom audiences", async () => {
    const t = await build();
    assert.deepEqual((await t.app.inject({ method: "PUT", url: "/glows/close-friends", payload: { userIds: [CARA, DAN] } })).json().closeFriendIds, [CARA]);
    await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", audience: "close", design: { text: "close only" } } });
    await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", audience: "custom", customUserIds: [BOB, DAN], design: { text: "bob only" } } });
    t.as(BOB);
    const bobFeed = (await t.app.inject({ method: "GET", url: "/glows" })).json();
    assert.deepEqual(bobFeed.people[0].glows.map((g: { design: { text: string } }) => g.design.text), ["bob only"]);
    t.as(CARA);
    const caraFeed = (await t.app.inject({ method: "GET", url: "/glows" })).json();
    assert.deepEqual(caraFeed.people[0].glows.map((g: { design: { text: string } }) => g.design.text), ["close only"]);
  });

  it("records views and reactions, shows seen-by to the owner only, and lets the owner delete", async () => {
    const t = await build();
    const id = (await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", design: textDesign } })).json().glow.id;
    t.as(BOB);
    assert.equal((await t.app.inject({ method: "POST", url: "/glows/" + id + "/view" })).statusCode, 200);
    assert.equal((await t.app.inject({ method: "POST", url: "/glows/" + id + "/react", payload: { emoji: "🔥" } })).statusCode, 200);
    for (const emoji of ["🎉", "🇯🇴", "1️⃣", "👍🏽", "👨‍👩‍👧‍👦"]) {
      assert.equal((await t.app.inject({ method: "POST", url: "/glows/" + id + "/react", payload: { emoji } })).statusCode, 200, emoji);
    }
    for (const emoji of ["🔥🔥", "lol", "", "1", "👍 ok", "<b>"]) {
      assert.equal((await t.app.inject({ method: "POST", url: "/glows/" + id + "/react", payload: { emoji } })).statusCode, 400, emoji);
    }
    assert.equal((await t.app.inject({ method: "POST", url: "/glows/" + id + "/react", payload: { emoji: "🔥" } })).statusCode, 200);
    assert.equal((await t.app.inject({ method: "GET", url: "/glows/" + id + "/viewers" })).statusCode, 404);
    assert.equal((await t.app.inject({ method: "DELETE", url: "/glows/" + id })).statusCode, 404);
    const feed = (await t.app.inject({ method: "GET", url: "/glows" })).json();
    assert.equal(feed.people[0].allSeen, true);
    assert.equal(feed.people[0].glows[0].myReaction, "🔥");
    t.as(ALICE);
    const viewers = (await t.app.inject({ method: "GET", url: "/glows/" + id + "/viewers" })).json().viewers;
    assert.equal(viewers.length, 1);
    assert.equal(viewers[0].person.id, BOB);
    assert.equal(viewers[0].reaction, "🔥");
    assert.equal((await t.app.inject({ method: "GET", url: "/glows" })).json().mine[0].viewCount, 1);
    assert.equal((await t.app.inject({ method: "DELETE", url: "/glows/" + id })).statusCode, 200);
    assert.equal(t.mem.glows.size, 0);
  });

  it("rejects crude emoji as Glow reactions", async () => {
    const { glowReactionSchema } = await import("../src/glows.js");
    assert.equal(glowReactionSchema.safeParse({ emoji: "🔥" }).success, true);
    for (const emoji of ["💩", "🖕", "🖕🏽", "🍆", "🤬"]) assert.equal(glowReactionSchema.safeParse({ emoji }).success, false, emoji);
  });

  it("parses byte ranges for video streaming", async () => {
    const { parseByteRange, verifyGlowStream, signGlowStream } = await import("../src/glows.js");
    assert.equal(parseByteRange(undefined, 100), null);
    assert.deepEqual(parseByteRange("bytes=0-", 100), { start: 0, end: 99 });
    assert.deepEqual(parseByteRange("bytes=10-19", 100), { start: 10, end: 19 });
    assert.deepEqual(parseByteRange("bytes=90-500", 100), { start: 90, end: 99 });
    assert.deepEqual(parseByteRange("bytes=-10", 100), { start: 90, end: 99 });
    assert.equal(parseByteRange("bytes=100-", 100), "invalid");
    assert.equal(parseByteRange("bytes=5-2", 100), "invalid");
    assert.equal(parseByteRange("bytes=0-1,5-6", 100), null);
    const sig = signGlowStream("g", 2000, "k");
    assert.equal(verifyGlowStream("g", 2000, sig, "k", 1_000_000), true);
    assert.equal(verifyGlowStream("g", 2000, sig, "k", 2_000_000), false);
    assert.equal(verifyGlowStream("h", 2000, sig, "k", 1_000_000), false);
  });

  it("uploads a 60 second video in resumable parts and streams it only to allowed viewers", async () => {
    const t = await build();
    const size = 40 * 1024 * 1024;
    const res = await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "video", design: { caption: "Road trip", palette: ["#FF2D95", "#22D3EE"] }, media: { mime: "video/mp4", byteSize: size, durationSec: 58 } } });
    assert.equal(res.statusCode, 201);
    const { glow, upload } = res.json();
    assert.equal(glow.status, "uploading");
    assert.equal(upload.mode, "multipart");
    assert.equal(upload.partCount, 3);
    const record = t.mem.glows.get(glow.id)!;

    // Not visible while uploading.
    t.as(BOB);
    assert.equal((await t.app.inject({ method: "GET", url: "/glows" })).json().people.length, 0);
    assert.equal((await t.app.inject({ method: "POST", url: "/glows/" + glow.id + "/upload/parts", payload: { partNumbers: [1] } })).statusCode, 404);
    t.as(ALICE);

    const urls = (await t.app.inject({ method: "POST", url: "/glows/" + glow.id + "/upload/parts", payload: { partNumbers: [1, 2, 3] } })).json().parts;
    assert.equal(urls.length, 3);
    assert.equal((await t.app.inject({ method: "POST", url: "/glows/" + glow.id + "/upload/parts", payload: { partNumbers: [4] } })).statusCode, 400);
    t.bucket.putPart(record.uploadId!, 1, 16 * 1024 * 1024);
    // Resume: the phone asks which parts already landed.
    const done = (await t.app.inject({ method: "GET", url: "/glows/" + glow.id + "/upload" })).json().parts;
    assert.deepEqual(done.map((p: { partNumber: number }) => p.partNumber), [1]);
    t.bucket.putPart(record.uploadId!, 2, 16 * 1024 * 1024);
    t.bucket.putPart(record.uploadId!, 3, 8 * 1024 * 1024);
    const complete = await t.app.inject({ method: "POST", url: "/glows/" + glow.id + "/upload/complete", payload: { parts: [1, 2, 3].map((n) => ({ partNumber: n, etag: '"e' + n + '"' })) } });
    assert.equal(complete.statusCode, 200);
    assert.equal(complete.json().glow.status, "live");

    t.as(BOB);
    const media = await t.app.inject({ method: "POST", url: "/glows/" + glow.id + "/media" });
    assert.equal(media.statusCode, 200);
    // Videos play from the API's own range-capable stream route, not a raw bucket link.
    const link = media.json().url as string;
    assert.match(link, new RegExp("^/glows/" + glow.id + "/stream\\?e=\\d+&s=[\\w-]+$"));
    const head = await t.app.inject({ method: "GET", url: link });
    assert.equal(head.statusCode, 200);
    assert.equal(head.headers["content-type"], "video/mp4");
    assert.equal(head.headers["accept-ranges"], "bytes");
    assert.equal(head.headers["content-length"], String(40 * 1024 * 1024));
    const tail = await t.app.inject({ method: "GET", url: link, headers: { range: "bytes=41943000-" } });
    assert.equal(tail.statusCode, 206);
    assert.equal(tail.headers["content-range"], "bytes 41943000-41943039/41943040");
    assert.equal(tail.rawPayload.length, 40);
    assert.deepEqual(t.bucket.reads.at(-1), { key: record.objectKey, start: 41943000, end: 41943039 });
    assert.equal((await t.app.inject({ method: "GET", url: link, headers: { range: "bytes=99999999-" } })).statusCode, 416);
    // A tampered or expired link is refused.
    assert.equal((await t.app.inject({ method: "GET", url: link.replace(/s=[\w-]+/, "s=forged") })).statusCode, 403);
    t.advance(2 * 60 * 60 * 1000);
    assert.equal((await t.app.inject({ method: "GET", url: link })).statusCode, 403);
    t.advance(-2 * 60 * 60 * 1000);
    t.as(DAN);
    assert.equal((await t.app.inject({ method: "POST", url: "/glows/" + glow.id + "/media" })).statusCode, 404);
  });

  it("rejects an upload that ends up bigger than declared", async () => {
    const t = await build();
    const { glow } = (await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "photo", design: {}, media: { mime: "image/jpeg", byteSize: 1000 } } })).json();
    t.bucket.forceSize(5000);
    const res = await t.app.inject({ method: "POST", url: "/glows/" + glow.id + "/upload/complete", payload: { parts: [{ partNumber: 1, etag: "x" }] } });
    assert.equal(res.statusCode, 413);
    assert.equal(t.mem.glows.size, 0);
    assert.equal(t.bucket.removed.length, 1);
  });

  it("stores small photos inline when no bucket is configured and refuses video", async () => {
    const t = await build({ configured: false });
    const video = await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "video", design: {}, media: { mime: "video/mp4", byteSize: 1000, durationSec: 4 } } });
    assert.equal(video.statusCode, 503);
    const { glow, upload } = (await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "sketch", design: {}, media: { mime: "image/png", byteSize: 8 } } })).json();
    assert.equal(upload.mode, "inline");
    const put = await t.app.inject({ method: "PUT", url: "/glows/" + glow.id + "/upload/inline", payload: { base64: Buffer.from("PNGBYTES").toString("base64") } });
    assert.equal(put.statusCode, 200);
    t.as(CARA);
    const media = (await t.app.inject({ method: "POST", url: "/glows/" + glow.id + "/media" })).json();
    assert.match(media.url, /^data:image\/png;base64,/);
  });

  it("expires after 24 hours and the cleanup job deletes media and abandoned uploads", async () => {
    const t = await build();
    const { glow } = (await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "photo", design: {}, media: { mime: "image/jpeg", byteSize: 100 } } })).json();
    const record = t.mem.glows.get(glow.id)!;
    t.bucket.putPart(record.uploadId!, 1, 100);
    await t.app.inject({ method: "POST", url: "/glows/" + glow.id + "/upload/complete", payload: { parts: [{ partNumber: 1, etag: "e" }] } });
    const abandoned = (await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "video", design: {}, media: { mime: "video/mp4", byteSize: 100, durationSec: 3 } } })).json().glow;
    await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", design: { text: "hi" } } });

    t.advance(GLOW_LIFETIME_MS + 1000);
    t.as(BOB);
    assert.equal((await t.app.inject({ method: "GET", url: "/glows" })).json().people.length, 0);
    assert.equal((await t.app.inject({ method: "POST", url: "/glows/" + glow.id + "/media" })).statusCode, 404);

    const counts = await runGlowCleanup({ store: t.mem.store, storage: t.bucket.storage, now: t.now() });
    assert.equal(counts.removed, 3);
    assert.equal(counts.mediaDeleted, 2);
    assert.equal(t.mem.glows.size, 0);
    assert.equal(t.bucket.objects.size, 0);
    assert.equal(t.bucket.aborted.length, 1);
    void abandoned;
  });

  it("caps live Glows per person", async () => {
    const t = await build();
    for (let i = 0; i < 30; i += 1) {
      assert.equal((await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", design: { text: "n" + i } } })).statusCode, 201);
    }
    assert.equal((await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", design: { text: "too many" } } })).statusCode, 429);
  });
});

describe("multi-text Glow layers", () => {
  it("accepts multiple styled & animated text layers on a text Glow without legacy text", () => {
    const parsed = createGlowSchema.safeParse({
      kind: "text",
      audience: "contacts",
      design: {
        textLayers: [
          { id: "t1", text: "Hello Amman", font: "neon", color: "#FFFFFF", align: "center", animation: "pulse", style: "highlight", x: 0.5, y: 0.35, scale: 1.2, rotate: -6 },
          { id: "t2", text: "@sara see you soon", font: "typewriter", color: "#FDE047", align: "start", animation: "typewriter", style: "pill", x: 0.45, y: 0.65, scale: 0.9, rotate: 4 },
        ],
      },
    });
    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.equal(parsed.data.design.textLayers.length, 2);
      assert.equal(parsed.data.design.textLayers[0]!.style, "highlight");
      assert.equal(parsed.data.design.textLayers[1]!.animation, "typewriter");
    }
  });

  it("stays backwards compatible when textLayers is omitted", () => {
    const parsed = createGlowSchema.safeParse({
      kind: "text",
      audience: "contacts",
      design: { text: "Legacy glow" },
    });
    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.deepEqual(parsed.data.design.textLayers, []);
    }
  });

  it("enforces the 10-layer cap on textLayers", () => {
    const layers = Array.from({ length: 11 }, (_, i) => ({
      id: "t" + i,
      text: "Layer " + i,
      x: 0.5,
      y: 0.5,
    }));
    const parsed = createGlowSchema.safeParse({
      kind: "text",
      audience: "contacts",
      design: { textLayers: layers },
    });
    assert.equal(parsed.success, false);
  });
});

describe("glow profile photos", () => {
  const photo = (name: string) => "https://api.example.com/profile-images/" + name;

  async function photos() {
    const contacts: Array<[string, string]> = [[ALICE, BOB], [ALICE, CARA]];
    const t = await build({ contacts });
    const avatars = new Map<string, string | null>([
      [ALICE, photo("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")],
      [BOB, photo("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")],
      [CARA, null],
      [DAN, null],
    ]);
    t.mem.store.people = async (ids) => [...new Set(ids)].map((id) => ({
      id, username: "u" + id.slice(0, 4), displayName: null, avatarUrl: avatars.get(id) ?? null,
    }));
    return { t, contacts, avatars };
  }

  it("returns current photos in the feed, audience picker and viewer list", async () => {
    const { t, avatars } = await photos();
    const id = (await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", design: textDesign } })).json().glow.id;
    const initial = await t.app.inject({ method: "GET", url: "/glows" });
    assert.equal(initial.headers["cache-control"], "no-store");
    assert.equal(initial.json().me.avatarUrl, avatars.get(ALICE));
    assert.deepEqual(initial.json().people, []);

    const audience = (await t.app.inject({ method: "GET", url: "/glows/audience" })).json().contacts as { id: string; avatarUrl: string | null }[];
    assert.equal(audience.find((p) => p.id === BOB)?.avatarUrl, avatars.get(BOB));
    assert.equal(audience.find((p) => p.id === CARA)?.avatarUrl, null);
    assert.equal(audience.some((p) => p.id === DAN), false);

    t.as(BOB);
    const bob = (await t.app.inject({ method: "GET", url: "/glows" })).json();
    assert.equal(bob.people[0].person.avatarUrl, avatars.get(ALICE));
    await t.app.inject({ method: "POST", url: "/glows/" + id + "/view" });
    t.as(CARA);
    await t.app.inject({ method: "POST", url: "/glows/" + id + "/view" });

    t.as(ALICE);
    const viewers = (await t.app.inject({ method: "GET", url: "/glows/" + id + "/viewers" })).json().viewers as { person: { id: string; avatarUrl: string | null } }[];
    assert.equal(viewers.find((v) => v.person.id === BOB)?.person.avatarUrl, avatars.get(BOB));
    assert.equal(viewers.find((v) => v.person.id === CARA)?.person.avatarUrl, null);

    avatars.set(ALICE, "/profile-images/cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    t.as(BOB);
    const changed = (await t.app.inject({ method: "GET", url: "/glows", headers: { host: "api.example.com" } })).json();
    assert.equal(changed.people[0].person.avatarUrl, process.env.API_PUBLIC_ORIGIN
      ? process.env.API_PUBLIC_ORIGIN.replace(/\/$/, "") + "/profile-images/cccccccc-cccc-4ccc-8ccc-cccccccccccc"
      : "http://api.example.com/profile-images/cccccccc-cccc-4ccc-8ccc-cccccccccccc");

    avatars.set(ALICE, null);
    assert.equal((await t.app.inject({ method: "GET", url: "/glows" })).json().people[0].person.avatarUrl, null);
  });

  it("does not reveal photos to strangers or after contacts are removed or blocked", async () => {
    const { t, contacts, avatars } = await photos();
    const id = (await t.app.inject({ method: "POST", url: "/glows", payload: { kind: "text", audience: "custom", customUserIds: [BOB], design: textDesign } })).json().glow.id;

    for (const outsider of [CARA, DAN]) {
      t.as(outsider);
      const feed = await t.app.inject({ method: "GET", url: "/glows" });
      assert.deepEqual(feed.json().people, []);
      assert.equal(feed.body.includes(avatars.get(ALICE)!), false);
      const viewers = await t.app.inject({ method: "GET", url: "/glows/" + id + "/viewers" });
      assert.equal(viewers.statusCode, 404);
      assert.equal(viewers.body.includes(avatars.get(BOB)!), false);
    }

    t.as(BOB);
    await t.app.inject({ method: "POST", url: "/glows/" + id + "/view" });
    // The real store's contacts exclude blocked users in either direction.
    contacts.splice(0, contacts.length, [ALICE, CARA]);

    const blockedFeed = await t.app.inject({ method: "GET", url: "/glows" });
    assert.deepEqual(blockedFeed.json().people, []);
    assert.equal(blockedFeed.body.includes(avatars.get(ALICE)!), false);

    t.as(ALICE);
    const viewers = await t.app.inject({ method: "GET", url: "/glows/" + id + "/viewers" });
    assert.equal(viewers.json().viewers.length, 1);
    assert.equal(viewers.json().viewers[0].person.avatarUrl, null);
    assert.equal(viewers.body.includes(avatars.get(BOB)!), false);
  });

  it("resolves relative photos and uses the configured public origin for uploaded photos", async () => {
    const { glowAvatarUrl } = await import("../src/routes/glows.js");
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    assert.equal(glowAvatarUrl(null, "https://api.example.com"), null);
    assert.equal(glowAvatarUrl("  ", "https://api.example.com"), null);
    assert.equal(glowAvatarUrl("/profile-images/" + id, "https://api.example.com/"), "https://api.example.com/profile-images/" + id);
    assert.equal(glowAvatarUrl("http://internal:3001/profile-images/" + id, "https://api.example.com", "https://api.example.com"), "https://api.example.com/profile-images/" + id);
    assert.equal(glowAvatarUrl("https://cdn.example.com/me.jpg", "https://api.example.com", "https://api.example.com"), "https://cdn.example.com/me.jpg");
  });

  it("reads avatar photos from the database and treats blocked users as no longer contacts", async () => {
    const { prisma } = await import("../src/db.js");
    const { prismaGlowStore } = await import("../src/routes/glows.js");
    const user = prisma.user as unknown as { findMany: (args: unknown) => Promise<unknown> };
    const members = prisma.conversationMember as unknown as { findMany: (args: unknown) => Promise<unknown> };
    const blocks = prisma.userBlock as unknown as { findMany: (args: unknown) => Promise<unknown> };
    const original = { user: user.findMany, members: members.findMany, blocks: blocks.findMany };
    try {
      const url = photo("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
      user.findMany = async (args) => {
        assert.deepEqual(args, { where: { id: { in: [BOB] } }, select: { id: true, username: true, displayName: true, avatarUrl: true } });
        return [{ id: BOB, username: "bob", displayName: "Bob", avatarUrl: url }];
      };
      members.findMany = async () => [{ userId: BOB }, { userId: CARA }];
      blocks.findMany = async () => [{ blockerUserId: BOB, blockedUserId: ALICE }];
      assert.deepEqual(await prismaGlowStore.people([BOB]), [{ id: BOB, username: "bob", displayName: "Bob", avatarUrl: url }]);
      assert.deepEqual(await prismaGlowStore.contactIds(ALICE), [CARA]);
    } finally {
      user.findMany = original.user;
      members.findMany = original.members;
      blocks.findMany = original.blocks;
    }
  });
});
