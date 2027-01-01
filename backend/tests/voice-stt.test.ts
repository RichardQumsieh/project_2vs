import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
  SttError,
  resolveSttConfig,
  sttAvailable,
  transcribeSpeech,
  type SttConfig,
} from "../src/voice-stt.js";

process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
const { voiceRoutes } = await import("../src/routes/voice.js");
const { CLOUD_SOPHIA_CONSENT_VERSION, CLOUD_SOPHIA_PURPOSE } = await import("../src/cloud-sophia-policy.js");

const grantedConsent = async (userId: string) => ({
  userId,
  versionId: CLOUD_SOPHIA_CONSENT_VERSION,
  purposeText: CLOUD_SOPHIA_PURPOSE,
  withdrawnAt: null,
});

const SAMPLE_AUDIO = Buffer.from("RIFF0000WAVEfmt mock-audio-payload-1234567890").toString("base64");

describe("voice STT config & transcription", () => {
  it("auto-selects ElevenLabs Scribe when ELEVENLABS_API_KEY is set", () => {
    const cfg = resolveSttConfig({ ELEVENLABS_API_KEY: "el_key_123" });
    assert.equal(cfg.provider, "elevenlabs");
    assert.equal(cfg.apiKey, "el_key_123");
    assert.equal(cfg.model, "scribe_v1");
    assert.equal(sttAvailable(cfg), true);
  });

  it("supports OpenAI Whisper-compatible config and explicit off", () => {
    const openaiCfg = resolveSttConfig({ SOPHIA_STT_PROVIDER: "openai", OPENAI_API_KEY: "sk-test" });
    assert.equal(openaiCfg.provider, "openai");
    assert.equal(openaiCfg.model, "whisper-1");
    assert.equal(sttAvailable(openaiCfg), true);

    const offCfg = resolveSttConfig({ ELEVENLABS_API_KEY: "el_key", SOPHIA_STT_PROVIDER: "off" });
    assert.equal(sttAvailable(offCfg), false);
  });

  it("transcribes audio via ElevenLabs Scribe multipart request", async () => {
    let seenUrl = "";
    let seenHeader = "";
    const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
      seenUrl = String(url);
      seenHeader = String((init?.headers as Record<string, string>)?.["xi-api-key"] ?? "");
      assert.ok(init?.body instanceof FormData);
      return new Response(JSON.stringify({ text: "Hello Oscar, check my schedule", language_code: "eng" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const cfg: SttConfig = { ...resolveSttConfig({ ELEVENLABS_API_KEY: "el_test" }), fetchImpl };
    const result = await transcribeSpeech({
      audio: SAMPLE_AUDIO,
      mime: "audio/m4a",
      language: "en-US",
      userId: "u1",
      config: cfg,
      budget: new Map(),
    });
    assert.equal(seenUrl, "https://api.elevenlabs.io/v1/speech-to-text");
    assert.equal(seenHeader, "el_test");
    assert.equal(result.text, "Hello Oscar, check my schedule");
    assert.equal(result.language, "eng");
    assert.equal(result.provider, "elevenlabs");
  });

  it("returns honest 503 error with no fallback when STT is unconfigured", async () => {
    const cfg = resolveSttConfig({});
    await assert.rejects(
      () => transcribeSpeech({ audio: SAMPLE_AUDIO, userId: "u1", config: cfg, budget: new Map() }),
      (err: unknown) => err instanceof SttError && err.code === "stt_unconfigured" && err.status === 503,
    );
  });

  it("enforces daily per-user budget", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ text: "ok" }), { status: 200 })) as typeof fetch;
    const cfg: SttConfig = { ...resolveSttConfig({ ELEVENLABS_API_KEY: "el_test", SOPHIA_STT_DAILY_SECONDS: "1" }), fetchImpl };
    const budget = new Map();
    await transcribeSpeech({ audio: SAMPLE_AUDIO, userId: "u1", config: cfg, budget });
    await assert.rejects(
      () => transcribeSpeech({ audio: SAMPLE_AUDIO, userId: "u1", config: cfg, budget }),
      (err: unknown) => err instanceof SttError && err.code === "stt_budget" && err.status === 429,
    );
  });

  it("serves POST /voice/stt and reports sttAvailable on GET /voice/status", async () => {
    const app = Fastify();
    const fetchImpl = (async () => new Response(JSON.stringify({ text: "مرحبا صوفيا", language_code: "ara" }), { status: 200 })) as typeof fetch;
    await voiceRoutes(app, {
      requireUser: async () => ({ sub: "user-1", username: "richard" } as never),
      sttConfig: { ...resolveSttConfig({ ELEVENLABS_API_KEY: "el_test" }), fetchImpl },
      loadConsent: grantedConsent as never,
    });

    const statusRes = await app.inject({ method: "GET", url: "/voice/status" });
    assert.equal(statusRes.statusCode, 200);
    const statusJson = statusRes.json();
    assert.equal(statusJson.sttAvailable, true);
    assert.equal(statusJson.sttProvider, "elevenlabs");

    const sttRes = await app.inject({
      method: "POST",
      url: "/voice/stt",
      payload: { audio: SAMPLE_AUDIO, mime: "audio/m4a", language: "ar" },
    });
    assert.equal(sttRes.statusCode, 200);
    assert.equal(sttRes.json().text, "مرحبا صوفيا");
    assert.equal(sttRes.json().provider, "elevenlabs");
    await app.close();
  });

  it("refuses POST /voice/stt without Cloud AI consent and does not forward the audio", async () => {
    const app = Fastify();
    let forwarded = 0;
    const fetchImpl = (async () => {
      forwarded += 1;
      return new Response(JSON.stringify({ text: "should not happen" }), { status: 200 });
    }) as typeof fetch;
    await voiceRoutes(app, {
      requireUser: async () => ({ sub: "user-1", username: "richard" } as never),
      sttConfig: { ...resolveSttConfig({ ELEVENLABS_API_KEY: "el_test" }), fetchImpl },
      loadConsent: async () => null,
    });
    const res = await app.inject({ method: "POST", url: "/voice/stt", payload: { audio: SAMPLE_AUDIO, mime: "audio/m4a" } });
    assert.equal(res.statusCode, 403);
    assert.equal(res.json().code, "cloud_sophia_consent_required");
    assert.equal(forwarded, 0);

    const withdrawn = Fastify();
    await voiceRoutes(withdrawn, {
      requireUser: async () => ({ sub: "user-1", username: "richard" } as never),
      sttConfig: { ...resolveSttConfig({ ELEVENLABS_API_KEY: "el_test" }), fetchImpl },
      loadConsent: async (userId: string) => ({ ...(await grantedConsent(userId)), withdrawnAt: new Date() }) as never,
    });
    const res2 = await withdrawn.inject({ method: "POST", url: "/voice/stt", payload: { audio: SAMPLE_AUDIO, mime: "audio/m4a" } });
    assert.equal(res2.statusCode, 403);
    assert.equal(forwarded, 0);
    await app.close();
    await withdrawn.close();
  });
});
