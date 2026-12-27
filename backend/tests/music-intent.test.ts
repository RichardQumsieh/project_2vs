process.env.DATABASE_URL ??= "postgresql://user:pass@localhost:5432/test";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-that-is-long-enough-123456";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

import test from "node:test";
import assert from "node:assert/strict";
import { inferMusicIntent, parseEnsemble, parseMusicAction, pitchAutoForMood } from "../src/music-intent.js";
import { arrangementPreset, generateCoproduce, localCoproduce } from "../src/music-coproduce.js";

test("sleep prompts leave the default modern loop behind", () => {
  const sleep = inferMusicIntent("produce a softer music for sleep");
  const energy = inferMusicIntent("energetic dance beat");
  assert.equal(sleep.mood, "sleep");
  assert.ok(sleep.bpm >= 52 && sleep.bpm <= 64);
  assert.equal(sleep.drums, false);
  assert.equal(sleep.drumPresence, 0);
  assert.ok(sleep.cutoff <= 1600);
  assert.ok(sleep.chords.some((chord) => /maj7|add9|m9|9/.test(chord)));
  assert.equal(energy.mood, "energetic");
  assert.ok(energy.bpm > sleep.bpm + 20);
  assert.equal(energy.drums, true);
});

test("custom ensemble counts parse 3 flutes and 2 violins", () => {
  const ensemble = parseEnsemble("add 3 flutes and 2 violins and create a music with them");
  const flute = ensemble.find((voice) => voice.instrument === "flute");
  const violin = ensemble.find((voice) => voice.instrument === "violin");
  assert.equal(flute?.count, 3);
  assert.equal(violin?.count, 2);
  assert.ok((flute?.panSpread ?? 0) > 0.3);
});

test("fallback coproduce differentiates sleep, energy, and ensembles", async () => {
  const sleep = localCoproduce({ prompt: "produce a softer music for sleep", lang: "en" });
  const energy = localCoproduce({ prompt: "energetic dance beat", lang: "en" });
  const ensemble = arrangementPreset({ prompt: "add 3 flutes and 2 violins and create a music with them", lang: "en" });
  assert.ok(sleep.arrangement.bpm >= 52 && sleep.arrangement.bpm <= 64);
  assert.equal(sleep.arrangement.mixer.drums.mute, true);
  assert.ok(sleep.arrangement.sections.every((section) => section.drums.length === 0));
  assert.ok(energy.arrangement.bpm >= 96);
  assert.ok(energy.arrangement.sections.some((section) => section.drums.length > 0));
  assert.equal(ensemble.ensemble?.find((voice) => voice.instrument === "flute")?.count, 3);
  assert.equal(ensemble.ensemble?.find((voice) => voice.instrument === "violin")?.count, 2);
  const generated = await generateCoproduce({ prompt: "softer music for sleep", lang: "en" }, null);
  assert.equal(generated.arrangement.moodIntent, "sleep");
  assert.equal(generated.arrangement.source, "preset");
});

test("AI pitch auto is gentle for sleep and tight for modern pop", () => {
  const sleep = pitchAutoForMood("sleep");
  const pop = pitchAutoForMood("energetic");
  assert.ok(sleep.retuneMs >= 90 && sleep.retuneMs <= 120);
  assert.ok(sleep.flexTune > pop.flexTune);
  assert.equal(sleep.vowel, "ooh");
  assert.ok(pop.retuneMs <= 20);
});

