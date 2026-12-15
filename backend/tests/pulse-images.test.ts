import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { PULSE_SOURCES, parseFeed } from "../src/pulse-sources.js";
import { imageFromFeedBlock, imageFromHtml, looksGeneric, safeImageUrl } from "../src/pulse-images.js";
import { hostIsPublic, isPublicIp, safeRemoteUrl } from "../src/pulse-image-net.js";
import { decodeProxiedUrl, enrichStoryImages, loadProxiedImage, proxiedImagePath, signImageUrl, sniffImageType, clearImageCacheForTests } from "../src/pulse-image-fetch.js";
import { composeEdition, localizeEdition } from "../src/pulse-editor.js";
import { ensureEdition, todayFor, resetPulseForTests, type PulseRepository, type StoredEdition } from "../src/pulse-service.js";

type RoutesMod = typeof import("../src/routes/pulse.js");
let pulseRoutes: RoutesMod["pulseRoutes"];
const SECRET = "test-jwt-secret-test-jwt-secret-32";

before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= SECRET;
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({ pulseRoutes } = await import("../src/routes/pulse.js"));
});

const BASE = "https://example.org/story";

describe("pulse photo extraction from feeds", () => {
  it("prefers media:content, then media:thumbnail, then enclosure, then content images", () => {
    const all = '<item><media:content medium="image" url="https://cdn.example.org/media.jpg" width="980"/>'
      + '<media:thumbnail url="https://cdn.example.org/thumb.jpg"/><enclosure url="https://cdn.example.org/enc.jpg" type="image/jpeg"/>'
      + '<description><![CDATA[<img src="https://cdn.example.org/body.jpg" width="600">]]></description></item>';
    assert.equal(imageFromFeedBlock(all, BASE)?.url, "https://cdn.example.org/media.jpg");
    assert.equal(imageFromFeedBlock(all, BASE)?.via, "media");
    const noMedia = all.replace(/<media:content[^>]*\/>/, "");
    assert.equal(imageFromFeedBlock(noMedia, BASE)?.via, "thumbnail");
    const noThumb = noMedia.replace(/<media:thumbnail[^>]*\/>/, "");
    assert.equal(imageFromFeedBlock(noThumb, BASE)?.via, "enclosure");
    const onlyBody = noThumb.replace(/<enclosure[^>]*\/>/, "");
    assert.equal(imageFromFeedBlock(onlyBody, BASE)?.url, "https://cdn.example.org/body.jpg");
  });

  it("skips video media:content and audio enclosures", () => {
    const block = '<item><media:content medium="video" type="video/mp4" url="https://cdn.example.org/clip.mp4"/>'
      + '<enclosure url="https://cdn.example.org/episode.mp3" type="audio/mpeg"/>'
      + '<description>&lt;p&gt;Hi&lt;/p&gt;&lt;img alt="A rover on Mars" src="https://cdn.example.org/rover.webp?w=800&amp;h=450"&gt;</description></item>';
    const image = imageFromFeedBlock(block, BASE);
    assert.equal(image?.url, "https://cdn.example.org/rover.webp?w=800&h=450");
    assert.equal(image?.alt, "A rover on Mars");
  });

  it("reads Atom link rel=enclosure and escaped Atom content with a photo credit", () => {
    const atom = '<entry><link rel="alternate" href="https://theconversation.com/a"/><link rel="enclosure" type="image/jpeg" href="https://images.example.org/atom-enc.jpg"/></entry>';
    assert.equal(imageFromFeedBlock(atom, BASE)?.via, "enclosure");
    const conv = '<entry><content type="html">&lt;figure&gt;&lt;img src="https://images.theconversation.com/files/1/original/file.jpg?ixlib=rb-4.1.1&amp;amp;w=1050" /&gt;&lt;figcaption&gt;&lt;span class="caption"&gt;&lt;/span&gt; &lt;span class="attribution"&gt;&lt;a class="source" href="https://getty.example"&gt;Fiona Goodall/Getty Images&lt;/a&gt;&lt;/span&gt;&lt;/figcaption&gt;&lt;/figure&gt;&lt;p&gt;Text&lt;/p&gt;</content></entry>';
    const image = imageFromFeedBlock(conv, BASE);
    assert.equal(image?.url, "https://images.theconversation.com/files/1/original/file.jpg?ixlib=rb-4.1.1&w=1050");
    assert.equal(image?.credit, "Fiona Goodall/Getty Images");
  });

  it("rejects data URIs, SVG, tracking pixels, tiny thumbnails and logos; upgrades http", () => {
    assert.equal(safeImageUrl("data:image/png;base64,AAAA"), null);
    assert.equal(safeImageUrl("javascript:alert(1)"), null);
    assert.equal(safeImageUrl("https://user:pw@cdn.example.org/a.jpg"), null);
    assert.equal(safeImageUrl("https://cdn.example.org/a.svg"), null);
    assert.equal(safeImageUrl("http://cdn.example.org/a.jpg"), "https://cdn.example.org/a.jpg");
    assert.equal(safeImageUrl("/img/a.jpg", "https://news.example.org/story/1"), "https://news.example.org/img/a.jpg");
    assert.equal(looksGeneric("https://arxiv.org/static/browse/0.3.4/images/arxiv-logo-fb.png"), true);
    assert.equal(imageFromFeedBlock('<item><description><![CDATA[<img src="https://t.example.org/p.gif" width="1" height="1"><img src="https://cdn.example.org/real-photo.jpg" width="640">]]></description></item>', BASE)?.url, "https://cdn.example.org/real-photo.jpg");
    assert.equal(imageFromFeedBlock('<item><media:thumbnail url="https://cdn.example.org/small.jpg" width="60" height="60"/></item>', BASE), null);
    assert.equal(imageFromFeedBlock("<item><title>No image here</title></item>", BASE), null);
  });

  it("attaches feed images to parsed candidates", () => {
    const ieee = PULSE_SOURCES.find((s) => s.id === "ieee")!;
    const xml = '<rss><channel><item><title>Wind turbine model</title><link>https://spectrum.ieee.org/wind</link><description>Students build.</description>'
      + '<media:content medium="image" type="image/jpeg" url="https://spectrum.ieee.org/media-library/wind.jpg?id=1&amp;width=980"/></item></channel></rss>';
    const [candidate] = parseFeed(xml, ieee);
    assert.equal(candidate?.image?.url, "https://spectrum.ieee.org/media-library/wind.jpg?id=1&width=980");
  });
});

