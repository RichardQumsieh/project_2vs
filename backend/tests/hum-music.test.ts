import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { anchorHumMelody, chordsAreExtended, harmonizeBars, isParallelPerfect, localHarmonize, noteToMidi } from "../src/music-harmony.js";
import { generateHumToMusic, humArrangementLooksRich, localHumToMusic, sanitizeMelody } from "../src/music-hum.js";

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

const D_MINOR_MELODY = [
  { midi: 62, startBeat: 0, durationBeats: 1, velocity: 0.7 },
  { midi: 65, startBeat: 1, durationBeats: 1, velocity: 0.66 },
  { midi: 69, startBeat: 2, durationBeats: 1.5, velocity: 0.74 },
  { midi: 67, startBeat: 3.5, durationBeats: 0.5, velocity: 0.6 },
  { midi: 65, startBeat: 4, durationBeats: 1, velocity: 0.68 },
  { midi: 62, startBeat: 5, durationBeats: 2, velocity: 0.72 },
];

test("harmonizer writes extended, voice-led chords around a hummed D minor line", () => {
  const bars = harmonizeBars(D_MINOR_MELODY, "D", "minor", 4);
  assert.equal(bars.length, 4);
  assert.ok(bars.every((bar) => bar.chord.length >= 2 && bar.bass.length >= 2));
  assert.ok(chordsAreExtended(bars.map((bar) => bar.chord)));
  const local = localHarmonize({ melody: D_MINOR_MELODY, key: "D", scale: "minor", bpm: 88, genre: "classical", lang: "en" });
  assert.equal(local.sections.length, 5);
  assert.deepEqual(local.sections.map((section) => section.id), ["intro", "verse", "chorus", "bridge", "outro"]);
  const verseNotes = local.sections[1]!.melody.map((note) => note.note);
  assert.ok(verseNotes.includes("D4"));
  assert.ok(verseNotes.includes("F4"));
  assert.ok(verseNotes.includes("A4"));
  assert.ok(local.sections[2]!.melody.length > local.sections[1]!.melody.length);
  for (const section of local.sections) {
    assert.ok(section.harmonies.soprano.length >= 1);
    assert.equal(section.harmonies.soprano.length, section.harmonies.alto.length);
    assert.equal(section.harmonies.alto.length, section.harmonies.tenor.length);
    assert.equal(section.harmonies.tenor.length, section.harmonies.bass.length);
  }
});

test("pitch anchoring keeps graceful passing tones and SATB avoids parallel perfect outer voices", () => {
  const anchored = anchorHumMelody([
    { midi: 62, startBeat: 0, durationBeats: 1, velocity: 0.7 },
    { midi: 61, startBeat: 1, durationBeats: 0.5, velocity: 0.55 },
    { midi: 62, startBeat: 1.5, durationBeats: 1, velocity: 0.68 },
  ], "D", "minor");
  assert.equal(anchored[1]!.midi, 61);
  const local = localHarmonize({ melody: D_MINOR_MELODY, key: "D", scale: "minor", bpm: 88, genre: "classical", lang: "en" });
  const verse = local.sections[1]!.harmonies;
  for (let i = 1; i < verse.soprano.length; i += 1) {
    assert.equal(isParallelPerfect(
      noteToMidi(verse.soprano[i - 1]!.note),
      noteToMidi(verse.bass[i - 1]!.note),
      noteToMidi(verse.soprano[i]!.note),
      noteToMidi(verse.bass[i]!.note),
    ), false);
  }
});

test("local fallback keeps the same section length, melody, and SATB layers as the theory arrangement", async () => {
  const input = { melody: D_MINOR_MELODY, key: "D", scale: "minor" as const, bpm: 90, genre: "modern" as const, lang: "en" as const };
  const local = localHumToMusic(input);
  const generated = await generateHumToMusic(input, null);
  assert.equal(generated.arrangement.sections.length, local.arrangement.sections.length);
  assert.equal(generated.arrangement.mixer.harmony.mute, false);
  assert.ok((generated.arrangement.mixer.harmony.volume ?? 0) >= 0.7);
  for (let i = 0; i < local.arrangement.sections.length; i += 1) {
    const left = local.arrangement.sections[i]!;
    const right = generated.arrangement.sections[i]!;
    assert.equal(right.bars, left.bars);
    assert.equal(right.melody.length, left.melody.length);
    assert.equal(right.drums.length, left.drums.length);
    assert.equal(right.harmonies?.soprano.length, left.harmonies?.soprano.length);
  }
});

test("local hum-to-music keeps the hummed contour and falls back without a model", async () => {
  const cleaned = sanitizeMelody([...D_MINOR_MELODY, { midi: 12, startBeat: 0, durationBeats: 1 }]);
  assert.equal(cleaned.length, D_MINOR_MELODY.length);
  const local = localHumToMusic({ melody: D_MINOR_MELODY, key: "D", scale: "minor", bpm: 90, genre: "modern", lang: "en" });
  assert.equal(local.arrangement.source, "preset");
  assert.equal(local.arrangement.bpm, 90);
  assert.ok(humArrangementLooksRich(local.arrangement));
  const generated = await generateHumToMusic({ melody: D_MINOR_MELODY, key: "D", scale: "minor", bpm: 90, genre: "cinematic", lang: "ar" }, null);
  assert.equal(generated.arrangement.source, "preset");
  assert.match(generated.reply, /سمعت|نبضة/);
});

test("POST /companion/music/hum-to-music returns a cached lush arrangement", async () => {
  const app = Fastify();
  await app.register(presenceRoutes, {
    authenticate: async () => ({ sub: "user-hum" }),
    model: null,
    now: () => new Date("2026-12-20T12:00:00Z"),
  });

  const first = await app.inject({
    method: "POST",
    url: "/companion/music/hum-to-music",
    payload: { melody: D_MINOR_MELODY, key: "D", scale: "minor", bpm: 88, genre: "classical", room: "fireplace", lang: "en" },
  });
  assert.equal(first.statusCode, 200);
  assert.equal(first.json().arrangement.source, "preset");
  assert.equal(first.json().arrangement.sections.length, 5);
  assert.equal(first.json().detected.key, "D");
  assert.ok(first.json().arrangement.sections[1].melody.some((note: { note: string }) => note.note === "D4"));
  assert.equal(first.json().dailyLimit, 16);

  const cached = await app.inject({
    method: "POST",
    url: "/companion/music/hum-to-music",
    payload: { melody: D_MINOR_MELODY, key: "D", scale: "minor", bpm: 88, genre: "classical", room: "fireplace", lang: "en" },
  });
  assert.equal(cached.json().cached, true);

  const bad = await app.inject({ method: "POST", url: "/companion/music/hum-to-music", payload: { lang: "en" } });
  assert.equal(bad.statusCode, 400);
  await app.close();
});
