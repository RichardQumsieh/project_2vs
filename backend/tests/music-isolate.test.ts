import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { ELEVENLABS_ISOLATION_URL, isolateVocals } from "../src/music-isolate.js";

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
