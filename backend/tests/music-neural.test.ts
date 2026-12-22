import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {
  DEFAULT_ELEVENLABS_MODEL,
  ELEVENLABS_MUSIC_URL,
  buildCompositionPlan,
  buildElevenLabsPlanBody,
  buildElevenLabsPromptBody,
  clampMusicDurationMs,
  clearNeuralMusicCache,
  renderNeuralMusic,
  resolveMusicChatModelName,
  resolveMusicStudioConfig,
  shouldUseCompositionPlan,
} from "../src/music-neural.js";

test.before(() => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
});

function jsonResponse(status: number, body: unknown, audio?: ArrayBuffer) {
  return {
    ok: status >= 200 && status < 300,
    status,
    arrayBuffer: async () => audio ?? new ArrayBuffer(0),
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

test("smart env resolution routes music_v2_5 to ElevenLabs without breaking the chat model", () => {
  const resolved = resolveMusicStudioConfig({
    ELEVENLABS_API_KEY: "el-key",
    SOPHIA_MUSIC_MODEL: "music_v2_5",
    SOPHIA_MODEL_NAME: "grok-4.7",
  });
  assert.equal(resolved.apiKey, "el-key");
  assert.equal(resolved.provider, "elevenlabs");
  assert.equal(resolved.modelId, "music_v2_5");
  assert.equal(resolved.chatModel, "grok-4.7");
  assert.equal(resolveMusicChatModelName("music_v2", "grok-4.7"), "grok-4.7");
  assert.equal(resolveMusicChatModelName("grok-4.7-fast", "grok-4.7"), "grok-4.7-fast");
});

test("API key prefers SOPHIA_MUSIC_GEN_API_KEY and auto-detects the provider", () => {
  const preferred = resolveMusicStudioConfig({
    SOPHIA_MUSIC_GEN_API_KEY: "studio-key",
    ELEVENLABS_API_KEY: "el-key",
    SOPHIA_MUSIC_GEN_PROVIDER: "auto",
    SOPHIA_MUSIC_GEN_MODEL: "music_v2",
    SOPHIA_MODEL_NAME: "grok-4.7",
  });
  assert.equal(preferred.apiKey, "studio-key");
  assert.equal(preferred.provider, "elevenlabs");
  assert.equal(preferred.modelId, "music_v2");
  const unset = resolveMusicStudioConfig({ ELEVENLABS_API_KEY: "el-key" });
  assert.equal(unset.provider, "elevenlabs");
  assert.equal(unset.modelId, DEFAULT_ELEVENLABS_MODEL);
  const studioOnly = resolveMusicStudioConfig({ SOPHIA_MUSIC_GEN_PROVIDER: "none" });
  assert.equal(studioOnly.provider, "none");
  const legacyNone = resolveMusicStudioConfig({
    SOPHIA_MUSIC_GEN_PROVIDER: "none",
    ELEVENLABS_API_KEY: "el-key",
    SOPHIA_MUSIC_MODEL: "music_v2_5",
    SOPHIA_MODEL_NAME: "grok-4.7",
  });
  assert.equal(legacyNone.provider, "elevenlabs");
  assert.equal(legacyNone.chatModel, "grok-4.7");
});

test("prompt mode posts the official ElevenLabs music_v2_5 payload", async () => {
  clearNeuralMusicCache();
  const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const audio = Uint8Array.from([1, 2, 3, 4]).buffer;
  const result = await renderNeuralMusic({
    prompt: "Dark R&B neo-soul with warm Rhodes",
    durationMs: 30000,
    instrumental: false,
    vocalStyle: "Warm Female",
  }, {
    provider: "elevenlabs",
    apiKey: "test-key",
    modelId: "music_v2_5",
    fetchImpl: async (url, init) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body ?? "{}") as Record<string, unknown> });
      return jsonResponse(200, {}, audio);
    },
  });
  assert.equal(result.engine, "neural");
  assert.equal(result.modelId, "music_v2_5");
  assert.ok(result.audioBase64);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, ELEVENLABS_MUSIC_URL);
  assert.equal(calls[0]?.headers["xi-api-key"], "test-key");
  assert.equal(calls[0]?.headers.Accept, "audio/mpeg");
  assert.equal(calls[0]?.body.model_id, "music_v2_5");
  assert.equal(calls[0]?.body.music_length_ms, 30000);
  assert.equal(calls[0]?.body.force_instrumental, false);
  assert.equal(typeof calls[0]?.body.prompt, "string");
  assert.equal("composition_plan" in (calls[0]?.body ?? {}), false);
  const expected = buildElevenLabsPromptBody({ prompt: "Dark R&B neo-soul with warm Rhodes", durationMs: 30000, instrumental: false, vocalStyle: "Warm Female" }, "music_v2_5", 30000);
  assert.equal(calls[0]?.body.music_length_ms, expected.music_length_ms);
});

