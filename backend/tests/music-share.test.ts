import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import type {
  MusicShareStore,
  StoredMusicTrack,
} from "../src/routes/music-share.js";
import {
  MUSIC_TITLE,
  payloadIsSafe,
  planNotifications,
  type RecipientSnapshot,
} from "../src/notifications-policy.js";

type MusicShareMod = typeof import("../src/routes/music-share.js");
let musicShareRoutes: MusicShareMod["musicShareRoutes"];
let parseByteRange: MusicShareMod["parseByteRange"];
let signTrackStreamToken: MusicShareMod["signTrackStreamToken"];
let verifyTrackStreamToken: MusicShareMod["verifyTrackStreamToken"];

test.before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({
    musicShareRoutes,
    parseByteRange,
    signTrackStreamToken,
    verifyTrackStreamToken,
  } = await import("../src/routes/music-share.js"));
});

function createMemoryStore(memberships: Record<string, string[]>): MusicShareStore & {
  tracks: Map<string, StoredMusicTrack>;
  access: Map<string, Set<string>>;
} {
  const tracks = new Map<string, StoredMusicTrack>();
  const access = new Map<string, Set<string>>();

  return {
    tracks,
    access,
    async isMemberOfAll(userId, conversationIds) {
      return conversationIds.every((convId) => (memberships[convId] ?? []).includes(userId));
    },
    async createTrack(input) {
      const record: StoredMusicTrack = {
        id: input.id,
        ownerUserId: input.ownerUserId,
        title: input.title,
        artist: input.artist,
        durationMs: input.durationMs,
        genre: input.genre,
        bpm: input.bpm,
        musicalKey: input.musicalKey,
        mimeType: input.mimeType,
        byteSize: input.byteSize,
        objectKey: input.objectKey,
        audioData: input.audioData,
        createdAt: new Date("2026-12-26T00:00:00.000Z"),
      };
      tracks.set(record.id, record);
      const set = new Set<string>(input.conversationIds);
      access.set(record.id, set);
      return record;
    },
    async findTrack(trackId, includeAudio) {
      const found = tracks.get(trackId);
      if (!found) return null;
      return includeAudio ? found : { ...found, audioData: null };
    },
    async userHasTrackAccess(trackId, userId, conversationId) {
      const found = tracks.get(trackId);
      if (!found) return false;
      if (found.ownerUserId === userId) return true;
      const sharedConvs = access.get(trackId) ?? new Set<string>();
      if (conversationId) {
        return sharedConvs.has(conversationId) && (memberships[conversationId] ?? []).includes(userId);
      }
      for (const convId of sharedConvs) {
        if ((memberships[convId] ?? []).includes(userId)) return true;
      }
      return false;
    },
    async grantAccess(trackId, _sharedByUserId, conversationIds) {
      const set = access.get(trackId) ?? new Set<string>();
      for (const id of conversationIds) set.add(id);
      access.set(trackId, set);
    },
  };
}

async function buildApp(memberships: Record<string, string[]>, nowMs = 1_766_707_200_000) {
  const store = createMemoryStore(memberships);
  let clock = nowMs;
  const app = Fastify();
  await app.register(musicShareRoutes, {
    store,
    signingSecret: "test-music-signing-secret-32-bytes-ok",
    now: () => clock,
    auth: async (request, reply) => {
      const uid = request.headers["x-test-user"];
      if (typeof uid !== "string" || !uid) {
        reply.code(401).send({ error: "Unauthorized" });
        return null;
      }
      return { sub: uid };
    },
  });
  return { app, store, setNow: (ms: number) => { clock = ms; } };
}

const sampleAudio = Buffer.alloc(256, 0x42);
const sampleAudioB64 = sampleAudio.toString("base64");

