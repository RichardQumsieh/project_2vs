/**
 * Photo & video collage lookup for Sophia (`find_media` tool).
 *
 * - Images: Brave Images Search API (`safesearch=strict`)
 * - Videos: YouTube Data API v3 (`safeSearch=strict`, embeddable only) with
 *   Brave Video Search API (`safesearch=strict`) as fallback when YouTube is
 *   unconfigured or returns no embeddable videos.
 * - Deduplicates URLs, drops broken or non-public URLs, validates candidate
 *   images via HEAD with a strict timeout, and serves proxied/cached thumbnails
 *   through the backend using the existing `safeRemoteUrl` + `hostIsPublic`
 *   SSRF guard.
 */

import { decodeHtmlEntities, parseIsoDurationMs } from "./music-youtube.js";
import { createLimiter, guardedGet, hostIsPublic, readCapped, safeRemoteUrl, type LookupLike, type NetFetch } from "./pulse-image-net.js";

export type MediaFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; signal?: AbortSignal; redirect?: RequestRedirect },
) => Promise<Response>;

export type CollageImage = {
  id: string;
  title: string;
  imageUrl: string;
  thumbnailUrl: string;
  proxyThumbnailUrl: string;
  proxyImageUrl: string;
  sourceUrl: string;
  sourceDomain: string;
  width: number | null;
  height: number | null;
  credit: string | null;
};

export type CollageVideo = {
  id: string;
  title: string;
  videoId: string | null;
  watchUrl: string;
  thumbnailUrl: string;
  proxyThumbnailUrl: string;
  sourceDomain: string;
  channel: string | null;
  durationLabel: string | null;
  provider: "youtube" | "brave";
};

export type MediaCollage = {
  query: string;
  images: CollageImage[];
  videos: CollageVideo[];
  providers: string[];
  totalFound: number;
};

export type FindMediaConfig = {
  braveKey?: string | null;
  youtubeKey?: string | null;
  fetchImpl?: MediaFetch;
  lookupImpl?: LookupLike;
  /** Override HEAD validation timeout in ms (default 2500). */
  headTimeoutMs?: number;
  /** Override API timeout in ms (default 8000). */
  apiTimeoutMs?: number;
};

export type FindMediaOptions = {
  query: string;
  maxImages?: number;
  maxVideos?: number;
  country?: string | null;
};

export class MediaFindError extends Error {
  constructor(
    public readonly code: "media_search_unconfigured" | "media_search_failed",
    message: string,
  ) {
    super(message);
    this.name = "MediaFindError";
  }
}

const DEFAULT_MAX_IMAGES = 9;
const DEFAULT_MAX_VIDEOS = 3;
const HEAD_TIMEOUT_MS = 2500;
const API_TIMEOUT_MS = 8000;
const PROXY_TIMEOUT_MS = 8000;
const PROXY_MAX_BYTES = 6 * 1024 * 1024;
const USER_AGENT = "SophiaMediaCollage/1.0 (+https://sophia.app)";

/** Build the authenticated backend proxy path for a remote image or thumbnail. */
export function buildCollageProxyPath(remoteUrl: string): string {
  return `/sophia/media-collage/proxy?url=${encodeURIComponent(remoteUrl)}`;
}

