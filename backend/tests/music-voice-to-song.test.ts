import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {
  autotuneVocal,
  detectKeyAndScale,
  detectPitchYin,
  encodeWavPcm,
  hzToMidi,
  parseKeyOverride,
  parseWavPcm,
  snapMidiToScale,
} from "../src/music-autotune.js";
import {
  ELEVENLABS_MUSIC_UPLOAD_URL,
  ELEVENLABS_SPEECH_TO_SPEECH_URL,
  ELEVENLABS_STT_URL,
  generateSongFromVoice,
  type PipelineFetch,
} from "../src/music-voice-to-song.js";
import { ELEVENLABS_ISOLATION_URL } from "../src/music-isolate.js";
import { ELEVENLABS_MUSIC_URL } from "../src/music-neural.js";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-that-is-at-least-32-chars-long";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

function makeSineWav(freqHz: number, durationSec: number, sampleRate = 44100, amp = 0.45): Buffer {
  const count = Math.round(sampleRate * durationSec);
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    samples[i] = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amp;
  }
  return encodeWavPcm(samples, sampleRate);
}

test("autotune DSP detects F0 pitch via YIN and snaps flat vocals to scale", () => {
  const sr = 44100;
  // Slightly flat A4 (430 Hz vs 440 Hz = ~40 cents flat)
  const wav = makeSineWav(430, 2.2, sr, 0.45);
  const { samples, sampleRate } = parseWavPcm(wav);
  assert.equal(sampleRate, sr);

  const pitch = detectPitchYin(samples.subarray(4096, 4096 + 2048), sr);
  assert.ok(pitch, "YIN should detect voiced sine wave");
  assert.ok(Math.abs(pitch.hz - 430) < 3, `expected ~430 Hz, got ${pitch.hz}`);

  const scale = parseKeyOverride("A minor");
  assert.ok(scale);
  assert.equal(scale.label, "A minor");
  assert.equal(snapMidiToScale(hzToMidi(430), scale.pitchClasses), 69); // A4

  const tuned = autotuneVocal({ samples, sampleRate: sr, strength: 1.0, keyOverride: "A minor" });
  assert.equal(tuned.key, "A minor");
  assert.ok(tuned.voicedRatio > 0.7);
  assert.ok(tuned.avgCorrectionCents >= 25 && tuned.avgCorrectionCents <= 55, `got ${tuned.avgCorrectionCents} cents`);
  assert.ok(tuned.melodySummary.includes("A4"));
});

test("detectKeyAndScale identifies C major from C major triad notes", () => {
  const scale = detectKeyAndScale([60, 64, 67, 72, 64, 60, 67, 65, 62, 60]);
  assert.equal(scale.rootName, "C");
  assert.equal(scale.mode, "major");
});

test("generateSongFromVoice runs full ElevenLabs pipeline (isolate -> autotune -> voice changer v2 singing -> scribe -> upload -> music_v2_5)", async () => {
  const takeWav = makeSineWav(440, 2.5, 44100, 0.4);
  const calls: Array<{ url: string; body?: BodyInit | string }> = [];

  const mockFetch: PipelineFetch = async (url, init) => {
    calls.push({ url, body: init.body });
    if (url === ELEVENLABS_ISOLATION_URL) {
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => takeWav.buffer.slice(takeWav.byteOffset, takeWav.byteOffset + takeWav.byteLength) as ArrayBuffer,
        json: async () => ({}),
        text: async () => "",
      };
    }
    if (url.startsWith(ELEVENLABS_SPEECH_TO_SPEECH_URL)) {
      const form = init.body as FormData;
      assert.equal(form.get("model_id"), "eleven_voice_changer_v2");
      assert.equal(form.get("voice_changer_mode"), "singing");
      const out = Buffer.from("ID3-voice-changed-mp3");
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer,
        json: async () => ({}),
        text: async () => "",
      };
    }
    if (url === ELEVENLABS_STT_URL) {
      const form = init.body as FormData;
      assert.equal(form.get("model_id"), "scribe_v2");
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => new ArrayBuffer(0),
        json: async () => ({ text: "Hold onto the light tonight my friend" }),
        text: async () => "",
      };
    }
    if (url === ELEVENLABS_MUSIC_UPLOAD_URL) {
      const form = init.body as FormData;
      assert.equal(form.get("extract_composition_plan"), "music_v2_5");
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => new ArrayBuffer(0),
        json: async () => ({ song_id: "song_ref_987" }),
        text: async () => "",
      };
    }
    if (url === ELEVENLABS_MUSIC_URL) {
      const parsed = JSON.parse(String(init.body)) as {
        model_id: string;
        composition_plan: {
          chunks: Array<{
            text: string;
            conditioning_ref?: { song_id: string; range: { start_ms: number; end_ms: number } };
            condition_strength?: string;
          }>;
        };
      };
      assert.equal(parsed.model_id, "music_v2_5");
      assert.equal(parsed.composition_plan.chunks[0]?.conditioning_ref?.song_id, "song_ref_987");
      assert.equal(parsed.composition_plan.chunks[0]?.condition_strength, "xhigh");
      assert.match(parsed.composition_plan.chunks[0]?.text ?? "", /Hold onto the light tonight/);
      const out = Buffer.from("ID3-final-song-mp3");
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer,
        json: async () => ({}),
        text: async () => "",
      };
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const result = await generateSongFromVoice({
    bytes: takeWav,
    filename: "hum.wav",
    mimeType: "audio/wav",
    style: "pop",
    mood: "Uplifting",
    vocalVoiceId: "EXAVITQu4vr4xnSDxMaL",
    autotuneStrength: 0.9,
    keyOverride: "A minor",
    durationMs: 30000,
    apiKey: "test-eleven-key",
    fetchImpl: mockFetch,
    transcodeImpl: {
      toMonoWav: async (buf) => buf,
      wavToMp3: async (wav) => wav,
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.mimeType, "audio/mpeg");
  assert.ok(result.audioBase64);
  assert.ok(result.polishedTakeBase64);
  assert.equal(result.analysis?.usedIsolation, true);
  assert.equal(result.analysis?.usedVoiceChanger, true);
  assert.equal(result.analysis?.usedAudioReference, true);
  assert.equal(result.analysis?.transcribedLyrics, "Hold onto the light tonight my friend");
  assert.equal(calls.length, 5);
});