test("composition plan mode never sends music_length_ms or force_instrumental", async () => {
  clearNeuralMusicCache();
  const lyrics = "[Verse]\nHold the line until the morning\n[Chorus]\nWe rise in stereo";
  assert.equal(shouldUseCompositionPlan({ prompt: "gospel ballad", lyrics }), true);
  const plan = buildCompositionPlan({ prompt: "gospel ballad", lyrics, vocalStyle: "Gospel / SATB Choir", genre: "classical", bpm: 72, key: "D minor" }, 60000);
  assert.ok(plan.chunks.length >= 2);
  assert.ok((plan.chunks[0]?.positive_styles.length ?? 0) >= 6);
  assert.equal(plan.chunks[0]?.context_adherence, "high");
  for (const chunk of plan.chunks) {
    assert.ok(chunk.duration_ms >= 3000 && chunk.duration_ms <= 120000);
  }
  const body = buildElevenLabsPlanBody({ prompt: "gospel ballad", lyrics }, "music_v2_5", 60000);
  assert.equal("music_length_ms" in body, false);
  assert.equal("force_instrumental" in body, false);
  assert.equal("prompt" in body, false);

  let posted: Record<string, unknown> | null = null;
  await renderNeuralMusic({ prompt: "gospel ballad", lyrics, durationMs: 60000, vocalStyle: "Gospel / SATB Choir" }, {
    provider: "elevenlabs",
    apiKey: "test-key",
    modelId: "music_v2_5",
    fetchImpl: async (_url, init) => {
      posted = JSON.parse(init.body ?? "{}") as Record<string, unknown>;
      return jsonResponse(200, {}, Uint8Array.from([9, 9, 9]).buffer);
    },
  });
  assert.ok(posted);
  assert.equal(posted?.model_id, "music_v2_5");
  assert.ok(posted?.composition_plan);
  assert.equal("music_length_ms" in (posted ?? {}), false);
  assert.equal("force_instrumental" in (posted ?? {}), false);
});

test("bad_prompt retries once with prompt_suggestion and 402 falls back with a clear detail", async () => {
  clearNeuralMusicCache();
  const bodies: Array<Record<string, unknown>> = [];
  const recovered = await renderNeuralMusic({ prompt: "sounds like a famous copyrighted chorus", durationMs: 15000, instrumental: true }, {
    provider: "elevenlabs",
    apiKey: "test-key",
    modelId: "music_v2_5",
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body ?? "{}") as Record<string, unknown>;
      bodies.push(body);
      if (bodies.length === 1) {
        return jsonResponse(400, { detail: { status: "bad_prompt", data: { prompt_suggestion: "An original cinematic brass ostinato with no quoted melody" } } });
      }
      return jsonResponse(200, {}, Uint8Array.from([7, 7]).buffer);
    },
  });
  assert.equal(recovered.engine, "neural");
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1]?.prompt, "An original cinematic brass ostinato with no quoted melody");
  assert.equal(bodies[1]?.force_instrumental, true);

  const paid = await renderNeuralMusic({ prompt: "unique unpaid prompt for 402", durationMs: 30000 }, {
    provider: "elevenlabs",
    apiKey: "test-key",
    modelId: "music_v2_5",
    fetchImpl: async () => jsonResponse(402, { detail: "payment required" }),
  });
  assert.equal(paid.engine, "neural");
  assert.equal(paid.provider, "elevenlabs");
  assert.equal(paid.audioBase64, null);
  assert.match(paid.detail, /ElevenLabs 402/);
  assert.doesNotMatch(paid.detail, /Studio Synth/);

  for (const status of [401, 403] as const) {
    const failed = await renderNeuralMusic({ prompt: `unique prompt ${status}`, durationMs: 30000 }, {
      provider: "elevenlabs",
      apiKey: "test-key",
      modelId: "music_v2_5",
      fetchImpl: async () => jsonResponse(status, {}),
    });
    assert.equal(failed.engine, "neural");
    assert.equal(failed.audioBase64, null);
    assert.match(failed.detail, new RegExp(`ElevenLabs ${status}`));
  }
});

