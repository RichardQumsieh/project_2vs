import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
  TtsCache,
  detectLanguage,
  parseXaiTimestamps,
  pickStyle,
  resolveTtsConfig,
  speakableText,
  synthesizeSpeech,
  ttsAvailable,
  xaiTagged,
  type TtsConfig,
} from "../src/voice-tts.js";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
const { voiceRoutes } = await import("../src/routes/voice.js");

type Call = { url: string; body: Record<string, unknown>; auth: string };

function mockFetch(responder: (call: Call, n: number) => Response) {
  const calls: Call[] = [];
  const impl = (async (url: string | URL, init?: RequestInit) => {
    const call = { url: String(url), body: JSON.parse(String(init?.body ?? "{}")), auth: String((init?.headers as Record<string, string>)?.Authorization ?? "") };
    calls.push(call);
    return responder(call, calls.length);
  }) as typeof fetch;
  return { impl, calls };
}

function jsonAudio(text: string) {
  const chars = [...text];
  return new Response(JSON.stringify({
    audio: Buffer.from("ID3fakeaudio").toString("base64"),
    audio_timestamps: { graph_chars: chars, graph_times: chars.map((_, i) => [i * 0.05, i * 0.05 + 0.05]) },
    duration: chars.length * 0.05,
  }), { status: 200, headers: { "content-type": "application/json" } });
}

function config(fetchImpl: typeof fetch, extra: Record<string, string> = {}): TtsConfig {
  return { ...resolveTtsConfig({ SOPHIA_MODEL_API_KEY: "test-key", ...extra }), fetchImpl };
}

describe("voice config", () => {
  it("reuses the xAI model key with a masculine voice by default", () => {
    const c = resolveTtsConfig({ SOPHIA_MODEL_API_KEY: " Bearer k1 " });
    assert.equal(c.provider, "xai");
    assert.equal(c.apiKey, "k1");
    assert.equal(c.baseUrl, "https://api.x.ai/v1");
    assert.equal(c.voice, "rex");
    assert.equal(c.voiceFeminine, "ara");
    assert.equal(ttsAvailable(c), true);
  });

  it("is off when asked, or when the chat model isn't on xAI and no voice key is set", () => {
    assert.equal(ttsAvailable(resolveTtsConfig({ SOPHIA_MODEL_API_KEY: "k", SOPHIA_TTS_PROVIDER: "off" })), false);
    assert.equal(ttsAvailable(resolveTtsConfig({ SOPHIA_MODEL_API_KEY: "k", SOPHIA_MODEL_BASE_URL: "https://api.other.ai/v1" })), false);
    const own = resolveTtsConfig({ SOPHIA_TTS_PROVIDER: "openai", SOPHIA_TTS_API_KEY: "o1", SOPHIA_TTS_VOICE: "onyx" });
    assert.equal(own.baseUrl, "https://api.openai.com/v1");
    assert.equal(own.voice, "onyx");
    assert.equal(own.model, "gpt-4o-mini-tts");
    assert.equal(ttsAvailable(own), true);
  });
});

describe("text shaped for the ear", () => {
  it("drops markdown, links and emoji and uses contractions", () => {
    const out = speakableText("**Great news!** 🎉 I am sure you will love it. Do not worry, see https://x.com/a\n\n- First step\n- Second step");
    assert.equal(out, "Great news! I'm sure you'll love it. Don't worry, see. First step. Second step.");
  });

  it("keeps Arabic intact and detects it", () => {
    assert.equal(detectLanguage("مرحبا يا صديقي", undefined, "ar-SA"), "ar-SA");
    assert.equal(detectLanguage("Hello there", "auto", "ar-SA"), "en");
    assert.equal(detectLanguage("x", "ar", "ar-EG"), "ar-EG");
    assert.equal(speakableText("أنا هنا 😊 & معك", "ar-SA"), "أنا هنا و معك");
  });

  it("picks a delivery from the emotion or the content", () => {
    assert.equal(pickStyle("I'm so sorry, that's hard."), "empathetic");
    assert.equal(pickStyle("Congrats, you did it!"), "excited");
    assert.equal(pickStyle("Sure, glad to help."), "cheerful");
    assert.equal(pickStyle("The meeting is at noon."), "warm");
    assert.equal(pickStyle("The meeting is at noon.", "sad"), "empathetic");
    assert.equal(pickStyle("مبروك! رائع"), "excited");
  });

  it("adds speech tags for pauses, laughs and comfort", () => {
    assert.equal(xaiTagged("Well... haha okay", "warm"), "Well [pause] [laugh] okay");
    assert.equal(xaiTagged("I'm here.", "empathetic"), "<soft>I'm here.</soft>");
  });

  it("parses the timestamp envelope", () => {
    const parsed = parseXaiTimestamps({ audio: Buffer.from("abc").toString("base64"), audio_timestamps: { graph_chars: ["a", "b"], graph_times: [[0, 0.1], [0.1, 0.2]] }, duration: 0.2 });
    assert.equal(parsed.audio?.toString(), "abc");
    assert.deepEqual(parsed.chars, ["a", "b"]);
    assert.deepEqual(parsed.times, [0, 0.1]);
    assert.equal(parsed.duration, 0.2);
  });
});