describe("pulse photo extraction from article pages", () => {
  it("reads og:image, resolves relative URLs and falls back to twitter:image", () => {
    const sd = '<html><head><meta property="og:image" id="og_image" content="https://www.sciencedaily.com/images/1920/chemistry.webp" /><meta property="og:image:width" content="1920" /><meta property="og:image:height" content="1080" /></head></html>';
    assert.equal(imageFromHtml(sd, BASE)?.url, "https://www.sciencedaily.com/images/1920/chemistry.webp");
    const rel = '<head><meta content="/static/share/cover.jpg" property="og:image"></head>';
    assert.equal(imageFromHtml(rel, "https://news.example.org/a/b")?.url, "https://news.example.org/static/share/cover.jpg");
    const tw = "<head><meta name='twitter:image' content='https://cdn.example.org/tw.png'></head>";
    assert.equal(imageFromHtml(tw, BASE)?.url, "https://cdn.example.org/tw.png");
  });

  it("ignores site logos, tiny og images, and images outside the head", () => {
    assert.equal(imageFromHtml('<head><meta property="og:image" content="/static/browse/0.3.4/images/arxiv-logo-fb.png" /></head>', "https://arxiv.org/abs/1"), null);
    assert.equal(imageFromHtml('<head><meta property="og:image" content="https://cdn.example.org/a.jpg"><meta property="og:image:width" content="16"></head>', BASE), null);
    assert.equal(imageFromHtml('<head><title>x</title></head><body><meta property="og:image" content="https://cdn.example.org/a.jpg"></body>', BASE), null);
  });
});

describe("pulse photo network guard", () => {
  it("classifies private and public addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1"]) {
      assert.equal(isPublicIp(ip), false, ip);
    }
    for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700::1111", "::ffff:8.8.8.8"]) assert.equal(isPublicIp(ip), true, ip);
  });

  it("only allows https URLs on public hosts and default ports", () => {
    assert.equal(safeRemoteUrl("http://cdn.example.org/a.jpg"), null);
    assert.equal(safeRemoteUrl("https://127.0.0.1/a.jpg"), null);
    assert.equal(safeRemoteUrl("https://[::1]/a.jpg"), null);
    assert.equal(safeRemoteUrl("https://localhost/a.jpg"), null);
    assert.equal(safeRemoteUrl("https://db.internal/a.jpg"), null);
    assert.equal(safeRemoteUrl("https://cdn.example.org:8443/a.jpg"), null);
    assert.equal(safeRemoteUrl("https://u:p@cdn.example.org/a.jpg"), null);
    assert.equal(safeRemoteUrl("file:///etc/passwd"), null);
    assert.ok(safeRemoteUrl("https://cdn.example.org/a.jpg"));
  });

  it("refuses hosts that resolve to private addresses", async () => {
    assert.equal(await hostIsPublic("sneaky.example.org", async () => [{ address: "10.0.0.5", family: 4 }]), false);
    assert.equal(await hostIsPublic("mixed.example.org", async () => [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }]), false);
    assert.equal(await hostIsPublic("ok.example.org", async () => [{ address: "8.8.8.8", family: 4 }]), true);
  });
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 1)]);

