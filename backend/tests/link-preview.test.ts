import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import Fastify from "fastify";
import { clearLinkPreviewCacheForTests, decodeEntities, fetchLinkPreview, parsePreviewHtml, previewImagePath, youtubeIdOf } from "../src/link-preview.ts";
import { safeRemoteUrl } from "../src/pulse-image-net.ts";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
const { linkPreviewRoutes } = await import("../src/routes/link-preview.ts");
after(async () => {
  const { prisma } = await import("../src/db.ts");
  await prisma.$disconnect().catch(() => undefined);
});

const PAGE = '<html><head><title>Fallback</title><meta property="og:title" content="Tom &amp; Jerry"><meta property="og:description" content="A  classic"><meta property="og:site_name" content="Cartoons"><meta property="og:image" content="/img/cover.jpg"></head><body>x</body></html>';
const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
const privateLookup = async () => [{ address: "10.0.0.5", family: 4 }];
function html(body: string, status = 200, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", ...headers } });
}

beforeEach(() => clearLinkPreviewCacheForTests());

describe("link previews: parsing", () => {
  it("reads Open Graph tags and resolves the image", () => {
    const p = parsePreviewHtml(PAGE, "https://example.com/post");
    assert.equal(p.title, "Tom & Jerry");
    assert.equal(p.description, "A classic");
    assert.equal(p.siteName, "Cartoons");
    assert.equal(p.imageUrl, "https://example.com/img/cover.jpg");
  });
  it("falls back to <title> and the host name", () => {
    const p = parsePreviewHtml("<title>Just a page</title>", "https://www.site.org/");
    assert.equal(p.title, "Just a page");
    assert.equal(p.siteName, "site.org");
  });
  it("decodes entities and finds YouTube ids", () => {
    assert.equal(decodeEntities("a &#39;b&#x27; &quot;c&quot;"), "a 'b' \"c\"");
    assert.equal(youtubeIdOf("https://m.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert.equal(youtubeIdOf("https://youtu.be/dQw4w9WgXcQ?t=1"), "dQw4w9WgXcQ");
    assert.equal(youtubeIdOf("https://evil.com/watch?v=dQw4w9WgXcQ"), null);
  });
});

describe("link previews: SSRF guard", () => {
  it("allows http and https on default ports only, never private hosts", () => {
    assert.ok(safeRemoteUrl("http://example.com/a", { allowHttp: true }));
    assert.equal(safeRemoteUrl("http://example.com/a"), null);
    assert.equal(safeRemoteUrl("http://example.com:8080/", { allowHttp: true }), null);
    assert.equal(safeRemoteUrl("http://127.0.0.1/", { allowHttp: true }), null);
    assert.equal(safeRemoteUrl("http://169.254.169.254/latest", { allowHttp: true }), null);
    assert.equal(safeRemoteUrl("http://intranet/", { allowHttp: true }), null);
    assert.equal(safeRemoteUrl("ftp://example.com/", { allowHttp: true }), null);
  });
  it("fetches a public page and caches it", async () => {
    let calls = 0;
    const fetchImpl = async () => { calls += 1; return html(PAGE); };
    const first = await fetchLinkPreview("http://example.com/post", { fetchImpl, lookupImpl: publicLookup });
    assert.equal(first?.title, "Tom & Jerry");
    await fetchLinkPreview("http://example.com/post", { fetchImpl, lookupImpl: publicLookup });
    assert.equal(calls, 1);
  });
  it("refuses hosts that resolve to private addresses and redirects into them", async () => {
    let calls = 0;
    assert.equal(await fetchLinkPreview("https://sneaky.example/", { fetchImpl: async () => { calls += 1; return html(PAGE); }, lookupImpl: privateLookup }), null);
    assert.equal(calls, 0);
    const redirect = async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } });
    assert.equal(await fetchLinkPreview("https://example.com/r", { fetchImpl: redirect, lookupImpl: publicLookup }), null);
  });
  it("ignores non-HTML responses", async () => {
    const fetchImpl = async () => new Response("{}", { headers: { "content-type": "application/json" } });
    assert.equal(await fetchLinkPreview("https://example.com/api", { fetchImpl, lookupImpl: publicLookup }), null);
  });
  it("uses oEmbed and the thumbnail for YouTube", async () => {
    const fetchImpl = async (url: string) => {
      assert.match(url, /^https:\/\/www\.youtube\.com\/oembed/);
      return new Response(JSON.stringify({ title: "A video", author_name: "A channel" }), { headers: { "content-type": "application/json" } });
    };
    const p = await fetchLinkPreview("https://youtu.be/dQw4w9WgXcQ", { fetchImpl, lookupImpl: publicLookup });
    assert.equal(p?.title, "A video");
    assert.equal(p?.youtubeId, "dQw4w9WgXcQ");
    assert.equal(p?.imageUrl, "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  });
});

describe("link previews: routes", () => {
  it("needs a session, validates the URL and signs the image path", async () => {
    const app = Fastify();
    let signedIn = false;
    await app.register(linkPreviewRoutes, {
      secret: "s".repeat(32),
      net: { fetchImpl: async () => html(PAGE), lookupImpl: publicLookup },
      authenticate: async (_request, reply) => { if (signedIn) return { sub: "u1" }; await reply.code(401).send({ error: "Sign in" }); return null; },
    });
    assert.equal((await app.inject({ method: "GET", url: "/link-preview?url=https://example.com/x" })).statusCode, 401);
    signedIn = true;
    assert.equal((await app.inject({ method: "GET", url: "/link-preview?url=" + encodeURIComponent("http://10.0.0.1/") })).statusCode, 400);
    const ok = await app.inject({ method: "GET", url: "/link-preview?url=" + encodeURIComponent("https://example.com/x") });
    assert.equal(ok.statusCode, 200);
    const body = ok.json() as { preview: { title: string; imagePath: string } };
    assert.equal(body.preview.title, "Tom & Jerry");
    assert.equal(body.preview.imagePath, previewImagePath("https://example.com/img/cover.jpg", "s".repeat(32)));
    assert.equal((await app.inject({ method: "GET", url: "/link-preview/image?u=aHR0cHM6Ly9leGFtcGxlLmNvbS94&s=bad" })).statusCode, 404);
    await app.close();
  });
});
