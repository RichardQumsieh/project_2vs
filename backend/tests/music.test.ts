import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {
  generateMusicComposition,
  inferMusicStyle,
  musicPreset,
  parseMusicComposition,
} from "../src/music-service.js";
import {
  arrangementPreset,
  generateCoproduce,
  inferGenre,
  localCoproduce,
  parseArrangement,
} from "../src/music-coproduce.js";

test.before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({ presenceRoutes } = await import("../src/routes/presence.js"));
});

type RoutesMod = typeof import("../src/routes/presence.js");
let presenceRoutes: RoutesMod["presenceRoutes"];

test("music presets cover every style and stay playable without a model", async () => {
  for (const style of ["humming", "piano", "lofi", "acoustic", "choir"] as const) {
    const piece = musicPreset({ style, lang: "en" });
    assert.equal(piece.style, style);
    assert.equal(piece.source, "preset");
    assert.ok(piece.melody.length >= 4);
    assert.ok(piece.chordProgression.length >= 2);
    assert.ok(piece.hummingContour.length >= 4);
    assert.ok(piece.bpm >= 48 && piece.bpm <= 108);
  }
  const arabic = musicPreset({ style: "humming", lang: "ar", prompt: "همهمة هادئة" });
  assert.match(arabic.title, /همهمة|هادئة/);
  const generated = await generateMusicComposition({ prompt: "soft hopeful humming for a quiet night", lang: "en" }, null);
  assert.equal(generated.source, "preset");
  assert.equal(inferMusicStyle("late night piano"), "piano");
});

test("invalid model JSON falls back to a complete preset", () => {
  const fallback = musicPreset({ style: "lofi", lang: "en" });
  const parsed = parseMusicComposition("not json", fallback);
  assert.equal(parsed.source, "preset");
  assert.equal(parsed.style, "lofi");
  const good = parseMusicComposition({
    title: "Window Light",
    mood: "hopeful",
    key: "G major",
    bpm: 80,
    style: "acoustic",
    chordProgression: ["G", "D", "Em", "C"],
    melody: [
      { note: "G4", beats: 1, velocity: 0.6 },
      { note: "B4", beats: 1, velocity: 0.6 },
      { note: "D5", beats: 1, velocity: 0.7 },
      { note: "B4", beats: 1, velocity: 0.5 },
    ],
    hummingContour: [
      { t: 0, hz: 392, vowel: "ooh", gain: 0.4 },
      { t: 0.7, hz: 392, vowel: "ooh", gain: 0.2 },
      { t: 0.75, hz: 494, vowel: "mmm", gain: 0.4 },
      { t: 1.4, hz: 494, vowel: "mmm", gain: 0.2 },
    ],
    lyrics: "One small step is enough.",
    percussion: true,
  }, fallback);
  assert.equal(good.source, "model");
  assert.equal(good.title, "Window Light");
  assert.equal(good.melody.length, 4);
});

test("POST /companion/music always returns a composition and stays capped-safe", async () => {
  const app = Fastify();
  await app.register(presenceRoutes, {
    authenticate: async () => ({ sub: "user-music" }),
    model: null,
    now: () => new Date("2026-12-20T12:00:00Z"),
  });

  const ambient = await app.inject({ method: "GET", url: "/companion/ambient" });
  assert.equal(ambient.statusCode, 200);
  assert.equal(ambient.json().tokenCost, 0);
  assert.equal(ambient.json().soundscapes.length, 4);

  const first = await app.inject({
    method: "POST",
    url: "/companion/music",
    payload: { style: "humming", prompt: "soft hopeful humming for a quiet night", lang: "en" },
  });
  assert.equal(first.statusCode, 200);
  assert.equal(first.json().composition.source, "preset");
  assert.ok(first.json().composition.melody.length >= 4);
  assert.equal(first.json().dailyLimit, 12);

  const cached = await app.inject({
    method: "POST",
    url: "/companion/music",
    payload: { style: "humming", prompt: "soft hopeful humming for a quiet night", lang: "en" },
  });
  assert.equal(cached.statusCode, 200);
  assert.equal(cached.json().cached, true);

  const bad = await app.inject({ method: "POST", url: "/companion/music", payload: { style: "jazz" } });
  assert.equal(bad.statusCode, 400);

  await app.close();
});

test("co-produce presets cover classical and modern multi-section songs", async () => {
  const classical = arrangementPreset({ prompt: "Chopin-style nocturne with cello and piano", lang: "en" });
  assert.equal(classical.genre, "classical");
  assert.equal(classical.sections.length, 5);
  assert.ok(classical.sections.every((section) => section.chords.length >= 2 && section.melody.length >= 2));
  const modern = localCoproduce({ prompt: "modern melancholic R&B beat at 86 BPM with space for my vocals", lang: "en" });
  assert.equal(modern.arrangement.genre, "modern");
  assert.equal(modern.arrangement.bpm, 86);
  assert.match(modern.reply, /86 BPM/);
  assert.equal(inferGenre("slow it down and strip everything back to piano"), "modern");
  const generated = await generateCoproduce({ prompt: "late night rhodes", lang: "en" }, null);
  assert.equal(generated.arrangement.source, "preset");
  const parsed = parseArrangement("not json", classical);
  assert.equal(parsed.source, "preset");
});

test("POST /companion/music/coproduce returns a reply and arrangement without a model", async () => {
  const app = Fastify();
  await app.register(presenceRoutes, {
    authenticate: async () => ({ sub: "user-coproduce" }),
    model: null,
    now: () => new Date("2026-12-20T12:00:00Z"),
  });
  const first = await app.inject({
    method: "POST",
    url: "/companion/music/coproduce",
    payload: { message: "Write a classical nocturne with cello", lang: "en" },
  });
  assert.equal(first.statusCode, 200);
  assert.equal(first.json().arrangement.source, "preset");
  assert.equal(first.json().arrangement.sections.length, 5);
  assert.ok(first.json().reply.length > 8);
  const cached = await app.inject({
    method: "POST",
    url: "/companion/music/coproduce",
    payload: { message: "Write a classical nocturne with cello", lang: "en" },
  });
  assert.equal(cached.json().cached, true);
  await app.close();
});

test("GET /companion/music/preferences defaults room audio off", async () => {
  const app = Fastify();
  await app.register(presenceRoutes, {
    authenticate: async () => ({ sub: "user-prefs" }),
    model: null,
    loadMusicPrefs: async () => null,
    saveMusicPrefs: async () => undefined,
    now: () => new Date("2026-12-20T12:00:00Z"),
  });
  const fresh = await app.inject({ method: "GET", url: "/companion/music/preferences" });
  assert.equal(fresh.statusCode, 200);
  assert.equal(fresh.json().preferences.audioEnabled, false);
  assert.equal(fresh.json().preferences.roomAmbienceEnabled, false);
  assert.equal(fresh.json().preferences.autoResumeMusic, false);
  const saved = await app.inject({
    method: "PUT",
    url: "/companion/music/preferences",
    payload: { favoriteMoods: ["sleep"], favoriteInstruments: ["flute"], roomAmbienceEnabled: false },
  });
  assert.equal(saved.statusCode, 200);
  assert.deepEqual(saved.json().preferences.favoriteMoods, ["sleep"]);
  await app.close();
});