function imageResponse(body: Buffer, type = "image/jpeg", status = 200, headers: Record<string, string> = {}) {
  return new Response(status === 302 ? null : body, { status, headers: { "content-type": type, ...headers } });
}

describe("pulse photo proxy", () => {
  it("signs links and rejects tampering", () => {
    const path = proxiedImagePath("https://cdn.example.org/a.jpg", SECRET)!;
    const params = new URL("https://api.example" + path).searchParams;
    assert.equal(decodeProxiedUrl(params.get("u")!), "https://cdn.example.org/a.jpg");
    assert.equal(params.get("s"), signImageUrl("https://cdn.example.org/a.jpg", SECRET));
    assert.equal(proxiedImagePath("http://cdn.example.org/a.jpg", SECRET), "/pulse/image?u=" + Buffer.from("https://cdn.example.org/a.jpg").toString("base64url") + "&s=" + signImageUrl("https://cdn.example.org/a.jpg", SECRET));
    assert.equal(proxiedImagePath(null, SECRET), null);
    assert.equal(decodeProxiedUrl("../../etc"), null);
  });

  it("serves signed images with caching headers and refuses unsigned, private or non-image targets", async () => {
    clearImageCacheForTests();
    const calls: string[] = [];
    const app = Fastify();
    await app.register(rateLimit, { global: false });
    await app.register(pulseRoutes, {
      repo: memoryRepo().repo,
      model: null,
      imageLookup: null,
      imageSecret: SECRET,
      imageNet: {
        lookupImpl: async (host) => [{ address: host === "private.example.org" ? "10.0.0.9" : "8.8.8.8", family: 4 }],
        fetchImpl: async (url) => {
          calls.push(url);
          if (url.includes("redirect")) return new Response(null, { status: 302, headers: { location: "https://private.example.org/x.jpg" } });
          if (url.includes("html")) return imageResponse(Buffer.from("<html>" + "x".repeat(1000)), "text/html");
          if (url.includes("svg")) return imageResponse(Buffer.from("<svg>" + "x".repeat(1000)), "image/svg+xml");
          if (url.includes("fake")) return imageResponse(Buffer.from("<html>" + "x".repeat(1000)), "image/jpeg");
          return imageResponse(JPEG);
        },
      },
      authenticate: async () => ({ sub: "u1" }),
    });
    const get = (url: string, sig = signImageUrl(url, SECRET)) =>
      app.inject({ method: "GET", url: "/pulse/image?u=" + Buffer.from(url).toString("base64url") + "&s=" + sig });

    const ok = await get("https://cdn.example.org/a.jpg");
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.headers["content-type"], "image/jpeg");
    assert.match(String(ok.headers["cache-control"]), /max-age=86400/);
    assert.equal(ok.headers["x-content-type-options"], "nosniff");
    await get("https://cdn.example.org/a.jpg");
    assert.equal(calls.filter((u) => u.endsWith("/a.jpg")).length, 1, "second hit comes from cache");

    assert.equal((await get("https://cdn.example.org/b.jpg", "forged-signature-forged-x")).statusCode, 404);
    assert.equal((await get("https://private.example.org/a.jpg")).statusCode, 404);
    assert.equal((await get("https://cdn.example.org/redirect")).statusCode, 404);
    assert.equal((await get("https://cdn.example.org/html")).statusCode, 404);
    assert.equal((await get("https://cdn.example.org/svg")).statusCode, 404);
    assert.equal((await get("https://cdn.example.org/fake")).statusCode, 404);
    assert.ok(!calls.some((u) => u.includes("private.example.org")), "never connects to a private host");
    assert.ok(!calls.some((u) => u.endsWith("/b.jpg")), "forged links are never fetched");
    await app.close();
  });

  it("sniffs real image types", () => {
    assert.equal(sniffImageType(JPEG), "image/jpeg");
    assert.equal(sniffImageType(Buffer.from("<svg xmlns=...></svg>")), null);
  });
});