test("uploads generated track, grants recipient access, and streams with Range support", async () => {
  const convId = randomUUID();
  const { app } = await buildApp({ [convId]: ["alice", "bob"] });

  const upload = await app.inject({
    method: "POST",
    url: "/music/tracks",
    headers: { "x-test-user": "alice" },
    payload: {
      title: "Midnight Velvet",
      artist: "Sophia Studio",
      durationMs: 30000,
      genre: "rnb",
      bpm: 88,
      key: "F minor",
      mimeType: "audio/mpeg",
      audioBase64: sampleAudioB64,
      conversationIds: [convId],
    },
  });
  assert.equal(upload.statusCode, 200);
  const { track } = upload.json() as { track: { id: string; title: string; byteSize: number } };
  assert.equal(track.title, "Midnight Velvet");
  assert.equal(track.byteSize, 256);

  const bobUrlRes = await app.inject({
    method: "GET",
    url: `/music/tracks/${track.id}/stream-url?conversationId=${convId}`,
    headers: { "x-test-user": "bob" },
  });
  assert.equal(bobUrlRes.statusCode, 200);
  const { url } = bobUrlRes.json() as { url: string };
  assert.ok(url.startsWith(`/music/tracks/${track.id}/stream?`));

  const eveUrlRes = await app.inject({
    method: "GET",
    url: `/music/tracks/${track.id}/stream-url?conversationId=${convId}`,
    headers: { "x-test-user": "eve" },
  });
  assert.equal(eveUrlRes.statusCode, 404);

  const fullStream = await app.inject({ method: "GET", url });
  assert.equal(fullStream.statusCode, 200);
  assert.equal(fullStream.headers["content-type"], "audio/mpeg");
  assert.equal(fullStream.headers["accept-ranges"], "bytes");
  assert.equal(fullStream.rawPayload.byteLength, 256);

  const rangeStream = await app.inject({
    method: "GET",
    url,
    headers: { range: "bytes=10-49" },
  });
  assert.equal(rangeStream.statusCode, 206);
  assert.equal(rangeStream.headers["content-range"], "bytes 10-49/256");
  assert.equal(rangeStream.rawPayload.byteLength, 40);

  const tampered = await app.inject({ method: "GET", url: url.replace(/token=[^&]+/, "token=badtoken") });
  assert.equal(tampered.statusCode, 403);

  await app.close();
});

test("expired stream URL is rejected with 403", async () => {
  const convId = randomUUID();
  const start = 1_766_707_200_000;
  const { app, setNow } = await buildApp({ [convId]: ["alice", "bob"] }, start);

  const upload = await app.inject({
    method: "POST",
    url: "/music/tracks",
    headers: { "x-test-user": "alice" },
    payload: {
      title: "Glass Horizon",
      mimeType: "audio/mpeg",
      audioBase64: sampleAudioB64,
      conversationIds: [convId],
    },
  });
  const { track } = upload.json() as { track: { id: string } };
  const urlRes = await app.inject({
    method: "GET",
    url: `/music/tracks/${track.id}/stream-url`,
    headers: { "x-test-user": "bob" },
  });
  const { url } = urlRes.json() as { url: string };

  setNow(start + 301_000);
  const expired = await app.inject({ method: "GET", url });
  assert.equal(expired.statusCode, 403);

  await app.close();
});

test("rejects invalid IDs, unauthorized conversations, and bad YouTube video IDs", async () => {
  const convId = randomUUID();
  const otherConvId = randomUUID();
  const { app } = await buildApp({
    [convId]: ["alice", "bob"],
    [otherConvId]: ["carol", "dave"],
  });

  const badTrack = await app.inject({
    method: "GET",
    url: "/music/tracks/not-a-uuid/stream-url",
    headers: { "x-test-user": "alice" },
  });
  assert.equal(badTrack.statusCode, 400);

  const badYt = await app.inject({
    method: "POST",
    url: "/music/validate-share",
    headers: { "x-test-user": "alice" },
    payload: {
      kind: "youtube",
      videoId: "https://youtube.com/watch?v=123",
      title: "Bad Video",
      conversationIds: [convId],
    },
  });
  assert.equal(badYt.statusCode, 400);

  const goodYt = await app.inject({
    method: "POST",
    url: "/music/validate-share",
    headers: { "x-test-user": "alice" },
    payload: {
      kind: "youtube",
      videoId: "dQw4w9WgXcQ",
      title: "Cinematic Piano",
      channel: "Studio Channel",
      conversationIds: [convId],
    },
  });
  assert.equal(goodYt.statusCode, 200);
  assert.equal(goodYt.json().artworkUrl, "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");

  const nonMember = await app.inject({
    method: "POST",
    url: "/music/validate-share",
    headers: { "x-test-user": "alice" },
    payload: {
      kind: "youtube",
      videoId: "dQw4w9WgXcQ",
      title: "Cinematic Piano",
      conversationIds: [otherConvId],
    },
  });
  assert.equal(nonMember.statusCode, 404);

  const badMime = await app.inject({
    method: "POST",
    url: "/music/tracks",
    headers: { "x-test-user": "alice" },
    payload: {
      title: "Not Audio",
      mimeType: "application/javascript",
      audioBase64: sampleAudioB64,
    },
  });
  assert.equal(badMime.statusCode, 400);

  await app.close();
});

