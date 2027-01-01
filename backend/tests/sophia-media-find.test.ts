import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCollageProxyPath,
  classifyMediaRequestIntent,
  CollageImageCache,
  extractYoutubeVideoId,
  fetchProxiedCollageImage,
  findMediaCollage,
  formatDurationMs,
  MediaFindError,
  normalizeMediaUrlKey,
  type MediaFetch,
} from "../src/sophia-media-find.js";
import { parseToolArguments, SERVER_TOOL_NAMES, sophiaTools } from "../src/sophia-tools.js";
import type { LookupLike } from "../src/pulse-image-net.js";

const publicLookup: LookupLike = async () => [{ address: "93.184.216.34", family: 4 }];
const privateLookup: LookupLike = async () => [{ address: "127.0.0.1", family: 4 }];

test("intent routing separates photo/video lookup from AI image generation (EN & AR)", () => {
  assert.equal(classifyMediaRequestIntent("photos of Robert Pattinson as James Bond"), "find_media");
  assert.equal(classifyMediaRequestIntent("show me pictures of Petra Jordan"), "find_media");
  assert.equal(classifyMediaRequestIntent("find videos of Northern Lights"), "find_media");
  assert.equal(classifyMediaRequestIntent("get me pics of Porsche 911 GT3"), "find_media");
  assert.equal(classifyMediaRequestIntent("أرني صور روبرت باتينسون"), "find_media");
  assert.equal(classifyMediaRequestIntent("صور البتراء في الأردن"), "find_media");
  assert.equal(classifyMediaRequestIntent("فيديوهات عن الفضاء"), "find_media");

  assert.equal(classifyMediaRequestIntent("make an image of a rainy cyberpunk alley"), "generate_image");
  assert.equal(classifyMediaRequestIntent("create a picture of a golden retriever astronaut"), "generate_image");
  assert.equal(classifyMediaRequestIntent("draw a portrait of a knight"), "generate_image");
  assert.equal(classifyMediaRequestIntent("generate an artwork of Amman at sunset"), "generate_image");
  assert.equal(classifyMediaRequestIntent("ارسم صورة لمدينة مستقبلية"), "generate_image");
  assert.equal(classifyMediaRequestIntent("اصنع لي صورة قمر فوق الصحراء"), "generate_image");

  assert.equal(classifyMediaRequestIntent("What is the weather in Amman today?"), "other");
  assert.equal(classifyMediaRequestIntent("Explain quantum tunneling"), "other");
});

test("find_media is registered as a server tool with strict schema and toggles", () => {
  assert.ok(SERVER_TOOL_NAMES.includes("find_media"));
  assert.ok(sophiaTools().some((t) => t.function.name === "find_media"));
  assert.equal(sophiaTools({ search: false }).some((t) => t.function.name === "find_media"), false);
  assert.equal(sophiaTools({ search: true, mediaSearch: false }).some((t) => t.function.name === "find_media"), false);
  assert.equal(sophiaTools({ search: false, mediaSearch: true }).some((t) => t.function.name === "find_media"), true);

  assert.equal(parseToolArguments("find_media", JSON.stringify({ query: "Robert Pattinson James Bond" })).ok, true);
  assert.equal(parseToolArguments("find_media", JSON.stringify({ query: "Petra", max_images: 8, max_videos: 2 })).ok, true);
  assert.equal(parseToolArguments("find_media", JSON.stringify({ query: "a" })).ok, false);
  assert.equal(parseToolArguments("find_media", JSON.stringify({ query: "Petra", max_images: 20 })).ok, false);
});

