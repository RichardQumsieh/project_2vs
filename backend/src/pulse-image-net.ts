/**
 * Network guard for Pulse photos: fetches article heads and image bytes from publisher sites
 * without letting a feed or a page point the server at private networks (SSRF).
 *
 * - https only, default port only, no credentials in the URL.
 * - The host name is resolved first and every address must be public (no loopback, private,
 *   link-local, CGNAT, multicast, reserved or IPv4-mapped private ranges).
 * - Redirects are followed by hand (max 3), re-checking each hop.
 * - Timeouts (~4 s for pages) and byte caps; bodies are streamed and cut off at the cap.
 */

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { PULSE_USER_AGENT } from "./pulse-sources.js";

export type LookupLike = (host: string) => Promise<{ address: string; family: number }[]>;
export type NetFetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal; redirect: "manual" }) => Promise<Response>;

const defaultLookup: LookupLike = (host) => lookup(host, { all: true, verbatim: true });

function ipv4Parts(ip: string): number[] | null {
  const parts = ip.split(".").map((p) => Number(p));
  return parts.length === 4 && parts.every((p) => Number.isInteger(p) && p >= 0 && p <= 255) ? parts : null;
}

export function isPublicIpv4(ip: string): boolean {
  const p = ipv4Parts(ip);
  if (!p) return false;
  const [a, b, c] = p as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 169 && b === 254) return false; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

export function isPublicIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isPublicIpv4(ip);
  if (family !== 6) return false;
  const lower = ip.toLowerCase();
  // IPv4-mapped / NAT64: judge the embedded IPv4.
  const mapped = lower.match(/^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPublicIpv4(mapped[1]!);
  const hexMapped = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const hi = Number.parseInt(hexMapped[1]!, 16);
    const lo = Number.parseInt(hexMapped[2]!, 16);
    return isPublicIpv4([hi >> 8, hi & 255, lo >> 8, lo & 255].join("."));
  }
  if (lower === "::" || lower === "::1") return false;
  const first = Number.parseInt(lower.split(":")[0] || "0", 16);
  if ((first & 0xfe00) === 0xfc00) return false; // unique local fc00::/7
  if ((first & 0xffc0) === 0xfe80) return false; // link-local fe80::/10
  if ((first & 0xff00) === 0xff00) return false; // multicast
  if (lower.startsWith("2001:db8")) return false;
  if (lower.startsWith("2001:0:") || lower.startsWith("2001::")) return false; // teredo
  if (lower.startsWith("2002:")) return false; // 6to4 can embed private IPv4
  return true;
}

/** Parses and checks a URL's syntax. Returns null when it may not be fetched. */
export function safeRemoteUrl(value: string, options: { allowHttp?: boolean } = {}): URL | null {
  try {
    const url = new URL(value);
    const http = url.protocol === "http:" && options.allowHttp === true;
    if (url.protocol !== "https:" && !http) return null;
    if (url.username || url.password) return null;
    if (url.port && url.port !== (http ? "80" : "443")) return null;
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan") || host.endsWith(".home.arpa")) return null;
    if (isIP(host) && !isPublicIp(host)) return null;
    if (!isIP(host) && !host.includes(".")) return null; // bare intranet names
    return url;
  } catch {
    return null;
  }
}

export async function hostIsPublic(host: string, lookupImpl: LookupLike = defaultLookup): Promise<boolean> {
  const bare = host.replace(/^\[|\]$/g, "");
  if (isIP(bare)) return isPublicIp(bare);
  try {
    const addresses = await lookupImpl(bare);
    return addresses.length > 0 && addresses.every((a) => isPublicIp(a.address));
  } catch {
    return false;
  }
}

export type GuardedResponse = { response: Response; url: string; done: () => void };

/**
 * GET with manual, checked redirects. The caller must read the body before the timeout and
 * call done() afterwards.
 */
export async function guardedGet(input: {
  url: string;
  accept: string;
  timeoutMs: number;
  fetchImpl?: NetFetch;
  lookupImpl?: LookupLike;
  maxRedirects?: number;
  /** Link previews may open plain http pages (still public addresses only). */
  allowHttp?: boolean;
}): Promise<GuardedResponse | null> {
  const fetchImpl = input.fetchImpl ?? (fetch as unknown as NetFetch);
  const check = (value: string) => safeRemoteUrl(value, { allowHttp: input.allowHttp });
  let current = check(input.url);
  // Some publishers (Nature) bounce first-time readers through a cookie check before the article.
  const cookies = new Map<string, string>();
  for (let hop = 0; current && hop <= (input.maxRedirects ?? 5); hop += 1) {
    if (!(await hostIsPublic(current.hostname, input.lookupImpl))) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), input.timeoutMs);
    let response: Response;
    const cookie = [...cookies.entries()].map(([k, v]) => k + "=" + v).join("; ");
    try {
      response = await fetchImpl(current.toString(), {
        headers: { "User-Agent": PULSE_USER_AGENT, Accept: input.accept, "Accept-Language": "en", ...(cookie ? { Cookie: cookie } : {}) },
        signal: controller.signal,
        redirect: "manual",
      });
    } catch {
      clearTimeout(timer);
      return null;
    }
    for (const line of response.headers.getSetCookie?.() ?? []) {
      const pair = line.split(";")[0] ?? "";
      const eq = pair.indexOf("=");
      if (eq > 0 && cookies.size < 20) cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    if (response.status >= 300 && response.status < 400) {
      clearTimeout(timer);
      const location = response.headers.get("location");
      void response.body?.cancel().catch(() => undefined);
      if (!location) return null;
      try {
        current = check(new URL(location, current).toString());
      } catch {
        return null;
      }
      continue;
    }
    if (!response.ok) {
      clearTimeout(timer);
      void response.body?.cancel().catch(() => undefined);
      return null;
    }
    return { response, url: current.toString(), done: () => clearTimeout(timer) };
  }
  return null;
}

/** Reads at most maxBytes, stopping early when stopWhen(text) is true (e.g. </head> seen). */
export async function readCapped(response: Response, maxBytes: number, stopWhen?: (text: string) => boolean): Promise<Uint8Array> {
  if (!response.body) {
    const all = new Uint8Array(await response.arrayBuffer());
    return all.byteLength > maxBytes ? all.slice(0, maxBytes) : all;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const room = maxBytes - total;
      const piece = value.byteLength > room ? value.slice(0, room) : value;
      chunks.push(piece);
      total += piece.byteLength;
      if (stopWhen) {
        text += decoder.decode(piece, { stream: true });
        if (stopWhen(text)) break;
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Simple concurrency limiter. */
export function createLimiter(max: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  const next = () => {
    active -= 1;
    queue.shift()?.();
  };
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= max) await new Promise<void>((resolve) => queue.push(resolve));
    active += 1;
    try {
      return await task();
    } finally {
      next();
    }
  };
}
