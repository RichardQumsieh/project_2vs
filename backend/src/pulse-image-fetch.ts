/**
 * Pulse photo lookup for stories whose feed carried no image (Nature, ScienceDaily, arXiv,
 * Hacker News...): reads the article page's head and takes og:image / twitter:image.
 * Also serves those photos through Sophia so readers' phones don't contact publishers.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { imageFromHtml, safeImageUrl, type PulseImage } from "./pulse-images.js";
import { createLimiter, guardedGet, readCapped, type LookupLike, type NetFetch } from "./pulse-image-net.js";

export const PAGE_TIMEOUT_MS = 4000;
export const PAGE_MAX_BYTES = 400_000;
export const IMAGE_TIMEOUT_MS = 8000;
export const IMAGE_MAX_BYTES = 6_000_000;
const LOOKUP_CONCURRENCY = 4;
/** Whole enrichment pass budget, so edition generation is never held up for long. */
export const ENRICH_BUDGET_MS = 15_000;

const pageLimit = createLimiter(LOOKUP_CONCURRENCY);

export type NetDeps = { fetchImpl?: NetFetch; lookupImpl?: LookupLike };

/** og:image of an article, or null. Never throws. */
export async function fetchArticleImage(link: string, deps: NetDeps = {}): Promise<PulseImage | null> {
  return pageLimit(async () => {
    const got = await guardedGet({ url: link, accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", timeoutMs: PAGE_TIMEOUT_MS, fetchImpl: deps.fetchImpl, lookupImpl: deps.lookupImpl });
    if (!got) return null;
    try {
      const type = (got.response.headers.get("content-type") ?? "").toLowerCase();
      if (type && !/text\/html|application\/xhtml\+xml/.test(type)) return null;
      const bytes = await readCapped(got.response, PAGE_MAX_BYTES, (text) => /<\/head>/i.test(text));
      return imageFromHtml(new TextDecoder("utf-8", { fatal: false }).decode(bytes), got.url);
    } catch {
      return null;
    } finally {
      got.done();
    }
  });
}

type ImageStory = {
  link: string;
  imageUrl?: string | null;
  imageAlt?: string | null;
  imageCredit?: string | null;
};

/**
 * Fills imageUrl on stories that have not been looked up (imageUrl === undefined).
 * Feed images are already on the story; the rest get an article-page lookup.
 * Stories still unresolved when the budget runs out stay undefined and are retried later.
 */
export async function enrichStoryImages<T extends ImageStory>(stories: T[], deps: NetDeps & { budgetMs?: number; lookup?: typeof fetchArticleImage } = {}): Promise<{ changed: number; found: number }> {
  const pending = stories.filter((s) => s.imageUrl === undefined);
  if (pending.length === 0) return { changed: 0, found: 0 };
  const lookup = deps.lookup ?? fetchArticleImage;
  const deadline = Date.now() + (deps.budgetMs ?? ENRICH_BUDGET_MS);
  let changed = 0;
  let found = 0;
  await Promise.all(pending.map(async (story) => {
    const left = deadline - Date.now();
    if (left <= 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const image = await Promise.race([
      lookup(story.link, deps).catch(() => null),
      new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), Math.min(left, PAGE_TIMEOUT_MS + 1500)); }),
    ]);
    if (timer) clearTimeout(timer);
    if (image === undefined) return; // timed out: leave undefined for a later pass
    story.imageUrl = image?.url ?? null;
    story.imageAlt = image?.alt ?? null;
    story.imageCredit = image?.credit ?? null;
    changed += 1;
    if (image) found += 1;
  }));
  return { changed, found };
}

// ---- Signed proxy links -------------------------------------------------------------------

let fallbackSecret = "";

/** HMAC secret: the server's session secret when set, otherwise a per-process random value. */
function proxySecret(explicit?: string): string {
  if (explicit) return explicit;
  if (!fallbackSecret) fallbackSecret = createHmac("sha256", "pulse-image").update(String(Math.random()) + Date.now() + process.pid).digest("hex");
  return fallbackSecret;
}

