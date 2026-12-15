/**
 * Pulse photos: finds one attractive image per story.
 *
 * Order per feed item: RSS media:content, media:thumbnail, <enclosure>, an <img> inside the
 * item's content, an Atom <link rel="enclosure">. When the feed has none, the article page's
 * og:image / twitter:image is read from its <head> (about 4 s timeout, size cap).
 *
 * Only https images are kept (plain http is upgraded), data URIs, SVG and tiny tracking
 * pixels are rejected, and site logos / default share cards are skipped. Every network fetch
 * goes through the SSRF guard in pulse-image-net.ts (public addresses only, checked redirects).
 */

import { decodeEntities, plainText } from "./pulse-sources.js";

export type PulseImage = {
  url: string;
  alt: string | null;
  /** Photo credit when the feed names one (e.g. The Conversation's figcaption attribution). */
  credit: string | null;
  /** Where the image was found. */
  via: "media" | "thumbnail" | "enclosure" | "content" | "og";
};

export const IMAGE_URL_MAX = 1500;

const BAD_NAME = /(^|[\/_\-.])(logo|logos|favicon|sprite|sprites|avatar|placeholder|default[-_]?image|default[-_]?share|share[-_]?default|og[-_]?default|default[-_]?og|fallback|badge|icon|icons|pixel|tracking|tracker|beacon|spacer|blank|transparent|1x1)([\/_\-.]|$)/i;
const BAD_PATH = /\/(emoji|emojis|smilies|wp-includes|gravatar|profile_images)\//i;
/** Auto-generated link preview cards (GitHub repos, social profiles), not story photos. */
const BAD_HOST = /(^|\.)(opengraph\.githubassets\.com|githubassets\.com)$/i;

