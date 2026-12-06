/**
 * fetch_url: read one public web page for Sophia, safely.
 *
 * - http(s) only, no credentials, default ports only.
 * - Every hop (including redirects) is resolved and refused when it points at
 *   a private, loopback, link-local or otherwise internal address (SSRF guard).
 * - Size, time and content-type limits; HTML becomes plain text.
 */

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { htmlToPlainText } from "./integrations/plain-text.js";
import { SearchError, type FetchLike } from "./sophia-search.js";

const MAX_BYTES = 1_500_000;
const MAX_TEXT = 6_000;
const MAX_REDIRECTS = 3;

export type PageResult = { url: string; title: string; description: string; text: string; truncated: boolean; site: string };

/** True for addresses a server must never fetch on a user's behalf. */
export function isInternalAddress(address: string): boolean {
  const v = isIP(address);
  if (v === 4) {
    const [a, b] = address.split(".").map(Number) as [number, number, number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) {
    const lower = address.toLowerCase();
    if (lower === "::" || lower === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isInternalAddress(mapped[1]!);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(lower) || lower.startsWith("64:ff9b:") || lower.startsWith("2001:db8");
  }
  return true;
}

export type Resolver = (hostname: string) => Promise<string[]>;

const defaultResolver: Resolver = async (hostname) => (await lookup(hostname, { all: true, verbatim: true })).map((entry) => entry.address);

/** Validate a URL for fetching; throws SearchError("fetch_blocked") when unsafe. */
export async function assertPublicUrl(raw: string, resolve: Resolver = defaultResolver): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SearchError("fetch_blocked", "That isn't a valid link.");
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) throw new SearchError("fetch_blocked", "Only public http(s) links can be read.");
  if (url.port && url.port !== "443" && url.port !== "80") throw new SearchError("fetch_blocked", "Links on unusual ports can't be read.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host || /^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host)) throw new SearchError("fetch_blocked", "Internal addresses can't be read.");
  const addresses = isIP(host) ? [host] : await resolve(host).catch(() => [] as string[]);
  if (addresses.length === 0) throw new SearchError("fetch_failed", "That site couldn't be found.");
  if (addresses.some(isInternalAddress)) throw new SearchError("fetch_blocked", "Internal addresses can't be read.");
  return url;
}

function meta(html: string, name: string) {
  const re = new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*>`, "i");
  const tag = re.exec(html)?.[0];
  const content = tag ? /content=["']([^"']*)["']/i.exec(tag)?.[1] : undefined;
  return content ? htmlToPlainText(content, 300).text : "";
}

/** Title, description and main text from an HTML document. Exported for tests. */
export function extractPage(html: string, url: string): Omit<PageResult, "url" | "site"> {
  const title = htmlToPlainText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "", 200).text || meta(html, "og:title");
  const description = meta(html, "description") || meta(html, "og:description");
  const main = /<(article|main)[^>]*>([\s\S]*?)<\/\1>/i.exec(html)?.[2] ?? /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html;
  const cleaned = main.replace(/<(nav|header|footer|aside|form|noscript)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const text = htmlToPlainText(cleaned, MAX_TEXT * 2).text.replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
  return { title: title || new URL(url).hostname, description, text: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT };
}

export async function fetchPage(raw: string, options: { fetch?: FetchLike; resolve?: Resolver; timeoutMs?: number } = {}): Promise<PageResult> {
  const fetchImpl = options.fetch ?? fetch;
  let current = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const url = await assertPublicUrl(current, options.resolve);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 12_000);
    let response: Response;
    try {
      response = await fetchImpl(url.toString(), {
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": "SophiaBot/1.0 (+https://sophia.apps.grok.bot)", Accept: "text/html,text/plain;q=0.9,*/*;q=0.1" },
      });
    } catch {
      clearTimeout(timer);
      throw new SearchError("fetch_failed", "The page didn't respond in time.");
    }
    try {
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) throw new SearchError("fetch_failed", "The page redirected nowhere.");
        current = new URL(location, url).toString();
        continue;
      }
      if (!response.ok) throw new SearchError("fetch_failed", `The page answered with HTTP ${response.status}.`);
      const type = (response.headers.get("content-type") ?? "").toLowerCase();
      if (type && !/text\/html|text\/plain|application\/xhtml|application\/json/.test(type)) throw new SearchError("fetch_failed", "That link isn't a readable page (it may be a file or video).");
      const declared = Number(response.headers.get("content-length") ?? "0");
      if (declared > MAX_BYTES) throw new SearchError("fetch_failed", "That page is too large to read.");
      const buffer = new Uint8Array(await response.arrayBuffer());
      const body = new TextDecoder("utf-8", { fatal: false }).decode(buffer.slice(0, MAX_BYTES));
      const site = url.hostname.replace(/^www\./, "");
      if (type.includes("text/plain") || type.includes("json")) {
        return { url: url.toString(), title: site, description: "", text: body.slice(0, MAX_TEXT), truncated: body.length > MAX_TEXT, site };
      }
      return { url: url.toString(), site, ...extractPage(body, url.toString()) };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new SearchError("fetch_failed", "Too many redirects.");
}
