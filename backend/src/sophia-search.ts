/**
 * Sophia's live search: the latest X posts, web and news results, and reading
 * one page.
 *
 * - X and web search prefer xAI's own server-side agent tools (`x_search`,
 *   `web_search` on the Responses API) when the configured model endpoint is
 *   xAI. Web and news fall back to the Brave Search API.
 * - Every result must be backed by a URL the search provider actually returned
 *   (xAI `citations` / `url_citation` annotations, or a Brave result). Anything
 *   the model wrote that no citation backs is dropped, so Sophia cannot invent
 *   posts. Engagement numbers come from the search and are marked approximate.
 * - Pure parsing is exported for tests; network calls take an injectable fetch.
 */

import { meterUsage } from "./usage-meter.js";
import { htmlToPlainText } from "./integrations/plain-text.js";

export type SearchKind = "web" | "news" | "x";

export type SearchItem = {
  title: string;
  url: string;
  /** Site name or "X". */
  source: string;
  /** ISO time when known (posted / published), else null. */
  publishedAt: string | null;
  snippet: string;
  author?: string | null;
  handle?: string | null;
  metrics?: { likes?: number; reposts?: number; replies?: number; views?: number } | null;
};

export type SearchResult = {
  kind: SearchKind;
  query: string;
  provider: "xai" | "brave";
  items: SearchItem[];
  /** One or two sentences the search model wrote, only from cited results. */
  summary: string | null;
  /** True when engagement numbers were reported by the search model (approximate). */
  approximateMetrics: boolean;
  note?: string;
};

export class SearchError extends Error {
  constructor(public code: "search_unconfigured" | "search_failed" | "search_empty" | "fetch_blocked" | "fetch_failed", message: string) {
    super(message);
    this.name = "SearchError";
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type SearchConfig = {
  provider: "auto" | "xai" | "brave" | "off";
  xai?: { apiKey?: string; baseUrl?: string; model?: string } | null;
  braveKey?: string | null;
  fetch?: FetchLike;
  timeoutMs?: number;
  now?: () => Date;
};

const MAX_ITEMS = 8;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown, max = 400) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function num(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.round(value);
  if (typeof value === "string" && /^\d[\d,.]*[kKmM]?$/.test(value.trim())) {
    const text = value.trim().replace(/,/g, "");
    const scale = /k$/i.test(text) ? 1_000 : /m$/i.test(text) ? 1_000_000 : 1;
    const parsed = Number.parseFloat(text) * scale;
    return Number.isFinite(parsed) ? Math.round(parsed) : undefined;
  }
  return undefined;
}

/** https only, no credentials. Returns the normalised href or null. */
export function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** The numeric status id of an X/Twitter post URL, or null. */
export function xStatusId(url: string): string | null {
  const match = /^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:[A-Za-z0-9_]{1,15}|i(?:\/web)?)\/status(?:es)?\/(\d{5,25})/.exec(url);
  return match ? match[1]! : null;
}