/** Normalises a candidate image URL: https only, no credentials, reasonable length. */
export function safeImageUrl(value: string | null | undefined, base?: string): string | null {
  if (!value) return null;
  let raw = decodeEntities(value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).trim().replace(/^['"]|['"]$/g, "");
  if (!raw || /^(data|blob|javascript|file|about):/i.test(raw)) return null;
  if (raw.startsWith("//")) raw = "https:" + raw;
  try {
    const url = base ? new URL(raw, base) : new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    if (url.port && url.port !== "443" && url.port !== "80") return null;
    url.protocol = "https:";
    url.port = "";
    url.hash = "";
    const out = url.toString();
    if (out.length > IMAGE_URL_MAX) return null;
    if (/\.svg$/i.test(url.pathname)) return null;
    return out;
  } catch {
    return null;
  }
}

/** Site logos, icons and default share cards are not story photos. */
export function looksGeneric(url: string): boolean {
  try {
    const u = new URL(url);
    const path = u.pathname;
    if (BAD_PATH.test(path) || BAD_HOST.test(u.hostname)) return true;
    const file = path.split("/").pop() ?? "";
    if (BAD_NAME.test(file)) return true;
    return false;
  } catch {
    return true;
  }
}

function num(attrs: string, name: string): number | null {
  const m = attrs.match(new RegExp("(?:^|\\s)" + name + "\\s*=\\s*[\"']?(\\d+)", "i"));
  return m ? Number.parseInt(m[1]!, 10) : null;
}

function attr(attrs: string, name: string): string | null {
  const m = attrs.match(new RegExp("(?:^|\\s)" + name.replace(":", "\\:") + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i"));
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

/** Declared dimensions that are tiny (tracking pixels) or very small thumbnails. */
function tooSmall(width: number | null, height: number | null): boolean {
  if (width !== null && width > 0 && width < 120) return true;
  if (height !== null && height > 0 && height < 80) return true;
  return false;
}

function cleanAlt(value: string | null): string | null {
  if (!value) return null;
  const text = plainText(value).slice(0, 200).trim();
  return text || null;
}

type Found = { url: string; alt: string | null } | null;

function accept(url: string | null, alt: string | null): Found {
  if (!url || looksGeneric(url)) return null;
  return { url, alt: cleanAlt(alt) };
}

function mediaTags(block: string, tagName: string, base: string): Found {
  const re = new RegExp("<" + tagName + "\\b([^>]*?)(?:/>|>([\\s\\S]*?)</" + tagName + ">)", "gi");
  for (const m of block.matchAll(re)) {
    const attrs = m[1] ?? "";
    const inner = m[2] ?? "";
    const medium = (attr(attrs, "medium") ?? "").toLowerCase();
    const type = (attr(attrs, "type") ?? "").toLowerCase();
    if (medium && medium !== "image") continue;
    if (type && !type.startsWith("image/")) continue;
    if (tooSmall(num(attrs, "width"), num(attrs, "height"))) continue;
    const url = safeImageUrl(attr(attrs, "url"), base);
    const alt = inner.match(/<media:(?:title|description)\b[^>]*>([\s\S]*?)<\/media:(?:title|description)>/i)?.[1] ?? null;
    const found = accept(url, alt);
    if (found) return found;
    // <media:content><media:thumbnail url=.../></media:content>
    if (tagName === "media:content" && inner) {
      const nested = mediaTags(inner, "media:thumbnail", base);
      if (nested) return nested;
    }
  }
  // media:group wrappers hold media:content; the regex above already matches inner tags globally.
  return null;
}

function enclosures(block: string, base: string): Found {
  for (const m of block.matchAll(/<enclosure\b([^>]*)\/?>/gi)) {
    const attrs = m[1] ?? "";
    const type = (attr(attrs, "type") ?? "").toLowerCase();
    const url = safeImageUrl(attr(attrs, "url"), base);
    if (type ? !type.startsWith("image/") : !/\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(url ?? "")) continue;
    const found = accept(url, null);
    if (found) return found;
  }
  for (const m of block.matchAll(/<link\b([^>]*)\/?>/gi)) {
    const attrs = m[1] ?? "";
    if (!/rel\s*=\s*["']enclosure["']/i.test(attrs)) continue;
    const type = (attr(attrs, "type") ?? "").toLowerCase();
    const url = safeImageUrl(attr(attrs, "href"), base);
    if (type ? !type.startsWith("image/") : !/\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(url ?? "")) continue;
    if (tooSmall(num(attrs, "width"), num(attrs, "height"))) continue;
    const found = accept(url, attr(attrs, "title"));
    if (found) return found;
  }
  return null;
}

/** Picks the largest candidate from a srcset, if any. */
function fromSrcset(srcset: string | null): string | null {
  if (!srcset) return null;
  let best: { url: string; w: number } | null = null;
  for (const part of decodeEntities(srcset).split(",")) {
    const [url, size] = part.trim().split(/\s+/);
    if (!url) continue;
    const w = size && /w$/.test(size) ? Number.parseInt(size, 10) : 0;
    if (!best || w > best.w) best = { url, w };
  }
  return best?.url ?? null;
}

function contentImages(block: string, base: string): { found: Found; credit: string | null } {
  // Content may be raw HTML or entity-escaped HTML (Atom type="html").
  const bodies = [...block.matchAll(/<(content:encoded|content|description|summary)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => m[2] ?? "");
  let credit: string | null = null;
  for (const rawBody of bodies) {
    const body = rawBody.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
    const html = /&lt;img\b/i.test(body) ? decodeEntities(body) : body;
    for (const m of html.matchAll(/<img\b([^>]*)>/gi)) {
      const attrs = m[1] ?? "";
      if (tooSmall(num(attrs, "width"), num(attrs, "height"))) continue;
      const src = attr(attrs, "src") ?? attr(attrs, "data-src") ?? fromSrcset(attr(attrs, "srcset"));
      const found = accept(safeImageUrl(src, base), attr(attrs, "alt"));
      if (!found) continue;
      const after = html.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 1500);
      const fig = after.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i)?.[1];
      if (fig) {
        const attribution = fig.match(/class=["'][^"']*attribution[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? null;
        credit = cleanAlt(attribution);
      }
      return { found, credit };
    }
  }
  return { found: null, credit };
}

/** The image a feed item carries, or null when the feed has none. base = the item's link. */
export function imageFromFeedBlock(block: string, base: string): PulseImage | null {
  const media = mediaTags(block, "media:content", base);
  if (media) return { ...media, credit: null, via: "media" };
  const thumb = mediaTags(block, "media:thumbnail", base);
  if (thumb) return { ...thumb, credit: null, via: "thumbnail" };
  const enclosure = enclosures(block, base);
  if (enclosure) return { ...enclosure, credit: null, via: "enclosure" };
  const content = contentImages(block, base);
  if (content.found) return { ...content.found, credit: content.credit, via: "content" };
  return null;
}

/** Maps item link -> raw feed block, so an edition story can look up its own feed image. */
export function feedBlocksByLink(xml: string, linkOf: (block: string) => string | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const block of xml.match(/<(item|entry)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi) ?? []) {
    const link = linkOf(block);
    if (link && !out.has(link)) out.set(link, block);
  }
  return out;
}

function metaContent(head: string, keys: string[]): string | null {
  for (const key of keys) {
    for (const m of head.matchAll(/<meta\b([^>]*)>/gi)) {
      const attrs = m[1] ?? "";
      const name = (attr(attrs, "property") ?? attr(attrs, "name") ?? attr(attrs, "itemprop") ?? "").toLowerCase();
      if (name !== key) continue;
      const content = attr(attrs, "content");
      if (content) return content;
    }
  }
  return null;
}

function metaNumber(head: string, key: string): number | null {
  const value = metaContent(head, [key]);
  const n = value ? Number.parseInt(value, 10) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** og:image / twitter:image from an article's HTML. pageUrl resolves relative paths. */
export function imageFromHtml(html: string, pageUrl: string): PulseImage | null {
  const end = html.search(/<\/head>/i);
  const head = end >= 0 ? html.slice(0, end) : html.slice(0, 300_000);
  const width = metaNumber(head, "og:image:width");
  const height = metaNumber(head, "og:image:height");
  const candidates: { value: string | null; sized: boolean }[] = [
    { value: metaContent(head, ["og:image:secure_url"]), sized: true },
    { value: metaContent(head, ["og:image", "og:image:url"]), sized: true },
    { value: metaContent(head, ["twitter:image", "twitter:image:src"]), sized: false },
    { value: head.match(/<link\b[^>]*rel\s*=\s*["']image_src["'][^>]*>/i)?.[0].match(/href\s*=\s*["']([^"']+)["']/i)?.[1] ?? null, sized: false },
  ];
  for (const c of candidates) {
    if (!c.value) continue;
    if (c.sized && tooSmall(width, height)) continue;
    const found = accept(safeImageUrl(c.value, pageUrl), metaContent(head, ["og:image:alt", "twitter:image:alt"]));
    if (found) return { ...found, credit: null, via: "og" };
  }
  return null;
}