describe("synthesizeSpeech", () => {
  it("calls xAI with voice, language, speed and timestamps, then serves repeats from cache", async () => {
    const { impl, calls } = mockFetch((call) => jsonAudio(String(call.body.text)));
    const cache = new TtsCache();
    const budget = new Map();
    const c = config(impl);
    const first = await synthesizeSpeech({ text: "Congrats, you did it!", userId: "u1", config: c, cache, budget });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.x.ai/v1/tts");
    assert.equal(calls[0].auth, "Bearer test-key");
    assert.equal(calls[0].body.voice_id, "rex");
    assert.equal(calls[0].body.language, "en");
    assert.equal(calls[0].body.with_timestamps, true);
    assert.equal(calls[0].body.speed, 1.08);
    assert.deepEqual(calls[0].body.output_format, { codec: "mp3", sample_rate: 24000, bit_rate: 64000 });
    assert.equal(first.style, "excited");
    assert.equal(first.cached, false);
    assert.ok(first.chars?.length && first.times?.length);
    const again = await synthesizeSpeech({ text: "Congrats, you did it!", userId: "u2", config: c, cache, budget });
    assert.equal(again.cached, true);
    assert.equal(calls.length, 1);
  });

  it("uses the feminine voice and Arabic language when asked", async () => {
    const { impl, calls } = mockFetch((call) => jsonAudio(String(call.body.text)));
    await synthesizeSpeech({ text: "أهلا وسهلا", persona: "feminine", userId: "u1", config: config(impl), cache: new TtsCache(), budget: new Map() });
    assert.equal(calls[0].body.voice_id, "ara");
    assert.equal(calls[0].body.language, "ar-SA");
  });

  it("retries without timestamps when the provider rejects them, and accepts raw mp3", async () => {
    const { impl, calls } = mockFetch((_call, n) => n === 1
      ? new Response("{}", { status: 400 })
      : new Response(Buffer.from("mp3bytes"), { status: 200, headers: { "content-type": "audio/mpeg" } }));
    const out = await synthesizeSpeech({ text: "Hello there.", userId: "u1", config: config(impl), cache: new TtsCache(), budget: new Map() });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].body.with_timestamps, undefined);
    assert.equal(out.audio.toString(), "mp3bytes");
    assert.equal(out.chars, undefined);
  });

  it("sends instructions to an OpenAI-compatible provider", async () => {
    const { impl, calls } = mockFetch(() => new Response(Buffer.from("mp3"), { status: 200, headers: { "content-type": "audio/mpeg" } }));
    const c = { ...resolveTtsConfig({ SOPHIA_TTS_PROVIDER: "openai", SOPHIA_TTS_API_KEY: "o1" }), fetchImpl: impl };
    await synthesizeSpeech({ text: "I'm sorry, that sounds hard.", userId: "u1", config: c, cache: new TtsCache(), budget: new Map() });
    assert.equal(calls[0].url, "https://api.openai.com/v1/audio/speech");
    assert.equal(calls[0].body.voice, "ash");
    assert.match(String(calls[0].body.instructions), /softly/);
  });

  it("enforces the daily character budget and maps provider errors", async () => {
    const { impl } = mockFetch((call) => jsonAudio(String(call.body.text)));
    const c = { ...config(impl), dailyChars: 20 };
    const budget = new Map();
    await synthesizeSpeech({ text: "Short line here.", userId: "u1", config: c, cache: new TtsCache(), budget });
    await assert.rejects(synthesizeSpeech({ text: "Another one please.", userId: "u1", config: c, cache: new TtsCache(), budget }), (e: { status: number; code: string }) => e.status === 429 && e.code === "tts_daily_limit");
    const denied = mockFetch(() => new Response("no", { status: 401 }));
    await assert.rejects(synthesizeSpeech({ text: "Hi there.", userId: "u1", config: config(denied.impl), cache: new TtsCache(), budget: new Map() }), (e: { code: string }) => e.code === "tts_auth");
  });
});

describe("POST /voice/tts", () => {
  async function server(c: TtsConfig) {
    const app = Fastify();
    await app.register(voiceRoutes, {
      requireUser: (async (request: { headers: Record<string, unknown> }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
        if (request.headers["x-test-user"] !== "u1") { reply.code(401).send({ error: "Sign in" }); return null; }
        return { sub: "u1" };
      }) as never,
      config: c,
    });
    return app;
  }

  it("requires sign-in, validates, and returns base64 audio with timing", async () => {
    const { impl } = mockFetch((call) => jsonAudio(String(call.body.text)));
    const app = await server(config(impl));
    assert.equal((await app.inject({ method: "POST", url: "/voice/tts", payload: { text: "hi" } })).statusCode, 401);
    assert.equal((await app.inject({ method: "POST", url: "/voice/tts", headers: { "x-test-user": "u1" }, payload: { text: "" } })).statusCode, 400);
    assert.equal((await app.inject({ method: "POST", url: "/voice/tts", headers: { "x-test-user": "u1" }, payload: { text: "hi", evil: 1 } })).statusCode, 400);
    const ok = await app.inject({ method: "POST", url: "/voice/tts", headers: { "x-test-user": "u1" }, payload: { text: "Hello friend.", emotion: "happy" } });
    assert.equal(ok.statusCode, 200);
    const body = ok.json();
    assert.equal(Buffer.from(body.audio, "base64").toString(), "ID3fakeaudio");
    assert.equal(body.style, "cheerful");
    assert.ok(Array.isArray(body.times));
    await app.close();
  });

  it("answers 503 when the cloud voice isn't configured so the phone falls back", async () => {
    const app = await server(resolveTtsConfig({ SOPHIA_TTS_PROVIDER: "off" }));
    const res = await app.inject({ method: "POST", url: "/voice/tts", headers: { "x-test-user": "u1" }, payload: { text: "Hello." } });
    assert.equal(res.statusCode, 503);
    assert.equal(res.json().code, "tts_unavailable");
    await app.close();
  });
});