/** Canonical key so x.com/i/status/1 and twitter.com/jensen/status/1 match. */
export function citationKey(url: string): string {
  const id = xStatusId(url);
  if (id) return `x:${id}`;
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    const path = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.hostname.replace(/^www\./, "").toLowerCase()}${path}${parsed.search}`;
  } catch {
    return url;
  }
}

function isoTime(value: unknown, now: Date): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  // A "post" from the future is a model mistake; ignore the time rather than trust it.
  if (parsed > now.getTime() + 36 * 3_600_000) return null;
  return new Date(parsed).toISOString();
}

// ------------------------------------------------------------------ xAI ----

/** Text plus every URL the provider says it cited, from a Responses API body. */
export function readResponsesOutput(payload: unknown): { text: string; citations: Map<string, { url: string; title: string | null }> } {
  const citations = new Map<string, { url: string; title: string | null }>();
  const add = (rawUrl: unknown, title: unknown) => {
    const url = safeHttpsUrl(rawUrl);
    if (!url) return;
    const key = citationKey(url);
    const existing = citations.get(key);
    const cleanTitle = str(title, 200) || null;
    if (!existing || (!existing.title && cleanTitle)) citations.set(key, { url: existing?.url ?? url, title: cleanTitle ?? existing?.title ?? null });
  };
  let text = "";
  if (!isRecord(payload)) return { text, citations };
  if (Array.isArray(payload.citations)) {
    for (const entry of payload.citations) {
      if (typeof entry === "string") add(entry, null);
      else if (isRecord(entry)) add(entry.url, entry.title);
    }
  }
  if (typeof payload.output_text === "string") text = payload.output_text;
  if (Array.isArray(payload.output)) {
    const parts: string[] = [];
    for (const item of payload.output) {
      if (!isRecord(item) || !Array.isArray(item.content)) continue;
      for (const content of item.content) {
        if (!isRecord(content)) continue;
        if (typeof content.text === "string" && (content.type === "output_text" || content.type === "text")) parts.push(content.text);
        if (Array.isArray(content.annotations)) {
          for (const annotation of content.annotations) {
            if (isRecord(annotation) && (annotation.type === "url_citation" || typeof annotation.url === "string")) add(annotation.url, annotation.title);
          }
        }
      }
    }
    if (parts.length > 0) text = parts.join("\n");
  }
  return { text, citations };
}

function extractJsonObject(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1]! : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Turn the search model's JSON into result items, keeping only items whose URL
 * the provider cited. When the model's list is unusable but citations exist,
 * the citations themselves become (title + link) results.
 */
export function itemsFromXaiOutput(kind: SearchKind, text: string, citations: Map<string, { url: string; title: string | null }>, now: Date, max = MAX_ITEMS) {
  const parsed = extractJsonObject(text);
  const record = isRecord(parsed) ? parsed : {};
  const rows = Array.isArray(record.results) ? record.results : [];
  const items: SearchItem[] = [];
  const used = new Set<string>();
  let anyMetrics = false;
  for (const row of rows) {
    if (!isRecord(row) || items.length >= max) continue;
    const url = safeHttpsUrl(row.url);
    if (!url) continue;
    const key = citationKey(url);
    const cited = citations.get(key);
    if (!cited || used.has(key)) continue;
    if (kind === "x" && !xStatusId(url)) continue;
    used.add(key);
    const handle = str(row.handle, 30).replace(/^@/, "") || null;
    const metrics = kind === "x"
      ? { likes: num(row.likes), reposts: num(row.reposts ?? row.retweets), replies: num(row.replies), views: num(row.views) }
      : null;
    if (metrics && Object.values(metrics).some((value) => value !== undefined)) anyMetrics = true;
    const snippet = str(row.text ?? row.snippet ?? row.summary, 600);
    items.push({
      title: kind === "x" ? (str(row.author, 80) || (handle ? `@${handle}` : "Post on X")) : (str(row.title, 200) || cited.title || hostOf(url)),
      url: kind === "x" ? `https://x.com/${handle ?? "i"}/status/${xStatusId(url)}` : url,
      source: kind === "x" ? "X" : str(row.source, 60) || hostOf(url),
      publishedAt: isoTime(row.posted_at ?? row.published_at ?? row.date, now),
      snippet,
      author: str(row.author, 80) || null,
      handle,
      metrics: metrics && Object.values(metrics).some((value) => value !== undefined) ? metrics : null,
    });
  }
  if (items.length === 0) {
    for (const [key, cited] of citations) {
      if (items.length >= max) break;
      if (kind === "x" && !key.startsWith("x:")) continue;
      items.push({
        title: cited.title || (kind === "x" ? "Post on X" : hostOf(cited.url)),
        url: cited.url,
        source: kind === "x" ? "X" : hostOf(cited.url),
        publishedAt: null,
        snippet: "",
        author: null,
        handle: null,
        metrics: null,
      });
    }
  }
  const summary = str(record.summary, 600) || null;
  return { items, summary: items.length > 0 ? summary : null, approximateMetrics: anyMetrics };
}

export type XSearchInput = { query?: string; handles?: string[]; fromDate?: string; toDate?: string; max?: number };
export type WebSearchInput = { query: string; recency?: "day" | "week" | "month" | "year" | "any"; news?: boolean; max?: number; country?: string };

function responsesUrl(baseUrl: string) {
  const url = new URL(baseUrl);
  if (url.protocol !== "https:" || url.username || url.password) throw new SearchError("search_unconfigured", "The model base URL must be https.");
  url.pathname = `${url.pathname.replace(/\/$/, "")}/responses`;
  url.search = "";
  return url.toString();
}

export function xaiSearchSupported(config: SearchConfig) {
  if (!config.xai?.apiKey || !config.xai.baseUrl) return false;
  try {
    return /(^|\.)x\.ai$/i.test(new URL(config.xai.baseUrl).hostname);
  } catch {
    return false;
  }
}

function isoDay(date: Date) {
  return date.toISOString().slice(0, 10);
}

