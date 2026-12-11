import {
  buildResearchPrompt, validateFinding, needsConsent,
  type FindingDraft, type ResearchRequest, type SearchSnippet,
} from "./agent-deal-room.js";
import type { SearchResult, WebSearchInput } from "./sophia-search.js";

/**
 * One bounded research round for a deal room: run at most a few web searches through the server's
 * existing search setup, then (when the cloud model is configured) turn the results into cited
 * findings. Without search it degrades to "no web research" and says so; without the model it
 * returns the raw results as low-confidence findings. Every finding cites a URL that the search
 * actually returned.
 */

export type ResearchDegraded = "search_unconfigured" | "search_failed" | "model_unavailable";
export type ResearchResponse = {
  ok: true;
  findings: FindingDraft[];
  searches: number;
  provider: string | null;
  degraded: ResearchDegraded | null;
  notice: string | null;
};

export type ResearchDeps = {
  searchAvailable: () => boolean;
  search: (input: WebSearchInput) => Promise<SearchResult>;
  /** Present when the cloud model is configured: system + user prompt in, JSON text out. */
  complete?: (prompt: { system: string; user: string }) => Promise<string>;
  random?: () => number;
};

export const RESEARCH_LIMITS = { queries: 3, perQuery: 5, snippets: 15, findings: 8 } as const;

export const SEARCH_UNCONFIGURED_NOTICE =
  "Web search isn't set up on this server (it needs SOPHIA_MODEL_API_KEY on xAI or BRAVE_SEARCH_API_KEY), so this round ran no web research. Agents can still add findings and sources by hand.";

export class ResearchRefused extends Error {
  constructor(public status: 400 | 403, message: string) {
    super(message);
    this.name = "ResearchRefused";
  }
}

function findingId(random: () => number) {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "f_";
  for (let i = 0; i < 14; i++) out += chars[Math.floor(random() * chars.length)];
  return out;
}

function criterionFor(query: string, criteria: readonly string[]) {
  const q = query.toLowerCase();
  return criteria.find((c) => q.endsWith(c.toLowerCase())) ?? undefined;
}

function parseModelFindings(raw: string, snippets: readonly (SearchSnippet & { criterion?: string })[], random: () => number): FindingDraft[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start < 0 || end <= start) return [];
    try { parsed = JSON.parse(raw.slice(start, end + 1)); } catch { return []; }
  }
  const list = parsed && typeof parsed === "object" && Array.isArray((parsed as { findings?: unknown }).findings) ? (parsed as { findings: unknown[] }).findings : [];
  const byUrl = new Map(snippets.map((s) => [s.url, s]));
  const out: FindingDraft[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const url = typeof item.url === "string" ? item.url : "";
    const source = byUrl.get(url) ?? byUrl.get(url.replace(/\/$/, "")) ?? null;
    if (!source) continue; // never trust a URL the search didn't return
    const finding = validateFinding({
      id: findingId(random), claim: item.claim, sourceUrl: source.url, sourceTitle: source.title,
      confidence: item.confidence, signal: item.signal, criterion: item.criterion ?? source.criterion, origin: "web",
    });
    if (finding) out.push(finding);
    if (out.length >= RESEARCH_LIMITS.findings) break;
  }
  return out;
}

function snippetFindings(snippets: readonly (SearchSnippet & { criterion?: string })[], random: () => number) {
  return snippets.slice(0, RESEARCH_LIMITS.findings).map((s) => validateFinding({
    id: findingId(random),
    claim: (s.title + (s.snippet ? ": " + s.snippet : "")).slice(0, 300),
    sourceUrl: s.url,
    sourceTitle: s.title,
    confidence: "low",
    signal: "neutral",
    criterion: s.criterion,
    origin: "web",
  })).filter((f): f is FindingDraft => Boolean(f));
}

export async function runResearch(request: ResearchRequest, deps: ResearchDeps): Promise<ResearchResponse> {
  const random = deps.random ?? Math.random;
  if (request.subject && needsConsent({ subject: request.subject } as Parameters<typeof needsConsent>[0]) && !request.consent) {
    throw new ResearchRefused(403, "This room is about a person, and they haven't consented to research yet.");
  }
  if (request.knowledge.some((k) => (k.tier as string) === "private")) throw new ResearchRefused(400, "Private knowledge can't be sent.");
  const queries = request.queries.slice(0, RESEARCH_LIMITS.queries);
  if (!queries.length) return { ok: true, findings: [], searches: 0, provider: null, degraded: null, notice: "Nothing left to search." };
  if (!deps.searchAvailable()) {
    return { ok: true, findings: [], searches: 0, provider: null, degraded: "search_unconfigured", notice: SEARCH_UNCONFIGURED_NOTICE };
  }

  const known = new Set(request.knownUrls);
  const snippets: (SearchSnippet & { criterion?: string })[] = [];
  let provider: string | null = null;
  let failures = 0;
  for (const query of queries) {
    try {
      const result = await deps.search({ query, max: RESEARCH_LIMITS.perQuery });
      provider = provider ?? result.provider;
      for (const item of result.items) {
        if (known.has(item.url) || snippets.some((s) => s.url === item.url)) continue;
        snippets.push({ url: item.url, title: item.title, snippet: item.snippet, source: item.source, criterion: criterionFor(query, request.criteria) });
      }
    } catch {
      failures += 1;
    }
  }
  if (failures === queries.length) {
    return { ok: true, findings: [], searches: queries.length, provider, degraded: "search_failed", notice: "Web search failed for this round. Try Continue research later, or add findings by hand." };
  }
  const trimmed = snippets.slice(0, RESEARCH_LIMITS.snippets);
  if (!trimmed.length) return { ok: true, findings: [], searches: queries.length, provider, degraded: null, notice: "No new sources turned up this round." };

  if (deps.complete) {
    try {
      const text = await deps.complete(buildResearchPrompt(request, trimmed));
      const findings = parseModelFindings(text, trimmed, random);
      if (findings.length) return { ok: true, findings, searches: queries.length, provider, degraded: null, notice: null };
    } catch {
      // fall through to raw results
    }
    return { ok: true, findings: snippetFindings(trimmed, random), searches: queries.length, provider, degraded: "model_unavailable", notice: "Sophia couldn't summarise this round, so these are the raw search results at low confidence." };
  }
  return { ok: true, findings: snippetFindings(trimmed, random), searches: queries.length, provider, degraded: "model_unavailable", notice: "The cloud model isn't configured, so these are the raw search results at low confidence." };
}
