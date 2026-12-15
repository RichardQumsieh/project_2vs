/**
 * Pulse (the daily innovation magazine): pure helpers shared by the screen and its tests.
 * No React Native imports here.
 */

export type PulseSectionId = "ai" | "space" | "health" | "climate" | "design" | "mena" | "science";
export type PulseLanguage = "en" | "ar";

export type PulseStory = {
  id: string;
  title: string;
  headline: string;
  link: string;
  sourceName: string;
  domain: string;
  publishedAt: string | null;
  excerpt: string;
  section: PulseSectionId;
  summary: string | null;
  why: string | null;
  think: string | null;
  copyLanguage: PulseLanguage | null;
  /** Photo path on the Sophia API ("/pulse/image?..."), or null/absent when there is none. */
  imageUrl?: string | null;
  imageAlt?: string | null;
  imageCredit?: string | null;
};

export type PulseEdition = {
  date: string;
  generatedAt: string;
  mode: "ai" | "sources";
  leadId: string;
  editorNote: string | null;
  sections: PulseSectionId[];
  stories: PulseStory[];
};

export type PulseStreak = {
  streak: number;
  best: number;
  readToday: number;
  goal: number;
  week: { day: string; count: number }[];
};

export type PulseToday = {
  edition: PulseEdition;
  stale: boolean;
  me: PulseStreak & { savedIds: string[] };
};

export type PulseSavedItem = {
  itemId: string;
  editionDate: string;
  title: string;
  headline: string;
  link: string;
  sourceName: string;
  domain: string;
  section: PulseSectionId;
  summary: string | null;
  savedAt: string;
};

export type PulseSpark = { id: string; itemId: string; title: string; idea: string; firstStep: string; language: PulseLanguage; createdAt: string };

export type PulseFilter = "all" | "saved" | PulseSectionId;

export const SECTION_ORDER: readonly PulseSectionId[] = ["ai", "space", "health", "climate", "design", "mena", "science"];

/** Colours and icon per section. Gradients run top-left to bottom-right on dark covers. */
export const SECTION_STYLE: Record<PulseSectionId, { icon: string; colors: [string, string, string]; accent: string }> = {
  ai: { icon: "sparkles", colors: ["#7C5CFF", "#3A1F8F", "#120A2E"], accent: "#B9A6FF" },
  space: { icon: "planet", colors: ["#2B5BFF", "#1B1F6B", "#05071E"], accent: "#8FB2FF" },
  health: { icon: "pulse", colors: ["#16B6A0", "#0C5D63", "#03201F"], accent: "#7CE7D6" },
  climate: { icon: "leaf", colors: ["#3FBF5F", "#17633A", "#04200F"], accent: "#9BEAA9" },
  design: { icon: "construct", colors: ["#FF7A45", "#9C2F3E", "#2A0B1A"], accent: "#FFB694" },
  mena: { icon: "sunny", colors: ["#FFB547", "#B5502A", "#2D0F12"], accent: "#FFD58F" },
  science: { icon: "flask", colors: ["#3FA9FF", "#3E2C8F", "#0B0A26"], accent: "#A7D4FF" },
};

export function isPulseSection(value: string): value is PulseSectionId {
  return (SECTION_ORDER as readonly string[]).includes(value);
}

/** Lead story first, then the rest in edition order. */
export function leadStory(edition: PulseEdition): PulseStory | null {
  return edition.stories.find((s) => s.id === edition.leadId) ?? edition.stories[0] ?? null;
}

export function storiesFor(edition: PulseEdition, filter: PulseFilter): PulseStory[] {
  const lead = leadStory(edition);
  if (filter === "all") return edition.stories.filter((s) => s !== lead);
  if (filter === "saved") return [];
  return edition.stories.filter((s) => s.section === filter);
}

/** Chips shown above the feed: All, the sections present today, then Saved. */
export function filterChips(edition: PulseEdition | null): PulseFilter[] {
  const sections = edition ? SECTION_ORDER.filter((id) => edition.sections.includes(id)) : [];
  return ["all", ...sections, "saved"];
}

/** Local calendar day of the device, YYYY-MM-DD (used for the reading streak). */
export function localDay(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + d;
}

