import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { ELEVENLABS_ISOLATION_URL, isolateVocals, isolateVocalsFromBytes } from "../src/music-isolate.js";
import { STUDIO_AUDIO_MAX_BYTES } from "../src/multipart-audio.js";

test.before(() => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
});

test("audio isolation posts multipart audio to the official ElevenLabs route", async () => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const audio = Uint8Array.from({ length: 80 }, (_, index) => index + 1);
  const result = await isolateVocals({
    audioBase64: Buffer.from(audio).toString("base64"),
    filename: "hum.wav",
    mimeType: "audio/wav",
    apiKey: "el-key",
    fetchImpl: async (url, init) => {
      calls.push({ url, headers: init.headers });
      assert.equal(url, ELEVENLABS_ISOLATION_URL);
      assert.equal(init.method, "POST");
      assert.equal(init.headers["xi-api-key"], "el-key");
      assert.ok(init.body);
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => Uint8Array.from([9, 8, 7, 6]).buffer,
        text: async () => "",
      };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.mimeType, "audio/mpeg");
  assert.equal(Buffer.from(result.audioBase64 ?? "", "base64").equals(Buffer.from([9, 8, 7, 6])), true);
  assert.equal(calls.length, 1);
});

test("audio isolation fails closed without a key", async () => {
  const result = await isolateVocals({
    audioBase64: Buffer.from(Uint8Array.from({ length: 80 }, () => 3)).toString("base64"),
    apiKey: "",
  });
  assert.equal(result.ok, false);
  assert.match(result.detail, /not configured/);
});

test("multipart isolation posts the original bytes and surfaces ElevenLabs detail", async () => {
  const audio = Buffer.from(Uint8Array.from({ length: 80 }, (_, index) => index + 3));
  const result = await isolateVocalsFromBytes({
    bytes: audio,
    filename: "take.m4a",
    mimeType: "audio/mp4",
    apiKey: "el-key",
    fetchImpl: async (_url, init) => {
      assert.ok(init.body);
      return {
        ok: false,
        status: 422,
        arrayBuffer: async () => new ArrayBuffer(0),
        text: async () => JSON.stringify({ detail: { message: "Unsupported audio codec" } }),
      };
    },
  });
  assert.equal(result.ok, false);
  assert.match(result.detail, /ElevenLabs 422/);
  assert.match(result.detail, /Unsupported audio codec/);
});

test("POST /companion/music/isolate accepts multipart audio and rejects oversized takes", async () => {
  const { presenceRoutes } = await import("../src/routes/presence.js");
  const app = Fastify();
  app.addContentTypeParser("multipart/form-data", { parseAs: "buffer", bodyLimit: STUDIO_AUDIO_MAX_BYTES + 1024 * 1024 }, (_request, body, done) => {
    done(null, body);
  });
  await app.register(presenceRoutes, {
    authenticate: async () => ({ sub: "user-iso-mp" }),
    isolateAudio: async (input) => ({
      ok: true,
      audioBase64: (input.bytes ?? Buffer.from(input.audioBase64, "base64")).subarray(0, 4).toString("base64"),
      mimeType: input.mimeType ?? "audio/mpeg",
      detail: `multipart:${input.filename}`,
    }),
  });
  const boundary = "----sophiaBoundary";
  const audio = Buffer.from(Uint8Array.from({ length: 96 }, (_, index) => index + 1));
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="take.m4a"\r\nContent-Type: audio/mp4\r\n\r\n`),
    audio,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const response = await app.inject({
    method: "POST",
    url: "/companion/music/isolate",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload,
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().ok, true);
  assert.equal(response.json().detail, "multipart:take.m4a");
  assert.equal(response.json().mimeType, "audio/mp4");

  const huge = Buffer.alloc(STUDIO_AUDIO_MAX_BYTES + 8, 7);
  const hugePayload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="huge.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
    huge,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const tooBig = await app.inject({
    method: "POST",
    url: "/companion/music/isolate",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: hugePayload,
  });
  assert.equal(tooBig.statusCode, 413);
  await app.close();
});

test("POST /companion/music/isolate uses the injected isolator", async () => {
  const { presenceRoutes } = await import("../src/routes/presence.js");
  const app = Fastify();
  await app.register(presenceRoutes, {
    authenticate: async () => ({ sub: "user-iso" }),
    isolateAudio: async (input) => ({
      ok: true,
      audioBase64: input.audioBase64.slice(0, 8),
      mimeType: "audio/mpeg",
      detail: "mocked",
    }),
  });
  const response = await app.inject({
    method: "POST",
    url: "/companion/music/isolate",
    payload: { audioBase64: "A".repeat(64), filename: "take.wav", mimeType: "audio/wav" },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().ok, true);
  assert.equal(response.json().detail, "mocked");
  await app.close();
});
