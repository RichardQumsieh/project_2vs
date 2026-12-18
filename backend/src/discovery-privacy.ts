import { normalizePersonQuery, personMatchRank, type DirectoryPerson } from "./people-lookup.js";

export const DISCOVERABILITY_VALUES = ["everyone", "exact", "nobody"] as const;
export type Discoverability = (typeof DISCOVERABILITY_VALUES)[number];

export function isDiscoverability(value: unknown): value is Discoverability {
  return value === "everyone" || value === "exact" || value === "nobody";
}

export type DiscoverablePerson = DirectoryPerson & {
  discoverability?: string | null;
};

/**
 * Enforces "Who can find me" privacy rules plus blocking:
 * - Blocked users (either direction) are never discoverable.
 * - "nobody": never appears in username/name search.
 * - "exact": only appears when the query matches the exact username (case-insensitive, ignoring leading @).
 * - "everyone": standard partial username/display-name matching.
 */
export function canFindUser(
  person: DiscoverablePerson,
  rawQuery: string,
  options?: { isBlocked?: boolean },
): boolean {
  if (options?.isBlocked) return false;
  const mode: Discoverability = isDiscoverability(person.discoverability)
    ? person.discoverability
    : "everyone";
  if (mode === "nobody") return false;
  const query = normalizePersonQuery(rawQuery).toLowerCase();
  if (query.length < 2) return false;
  if (mode === "exact") {
    return person.username.toLowerCase() === query;
  }
  return personMatchRank(person, rawQuery) !== null;
}

/**
 * In-memory daily anti-scraping cap keyed by (bucket, userId, UTC day).
 * Complements Fastify's per-minute rate limit so an account cannot enumerate the directory.
 */
export class DailyCapLimiter {
  private readonly counts = new Map<string, number>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  consume(bucket: string, userId: string, limit: number): { allowed: boolean; remaining: number; count: number } {
    const day = this.now().toISOString().slice(0, 10);
    const key = `${bucket}:${day}:${userId}`;
    if (this.counts.size > 10_000) {
      for (const existing of this.counts.keys()) {
        if (!existing.includes(`:${day}:`)) this.counts.delete(existing);
      }
    }
    const current = this.counts.get(key) ?? 0;
    if (current >= limit) {
      return { allowed: false, remaining: 0, count: current };
    }
    const next = current + 1;
    this.counts.set(key, next);
    return { allowed: true, remaining: Math.max(0, limit - next), count: next };
  }
}

const STOPWORDS = new Set([
  "about", "after", "again", "against", "almost", "along", "also", "always", "among", "another",
  "around", "because", "been", "before", "being", "between", "both", "could", "doing", "during",
  "each", "either", "enjoy", "every", "from", "have", "having", "here", "into", "just", "keep",
  "like", "likes", "live", "lives", "love", "loves", "make", "many", "more", "most", "much",
  "myself", "never", "only", "other", "over", "people", "prefer", "prefers", "really", "same",
  "should", "since", "some", "something", "still", "such", "than", "that", "their", "them",
  "then", "there", "these", "they", "thing", "things", "think", "this", "those", "through",
  "time", "under", "very", "want", "wants", "week", "well", "were", "what", "when", "where",
  "which", "while", "with", "without", "work", "works", "working", "would", "year", "years",
  "your", "user", "usually", "often",
]);

/**
 * Extracts normalized, non-PII topic tokens from a Sophia profile fact when the user
 * explicitly turns on "Use for suggestions". Strips emails, URLs, phone-like digits, and stopwords.
 */
export function extractDiscoveryTags(category: string, value: string): string[] {
  const cleaned = value
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, " ")
    .replace(/\+?\d[\d\s().-]{4,}\d/g, " ")
    .replace(/[^a-z\u0600-\u06ff\s-]/g, " ");

  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of cleaned.split(/\s+/)) {
    const token = raw.replace(/^-+|-+$/g, "");
    if (token.length < 3 || token.length > 30) continue;
    if (STOPWORDS.has(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= 12) break;
  }
  return out;
}

export type SuggestionKind = "mutual" | "interests" | "sophia";

export function formatSuggestionReason(input: {
  kind: SuggestionKind;
  mutualCount?: number;
  mutualNames?: string[];
  sharedInterests?: string[];
  sharedTopics?: string[];
}): string {
  if (input.kind === "mutual") {
    const names = (input.mutualNames ?? []).filter(Boolean).slice(0, 2);
    const total = input.mutualCount ?? names.length;
    if (names.length === 1 && total === 1) return `Friends with ${names[0]}`;
    if (names.length === 2 && total === 2) return `Friends with ${names[0]} and ${names[1]}`;
    if (names.length >= 1 && total > names.length) {
      const rest = total - 1;
      return `Friends with ${names[0]} and ${rest} other${rest === 1 ? "" : "s"}`;
    }
    return `${total} mutual contact${total === 1 ? "" : "s"}`;
  }
  if (input.kind === "interests") {
    const items = (input.sharedInterests ?? []).slice(0, 3);
    if (items.length === 1) return `You both like ${items[0]}`;
    if (items.length === 2) return `You both like ${items[0]} and ${items[1]}`;
    if (items.length >= 3) return `You both like ${items[0]}, ${items[1]} and more`;
    return "Shared interests";
  }
  const topics = (input.sharedTopics ?? []).slice(0, 3);
  if (topics.length === 1) return `Sophia noticed you both share ${topics[0]}`;
  if (topics.length >= 2) return `Sophia noticed you both share ${topics[0]} and ${topics[1]}`;
  return "Suggested by Sophia from shared profile info";
}
