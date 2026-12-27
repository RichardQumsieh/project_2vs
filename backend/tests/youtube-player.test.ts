import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {
  sanitizeYoutubeStartSeconds,
  sanitizeYoutubeVideoId,
  youtubePlayerHeaders,
  youtubePlayerHtml,
  youtubePlayerOrigin,
} from "../src/youtube-player.js";

test("YouTube player page uses a real HTTPS origin, preconnects, and the IFrame API vars", () => {
  assert.equal(sanitizeYoutubeVideoId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(sanitizeYoutubeVideoId("nope"), null);
  assert.equal(sanitizeYoutubeStartSeconds("2451"), 2451);
  assert.equal(sanitizeYoutubeStartSeconds(2451.9), 2451);
  assert.equal(sanitizeYoutubeStartSeconds(-5), 0);
  assert.equal(sanitizeYoutubeStartSeconds("bad"), 0);
  assert.equal(sanitizeYoutubeStartSeconds(999999), 86400);

  const origin = youtubePlayerOrigin("https://api.sophia-build.com", "localhost", "https");
  assert.equal(origin, "https://api.sophia-build.com");
  const html = youtubePlayerHtml("dQw4w9WgXcQ", origin, 2451);
  assert.match(html, /iframe_api/);
  assert.match(html, /rel="preconnect" href="https:\/\/www\.youtube\.com"/);
  assert.match(html, /playsinline: 1/);
  assert.match(html, /enablejsapi: 1/);
  assert.match(html, /rel: 0/);
  assert.match(html, /origin: origin/);
  assert.match(html, /widget_referrer: origin/);
  assert.match(html, /var startSec = 2451;/);
  assert.match(html, /loadVideoById/);
  assert.match(html, /cueVideoById/);
  assert.match(html, /dQw4w9WgXcQ/);
  const headers = youtubePlayerHeaders();
  assert.equal(headers["Referrer-Policy"], "strict-origin-when-cross-origin");
  assert.match(headers["Content-Security-Policy"] ?? "", /youtube\.com/);
});

test("GET /yt-player serves the hosted player with optional start offset and rejects bad ids", async () => {
  const app = Fastify();
  app.get("/yt-player", async (request, reply) => {
    const query = request.query as { v?: unknown; start?: unknown };
    const videoId = sanitizeYoutubeVideoId(query.v);
    if (!videoId) return reply.code(400).send({ error: "Pass a YouTube video id as v." });
    const startSeconds = sanitizeYoutubeStartSeconds(query.start);
    const origin = youtubePlayerOrigin("https://api.sophia-build.com", request.hostname, request.protocol);
    for (const [name, value] of Object.entries(youtubePlayerHeaders())) reply.header(name, value);
    return reply.send(youtubePlayerHtml(videoId, origin, startSeconds));
  });
  const ok = await app.inject({ method: "GET", url: "/yt-player?v=dQw4w9WgXcQ&start=2451" });
  assert.equal(ok.statusCode, 200);
  assert.match(String(ok.headers["content-type"]), /text\/html/);
  assert.equal(ok.headers["referrer-policy"], "strict-origin-when-cross-origin");
  assert.match(ok.body, /widget_referrer/);
  assert.match(ok.body, /https:\/\/api\.sophia-build\.com/);
  assert.match(ok.body, /var startSec = 2451;/);
  const bad = await app.inject({ method: "GET", url: "/yt-player?v=bad" });
  assert.equal(bad.statusCode, 400);
  await app.close();
});