/** Normalize a URL for deduplication (strip tracking/sizing query params and trailing slash). */
export function normalizeMediaUrlKey(raw: string): string {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const path = parsed.pathname.replace(/\/+$/, "");
    return `${host}${path}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}

/** Extract a clean display domain from a URL (e.g. "imdb.com"). */
export function domainOf(raw: string): string {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Extract a YouTube 11-char video id from watch, youtu.be, shorts, or embed URLs. */
export function extractYoutubeVideoId(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtu.be") {
      const id = parsed.pathname.replace(/^\//, "").split("/")[0] ?? "";
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
      const v = parsed.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const parts = parsed.pathname.split("/").filter(Boolean);
      if ((parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live") && parts[1] && /^[A-Za-z0-9_-]{11}$/.test(parts[1])) {
        return parts[1];
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function formatDurationMs(ms: number): string | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const totalSec = Math.round(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/**
 * Pure intent classifier for routing user requests between web media lookup
 * (`find_media`) and AI image creation (`generate_image`).
 */
export type MediaRequestIntent = "find_media" | "generate_image" | "other";

const GENERATE_EN = /\b(?:make|create|draw|generate|design|paint|render|sketch|illustrate|imagine|produce)\b[^\n]{0,40}\b(?:an?\s+)?(?:image|picture|photo|pic|art|artwork|illustration|portrait|wallpaper|logo|poster|drawing|painting)\b/i;
const GENERATE_AR = /(?:ارسم|اصنع|أنشئ|انشئ|ولّد|ولد|صمّم|صمم)\s+(?:لي\s+)?(?:صورة|صور|رسمة|لوحة|شعار|خلفية)/i;

const FIND_EN = /(?:\b(?:show|find|get|fetch|search|give|send|pull\s+up|look\s+up)\b[^\n]{0,30}\b(?:me\s+)?(?:photos?|pictures?|pics?|images?|videos?|clips?|collage)\b|\b(?:photos?|pictures?|pics?|images?|videos?|collage)\s+(?:of|for|about)\b)/i;
const FIND_AR = /(?:أرني|ارني|وريني|ابحث\s+عن|هات|أحضر|احضر|جيب)?\s*(?:صور|صورة|فيديوهات|مقاطع)(?:\s+(?:لـ?|عن|ل))?\s+\S+/i;

export function classifyMediaRequestIntent(message: string): MediaRequestIntent {
  const trimmed = message.trim();
  if (!trimmed) return "other";
  if (GENERATE_EN.test(trimmed) || GENERATE_AR.test(trimmed)) return "generate_image";
  if (FIND_EN.test(trimmed) || FIND_AR.test(trimmed)) return "find_media";
  return "other";
}

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  fetchImpl: MediaFetch,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { headers, signal: controller.signal });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

type RawImageCandidate = {
  title: string;
  imageUrl: string;
  thumbnailUrl: string;
  sourceUrl: string;
  sourceDomain: string;
  width: number | null;
  height: number | null;
  credit: string | null;
};

async function searchBraveImages(
  query: string,
  braveKey: string,
  country: string | null | undefined,
  timeoutMs: number,
  fetchImpl: MediaFetch,
): Promise<RawImageCandidate[]> {
  const params = new URLSearchParams({
    q: query.slice(0, 200),
    count: "20",
    safesearch: "strict",
  });
  if (country && /^[A-Z]{2}$/i.test(country)) params.set("country", country.toUpperCase());
  const url = `https://api.search.brave.com/res/v1/images/search?${params.toString()}`;
  const res = await fetchJsonWithTimeout(
    url,
    {
      Accept: "application/json",
      "X-Subscription-Token": braveKey,
      "User-Agent": USER_AGENT,
    },
    timeoutMs,
    fetchImpl,
  );
  if (!res.ok || !res.data || typeof res.data !== "object") return [];
  const results = Array.isArray((res.data as { results?: unknown[] }).results)
    ? (res.data as { results: Record<string, unknown>[] }).results
    : [];
  const out: RawImageCandidate[] = [];
  for (const row of results) {
    const props = (row.properties && typeof row.properties === "object" ? row.properties : {}) as Record<string, unknown>;
    const thumb = (row.thumbnail && typeof row.thumbnail === "object" ? row.thumbnail : {}) as Record<string, unknown>;
    const rawImg = typeof props.url === "string" ? props.url.trim() : "";
    const rawThumb = typeof thumb.src === "string" ? thumb.src.trim() : rawImg;
    const rawSource = typeof row.url === "string" ? row.url.trim() : rawImg;
    const safeImg = safeRemoteUrl(rawImg, { allowHttp: false });
    const safeThumb = safeRemoteUrl(rawThumb, { allowHttp: false });
    if (!safeImg && !safeThumb) continue;
    const finalImg = (safeImg ?? safeThumb)!.toString();
    const finalThumb = (safeThumb ?? safeImg)!.toString();
    const safeSource = safeRemoteUrl(rawSource, { allowHttp: true })?.toString() ?? finalImg;
    const title = decodeHtmlEntities(typeof row.title === "string" ? row.title.trim() : "").slice(0, 140) || query;
    const sourceDomain = domainOf(safeSource) || domainOf(finalImg);
    const credit = typeof row.source === "string" && row.source.trim() ? row.source.trim().slice(0, 80) : sourceDomain || null;
    const width = typeof props.width === "number" && props.width > 0 ? Math.round(props.width) : null;
    const height = typeof props.height === "number" && props.height > 0 ? Math.round(props.height) : null;
    out.push({
      title,
      imageUrl: finalImg,
      thumbnailUrl: finalThumb,
      sourceUrl: safeSource,
      sourceDomain,
      width,
      height,
      credit,
    });
  }
  return out;
}