test("a lazy model arrangement is still rewritten for sleep intent", async () => {
  const generated = await generateCoproduce({ prompt: "produce a softer music for sleep", lang: "en" }, async () => JSON.stringify({
    reply: "Here is a song.",
    arrangement: {
      title: "Same Loop",
      mood: "warm",
      key: "A minor",
      scale: "minor",
      bpm: 86,
      genre: "modern",
      kit: { lead: "rhodes", chords: "pad", bass: "sub", drums: "lofi" },
      sections: [
        { id: "intro", bars: 4, chords: ["Am", "F"], melody: [{ note: "A4", beats: 1, velocity: 0.6 }, { note: "C5", beats: 1, velocity: 0.6 }], bass: [{ note: "A2", beats: 2, velocity: 0.6 }], drums: [{ step: 0, voice: "kick", velocity: 0.7 }] },
        { id: "verse", bars: 8, chords: ["Am", "F"], melody: [{ note: "A4", beats: 1, velocity: 0.6 }, { note: "C5", beats: 1, velocity: 0.6 }], bass: [{ note: "A2", beats: 2, velocity: 0.6 }], drums: [{ step: 0, voice: "kick", velocity: 0.7 }] },
        { id: "chorus", bars: 8, chords: ["Am", "F"], melody: [{ note: "A4", beats: 1, velocity: 0.6 }, { note: "C5", beats: 1, velocity: 0.6 }], bass: [{ note: "A2", beats: 2, velocity: 0.6 }], drums: [{ step: 0, voice: "kick", velocity: 0.7 }] },
        { id: "bridge", bars: 4, chords: ["Am", "F"], melody: [{ note: "A4", beats: 1, velocity: 0.6 }, { note: "C5", beats: 1, velocity: 0.6 }], bass: [{ note: "A2", beats: 2, velocity: 0.6 }], drums: [{ step: 0, voice: "kick", velocity: 0.7 }] },
        { id: "outro", bars: 4, chords: ["Am", "F"], melody: [{ note: "A4", beats: 1, velocity: 0.6 }, { note: "C5", beats: 1, velocity: 0.6 }], bass: [{ note: "A2", beats: 2, velocity: 0.6 }], drums: [{ step: 0, voice: "kick", velocity: 0.7 }] },
      ],
    },
  }));
  assert.equal(generated.arrangement.moodIntent, "sleep");
  assert.ok(generated.arrangement.bpm >= 52 && generated.arrangement.bpm <= 64);
  assert.equal(generated.arrangement.mixer.drums.mute, true);
});

test("music action directives cover play, create, twist, and preferences", () => {
  assert.equal(parseMusicAction("play my music")?.action, "play");
  assert.equal(parseMusicAction("play softer music for sleep")?.action, "create");
  assert.equal(parseMusicAction("make the music slower")?.action, "twist");
  assert.notEqual(parseMusicAction("hear me hum a melody")?.action, "hum");
  assert.equal(parseMusicAction("I love sleep music with flutes")?.action, "save_pref");
  assert.equal(parseMusicAction("turn off the fireplace")?.ambience, "off");
});


test("presentation, document, and non-music prompts never trigger music generation", () => {
  const petraPrompt = "Create an animated presentation on Petra's Nabataean engineering with charts and a timeline.";
  assert.equal(parseMusicAction(petraPrompt), null);
  assert.equal(parseMusicAction("Create a slide deck about renewable energy"), null);
  assert.equal(parseMusicAction("Write a report on jazz history"), null);
  assert.equal(parseMusicAction("Compose an email to my boss"), null);
  assert.equal(parseMusicAction("Create a sleep presentation with charts"), null);
  assert.equal(parseMusicAction("Create a worksheet on sound waves"), null);
  // Explicit song/music requests still work
  assert.equal(parseMusicAction("Create a calm piano song for studying")?.action, "create");
  assert.equal(parseMusicAction("Compose a cinematic orchestral track")?.action, "create");
});

test("POST /companion/music/coproduce blocks non-music prompts without spending ElevenLabs credits and persists valid audio to MediaVault", async () => {
  const Fastify = (await import("fastify")).default;
  const { presenceRoutes } = await import("../src/routes/presence.js");
  const { MemoryMediaVault } = await import("../src/media-vault.js");

  let neuralCalls = 0;
  const vault = new MemoryMediaVault();
  const app = Fastify();
  await app.register(presenceRoutes, {
    authenticate: async () => ({ sub: "user-petra" }),
    model: null,
    mediaVault: vault,
    renderNeural: async () => {
      neuralCalls += 1;
      return {
        engine: "neural",
        provider: "elevenlabs",
        modelId: "music_v2_5",
        mimeType: "audio/mpeg",
        audioBase64: Buffer.from("fake-mp3-audio-bytes").toString("base64"),
      } as never;
    },
  });

  // Exact Petra prompt -> 400 and ZERO ElevenLabs calls
  const blocked = await app.inject({
    method: "POST",
    url: "/companion/music/coproduce",
    payload: {
      message: "Create an animated presentation on Petra's Nabataean engineering with charts and a timeline.",
      lang: "en",
    },
  });
  assert.equal(blocked.statusCode, 400);
  assert.equal(neuralCalls, 0, "must not spend ElevenLabs credits on a presentation prompt");

  // Explicit music prompt -> 200 and persisted in MediaVault
  const allowed = await app.inject({
    method: "POST",
    url: "/companion/music/coproduce",
    payload: { message: "Create a calm cinematic ambient song", lang: "en" },
  });
  assert.equal(allowed.statusCode, 200);
  assert.equal(neuralCalls, 1);
  const body = allowed.json();
  assert.ok(body.audioKey, "should persist generated audio to MediaVault and return audioKey");
  assert.ok(body.audioUrl, "should return durable audioUrl");
  assert.equal(vault.objects.size, 1);

  await app.close();
});