export type Ago = { unit: "now" | "minutes" | "hours" | "days"; count: number };

export function timeAgo(iso: string | null, now: Date): Ago | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const minutes = Math.max(0, Math.round((now.getTime() - at) / 60_000));
  if (minutes < 2) return { unit: "now", count: 0 };
  if (minutes < 60) return { unit: "minutes", count: minutes };
  const hours = Math.round(minutes / 60);
  if (hours < 24) return { unit: "hours", count: hours };
  return { unit: "days", count: Math.round(hours / 24) };
}

/** A small PNG favicon for a source domain (domain only; no user data is sent). */
export function faviconUrl(domain: string): string {
  return "https://www.google.com/s2/favicons?sz=64&domain=" + encodeURIComponent(domain.replace(/[^a-z0-9.-]/gi, ""));
}

export function monogram(sourceName: string): string {
  const clean = sourceName.replace(/^Hacker News · /, "").replace(/^The /, "");
  return (clean.match(/[A-Za-z0-9\u0600-\u06ff]/)?.[0] ?? "P").toUpperCase();
}

/** Text posted into a chat when a story is shared. Always carries the source link. */
export function shareMessage(story: Pick<PulseStory, "headline" | "summary" | "excerpt" | "link" | "sourceName">, label: string): string {
  const body = story.summary ?? story.excerpt;
  return ["📰 " + story.headline, body ? body : null, story.link, "— " + label + " · " + story.sourceName].filter(Boolean).join("\n");
}

export function readingMinutes(story: Pick<PulseStory, "summary" | "why" | "think" | "excerpt">): number {
  const words = [story.summary, story.why, story.think, story.excerpt].filter(Boolean).join(" ").split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 180));
}

/** 0..1 progress towards today's reading goal. */
export function goalProgress(streak: Pick<PulseStreak, "readToday" | "goal">): number {
  if (streak.goal <= 0) return 1;
  return Math.min(1, streak.readToday / streak.goal);
}

export function toggleSaved(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [id, ...ids];
}

/** Edition dates are UTC days; show them in the reader's calendar language. */
export function editionDateLabel(date: string, locale: string): string {
  const parsed = new Date(date + "T12:00:00Z");
  if (Number.isNaN(parsed.getTime())) return date;
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(parsed);
  } catch {
    return date;
  }
}

/**
 * Absolute URL for a story photo. The server sends a path on its own API (the photo proxy);
 * absolute https URLs are accepted too. Anything else (http, data:, junk) gives null, and the
 * screen shows its gradient instead.
 */
export function storyImageUrl(imageUrl: string | null | undefined, apiBase: string): string | null {
  if (!imageUrl || typeof imageUrl !== "string") return null;
  const value = imageUrl.trim();
  if (value.startsWith("/pulse/image?")) return apiBase.replace(/\/$/, "") + value;
  if (/^https:\/\/[^\s/]+\//i.test(value)) return value;
  return null;
}

export type CardLayout = "feature" | "row";

/**
 * Magazine rhythm for the story list: photo stories alternate a large banner card and a
 * compact row with a thumbnail; stories without a photo are always compact rows.
 */
export function cardLayout(story: Pick<PulseStory, "imageUrl">, photoIndex: number): CardLayout {
  if (!story.imageUrl) return "row";
  return photoIndex % 2 === 0 ? "feature" : "row";
}

/** Position of each story among the stories that have a photo (for cardLayout). */
export function photoIndexes(stories: readonly Pick<PulseStory, "id" | "imageUrl">[]): Map<string, number> {
  const out = new Map<string, number>();
  let n = 0;
  for (const s of stories) if (s.imageUrl) out.set(s.id, n++);
  return out;
}

export type DiscussTurn = { role: "user" | "assistant"; content: string };

/** Keeps the conversation the server sees short (it also trims to the last 8 turns). */
export function nextTurns(turns: readonly DiscussTurn[], text: string): DiscussTurn[] {
  const trimmed = text.trim().slice(0, 1500);
  return trimmed ? [...turns, { role: "user" as const, content: trimmed }].slice(-12) : [...turns];
}