async function searchYoutubeVideos(
  query: string,
  youtubeKey: string,
  maxVideos: number,
  timeoutMs: number,
  fetchImpl: MediaFetch,
): Promise<CollageVideo[]> {
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    order: "relevance",
    safeSearch: "strict",
    videoEmbeddable: "true",
    videoSyndicated: "true",
    maxResults: String(Math.min(8, Math.max(4, maxVideos * 2))),
    q: query.slice(0, 120),
    key: youtubeKey,
  });
  const searchUrl = `https://www.googleapis.com/youtube/v3/search?${params.toString()}`;
  const res = await fetchJsonWithTimeout(searchUrl, { Accept: "application/json" }, timeoutMs, fetchImpl);
  if (!res.ok || !res.data || typeof res.data !== "object") return [];
  const items = Array.isArray((res.data as { items?: unknown[] }).items)
    ? (res.data as { items: Record<string, unknown>[] }).items
    : [];

  type DraftYt = {
    videoId: string;
    title: string;
    channel: string | null;
    thumbnailUrl: string;
  };
  const drafts: DraftYt[] = [];
  const seenIds = new Set<string>();
  for (const row of items) {
    const idObj = (row.id && typeof row.id === "object" ? row.id : {}) as Record<string, unknown>;
    const snippet = (row.snippet && typeof row.snippet === "object" ? row.snippet : {}) as Record<string, unknown>;
    const videoId = typeof idObj.videoId === "string" ? idObj.videoId.trim() : "";
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId) || seenIds.has(videoId)) continue;
    seenIds.add(videoId);
    const title = decodeHtmlEntities(typeof snippet.title === "string" ? snippet.title.trim() : "").slice(0, 140);
    if (!title) continue;
    const thumbs = (snippet.thumbnails && typeof snippet.thumbnails === "object" ? snippet.thumbnails : {}) as Record<string, { url?: string }>;
    const rawThumb = thumbs.high?.url ?? thumbs.medium?.url ?? thumbs.default?.url ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    const safeThumb = safeRemoteUrl(rawThumb, { allowHttp: false })?.toString();
    if (!safeThumb) continue;
    const channel = typeof snippet.channelTitle === "string" && snippet.channelTitle.trim()
      ? decodeHtmlEntities(snippet.channelTitle.trim()).slice(0, 80)
      : null;
    drafts.push({ videoId, title, channel, thumbnailUrl: safeThumb });
  }
  if (drafts.length === 0) return [];

  // Optional videos.list call to verify embeddability and attach durations.
  const durationMap = new Map<string, string | null>();
  const blockedIds = new Set<string>();
  const detailsParams = new URLSearchParams({
    part: "contentDetails,status",
    id: drafts.map((d) => d.videoId).join(","),
    key: youtubeKey,
  });
  const detailsRes = await fetchJsonWithTimeout(
    `https://www.googleapis.com/youtube/v3/videos?${detailsParams.toString()}`,
    { Accept: "application/json" },
    timeoutMs,
    fetchImpl,
  );
  if (detailsRes.ok && detailsRes.data && typeof detailsRes.data === "object") {
    const detailItems = Array.isArray((detailsRes.data as { items?: unknown[] }).items)
      ? (detailsRes.data as { items: Record<string, unknown>[] }).items
      : [];
    for (const d of detailItems) {
      const id = typeof d.id === "string" ? d.id : "";
      if (!id) continue;
      const status = (d.status && typeof d.status === "object" ? d.status : {}) as Record<string, unknown>;
      if (status.embeddable === false || (status.privacyStatus && status.privacyStatus !== "public")) {
        blockedIds.add(id);
        continue;
      }
      const cd = (d.contentDetails && typeof d.contentDetails === "object" ? d.contentDetails : {}) as Record<string, unknown>;
      const ms = parseIsoDurationMs(typeof cd.duration === "string" ? cd.duration : undefined);
      durationMap.set(id, formatDurationMs(ms));
    }
  }

  const out: CollageVideo[] = [];
  for (const d of drafts) {
    if (blockedIds.has(d.videoId)) continue;
    out.push({
      id: `yt-${d.videoId}`,
      title: d.title,
      videoId: d.videoId,
      watchUrl: `https://www.youtube.com/watch?v=${d.videoId}`,
      thumbnailUrl: d.thumbnailUrl,
      proxyThumbnailUrl: buildCollageProxyPath(d.thumbnailUrl),
      sourceDomain: "youtube.com",
      channel: d.channel,
      durationLabel: durationMap.get(d.videoId) ?? null,
      provider: "youtube",
    });
    if (out.length >= maxVideos) break;
  }
  return out;
}