test("URL helpers normalize, parse YouTube IDs, and format durations", () => {
  assert.equal(
    normalizeMediaUrlKey("https://www.Example.com/img/photo.jpg?w=800&utm_source=x"),
    normalizeMediaUrlKey("https://example.com/img/photo.jpg/"),
  );
  assert.equal(extractYoutubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYoutubeVideoId("https://youtu.be/dQw4w9WgXcQ?t=12"), "dQw4w9WgXcQ");
  assert.equal(extractYoutubeVideoId("https://www.youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYoutubeVideoId("https://vimeo.com/12345"), null);
  assert.equal(formatDurationMs(165_000), "2:45");
  assert.equal(formatDurationMs(3_725_000), "1:02:05");
  assert.equal(formatDurationMs(0), null);
});

test("findMediaCollage queries Brave Images + YouTube with safesearch strict, dedupes, HEAD-validates, and returns proxy URLs", async () => {
  const seenUrls: string[] = [];
  const braveImageResults = [
    // Valid 1..7
    ...Array.from({ length: 7 }, (_, i) => ({
      title: `Photo ${i + 1} &amp; More`,
      url: `https://cinema.example.org/article-${i + 1}`,
      source: "cinema.example.org",
      thumbnail: { src: `https://thumbs.example.org/t${i + 1}.jpg` },
      properties: { url: `https://cdn.example.org/full${i + 1}.jpg`, width: 1200, height: 800 },
    })),
    // Duplicate of Photo 1 with different query params
    {
      title: "Duplicate Photo 1",
      url: "https://cinema.example.org/dup",
      source: "cinema.example.org",
      thumbnail: { src: "https://thumbs.example.org/t1.jpg?w=400" },
      properties: { url: "https://cdn.example.org/full1.jpg?w=1200", width: 1200, height: 800 },
    },
    // Broken 404 image
    {
      title: "Broken Photo",
      url: "https://cinema.example.org/broken",
      source: "cinema.example.org",
      thumbnail: { src: "https://thumbs.example.org/missing.jpg" },
      properties: { url: "https://cdn.example.org/missing.jpg" },
    },
    // Non-image HTML response
    {
      title: "HTML trap",
      url: "https://cinema.example.org/html",
      source: "cinema.example.org",
      thumbnail: { src: "https://thumbs.example.org/page.html" },
      properties: { url: "https://cdn.example.org/page.html" },
    },
    // SSRF internal IP (must be dropped before network)
    {
      title: "Internal SSRF",
      url: "https://127.0.0.1/secret",
      source: "127.0.0.1",
      thumbnail: { src: "https://127.0.0.1/img.jpg" },
      properties: { url: "https://127.0.0.1/img.jpg" },
    },
    // Full image 404 but thumbnail OK -> falls back to validated thumbnail
    {
      title: "Thumb fallback ok",
      url: "https://cinema.example.org/fallback",
      source: "cinema.example.org",
      thumbnail: { src: "https://thumbs.example.org/good-thumb.jpg" },
      properties: { url: "https://cdn.example.org/broken-full.jpg" },
    },
  ];

  const mockFetch: MediaFetch = async (url, init) => {
    seenUrls.push(url);
    if (url.startsWith("https://api.search.brave.com/res/v1/images/search")) {
      assert.ok(url.includes("safesearch=strict"), "Brave Images must enforce safesearch=strict");
      return new Response(JSON.stringify({ results: braveImageResults }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.startsWith("https://www.googleapis.com/youtube/v3/search")) {
      assert.ok(url.includes("safeSearch=strict"), "YouTube must enforce safeSearch=strict");
      return new Response(
        JSON.stringify({
          items: [
            {
              id: { videoId: "abc123DEF45" },
              snippet: {
                title: "Robert Pattinson &amp; 007 Trailer",
                channelTitle: "Film Trailers",
                thumbnails: { high: { url: "https://i.ytimg.com/vi/abc123DEF45/hqdefault.jpg" } },
              },
            },
            {
              id: { videoId: "xyz987UVW12" },
              snippet: {
                title: "Blocked Non-Embeddable Video",
                channelTitle: "Locked Channel",
                thumbnails: { high: { url: "https://i.ytimg.com/vi/xyz987UVW12/hqdefault.jpg" } },
              },
            },
            {
              id: { videoId: "mno456PQR78" },
              snippet: {
                title: "Casting Analysis",
                channelTitle: "Movie Hub",
                thumbnails: { high: { url: "https://i.ytimg.com/vi/mno456PQR78/hqdefault.jpg" } },
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.startsWith("https://www.googleapis.com/youtube/v3/videos")) {
      return new Response(
        JSON.stringify({
          items: [
            { id: "abc123DEF45", contentDetails: { duration: "PT2M45S" }, status: { embeddable: true, privacyStatus: "public" } },
            { id: "xyz987UVW12", contentDetails: { duration: "PT5M00S" }, status: { embeddable: false, privacyStatus: "public" } },
            { id: "mno456PQR78", contentDetails: { duration: "PT8M10S" }, status: { embeddable: true, privacyStatus: "public" } },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (init?.method === "HEAD") {
      if (url.includes("missing.jpg") || url.includes("broken-full.jpg")) {
        return new Response(null, { status: 404 });
      }
      if (url.includes("page.html")) {
        return new Response(null, { status: 200, headers: { "content-type": "text/html" } });
      }
      return new Response(null, { status: 200, headers: { "content-type": "image/jpeg" } });
    }
    return new Response(null, { status: 404 });
  };

  const collage = await findMediaCollage(
    { query: "Robert Pattinson James Bond" },
    { braveKey: "brave-test", youtubeKey: "yt-test", fetchImpl: mockFetch, lookupImpl: publicLookup },
  );

  assert.equal(collage.images.length, 8); // 7 valid + 1 thumb fallback; duplicate, 404, html, SSRF dropped
  assert.equal(collage.images[0]!.title, "Photo 1 & More");
  assert.equal(collage.images[0]!.proxyThumbnailUrl, buildCollageProxyPath("https://thumbs.example.org/t1.jpg"));
  assert.equal(collage.images[7]!.imageUrl, "https://thumbs.example.org/good-thumb.jpg");
  assert.equal(seenUrls.some((u) => u.includes("127.0.0.1")), false);

  assert.equal(collage.videos.length, 2); // non-embeddable video dropped
  assert.equal(collage.videos[0]!.videoId, "abc123DEF45");
  assert.equal(collage.videos[0]!.title, "Robert Pattinson & 007 Trailer");
  assert.equal(collage.videos[0]!.durationLabel, "2:45");
  assert.equal(collage.videos[0]!.provider, "youtube");
  assert.deepEqual(collage.providers, ["brave_images", "youtube"]);
});

test("findMediaCollage falls back to Brave Video when YouTube key is absent", async () => {
  const mockFetch: MediaFetch = async (url, init) => {
    if (url.startsWith("https://api.search.brave.com/res/v1/images/search")) {
      return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.startsWith("https://api.search.brave.com/res/v1/videos/search")) {
      assert.ok(url.includes("safesearch=strict"));
      return new Response(
        JSON.stringify({
          results: [
            {
              title: "Petra Walking Tour",
              url: "https://www.youtube.com/watch?v=petra123456",
              thumbnail: { src: "https://i.ytimg.com/vi/petra123456/hqdefault.jpg" },
              video: { duration: "12:30", creator: "Jordan Travel" },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (init?.method === "HEAD") return new Response(null, { status: 200, headers: { "content-type": "image/jpeg" } });
    return new Response(null, { status: 404 });
  };

  const collage = await findMediaCollage(
    { query: "Petra Jordan" },
    { braveKey: "brave-test", youtubeKey: null, fetchImpl: mockFetch, lookupImpl: publicLookup },
  );
  assert.equal(collage.images.length, 0);
  assert.equal(collage.videos.length, 1);
  assert.equal(collage.videos[0]!.videoId, "petra123456");
  assert.equal(collage.videos[0]!.durationLabel, "12:30");
  assert.equal(collage.videos[0]!.channel, "Jordan Travel");
});

test("findMediaCollage throws honest error when unconfigured", async () => {
  await assert.rejects(
    () => findMediaCollage({ query: "Petra" }, { braveKey: null, youtubeKey: null }),
    (err: unknown) => err instanceof MediaFindError && err.code === "media_search_unconfigured",
  );
});

test("fetchProxiedCollageImage enforces SSRF guard, MIME check, and caches bytes", async () => {
  const cache = new CollageImageCache();

  // Blocked SSRF targets
  for (const bad of [
    "http://cdn.example.org/a.jpg",
    "https://127.0.0.1/a.jpg",
    "https://169.254.169.254/latest/meta-data",
    "https://localhost/a.jpg",
    "file:///etc/passwd",
  ]) {
    const res = await fetchProxiedCollageImage(bad, { cache, lookupImpl: publicLookup });
    assert.equal(res.ok, false, `should block ${bad}`);
  }

  // DNS resolving to private IP must be blocked
  const privateDns = await fetchProxiedCollageImage("https://evil.example.org/a.jpg", {
    cache,
    lookupImpl: privateLookup,
    fetchImpl: async () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } }),
  });
  assert.equal(privateDns.ok, false);

  // Non-image content-type rejected with 415
  const htmlRes = await fetchProxiedCollageImage("https://cdn.example.org/not-an-image", {
    cache,
    lookupImpl: publicLookup,
    fetchImpl: async () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }),
  });
  assert.equal(htmlRes.ok, false);
  if (!htmlRes.ok) assert.equal(htmlRes.status, 415);

  // Valid image fetched once and served from cache on second call
  let fetchCalls = 0;
  const imgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  const countingFetch: MediaFetch = async () => {
    fetchCalls += 1;
    return new Response(imgBytes, { status: 200, headers: { "content-type": "image/jpeg" } });
  };
  const first = await fetchProxiedCollageImage("https://cdn.example.org/ok.jpg", {
    cache,
    lookupImpl: publicLookup,
    fetchImpl: countingFetch,
  });
  assert.equal(first.ok, true);
  if (first.ok) {
    assert.equal(first.cached, false);
    assert.equal(first.contentType, "image/jpeg");
    assert.deepEqual(first.bytes, imgBytes);
  }
  const second = await fetchProxiedCollageImage("https://cdn.example.org/ok.jpg", {
    cache,
    lookupImpl: publicLookup,
    fetchImpl: countingFetch,
  });
  assert.equal(second.ok, true);
  if (second.ok) assert.equal(second.cached, true);
  assert.equal(fetchCalls, 1);
});