test("generateSongFromVoice returns friendly errors for too-short, silent, and quota-limited requests", async () => {
  const shortWav = makeSineWav(440, 0.5, 44100, 0.4);
  const shortRes = await generateSongFromVoice({
    bytes: shortWav,
    apiKey: "test-key",
    transcodeImpl: { toMonoWav: async (b) => b, wavToMp3: async (b) => b },
  });
  assert.equal(shortRes.ok, false);
  assert.equal(shortRes.code, "TOO_SHORT");

  const silentWav = makeSineWav(440, 2.0, 44100, 0);
  const silentRes = await generateSongFromVoice({
    bytes: silentWav,
    apiKey: "test-key",
    transcodeImpl: { toMonoWav: async (b) => b, wavToMp3: async (b) => b },
  });
  assert.equal(silentRes.ok, false);
  assert.equal(silentRes.code, "SILENT");

  const validWav = makeSineWav(440, 2.0, 44100, 0.4);
  const quotaRes = await generateSongFromVoice({
    bytes: validWav,
    apiKey: "test-key",
    transcodeImpl: { toMonoWav: async (b) => b, wavToMp3: async (b) => b },
    fetchImpl: async (url) => {
      if (url === ELEVENLABS_MUSIC_URL) {
        return {
          ok: false,
          status: 429,
          arrayBuffer: async () => new ArrayBuffer(0),
          json: async () => ({}),
          text: async () => JSON.stringify({ detail: { message: "Quota exceeded" } }),
        };
      }
      return {
        ok: false,
        status: 500,
        arrayBuffer: async () => new ArrayBuffer(0),
        json: async () => ({}),
        text: async () => "",
      };
    },
  });
  assert.equal(quotaRes.ok, false);
  assert.equal(quotaRes.code, "QUOTA");
  assert.match(quotaRes.detail, /credits|rate limit/i);
});

test("POST /companion/music/voice-to-song enforces auth, multipart validation, and delegates cleanly", async () => {
  const app = Fastify();
  app.addContentTypeParser("multipart/form-data", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
  let captured: { style?: string | null; autotuneStrength?: number | null; bytesLen: number } | null = null;
  let authed = false;

  const { presenceRoutes } = await import("../src/routes/presence.js");
  await presenceRoutes(app, {
    authenticate: async (_req, reply) => {
      if (!authed) {
        reply.code(401).send({ error: "Unauthorized" });
        return null;
      }
      return { sub: "user-1" };
    },
    voiceToSong: async (input) => {
      captured = { style: input.style, autotuneStrength: input.autotuneStrength, bytesLen: input.bytes.byteLength };
      return {
        ok: true,
        audioBase64: Buffer.from("mp3").toString("base64"),
        mimeType: "audio/mpeg",
        polishedTakeBase64: Buffer.from("take").toString("base64"),
        title: "Warm Pop Take",
        detail: "Done",
        modelId: "music_v2_5",
        analysis: {
          key: "A minor",
          scale: "minor",
          bpm: 100,
          takeDurationMs: 4000,
          voicedRatio: 0.85,
          avgCorrectionCents: 18,
          melodySummary: "A4 -> C5",
          transcribedLyrics: null,
          usedIsolation: true,
          usedVoiceChanger: false,
          usedAudioReference: true,
        },
        stages: [],
      };
    },
  });

  const boundary = "----SophiaTestBoundary";
  const audioBytes = Buffer.alloc(256, 7);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="style"\r\n\r\ncinematic\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="autotuneStrength"\r\n\r\n0.75\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="take.m4a"\r\nContent-Type: audio/mp4\r\n\r\n`),
    audioBytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  const unauth = await app.inject({
    method: "POST",
    url: "/companion/music/voice-to-song",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: body,
  });
  assert.equal(unauth.statusCode, 401);

  authed = true;
  const okRes = await app.inject({
    method: "POST",
    url: "/companion/music/voice-to-song",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: body,
  });
  assert.equal(okRes.statusCode, 200);
  const json = okRes.json() as { ok: boolean; title: string };
  assert.equal(json.ok, true);
  assert.equal(json.title, "Warm Pop Take");
  assert.deepEqual(captured, { style: "cinematic", autotuneStrength: 0.75, bytesLen: 256 });
  await app.close();
});