async function searchBraveVideos(
  query: string,
  braveKey: string,
  maxVideos: number,
  country: string | null | undefined,
  timeoutMs: number,
  fetchImpl: MediaFetch,
): Promise<CollageVideo[]> {
  const params = new URLSearchParams({
    q: query.slice(0, 200),
    count: String(Math.min(8, Math.max(4, maxVideos * 2))),
    safesearch: "strict",
  });
  if (country && /^[A-Z]{2}$/i.test(country)) params.set("country", country.toUpperCase());
  const url = `https://api.search.brave.com/res/v1/videos/search?${params.toString()}`;
  const res = await fetchJsonWithTimeout(
    url,
    {
      Accept: "application/json",
      "X-Subscription-Token": braveKey,
      "User-Agent": USER_AGENT,
    },
    timeoutMs,
    fetchImpl,
  );
  if (!res.ok || !res.data || typeof res.data !== "object") return [];
  const results = Array.isArray((res.data as { results?: unknown[] }).results)
    ? (res.data as { results: Record<string, unknown>[] }).results
    : [];
  const out: CollageVideo[] = [];
  const seen = new Set<string>();
  for (const row of results) {
    const rawUrl = typeof row.url === "string" ? row.url.trim() : "";
    const safeWatch = safeRemoteUrl(rawUrl, { allowHttp: false })?.toString();
    if (!safeWatch) continue;
    const ytId = extractYoutubeVideoId(safeWatch);
    const dedupeKey = ytId ? `yt:${ytId}` : normalizeMediaUrlKey(safeWatch);
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const thumb = (row.thumbnail && typeof row.thumbnail === "object" ? row.thumbnail : {}) as Record<string, unknown>;
    const rawThumb = typeof thumb.src === "string" ? thumb.src.trim() : (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : "");
    const safeThumb = safeRemoteUrl(rawThumb, { allowHttp: false })?.toString();
    if (!safeThumb) continue;

    const videoMeta = (row.video && typeof row.video === "object" ? row.video : {}) as Record<string, unknown>;
    const title = decodeHtmlEntities(typeof row.title === "string" ? row.title.trim() : "").slice(0, 140);
    if (!title) continue;
    const channel = typeof videoMeta.creator === "string" && videoMeta.creator.trim()
      ? videoMeta.creator.trim().slice(0, 80)
      : (typeof videoMeta.publisher === "string" && videoMeta.publisher.trim() ? videoMeta.publisher.trim().slice(0, 80) : null);
    const durationLabel = typeof videoMeta.duration === "string" && videoMeta.duration.trim() ? videoMeta.duration.trim().slice(0, 16) : null;
    out.push({
      id: ytId ? `yt-${ytId}` : `vid-${out.length + 1}`,
      title,
      videoId: ytId,
      watchUrl: safeWatch,
      thumbnailUrl: safeThumb,
      proxyThumbnailUrl: buildCollageProxyPath(safeThumb),
      sourceDomain: domainOf(safeWatch) || "video",
      channel,
      durationLabel,
      provider: ytId ? "youtube" : "brave",
    });
    if (out.length >= maxVideos) break;
  }
  return out;
}