test("successful ElevenLabs audio is cached so identical renders do not spend credits twice", async () => {
  clearNeuralMusicCache();
  let hits = 0;
  const request = { prompt: "cacheable analog tape groove", durationMs: 30000 as const, instrumental: true, vocalStyle: "" };
  const options = {
    provider: "elevenlabs",
    apiKey: "test-key",
    modelId: "music_v2_5",
    fetchImpl: async () => {
      hits += 1;
      return jsonResponse(200, {}, Uint8Array.from([4, 5, 6]).buffer);
    },
  };
  const first = await renderNeuralMusic(request, options);
  const second = await renderNeuralMusic(request, options);
  assert.equal(first.engine, "neural");
  assert.equal(second.audioBase64, first.audioBase64);
  assert.equal(hits, 1);
});

test("renderMode studio still renders with ElevenLabs and duration clamps to studio lengths", async () => {
  assert.equal(clampMusicDurationMs(22000), 15000);
  assert.equal(clampMusicDurationMs(90000), 60000);
  let called = false;
  const studio = await renderNeuralMusic({ prompt: "draft", renderMode: "studio" }, {
    provider: "elevenlabs",
    apiKey: "test-key",
    fetchImpl: async () => {
      called = true;
      return jsonResponse(200, {}, Uint8Array.from([1]).buffer);
    },
  });
  assert.equal(studio.engine, "neural");
  assert.equal(called, true);
  assert.ok(studio.audioBase64);
});

test("POST /companion/music/coproduce accepts duration, lyrics, and renderMode", async () => {
  const { presenceRoutes } = await import("../src/routes/presence.js");
  const seen: unknown[] = [];
  const app = Fastify();
  await app.register(presenceRoutes, {
    authenticate: async () => ({ sub: "user-neural-route" }),
    model: null,
    renderNeural: async (input) => {
      seen.push(input);
      return { engine: "neural", provider: "elevenlabs", audioBase64: null, mimeType: null, detail: "ElevenLabs 402: Music API requires a paid plan or credits", modelId: "music_v2_5" };
    },
    now: () => new Date("2026-12-21T12:00:00Z"),
  });
  const response = await app.inject({
    method: "POST",
    url: "/companion/music/coproduce",
    payload: {
      message: "Cinematic score with slow brass",
      lang: "en",
      durationMs: 60000,
      instrumental: true,
      lyrics: "[Verse]\nHold the frame",
      vocalStyle: "Ethereal Harmonies",
      renderMode: "neural",
    },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().engine, "neural");
  assert.match(String(response.json().neural.detail), /402/);
  const payload = seen[0] as { durationMs?: number; instrumental?: boolean; lyrics?: string; renderMode?: string };
  assert.equal(payload.durationMs, 60000);
  assert.equal(payload.instrumental, true);
  assert.equal(payload.renderMode, "neural");
  assert.match(String(payload.lyrics), /Hold the frame/);
  await app.close();
});