/** The Responses API request for one live search. Exported for tests. */
export function buildXaiSearchRequest(kind: SearchKind, input: XSearchInput & Partial<WebSearchInput>, model: string, now: Date) {
  const max = Math.max(1, Math.min(MAX_ITEMS, input.max ?? 6));
  const tool: Record<string, unknown> = kind === "x" ? { type: "x_search" } : { type: "web_search" };
  if (kind === "x") {
    const handles = (input.handles ?? []).map((handle) => handle.replace(/^@/, "").trim()).filter((handle) => /^[A-Za-z0-9_]{1,15}$/.test(handle)).slice(0, 10);
    if (handles.length > 0) tool.allowed_x_handles = handles;
    const from = input.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(input.fromDate) ? input.fromDate : isoDay(new Date(now.getTime() - 14 * 86_400_000));
    tool.from_date = from;
    if (input.toDate && /^\d{4}-\d{2}-\d{2}$/.test(input.toDate) && input.toDate > from) tool.to_date = input.toDate;
  }
  const shape = kind === "x"
    ? `{"summary":"one or two sentences","results":[{"url":"https://x.com/<handle>/status/<id>","author":"display name","handle":"handle without @","posted_at":"ISO 8601","text":"the post text, verbatim, max 280 chars","likes":0,"reposts":0,"replies":0,"views":0}]}`
    : `{"summary":"one or two sentences","results":[{"url":"https://...","title":"page title","source":"site name","published_at":"ISO 8601 or empty","snippet":"what the page says, max 300 chars"}]}`;
  const want = kind === "x"
    ? `Find the most recent X posts${input.handles?.length ? ` by ${input.handles.map((handle) => `@${handle.replace(/^@/, "")}`).join(", ")}` : ""}${input.query ? ` about: ${input.query}` : ""}. Newest first.`
    : `${kind === "news" ? "Find the latest news" : "Search the web"} for: ${input.query}.${input.recency && input.recency !== "any" ? ` Prefer results from the last ${input.recency}.` : ""}`;
  return {
    model,
    input: [
      {
        role: "system",
        content: [
          `You are a search backend. Today is ${isoDay(now)}. Use the ${kind === "x" ? "x_search" : "web_search"} tool, then answer with ONLY one JSON object, no prose:`,
          shape,
          `At most ${max} results. Only include items you actually found with the tool, with their real URLs. Never invent posts, quotes, numbers or URLs. Leave a number out when you did not see it. If nothing was found, return {"summary":"","results":[]}.`,
        ].join("\n"),
      },
      { role: "user", content: want },
    ],
    tools: [tool],
    max_output_tokens: 2_000,
    store: false,
  };
}

