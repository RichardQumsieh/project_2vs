/**
 * Link previews for chat: the sender's app asks for a URL's title, description, site name and
 * image. SSRF-safe like the Pulse image proxy (pulse-image-net.ts): http/https only, default
 * ports, no credentials, every resolved address must be public, redirects re-checked by hand,
 * short timeouts and byte caps, results cached. Recipients never call this: the preview travels
 * inside the end-to-end encrypted message.
 */
import { guardedGet, readCapped, createLimiter, type LookupLike, type NetFetch } from "./pulse-image-net.js";
import { signImageUrl } from "./pulse-image-fetch.js";

export type LinkPreviewResult = {
  url: string;
  title?: string;
  description?: string;
  siteName?: string;
  imageUrl?: string;
  youtubeId?: string;
};
export type LinkPreviewDeps = { fetchImpl?: NetFetch; lookupImpl?: LookupLike; now?: () => number };

export const PREVIEW_TIMEOUT_MS = 4000;
export const PREVIEW_MAX_BYTES = 512_000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MISS_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 500;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

export function decodeEntities(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    const lower = code.toLowerCase();
    if (lower.startsWith("#x")) { const n = Number.parseInt(lower.slice(2), 16); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole; }
    if (lower.startsWith("#")) { const n = Number(lower.slice(1)); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole; }
    return ENTITIES[lower] ?? whole;
  });
}

function clean(value: string | undefined, max: number) {
  if (!value) return undefined;
  const text = decodeEntities(value).replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : undefined;
}

function attr(tag: string, name: string) {
  const match = new RegExp("\\b" + name + "\\s*=\\s*(\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i").exec(tag);
  return match ? (match[2] ?? match[3] ?? match[4] ?? "") : undefined;
}

export function youtubeIdOf(value: string): string | null {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/^www\.|^m\.|^music\./, "");
    let id: string | null = null;
    if (host === "youtu.be") id = url.pathname.slice(1).split("/")[0] ?? null;
    else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      id = url.pathname === "/watch" ? url.searchParams.get("v") : url.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/)?.[1] ?? null;
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** Reads Open Graph / Twitter / <title> / description from a page head. */
export function parsePreviewHtml(html: string, pageUrl: string): LinkPreviewResult {
  const head = html.slice(0, PREVIEW_MAX_BYTES);
  const meta = new Map<string, string>();
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = (attr(tag, "property") ?? attr(tag, "name") ?? "").toLowerCase();
    const content = attr(tag, "content");
    if (key && content !== undefined && !meta.has(key)) meta.set(key, content);
  }
  const titleTag = /<title[^>]*>([\s\S]{0,600}?)<\/title>/i.exec(head)?.[1];
  const result: LinkPreviewResult = { url: pageUrl };
  const title = clean(meta.get("og:title") ?? meta.get("twitter:title") ?? titleTag, 200);
  const description = clean(meta.get("og:description") ?? meta.get("twitter:description") ?? meta.get("description"), 300);
  const siteName = clean(meta.get("og:site_name") ?? meta.get("application-name"), 80);
  if (title) result.title = title;
  if (description) result.description = description;
  result.siteName = siteName ?? new URL(pageUrl).hostname.replace(/^www\./, "");
  const image = meta.get("og:image:secure_url") ?? meta.get("og:image") ?? meta.get("twitter:image") ?? meta.get("twitter:image:src");
  if (image) {
    try {
      const absolute = new URL(decodeEntities(image.trim()), pageUrl);
      if (absolute.protocol === "https:") result.imageUrl = absolute.toString();
    } catch { /* ignore */ }
  }
  return result;
}

type Cached = { value: LinkPreviewResult | null; at: number };
const cache = new Map<string, Cached>();
const inflight = new Map<string, Promise<LinkPreviewResult | null>>();
const limit = createLimiter(4);

export function clearLinkPreviewCacheForTests() {
  cache.clear();
  inflight.clear();
}

async function fetchYoutube(id: string, url: string, deps: LinkPreviewDeps): Promise<LinkPreviewResult> {
  const result: LinkPreviewResult = { url, siteName: "YouTube", youtubeId: id, imageUrl: "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg" };
  const got = await guardedGet({ url: "https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + id), accept: "application/json", timeoutMs: PREVIEW_TIMEOUT_MS, fetchImpl: deps.fetchImpl, lookupImpl: deps.lookupImpl });
  if (!got) return result;
  try {
    const body = JSON.parse(new TextDecoder().decode(await readCapped(got.response, 64_000))) as { title?: unknown; author_name?: unknown };
    const title = typeof body.title === "string" ? clean(body.title, 200) : undefined;
    const author = typeof body.author_name === "string" ? clean(body.author_name, 120) : undefined;
    if (title) result.title = title;
    if (author) result.description = author;
  } catch { /* keep the thumbnail-only preview */ } finally { got.done(); }
  return result;
}

async function fetchPage(url: string, deps: LinkPreviewDeps): Promise<LinkPreviewResult | null> {
  const got = await guardedGet({ url, accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", timeoutMs: PREVIEW_TIMEOUT_MS, fetchImpl: deps.fetchImpl, lookupImpl: deps.lookupImpl, allowHttp: true, maxRedirects: 4 });
  if (!got) return null;
  try {
    const type = (got.response.headers.get("content-type") ?? "").toLowerCase();
    if (!type.includes("html")) return null;
    const bytes = await readCapped(got.response, PREVIEW_MAX_BYTES, (text) => /<\/head>/i.test(text));
    const parsed = parsePreviewHtml(new TextDecoder().decode(bytes), got.url);
    return parsed.title || parsed.imageUrl ? parsed : null;
  } catch {
    return null;
  } finally {
    got.done();
  }
}

/** Cached, de-duplicated preview lookup. Null when the page has nothing to show or is unsafe. */
export async function fetchLinkPreview(url: string, deps: LinkPreviewDeps = {}): Promise<LinkPreviewResult | null> {
  const now = deps.now?.() ?? Date.now();
  const hit = cache.get(url);
  if (hit && now - hit.at < (hit.value ? CACHE_TTL_MS : MISS_TTL_MS)) return hit.value;
  const running = inflight.get(url);
  if (running) return running;
  const job = limit(async () => {
    const id = youtubeIdOf(url);
    return id ? fetchYoutube(id, url, deps) : fetchPage(url, deps);
  }).then((value) => {
    cache.set(url, { value, at: now });
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
    return value;
  }).finally(() => inflight.delete(url));
  inflight.set(url, job);
  return job;
}

/** The signed proxy path for a preview image (the server only proxies URLs it produced). */
export function previewImagePath(imageUrl: string, secret?: string) {
  return "/link-preview/image?u=" + Buffer.from(imageUrl, "utf8").toString("base64url") + "&s=" + signImageUrl(imageUrl, secret);
}