function memoryRepo() {
  const editions = new Map<string, StoredEdition>();
  const repo: PulseRepository = {
    async findEdition(date) { const e = editions.get(date); return e ? structuredClone(e) : null; },
    async latestEditionBefore(date) { return [...editions.values()].filter((e) => e.date < date).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null; },
    async saveEdition(value) { editions.set(value.date, structuredClone(value)); },
    async recordRead() {},
    async readDays() { return []; },
    async listSaved() { return []; },
    async countSaved() { return 0; },
    async saveItem() {},
    async unsaveItem() {},
    async countSparksSince() { return 0; },
    async addSpark(_u, v) { return { id: "s1", createdAt: new Date().toISOString(), ...v }; },
    async listSparks() { return []; },
    async userInterests() { return []; },
  };
  return { repo, editions };
}

describe("pulse photos on editions", () => {
  it("keeps feed images on stories and looks up the rest", async () => {
    const candidates = Array.from({ length: 8 }, (_, i) => ({
      id: "c" + i, title: "Story " + i, link: "https://example.org/" + i, sourceId: "s" + i, sourceName: "S", domain: "example.org",
      hint: "ai" as const, publishedAt: null, excerpt: "Excerpt " + i,
      image: i % 2 === 0 ? { url: "https://cdn.example.org/" + i + ".jpg", alt: "Alt " + i, credit: null, via: "media" as const } : null,
    }));
    const { document } = await composeEdition({ candidates, date: "2026-12-15", now: new Date(), model: null, callsLeft: 0 });
    const looked: string[] = [];
    await enrichStoryImages(document.stories, { lookup: async (link) => { looked.push(link); return link.endsWith("1") ? { url: "https://cdn.example.org/og1.jpg", alt: null, credit: null, via: "og" } : null; } });
    assert.equal(looked.length, 4);
    const even = document.stories.find((s) => s.id === "c0")!;
    assert.equal(even.imageUrl, "https://cdn.example.org/0.jpg");
    assert.equal(document.stories.find((s) => s.id === "c1")!.imageUrl, "https://cdn.example.org/og1.jpg");
    assert.equal(document.stories.find((s) => s.id === "c3")!.imageUrl, null);
    const local = localizeEdition(document, "en", (url) => proxiedImagePath(url, SECRET));
    const story = local.stories.find((s) => s.id === "c0")!;
    assert.match(story.imageUrl ?? "", /^\/pulse\/image\?u=/);
    assert.equal(story.imageAlt, "Alt 0");
    assert.equal(local.stories.find((s) => s.id === "c3")!.imageUrl, null);
  });

  it("still renders old cached editions without images and backfills them later", async () => {
    resetPulseForTests();
    const memory = memoryRepo();
    const old: StoredEdition = {
      date: "2026-12-15", mode: "sources", aiCalls: 0, generatedAt: new Date("2026-12-15T01:00:00Z"),
      document: {
        version: 1, date: "2026-12-15", generatedAt: "2026-12-15T01:00:00Z", mode: "sources", leadId: "old1", editorNote: { en: null, ar: null }, sourceIds: ["nature"],
        stories: [{ id: "old1", title: "Old", link: "https://example.org/old", sourceId: "nature", sourceName: "Nature", domain: "nature.com", publishedAt: null, excerpt: "e", section: "science", en: null, ar: null }],
      },
    };
    await memory.repo.saveEdition(old);
    const deps = { repo: memory.repo, model: null, imageSecret: SECRET, imageLookup: async () => ({ url: "https://cdn.example.org/old.jpg", alt: "Old photo", credit: null }) };
    const first = await todayFor(deps, { userId: "u1", language: "en", now: new Date("2026-12-15T06:00:00Z") });
    assert.equal(first?.edition.stories[0]?.imageUrl, null);
    await new Promise((r) => setTimeout(r, 50));
    const second = await todayFor(deps, { userId: "u1", language: "en", now: new Date("2026-12-15T06:00:00Z") });
    assert.match(second?.edition.stories[0]?.imageUrl ?? "", /^\/pulse\/image\?u=/);
    assert.equal(second?.edition.stories[0]?.imageAlt, "Old photo");
    await ensureEdition(deps, new Date("2026-12-15T06:00:00Z"));
  });
});
