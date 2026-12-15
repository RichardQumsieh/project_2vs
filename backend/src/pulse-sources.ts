import { imageFromFeedBlock } from "./pulse-images.js";
/**
 * Pulse: the daily innovation magazine. This file knows the sources and turns their
 * RSS / Atom / RDF feeds and the Hacker News API into small candidate items.
 *
 * Only official feeds and APIs are read. Each candidate keeps the title, link, source,
 * date and a short excerpt (at most EXCERPT_MAX characters), never the full article.
 */

export type PulseSectionId = "ai" | "space" | "health" | "climate" | "design" | "mena" | "science";

export const PULSE_SECTIONS: readonly PulseSectionId[] = ["ai", "space", "health", "climate", "design", "mena", "science"];

export type PulseSource = {
  id: string;
  name: string;
  /** Site the reader lands on; also used for the favicon. */
  domain: string;
  url: string;
  kind: "rss" | "hn";
  /** Section the editor should lean towards when the item is ambiguous. */
  hint: PulseSectionId;
  /** Most items kept from this feed per edition (keeps the AI prompt small). */
  take: number;
};

/** Every URL here was checked with curl (HTTP 200 with items) when Pulse was built. */
export const PULSE_SOURCES: readonly PulseSource[] = [
  { id: "mittr", name: "MIT Technology Review", domain: "technologyreview.com", url: "https://www.technologyreview.com/feed/", kind: "rss", hint: "ai", take: 6 },
  { id: "nature", name: "Nature", domain: "nature.com", url: "https://www.nature.com/nature.rss", kind: "rss", hint: "science", take: 6 },
  { id: "sd-tech", name: "ScienceDaily", domain: "sciencedaily.com", url: "https://www.sciencedaily.com/rss/top/technology.xml", kind: "rss", hint: "design", take: 5 },
  { id: "sd-health", name: "ScienceDaily", domain: "sciencedaily.com", url: "https://www.sciencedaily.com/rss/top/health.xml", kind: "rss", hint: "health", take: 4 },
  { id: "sd-env", name: "ScienceDaily", domain: "sciencedaily.com", url: "https://www.sciencedaily.com/rss/top/environment.xml", kind: "rss", hint: "climate", take: 4 },
  { id: "nasa", name: "NASA", domain: "nasa.gov", url: "https://www.nasa.gov/news-release/feed/", kind: "rss", hint: "space", take: 5 },
  { id: "esa", name: "ESA", domain: "esa.int", url: "https://www.esa.int/rssfeed/Our_Activities/Space_Science", kind: "rss", hint: "space", take: 3 },
  { id: "ieee", name: "IEEE Spectrum", domain: "spectrum.ieee.org", url: "https://spectrum.ieee.org/feeds/feed.rss", kind: "rss", hint: "design", take: 6 },
  { id: "conv-tech", name: "The Conversation", domain: "theconversation.com", url: "https://theconversation.com/global/technology/articles.atom", kind: "rss", hint: "ai", take: 3 },
  { id: "conv-env", name: "The Conversation", domain: "theconversation.com", url: "https://theconversation.com/global/environment/articles.atom", kind: "rss", hint: "climate", take: 3 },
  { id: "arxiv-ai", name: "arXiv", domain: "arxiv.org", url: "https://rss.arxiv.org/rss/cs.AI", kind: "rss", hint: "ai", take: 4 },
  { id: "wamda", name: "Wamda", domain: "wamda.com", url: "https://www.wamda.com/feed", kind: "rss", hint: "mena", take: 5 },
  { id: "hn", name: "Hacker News", domain: "news.ycombinator.com", url: "https://hacker-news.firebaseio.com/v0/topstories.json", kind: "hn", hint: "design", take: 6 },
];

export const EXCERPT_MAX = 300;
export const TITLE_MAX = 200;
/** Items older than this are not news any more. */
export const MAX_AGE_MS = 4 * 24 * 60 * 60 * 1000;
const FEED_MAX_BYTES = 2_500_000;
const FEED_TIMEOUT_MS = 12_000;
export const PULSE_USER_AGENT = "SophiaPulse/1.0 (+https://sophia-build.com; daily innovation digest; titles and links only)";

export type PulseCandidate = {
  /** Stable id: a short hash of the link. */
  id: string;
  title: string;
  link: string;
  sourceId: string;
  sourceName: string;
  domain: string;
  hint: PulseSectionId;
  publishedAt: string | null;
  excerpt: string;
  /** Image carried by the feed item itself, when it has one (see pulse-images.ts). */
  image?: PulseCandidateImage | null;
};