export function signImageUrl(url: string, secret?: string): string {
  return createHmac("sha256", proxySecret(secret)).update(url).digest("base64url").slice(0, 24);
}

export function verifyImageSignature(url: string, signature: string, secret?: string): boolean {
  const expected = Buffer.from(signImageUrl(url, secret));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * Public path for a stored image. The signature means the proxy only serves URLs Sophia
 * itself put in an edition, never arbitrary URLs a client makes up.
 */
export function proxiedImagePath(url: string | null | undefined, secret?: string): string | null {
  const safe = safeImageUrl(url ?? null);
  if (!safe) return null;
  return "/pulse/image?u=" + Buffer.from(safe, "utf8").toString("base64url") + "&s=" + signImageUrl(safe, secret);
}

export function decodeProxiedUrl(encoded: string): string | null {
  if (!/^[A-Za-z0-9_-]{8,2400}$/.test(encoded)) return null;
  try {
    return safeImageUrl(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

// ---- Image cache ---------------------------------------------------------------------------

type CachedImage = { body: Buffer; type: string; at: number };
const cache = new Map<string, CachedImage>();
const misses = new Map<string, number>();
const CACHE_MAX_ENTRIES = 80;
const CACHE_MAX_TOTAL = 60_000_000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 30 * 60 * 1000;
const imageLimit = createLimiter(6);
const inflightImages = new Map<string, Promise<CachedImage | null>>();

export function clearImageCacheForTests() {
  cache.clear();
  misses.clear();
  inflightImages.clear();
}

function cachePut(url: string, value: CachedImage) {
  cache.delete(url);
  cache.set(url, value);
  let total = [...cache.values()].reduce((sum, v) => sum + v.body.byteLength, 0);
  while (cache.size > CACHE_MAX_ENTRIES || (total > CACHE_MAX_TOTAL && cache.size > 1)) {
    const oldest = cache.keys().next().value as string | undefined;
    if (!oldest) break;
    total -= cache.get(oldest)?.body.byteLength ?? 0;
    cache.delete(oldest);
  }
}

/** Sniffs the real type, so a mislabelled response can't smuggle HTML or SVG through. */
export function sniffImageType(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && /^(avif|avis|mif1|heic|heix)$/.test(ascii(8, 12))) return "image/avif";
  return null;
}

async function downloadImage(url: string, deps: NetDeps): Promise<CachedImage | null> {
  const got = await guardedGet({ url, accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8", timeoutMs: IMAGE_TIMEOUT_MS, fetchImpl: deps.fetchImpl, lookupImpl: deps.lookupImpl });
  if (!got) return null;
  try {
    const declared = (got.response.headers.get("content-type") ?? "").toLowerCase().split(";")[0]!.trim();
    if (!declared.startsWith("image/") || declared === "image/svg+xml") return null;
    const length = Number(got.response.headers.get("content-length") ?? "0");
    if (Number.isFinite(length) && length > IMAGE_MAX_BYTES) return null;
    const bytes = await readCapped(got.response, IMAGE_MAX_BYTES + 1);
    if (bytes.byteLength > IMAGE_MAX_BYTES || bytes.byteLength < 512) return null; // tiny files are pixels or errors
    const type = sniffImageType(bytes);
    if (!type) return null;
    return { body: Buffer.from(bytes), type, at: Date.now() };
  } catch {
    return null;
  } finally {
    got.done();
  }
}

/** Image bytes for the proxy, from memory cache or the publisher. Null when unavailable. */
export async function loadProxiedImage(url: string, deps: NetDeps = {}): Promise<CachedImage | null> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    cache.delete(url);
    cache.set(url, hit);
    return hit;
  }
  const missedAt = misses.get(url);
  if (missedAt && Date.now() - missedAt < MISS_TTL_MS) return null;
  const running = inflightImages.get(url);
  if (running) return running;
  const job = imageLimit(() => downloadImage(url, deps))
    .then((value) => {
      if (value) cachePut(url, value);
      else misses.set(url, Date.now());
      if (misses.size > 500) misses.delete(misses.keys().next().value as string);
      return value;
    })
    .finally(() => inflightImages.delete(url));
  inflightImages.set(url, job);
  return job;
}