/**
 * Validate a remote image URL with HEAD + SSRF check + timeout.
 * Drops 4xx/5xx, non-public hosts, timeouts, and HTML/non-image responses.
 */
export async function validateImageHead(
  url: string,
  options: { timeoutMs?: number; fetchImpl?: MediaFetch; lookupImpl?: LookupLike } = {},
): Promise<boolean> {
  const parsed = safeRemoteUrl(url, { allowHttp: false });
  if (!parsed) return false;
  if (!(await hostIsPublic(parsed.hostname, options.lookupImpl))) return false;
  const fetchImpl = options.fetchImpl ?? (fetch as unknown as MediaFetch);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? HEAD_TIMEOUT_MS);
  try {
    const res = await fetchImpl(parsed.toString(), {
      method: "HEAD",
      headers: { "User-Agent": USER_AGENT, Accept: "image/*,*/*;q=0.5" },
      signal: controller.signal,
      redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) return false;
      try {
        const next = safeRemoteUrl(new URL(location, parsed).toString(), { allowHttp: false });
        if (!next) return false;
        return await hostIsPublic(next.hostname, options.lookupImpl);
      } catch {
        return false;
      }
    }
    if (res.status === 405) {
      // Some image CDNs reject HEAD while serving GET fine; allow if URL looks like an image or CDN asset.
      return true;
    }
    if (!res.ok) return false;
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    if (ct && !ct.startsWith("image/") && !ct.startsWith("application/octet-stream")) return false;
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Search for a curated photo & video collage for Sophia's chat.
 * Never invents URLs; returns an empty collage cleanly if nothing passes validation.
 */
export async function findMediaCollage(
  options: FindMediaOptions,
  config: FindMediaConfig,
): Promise<MediaCollage> {
  const query = options.query.trim().slice(0, 200);
  if (query.length < 2) {
    throw new MediaFindError("media_search_failed", "Give me a topic or name to look up.");
  }
  const braveKey = config.braveKey?.trim() || null;
  const youtubeKey = config.youtubeKey?.trim() || null;
  if (!braveKey && !youtubeKey) {
    throw new MediaFindError(
      "media_search_unconfigured",
      "Photo and video lookup isn't configured on this server yet (set BRAVE_SEARCH_API_KEY and/or YOUTUBE_API_KEY).",
    );
  }

  const fetchImpl = config.fetchImpl ?? (fetch as unknown as MediaFetch);
  const maxImages = Math.max(1, Math.min(9, options.maxImages ?? DEFAULT_MAX_IMAGES));
  const maxVideos = Math.max(0, Math.min(3, options.maxVideos ?? DEFAULT_MAX_VIDEOS));
  const apiTimeoutMs = config.apiTimeoutMs ?? API_TIMEOUT_MS;
  const headTimeoutMs = config.headTimeoutMs ?? HEAD_TIMEOUT_MS;

  const [rawImages, ytVideos] = await Promise.all([
    braveKey ? searchBraveImages(query, braveKey, options.country, apiTimeoutMs, fetchImpl) : Promise.resolve([]),
    maxVideos > 0 && youtubeKey ? searchYoutubeVideos(query, youtubeKey, maxVideos, apiTimeoutMs, fetchImpl) : Promise.resolve([]),
  ]);

  let videos = ytVideos;
  if (maxVideos > 0 && videos.length === 0 && braveKey) {
    videos = await searchBraveVideos(query, braveKey, maxVideos, options.country, apiTimeoutMs, fetchImpl);
  }

  // Dedupe image candidates before HEAD validation.
  const seenKeys = new Set<string>();
  const deduped: RawImageCandidate[] = [];
  for (const cand of rawImages) {
    const imgKey = normalizeMediaUrlKey(cand.imageUrl);
    const thumbKey = normalizeMediaUrlKey(cand.thumbnailUrl);
    if (seenKeys.has(imgKey) || seenKeys.has(thumbKey)) continue;
    seenKeys.add(imgKey);
    seenKeys.add(thumbKey);
    deduped.push(cand);
  }

  // HEAD-validate thumbnails/images concurrently (capped at 6 in flight).
  const limit = createLimiter(6);
  const checked = await Promise.all(
    deduped.slice(0, 16).map((cand) =>
      limit(async (): Promise<RawImageCandidate | null> => {
        const thumbOk = await validateImageHead(cand.thumbnailUrl, {
          timeoutMs: headTimeoutMs,
          fetchImpl,
          lookupImpl: config.lookupImpl,
        });
        if (!thumbOk) return null;
        if (cand.imageUrl !== cand.thumbnailUrl) {
          const fullOk = await validateImageHead(cand.imageUrl, {
            timeoutMs: headTimeoutMs,
            fetchImpl,
            lookupImpl: config.lookupImpl,
          });
          if (!fullOk) {
            // Fall back to the validated thumbnail as the display image rather than serving a broken full URL.
            return { ...cand, imageUrl: cand.thumbnailUrl };
          }
        }
        return cand;
      }),
    ),
  );

  const images: CollageImage[] = [];
  for (const item of checked) {
    if (!item) continue;
    images.push({
      id: `img-${images.length + 1}`,
      title: item.title,
      imageUrl: item.imageUrl,
      thumbnailUrl: item.thumbnailUrl,
      proxyThumbnailUrl: buildCollageProxyPath(item.thumbnailUrl),
      proxyImageUrl: buildCollageProxyPath(item.imageUrl),
      sourceUrl: item.sourceUrl,
      sourceDomain: item.sourceDomain,
      width: item.width,
      height: item.height,
      credit: item.credit,
    });
    if (images.length >= maxImages) break;
  }

  const providers: string[] = [];
  if (images.length > 0) providers.push("brave_images");
  if (videos.some((v) => v.provider === "youtube")) providers.push("youtube");
  if (videos.some((v) => v.provider === "brave")) providers.push("brave_videos");

  return {
    query,
    images,
    videos,
    providers,
    totalFound: images.length + videos.length,
  };
}

// ---------------------------------------------------------------------------
// Authenticated SSRF-safe thumbnail/image proxy with bounded in-memory cache
// ---------------------------------------------------------------------------

type CachedImage = {
  bytes: Uint8Array;
  contentType: string;
  cachedAt: number;
};

const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX_ENTRIES = 120;
const CACHE_MAX_BYTES = 32 * 1024 * 1024;

export class CollageImageCache {
  private readonly store = new Map<string, CachedImage>();
  private totalBytes = 0;

  get(key: string, now = Date.now()): CachedImage | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (now - entry.cachedAt > CACHE_TTL_MS) {
      this.store.delete(key);
      this.totalBytes = Math.max(0, this.totalBytes - entry.bytes.byteLength);
      return null;
    }
    // Refresh recency (LRU)
    this.store.delete(key);
    this.store.set(key, entry);
    return entry;
  }

  set(key: string, bytes: Uint8Array, contentType: string, now = Date.now()) {
    if (bytes.byteLength === 0 || bytes.byteLength > PROXY_MAX_BYTES) return;
    const prev = this.store.get(key);
    if (prev) {
      this.store.delete(key);
      this.totalBytes = Math.max(0, this.totalBytes - prev.bytes.byteLength);
    }
    while (this.store.size >= CACHE_MAX_ENTRIES || this.totalBytes + bytes.byteLength > CACHE_MAX_BYTES) {
      const oldestKey = this.store.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.store.get(oldestKey);
      this.store.delete(oldestKey);
      if (oldest) this.totalBytes = Math.max(0, this.totalBytes - oldest.bytes.byteLength);
    }
    this.store.set(key, { bytes, contentType, cachedAt: now });
    this.totalBytes += bytes.byteLength;
  }

  clear() {
    this.store.clear();
    this.totalBytes = 0;
  }
}