async function timedFetch(fetchImpl: FetchLike, url: string, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function xaiSearch(kind: SearchKind, input: XSearchInput & Partial<WebSearchInput>, config: SearchConfig): Promise<SearchResult> {
  if (!xaiSearchSupported(config)) throw new SearchError("search_unconfigured", "xAI search isn't configured on this server.");
  meterUsage({ feature: "search:" + kind, kind: "search" });
  const now = config.now?.() ?? new Date();
  const body = buildXaiSearchRequest(kind, input, config.xai!.model || "grok-4.7", now);
  const response = await timedFetch(config.fetch ?? fetch, responsesUrl(config.xai!.baseUrl!), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.xai!.apiKey}` },
    body: JSON.stringify(body),
  }, config.timeoutMs ?? 60_000);
  if (!response.ok) {
    throw new SearchError("search_failed", `Live search failed (HTTP ${response.status}).`);
  }
  const payload = await response.json().catch(() => null);
  const output = readResponsesOutput(payload);
  const parsed = itemsFromXaiOutput(kind, output.text, output.citations, now, input.max ?? 6);
  return {
    kind,
    query: input.query ?? (input.handles ?? []).map((handle) => `@${handle.replace(/^@/, "")}`).join(" "),
    provider: "xai",
    items: parsed.items,
    summary: parsed.summary,
    approximateMetrics: parsed.approximateMetrics,
  };
}

// ---------------------------------------------------------------- Brave ----

const BRAVE_FRESHNESS: Record<string, string> = { day: "pd", week: "pw", month: "pm", year: "py" };

/** Brave `age` is like "2 hours ago" or a date; `page_age` is ISO. */
export function parseBraveResults(kind: "web" | "news", payload: unknown, now: Date, max = MAX_ITEMS): SearchItem[] {
  if (!isRecord(payload)) return [];
  const list = kind === "news"
    ? Array.isArray(payload.results) ? payload.results : []
    : isRecord(payload.web) && Array.isArray(payload.web.results) ? payload.web.results : [];
  const seen = new Set<string>();
  const items: SearchItem[] = [];
  for (const row of list) {
    if (!isRecord(row) || items.length >= max) continue;
    const url = safeHttpsUrl(row.url);
    const title = str(row.title, 200).replace(/<\/?strong>/g, "");
    if (!url || !title) continue;
    const key = citationKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    const meta = isRecord(row.meta_url) ? row.meta_url : {};
    const profile = isRecord(row.profile) ? row.profile : {};
    items.push({
      title,
      url,
      source: str(profile.name, 60) || str(meta.hostname, 80).replace(/^www\./, "") || hostOf(url),
      publishedAt: isoTime(row.page_age, now) ?? isoTime(row.age, now),
      snippet: htmlToPlainText(str(row.description, 800), 400).text,
      author: null,
      handle: null,
      metrics: null,
    });
  }
  return items;
}

export async function braveSearch(input: WebSearchInput, config: SearchConfig): Promise<SearchResult> {
  if (!config.braveKey) throw new SearchError("search_unconfigured", "Web search isn't configured on this server (set BRAVE_SEARCH_API_KEY).");
  const kind = input.news ? "news" : "web";
  meterUsage({ feature: "search:" + kind, kind: "search" });
  const url = new URL(`https://api.search.brave.com/res/v1/${kind === "news" ? "news" : "web"}/search`);
  url.searchParams.set("q", input.query.slice(0, 380));
  url.searchParams.set("count", String(Math.max(1, Math.min(MAX_ITEMS, input.max ?? 6))));
  if (input.recency && BRAVE_FRESHNESS[input.recency]) url.searchParams.set("freshness", BRAVE_FRESHNESS[input.recency]!);
  if (input.country && /^[A-Za-z]{2}$/.test(input.country)) url.searchParams.set("country", input.country.toUpperCase());
  url.searchParams.set("safesearch", "moderate");
  const response = await timedFetch(config.fetch ?? fetch, url.toString(), {
    headers: { Accept: "application/json", "X-Subscription-Token": config.braveKey },
  }, config.timeoutMs ?? 15_000);
  if (!response.ok) throw new SearchError("search_failed", `Web search failed (HTTP ${response.status}).`);
  const payload = await response.json().catch(() => null);
  const now = config.now?.() ?? new Date();
  return { kind, query: input.query, provider: "brave", items: parseBraveResults(kind, payload, now, input.max ?? 6), summary: null, approximateMetrics: false };
}

// ------------------------------------------------------------ dispatcher ---

export function searchAvailability(config: SearchConfig) {
  if (config.provider === "off") return { web: false, x: false };
  const xai = config.provider !== "brave" && xaiSearchSupported(config);
  const brave = config.provider !== "xai" && Boolean(config.braveKey);
  return { web: xai || brave, x: xai || brave };
}

export async function searchWeb(input: WebSearchInput, config: SearchConfig): Promise<SearchResult> {
  if (config.provider === "off") throw new SearchError("search_unconfigured", "Live search is switched off on this server.");
  const kind: SearchKind = input.news ? "news" : "web";
  let firstError: unknown = null;
  if (config.provider !== "brave" && xaiSearchSupported(config)) {
    try {
      const result = await xaiSearch(kind, input, config);
      if (result.items.length > 0 || !config.braveKey || config.provider === "xai") return result;
    } catch (error) {
      firstError = error;
      if (config.provider === "xai" || !config.braveKey) throw error;
    }
  }
  if (config.provider !== "xai" && config.braveKey) return braveSearch(input, config);
  throw firstError ?? new SearchError("search_unconfigured", "Live search isn't configured on this server. Set SOPHIA_MODEL_API_KEY (xAI) or BRAVE_SEARCH_API_KEY.");
}

export async function searchX(input: XSearchInput, config: SearchConfig): Promise<SearchResult> {
  if (config.provider === "off") throw new SearchError("search_unconfigured", "Live search is switched off on this server.");
  if (config.provider !== "brave" && xaiSearchSupported(config)) {
    try {
      return await xaiSearch("x", input, config);
    } catch (error) {
      if (config.provider === "xai" || !config.braveKey) throw error;
    }
  }
  if (config.provider !== "xai" && config.braveKey) {
    // Without xAI, the best honest fallback is the web index of x.com, which lags.
    const who = (input.handles ?? []).map((handle) => `from:${handle.replace(/^@/, "")} OR "@${handle.replace(/^@/, "")}"`).join(" ");
    const result = await braveSearch({ query: `site:x.com ${who} ${input.query ?? ""}`.trim(), recency: "week", max: input.max }, config);
    return { ...result, kind: "x", note: "These come from a web index of x.com, not X's live feed, so the newest posts may be missing." };
  }
  throw new SearchError("search_unconfigured", "X search needs the xAI API (SOPHIA_MODEL_API_KEY with the api.x.ai base URL).");
}

/** Compact, model-facing view of a result (the phone gets the full items). */
export function searchToolData(result: SearchResult) {
  return {
    provider: result.provider,
    kind: result.kind,
    query: result.query,
    results: result.items.map((item, index) => ({
      n: index + 1,
      title: item.title,
      url: item.url,
      source: item.source,
      time: item.publishedAt,
      ...(item.handle ? { handle: `@${item.handle}` } : {}),
      text: item.snippet,
      ...(item.metrics ? { metrics: item.metrics } : {}),
    })),
    ...(result.summary ? { search_summary: result.summary } : {}),
    ...(result.approximateMetrics ? { metrics_note: "engagement numbers are approximate, as reported by search" } : {}),
    ...(result.note ? { note: result.note } : {}),
  };
}