test("re-sharing an existing track to another conversation works for authorized recipients", async () => {
  const conv1 = randomUUID();
  const conv2 = randomUUID();
  const { app } = await buildApp({
    [conv1]: ["alice", "bob"],
    [conv2]: ["bob", "carol"],
  });

  const upload = await app.inject({
    method: "POST",
    url: "/music/tracks",
    headers: { "x-test-user": "alice" },
    payload: {
      title: "Nocturne",
      mimeType: "audio/mpeg",
      audioBase64: sampleAudioB64,
      conversationIds: [conv1],
    },
  });
  const { track } = upload.json() as { track: { id: string } };

  const before = await app.inject({
    method: "GET",
    url: `/music/tracks/${track.id}/stream-url?conversationId=${conv2}`,
    headers: { "x-test-user": "carol" },
  });
  assert.equal(before.statusCode, 404);

  const reshare = await app.inject({
    method: "POST",
    url: `/music/tracks/${track.id}/share`,
    headers: { "x-test-user": "bob" },
    payload: { conversationIds: [conv2] },
  });
  assert.equal(reshare.statusCode, 200);

  const after = await app.inject({
    method: "GET",
    url: `/music/tracks/${track.id}/stream-url?conversationId=${conv2}`,
    headers: { "x-test-user": "carol" },
  });
  assert.equal(after.statusCode, 200);

  await app.close();
});

test("helper unit tests: parseByteRange, HMAC signing, and music push notification copy", () => {
  assert.deepEqual(parseByteRange("bytes=0-99", 500), { start: 0, end: 99 });
  assert.deepEqual(parseByteRange("bytes=400-", 500), { start: 400, end: 499 });
  assert.deepEqual(parseByteRange("bytes=-50", 500), { start: 450, end: 499 });
  assert.equal(parseByteRange("bytes=600-700", 500), "invalid");
  assert.equal(parseByteRange("items=0-10", 500), "invalid");

  const token = signTrackStreamToken("t1", "u1", 2000, "secret");
  assert.equal(verifyTrackStreamToken("t1", "u1", token, 2000, 1000, "secret"), true);
  assert.equal(verifyTrackStreamToken("t1", "u1", token, 2000, 2000, "secret"), false);
  assert.equal(verifyTrackStreamToken("t1", "u2", token, 2000, 1000, "secret"), false);

  const recipient: RecipientSnapshot = {
    userId: "bob",
    hidePreviews: true,
    badgeCount: 0,
    muteExists: false,
    mutedUntil: null,
    openConversationId: null,
    openUntil: null,
    foregroundUntil: null,
    devices: [{ platform: "android", token: "ExponentPushToken[abc]" }],
  };
  const plan = planNotifications({
    recipients: [recipient],
    senderUserId: "alice",
    conversationId: "conv-1",
    now: new Date("2026-12-26T00:00:00.000Z"),
    kind: "message",
    pushHint: "music",
  });
  assert.equal(plan.deliveries.length, 1);
  assert.equal(plan.deliveries[0]!.title, MUSIC_TITLE);
  assert.equal(plan.deliveries[0]!.body, "Sent you a song");
  assert.equal(payloadIsSafe(plan.deliveries[0]!.payload), true);
});
