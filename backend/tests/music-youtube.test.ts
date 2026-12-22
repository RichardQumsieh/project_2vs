import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { mapYoutubeTrack, searchStudioMusic, searchYoutubeMusic, youtubeSearchUrl } from "../src/music-youtube.js";

test.before(() => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
});

test("YouTube search URL uses official music filters", () => {
  const url = youtubeSearchUrl("Oppenheimer", "yt-key");
  assert.match(url, /googleapis\.com\/youtube\/v3\/search/);
  assert.match(url, /type=video/);
  assert.match(url, /videoCategoryId=10/);
  assert.match(url, /videoEmbeddable=true/);
  assert.match(url, /videoSyndicated=true/);
  assert.match(url, /q=Oppenheimer/);
  assert.match(url, /maxResults=12/);
});

test("YouTube search URL pages with nextPageToken", () => {
  const url = youtubeSearchUrl("Oppenheimer", "yt-key", "PAGE2");
  assert.match(url, /pageToken=PAGE2/);
});

test("YouTube search maps embeddable music videos", async () => {
  const fetchImpl = (async (url: string) => {
    if (String(url).includes("youtube/v3/videos")) {
      return {
        ok: true,
        json: async () => ({ items: [{ id: "abc123XYZ", contentDetails: { duration: "PT3M12S" } }] }),
      };
    }
    assert.match(String(url), /youtube\/v3\/search/);
    return {
      ok: true,
      json: async () => ({
        nextPageToken: "NEXT",
        items: [{
          id: { videoId: "abc123XYZ" },
          snippet: {
            title: "Oppenheimer Soundtrack",
            channelTitle: "MovieScore",
            publishedAt: "2023-07-21T00:00:00Z",
            thumbnails: { high: { url: "https://i.ytimg.com/vi/abc123XYZ/hqdefault.jpg" } },
          },
        }],
      }),
    };
  }) as unknown as typeof fetch;
  const result = await searchYoutubeMusic("Oppenheimer", "yt-key", fetchImpl);
  assert.equal(result.source, "youtube");
  assert.equal(result.tracks[0]?.videoId, "abc123XYZ");
  assert.equal(result.tracks[0]?.durationMs, 192000);
  assert.equal(result.nextPageToken, "NEXT");
  assert.equal(mapYoutubeTrack({ id: {}, snippet: { title: "Nope" } }), null);
});

test("missing YouTube key falls back to iTunes previews", async () => {
  const fetchImpl = (async (url: string) => {
    assert.match(String(url), /itunes\.apple\.com/);
    return {
      ok: true,
      json: async () => ({
        results: [{
          trackId: 9,
          trackName: "Can You Hear The Music",
          artistName: "Ludwig Goransson",
          collectionName: "Oppenheimer",
          releaseDate: "2023-07-21T00:00:00Z",
          artworkUrl100: "https://example.com/100x100bb.jpg",
          previewUrl: "https://example.com/preview.m4a",
          trackViewUrl: "https://example.com/track",
          primaryGenreName: "Soundtrack",
        }],
      }),
    };
  }) as unknown as typeof fetch;
  const result = await searchStudioMusic("Oppenheimer", { youtubeApiKey: "", fetchImpl });
  assert.equal(result.source, "itunes");
  assert.equal(result.youtubeAvailable, false);
  assert.match(result.fallbackNote ?? "", /YOUTUBE_API_KEY/);
  assert.equal(result.tracks[0] && "previewUrl" in result.tracks[0] ? result.tracks[0].previewUrl : "", "https://example.com/preview.m4a");
});

test("GET /companion/music/search uses the injected searcher", async () => {
  const { presenceRoutes } = await import("../src/routes/presence.js");
  const app = Fastify();
  await app.register(presenceRoutes, {
    authenticate: async () => ({ sub: "user-search" }),
    searchMusic: async (query) => ({
      query,
      source: "youtube",
      youtubeAvailable: true,
      fallbackNote: null,
      tracks: [{ videoId: "vid1", title: "Theme", artist: "Score", artworkUrl: "", publishedAt: "", channelTitle: "Score" }],
    }),
  });
  const response = await app.inject({ method: "GET", url: "/companion/music/search?q=Oppenheimer" });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().source, "youtube");
  assert.equal(response.json().tracks[0].videoId, "vid1");
  await app.close();
});
