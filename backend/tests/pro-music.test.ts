import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { generateCoproduce, localCoproduce } from "../src/music-coproduce.js";
import { matchPublicDomainMelody, twinkleLeadNotes } from "../src/public-domain-melodies.js";
import { renderNeuralMusic, resolveMusicGenProvider } from "../src/music-neural.js";
import { copyrightNotice, itunesSearchUrl, mapItunesTrack, searchItunesReference } from "../src/music-reference.js";

test.before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
});

test("twinkle twinkle co-produce writes the public-domain melody", async () => {
  const local = localCoproduce({ prompt: "make twinkle twinkle little star", lang: "en" });
  assert.match(local.arrangement.title, /Twinkle/i);
  assert.doesNotMatch(local.arrangement.title, /Warm Midnight|Little star Glow/i);
  const notes = local.arrangement.sections[1]?.melody.map((row) => row.note) ?? [];
  assert.deepEqual(notes.slice(0, 14), twinkleLeadNotes().slice(0, 14));
  assert.equal(matchPublicDomainMelody("Canon in D with strings")?.id, "canon-d");
  const generated = await generateCoproduce({ prompt: "Ode to Joy for piano and choir", lang: "en" }, null);
  assert.match(generated.arrangement.title, /Ode to Joy/);
  const customA = localCoproduce({ prompt: "glass harmonica over a quiet harbor", lang: "en" });
  const customB = localCoproduce({ prompt: "dusty radio in a cedar workshop", lang: "en" });
  assert.notEqual(
    customA.arrangement.sections[1]?.melody.map((row) => row.note).join(" "),
    customB.arrangement.sections[1]?.melody.map((row) => row.note).join(" "),
  );
});

test("neural music adapter fails closed without a provider key and never offers a synth fallback", async () => {
  assert.equal(resolveMusicGenProvider(""), "none");
  const studio = await renderNeuralMusic({ prompt: "warm piano" }, { provider: "none", apiKey: "" });
  assert.equal(studio.engine, "neural");
  assert.equal(studio.audioBase64, null);
  assert.match(studio.detail, /not configured|ElevenLabs/i);
  assert.doesNotMatch(studio.detail, /synth/i);
  const failed = await renderNeuralMusic({ prompt: "warm piano" }, {
    provider: "elevenlabs",
    apiKey: "test-key",
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      arrayBuffer: async () => new ArrayBuffer(0),
      json: async () => ({}),
      text: async () => "no",
    }),
  });
  assert.equal(failed.engine, "neural");
  assert.match(failed.detail, /ElevenLabs 401/);
});

test("iTunes reference mapping includes preview and copyright notice", async () => {
  assert.match(itunesSearchUrl("Oppenheimer music"), /itunes\.apple\.com\/search/);
  const mapped = mapItunesTrack({
    trackId: 1,
    trackName: "Can You Hear The Music",
    artistName: "Ludwig Göransson",
    collectionName: "Oppenheimer",
    releaseDate: "2023-07-21T00:00:00Z",
    artworkUrl100: "https://example.test/100x100bb.jpg",
    previewUrl: "https://example.test/preview.m4a",
    trackViewUrl: "https://music.apple.com/track",
    primaryGenreName: "Soundtrack",
  });
  assert.ok(mapped);
  assert.equal(mapped?.year, "2023");
  assert.equal(mapped?.copyright, copyrightNotice("2023", "Ludwig Göransson"));
  const searched = await searchItunesReference("Oppenheimer music", (async () => ({
    ok: true,
    json: async () => ({
      results: [{
        trackId: 9,
        trackName: "Can You Hear The Music",
        artistName: "Ludwig Göransson",
        collectionName: "Oppenheimer (Original Motion Picture Soundtrack)",
        releaseDate: "2023-07-21T07:00:00Z",
        previewUrl: "https://example.test/p.m4a",
        trackViewUrl: "https://music.apple.com/x",
        primaryGenreName: "Soundtrack",
      }],
    }),
  })) as unknown as typeof fetch);
  assert.equal(searched.tracks[0]?.title, "Can You Hear The Music");
});

test("GET /companion/music/reference and song delete persist", async () => {
  const { presenceRoutes } = await import("../src/routes/presence.js");
  const songs: unknown[] = [{ id: "song-1", title: "Harbor" }];
  const app = Fastify();
  await app.register(presenceRoutes, {
    authenticate: async () => ({ sub: "user-pro-music" }),
    model: null,
    loadMusicPrefs: async () => null,
    saveMusicPrefs: async () => undefined,
    loadMusicSongs: async () => songs,
    saveMusicSongs: async (_user, next) => { songs.splice(0, songs.length, ...next); },
    searchReference: async (query) => ({
      query,
      source: "itunes",
      tracks: [{
        trackId: 1,
        title: "Can You Hear The Music",
        artist: "Ludwig Göransson",
        album: "Oppenheimer",
        year: "2023",
        artworkUrl: "",
        previewUrl: "https://example.test/p.m4a",
        trackViewUrl: "https://music.apple.com/x",
        genre: "Soundtrack",
        copyright: copyrightNotice("2023", "Ludwig Göransson"),
      }],
    }),
    renderNeural: async () => ({ engine: "neural", provider: "none", audioBase64: null, mimeType: null, detail: "ElevenLabs music is not configured. Add a music API key and retry." }),
    now: () => new Date("2026-12-21T12:00:00Z"),
  });
  const reference = await app.inject({ method: "GET", url: "/companion/music/reference?q=Oppenheimer%20music" });
  assert.equal(reference.statusCode, 200);
  assert.equal(reference.json().tracks[0].copyright.includes("© / ℗"), true);
  const coproduce = await app.inject({
    method: "POST",
    url: "/companion/music/coproduce",
    payload: { message: "make twinkle twinkle little star", lang: "en" },
  });
  assert.equal(coproduce.statusCode, 200);
  assert.match(coproduce.json().arrangement.title, /Twinkle/i);
  assert.equal(coproduce.json().engine, "neural");
  const deleted = await app.inject({ method: "DELETE", url: "/companion/music/songs/song-1" });
  assert.equal(deleted.statusCode, 200);
  assert.equal(deleted.json().songs.length, 0);
  await app.close();
});