export type PulseCandidateImage = { url: string; alt: string | null; credit: string | null; via: "media" | "thumbnail" | "enclosure" | "content" | "og" };

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "\u2019", lsquo: "\u2018",
  rdquo: "\u201d", ldquo: "\u201c", mdash: "\u2014", ndash: "\u2013", hellip: "\u2026", eacute: "\u00e9",
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** Strips CDATA, tags and entities, collapses whitespace. Tags are removed twice because entity-escaped HTML decodes into tags. */
export function plainText(value: string): string {
  let text = value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  text = text.replace(/<(script|style|figure|figcaption)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ");
  text = decodeEntities(text);
  text = text.replace(/<(script|style|figure|figcaption)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ");
  return text.replace(/\s+/g, " ").trim();
}

export function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  const cut = value.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "") + "\u2026";
}

function tag(block: string, name: string): string | null {
  const match = block.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i"));
  return match ? match[1] ?? "" : null;
}

function atomLink(block: string): string | null {
  const links = [...block.matchAll(/<link\b([^>]*)\/?>/gi)].map((m) => m[1] ?? "");
  const pick = links.find((attrs) => /rel=["']alternate["']/i.test(attrs)) ?? links.find((attrs) => !/rel=/i.test(attrs)) ?? links[0];
  const href = pick?.match(/href=["']([^"']+)["']/i)?.[1];
  return href ? decodeEntities(href) : null;
}

export function safeLink(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    url.protocol = "https:";
    return url.toString();
  } catch {
    return null;
  }
}

/** FNV-1a, base36. Stable across processes, enough for de-duplication. */
export function itemId(link: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < link.length; i += 1) {
    hash ^= link.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  let second = 0x1b873593;
  for (let i = link.length - 1; i >= 0; i -= 1) {
    second ^= link.charCodeAt(i);
    second = Math.imul(second, 0x5bd1e995) >>> 0;
  }
  return "p" + hash.toString(36) + second.toString(36);
}

function parseDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(plainText(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** arXiv descriptions start with "arXiv:2612.17398v1 Announce Type: new Abstract:". */
function tidyExcerpt(sourceId: string, text: string) {
  let out = text;
  if (sourceId.startsWith("arxiv")) out = out.replace(/^arXiv:\S+\s+Announce Type:\s*\S+\s*/i, "").replace(/^Abstract:\s*/i, "");
  out = out.replace(/^This story originally appeared in [^.]*\.\s*(To get stories like this[^.]*\.)?\s*/i, "");
  // Nature's feed has no abstract, only "Nature, Published online: <date>; doi:...". Keep the title alone.
  if (/^Nature,\s*Published online/i.test(out)) return "";
  return out;
}

/** Housekeeping posts, not stories. */
const TITLE_EXCLUDE = /^(author correction|publisher correction|retraction note|correction:|editorial expression of concern|the download:)/i;

/** Parses RSS 2.0, RSS 1.0 (RDF) and Atom. Never throws; bad input yields []. */
export function parseFeed(xml: string, source: PulseSource): PulseCandidate[] {
  const out: PulseCandidate[] = [];
  const blocks = xml.match(/<(item|entry)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi) ?? [];
  for (const block of blocks) {
    const title = plainText(tag(block, "title") ?? "");
    const rawLink = tag(block, "link");
    const link = safeLink(rawLink && rawLink.trim() ? plainText(rawLink) : atomLink(block) ?? block.match(/rdf:about=["']([^"']+)["']/i)?.[1] ?? null);
    if (!title || !link || TITLE_EXCLUDE.test(title)) continue;
    const body = tag(block, "description") ?? tag(block, "summary") ?? tag(block, "content") ?? tag(block, "content:encoded") ?? "";
    const excerpt = clip(tidyExcerpt(source.id, plainText(body)), EXCERPT_MAX);
    const publishedAt = parseDate(tag(block, "pubDate") ?? tag(block, "published") ?? tag(block, "dc:date") ?? tag(block, "updated"));
    out.push({
      id: itemId(link),
      title: clip(title, TITLE_MAX),
      link,
      sourceId: source.id,
      sourceName: source.name,
      domain: source.domain,
      hint: source.hint,
      publishedAt,
      excerpt,
      image: imageFromFeedBlock(block, link),
    });
  }
  return out;
}

/** Hacker News is mostly not about innovation; keep stories that clearly are, with real traction. */
const HN_INNOVATION = /\b(ai|llm|model|robot\w*|space|nasa|rocket|satellite|battery|batteries|solar|fusion|climate|energy|carbon|quantum|chip|semiconductor|biotech|gene|crispr|vaccine|medical|health|brain|neuro|open[- ]source|research|scientists?|physics|telescope|material|drone|ev|electric|launch|invent\w*|breakthrough|discover\w*|startup|design)\b/i;
const HN_EXCLUDE = /\b(ask hn|who is hiring|hiring|layoffs?|lawsuit|sued|politic\w*|election|trump|war|killed|dies|died|crypto scam)\b/i;

export function isInnovationStory(story: { title?: string; score?: number; url?: string; type?: string; dead?: boolean; deleted?: boolean }) {
  if (!story || story.type !== "story" || story.dead || story.deleted || !story.url || !story.title) return false;
  if ((story.score ?? 0) < 80) return false;
  return HN_INNOVATION.test(story.title) && !HN_EXCLUDE.test(story.title);
}

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

async function getText(fetchImpl: FetchLike, url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      headers: { "User-Agent": PULSE_USER_AGENT, Accept: "application/rss+xml, application/atom+xml, application/xml, application/json;q=0.9, */*;q=0.5" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("status " + response.status);
    const text = await response.text();
    return text.length > FEED_MAX_BYTES ? text.slice(0, FEED_MAX_BYTES) : text;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHackerNews(fetchImpl: FetchLike, source: PulseSource): Promise<PulseCandidate[]> {
  const ids = JSON.parse(await getText(fetchImpl, source.url)) as unknown;
  if (!Array.isArray(ids)) return [];
  const top = ids.filter((id): id is number => Number.isInteger(id)).slice(0, 40);
  const stories = await Promise.all(top.map(async (id) => {
    try {
      return JSON.parse(await getText(fetchImpl, "https://hacker-news.firebaseio.com/v0/item/" + id + ".json")) as { id: number; title?: string; url?: string; score?: number; time?: number; type?: string; dead?: boolean; deleted?: boolean };
    } catch {
      return null;
    }
  }));
  const out: PulseCandidate[] = [];
  for (const story of stories) {
    if (!story || !isInnovationStory(story)) continue;
    const link = safeLink(story.url);
    if (!link) continue;
    let host = "";
    try { host = new URL(link).hostname.replace(/^www\./, ""); } catch { host = ""; }
    out.push({
      id: itemId(link),
      title: clip(plainText(story.title ?? ""), TITLE_MAX),
      link,
      sourceId: source.id,
      sourceName: host ? "Hacker News · " + host : source.name,
      domain: host || source.domain,
      hint: source.hint,
      publishedAt: story.time ? new Date(story.time * 1000).toISOString() : null,
      excerpt: clip("Trending on Hacker News with " + (story.score ?? 0) + " points.", EXCERPT_MAX),
    });
  }
  return out;
}

export type GatherResult = {
  candidates: PulseCandidate[];
  sources: { id: string; ok: boolean; count: number }[];
};

/**
 * Fetches every source in parallel, drops old and duplicate items, and keeps the newest
 * \`take\` per source. A failing source is skipped, never fatal.
 */
export async function gatherPulseCandidates(input: { fetchImpl?: FetchLike; now: Date; sources?: readonly PulseSource[] }): Promise<GatherResult> {
  const fetchImpl = input.fetchImpl ?? (fetch as unknown as FetchLike);
  const sources = input.sources ?? PULSE_SOURCES;
  const results = await Promise.all(sources.map(async (source) => {
    try {
      const items = source.kind === "hn" ? await fetchHackerNews(fetchImpl, source) : parseFeed(await getText(fetchImpl, source.url), source);
      return { source, items, ok: true };
    } catch {
      return { source, items: [] as PulseCandidate[], ok: false };
    }
  }));
  const seen = new Set<string>();
  const seenTitles = new Set<string>();
  const candidates: PulseCandidate[] = [];
  const report: GatherResult["sources"] = [];
  const cutoff = input.now.getTime() - MAX_AGE_MS;
  for (const { source, items, ok } of results) {
    const fresh = items
      .filter((item) => !item.publishedAt || (Date.parse(item.publishedAt) >= cutoff && Date.parse(item.publishedAt) <= input.now.getTime() + 36e5))
      .sort((a, b) => (b.publishedAt ? Date.parse(b.publishedAt) : 0) - (a.publishedAt ? Date.parse(a.publishedAt) : 0));
    let kept = 0;
    for (const item of fresh) {
      if (kept >= source.take) break;
      const titleKey = item.title.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, " ").trim();
      if (seen.has(item.id) || seenTitles.has(titleKey)) continue;
      seen.add(item.id);
      seenTitles.add(titleKey);
      candidates.push(item);
      kept += 1;
    }
    report.push({ id: source.id, ok, count: kept });
  }
  return { candidates, sources: report };
}