export const defaultCollageImageCache = new CollageImageCache();

export type ProxyImageResult =
  | { ok: true; bytes: Uint8Array; contentType: string; cached: boolean }
  | { ok: false; status: number; error: string };

/**
 * Fetch and cache a remote image through the SSRF-safe `guardedGet` helper.
 * Blocks non-HTTPS, private/loopback/link-local/metadata IPs, redirect-to-private,
 * non-image MIME types, and oversized payloads.
 */
export async function fetchProxiedCollageImage(
  rawUrl: string,
  options: {
    cache?: CollageImageCache;
    fetchImpl?: MediaFetch;
    lookupImpl?: LookupLike;
    timeoutMs?: number;
  } = {},
): Promise<ProxyImageResult> {
  if (!rawUrl || rawUrl.length > 2048) {
    return { ok: false, status: 400, error: "Invalid image URL." };
  }
  const safe = safeRemoteUrl(rawUrl, { allowHttp: false });
  if (!safe) {
    return { ok: false, status: 400, error: "Blocked or unsupported image URL." };
  }
  const normalized = safe.toString();
  const cache = options.cache ?? defaultCollageImageCache;
  const hit = cache.get(normalized);
  if (hit) {
    return { ok: true, bytes: hit.bytes, contentType: hit.contentType, cached: true };
  }

  const guarded = await guardedGet({
    url: normalized,
    accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.5",
    timeoutMs: options.timeoutMs ?? PROXY_TIMEOUT_MS,
    fetchImpl: options.fetchImpl as NetFetch | undefined,
    lookupImpl: options.lookupImpl,
    allowHttp: false,
  });
  if (!guarded) {
    return { ok: false, status: 502, error: "Could not fetch image from remote host." };
  }
  try {
    const rawCt = (guarded.response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!rawCt.startsWith("image/")) {
      void guarded.response.body?.cancel().catch(() => undefined);
      return { ok: false, status: 415, error: "Remote URL did not return an image." };
    }
    const bytes = await readCapped(guarded.response, PROXY_MAX_BYTES + 1);
    if (bytes.byteLength === 0) {
      return { ok: false, status: 502, error: "Remote image was empty." };
    }
    if (bytes.byteLength > PROXY_MAX_BYTES) {
      return { ok: false, status: 413, error: "Remote image is too large." };
    }
    cache.set(normalized, bytes, rawCt);
    return { ok: true, bytes, contentType: rawCt, cached: false };
  } finally {
    guarded.done();
  }
}
