/**
 * Pulse AI editor: picks the day's best innovation stories from real source items and writes
 * original, grounded copy in English, then Modern Standard Arabic.
 *
 * Guard rails:
 * - The model only sees titles and short excerpts and is told to add no facts.
 * - Every story must reference a real candidate id; links always come from the source, never the model.
 * - Numbers the source never mentioned make that story fall back to its source excerpt.
 * - When the model is off or fails, the edition is built from the source items alone.
 */

import { PULSE_SECTIONS, clip, type PulseCandidate, type PulseSectionId } from "./pulse-sources.js";

export type PulseLanguage = "en" | "ar";

export type PulseCopy = {
  headline: string;
  summary: string;
  why: string;
  think: string;
};

export type PulseStory = {
  id: string;
  title: string;
  link: string;
  sourceId: string;
  sourceName: string;
  domain: string;
  publishedAt: string | null;
  excerpt: string;
  section: PulseSectionId;
  en: PulseCopy | null;
  ar: PulseCopy | null;
  /**
   * Story photo. Absent on editions made before photos existed (not looked up yet),
   * null when no usable image was found.
   */
  imageUrl?: string | null;
  imageAlt?: string | null;
  /** Photo credit named by the source, when known. */
  imageCredit?: string | null;
};

export type PulseEditionDocument = {
  version: 1;
  date: string;
  generatedAt: string;
  /** ai = written by the editor; sources = the AI was unavailable, items shown as published. */
  mode: "ai" | "sources";
  leadId: string;
  editorNote: { en: string | null; ar: string | null };
  stories: PulseStory[];
  sourceIds: string[];
};

/** The model as Pulse sees it: one JSON-returning call. Tests pass a fake. */
export type PulseModel = (request: { purpose: string; system: string; user: string; maxTokens: number }) => Promise<string>;

export const MIN_STORIES = 6;
export const MAX_STORIES = 12;
/** Most candidates sent to the editor, which bounds the prompt (and the cost). */
export const MAX_CANDIDATES_IN_PROMPT = 56;
const PROMPT_EXCERPT_MAX = 220;

const MENA_TEXT = /\b(jordan\w*|amman|aqaba|petra|saudi|riyadh|jeddah|neom|uae|emirat\w*|dubai|abu dhabi|qatar\w*|doha|bahrain\w*|kuwait\w*|oman\w*|egypt\w*|cairo|morocc\w*|tunisia\w*|algeria\w*|leban\w*|beirut|iraq\w*|palestin\w*|mena|middle east|gulf|arab\w*)\b/i;

export function sectionAllowed(section: PulseSectionId, candidate: PulseCandidate) {
  if (section !== "mena") return true;
  return candidate.hint === "mena" || MENA_TEXT.test(candidate.title + " " + candidate.excerpt);
}

function numbersIn(text: string): string[] {
  return (text.match(/\d[\d,.]*\d|\d/g) ?? []).map((n) => n.replace(/,/g, "").replace(/\.$/, ""));
}

/** True when every number in the copy also appears in the source title or excerpt. */
export function copyIsGrounded(copy: PulseCopy, candidate: PulseCandidate) {
  const source = new Set(numbersIn(candidate.title + " " + candidate.excerpt));
  const used = numbersIn(copy.headline + " " + copy.summary + " " + copy.why);
  return used.every((n) => source.has(n));
}

function text(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const clean = value.replace(/<[^>]*>/g, "").replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
  return clip(clean, max);
}

function readCopy(value: Record<string, unknown>): PulseCopy | null {
  const copy = {
    headline: text(value.headline, 110),
    summary: text(value.summary, 420),
    why: text(value.why, 260),
    think: text(value.think, 200),
  };
  return copy.headline && copy.summary && copy.why && copy.think ? copy : null;
}

export function parseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\x60\x60\x60\s*$/, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(trimmed.slice(start, end + 1)) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export const EDITOR_SYSTEM = [
  "You are the editor of Pulse, a daily magazine about positive innovation in science and technology, read by curious people in Jordan and around the world.",
  "You receive candidate items. Each has an id, a source, a title and a short excerpt. That is ALL you know about the story.",
  "Rules:",
  "- Never add facts, numbers, names, dates or claims that are not in that item's title or excerpt. If the excerpt is thin, write less.",
  "- Write original sentences. Do not copy the excerpt word for word beyond a short phrase.",
  "- Favour real progress: breakthroughs, inventions, open tools, discoveries, people building things. Skip politics, war, crime, celebrity gossip, religion and pure business deals unless they are about a new technology.",
  "- Be warm, clear and honest. No hype words like 'revolutionary' unless the source says so.",
  "- Sections: ai, space, health, climate (climate and energy), design (engineering, devices, design and everything built), mena (only for stories about Jordan, the Middle East or North Africa), science (other discoveries).",
  "Pick the best 8 to 12 items, spread across sections where possible, include at most 2 from any one source, and choose one as the lead story.",
  "Return only JSON: {\"editorNote\": string (max 60 words, an inspiring note tying today's stories together), \"leadId\": string, \"stories\": [{\"id\": string, \"section\": string, \"headline\": string (max 90 characters, your own words), \"summary\": string (max 55 words), \"why\": string (why it matters, max 35 words), \"think\": string (a 'think further' question that invites the reader to imagine or build, max 25 words)}]}",
].join("\n");

export const TRANSLATE_SYSTEM = [
  "You translate Pulse, a daily innovation magazine, from English into Modern Standard Arabic (فصحى).",
  "Keep the meaning exactly. Add nothing and drop nothing. Keep names of people, companies, missions and products recognisable (you may keep the Latin spelling in parentheses once).",
  "Use Western digits as in the English text. Keep the same JSON shape and ids, translating only the text values.",
  "Return only JSON: {\"editorNote\": string, \"stories\": [{\"id\": string, \"headline\": string, \"summary\": string, \"why\": string, \"think\": string}]}",
].join("\n");

export function editorPrompt(candidates: PulseCandidate[], date: string) {
  const lines = candidates.slice(0, MAX_CANDIDATES_IN_PROMPT).map((c) => JSON.stringify({
    id: c.id,
    source: c.sourceName,
    hint: c.hint,
    title: c.title,
    excerpt: clip(c.excerpt, PROMPT_EXCERPT_MAX),
  }));
  return "Edition date: " + date + "\nCandidates (one JSON object per line):\n" + lines.join("\n");
}

type EnglishDraft = { editorNote: string | null; leadId: string; stories: { candidate: PulseCandidate; section: PulseSectionId; copy: PulseCopy | null }[] };

/** Validates the editor's JSON against the real candidates. Returns null when it is unusable. */
export function acceptEnglishDraft(raw: string, candidates: PulseCandidate[]): EnglishDraft | null {
  const data = parseJsonObject(raw);
  if (!data || !Array.isArray(data.stories)) return null;
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const used = new Set<string>();
  const perSource = new Map<string, number>();
  const stories: EnglishDraft["stories"] = [];
  for (const entry of data.stories) {
    if (!entry || typeof entry !== "object") continue;
    const value = entry as Record<string, unknown>;
    const candidate = typeof value.id === "string" ? byId.get(value.id) : undefined;
    if (!candidate || used.has(candidate.id)) continue;
    const sourceCount = perSource.get(candidate.sourceId) ?? 0;
    if (sourceCount >= 3) continue;
    let section = (PULSE_SECTIONS as readonly string[]).includes(String(value.section)) ? value.section as PulseSectionId : candidate.hint;
    if (!sectionAllowed(section, candidate)) section = candidate.hint === "mena" ? "science" : candidate.hint;
    let copy = readCopy(value);
    if (copy && !copyIsGrounded(copy, candidate)) copy = null;
    used.add(candidate.id);
    perSource.set(candidate.sourceId, sourceCount + 1);
    stories.push({ candidate, section, copy });
    if (stories.length >= MAX_STORIES) break;
  }
  if (stories.filter((s) => s.copy).length < MIN_STORIES) return null;
  const leadId = typeof data.leadId === "string" && stories.some((s) => s.candidate.id === data.leadId && s.copy)
    ? data.leadId
    : stories.find((s) => s.copy)!.candidate.id;
  const note = text(data.editorNote, 480);
  return { editorNote: note || null, leadId, stories };
}

/** Arabic copy keyed by story id. Missing or malformed entries are simply absent (the app shows English). */
export function acceptArabic(raw: string, ids: Set<string>): { editorNote: string | null; copies: Map<string, PulseCopy> } {
  const data = parseJsonObject(raw);
  const copies = new Map<string, PulseCopy>();
  if (!data) return { editorNote: null, copies };
  if (Array.isArray(data.stories)) {
    for (const entry of data.stories) {
      if (!entry || typeof entry !== "object") continue;
      const value = entry as Record<string, unknown>;
      if (typeof value.id !== "string" || !ids.has(value.id)) continue;
      const copy = readCopy(value);
      if (copy && /[\u0600-\u06ff]/.test(copy.summary)) copies.set(value.id, copy);
    }
  }
  const note = text(data.editorNote, 520);
  return { editorNote: note && /[\u0600-\u06ff]/.test(note) ? note : null, copies };
}

function story(candidate: PulseCandidate, section: PulseSectionId, en: PulseCopy | null, ar: PulseCopy | null): PulseStory {
  return {
    id: candidate.id,
    title: candidate.title,
    link: candidate.link,
    sourceId: candidate.sourceId,
    sourceName: candidate.sourceName,
    domain: candidate.domain,
    publishedAt: candidate.publishedAt,
    excerpt: candidate.excerpt,
    section,
    en,
    ar,
    ...(candidate.image ? { imageUrl: candidate.image.url, imageAlt: candidate.image.alt, imageCredit: candidate.image.credit } : {}),
  };
}

/** No AI: the newest items, spread across sources and sections. */
export function fallbackEdition(candidates: PulseCandidate[], date: string, now: Date): PulseEditionDocument {
  const sorted = [...candidates].sort((a, b) => (b.publishedAt ? Date.parse(b.publishedAt) : 0) - (a.publishedAt ? Date.parse(a.publishedAt) : 0));
  const picked: PulseCandidate[] = [];
  const perSource = new Map<string, number>();
  for (let round = 1; round <= 3 && picked.length < MAX_STORIES; round += 1) {
    for (const candidate of sorted) {
      if (picked.length >= MAX_STORIES) break;
      if (picked.includes(candidate)) continue;
      if ((perSource.get(candidate.sourceId) ?? 0) >= round) continue;
      if (!candidate.excerpt && round < 3) continue;
      perSource.set(candidate.sourceId, (perSource.get(candidate.sourceId) ?? 0) + 1);
      picked.push(candidate);
    }
  }
  const stories = picked.map((c) => story(c, c.hint, null, null));
  return {
    version: 1,
    date,
    generatedAt: now.toISOString(),
    mode: "sources",
    leadId: stories.find((s) => s.excerpt)?.id ?? stories[0]?.id ?? "",
    editorNote: { en: null, ar: null },
    stories,
    sourceIds: [...new Set(picked.map((c) => c.sourceId))],
  };
}

export type ComposeResult = { document: PulseEditionDocument; modelCalls: number; failure: string | null };

/**
 * Writes the edition. At most two model calls (English, then Arabic). Any failure in the
 * English call means the source-only edition; a failed Arabic call keeps English copy.
 */
export async function composeEdition(input: {
  candidates: PulseCandidate[];
  date: string;
  now: Date;
  model: PulseModel | null;
  callsLeft: number;
}): Promise<ComposeResult> {
  const { candidates, date, now } = input;
  if (!input.model || input.callsLeft < 1 || candidates.length < MIN_STORIES) {
    return { document: fallbackEdition(candidates, date, now), modelCalls: 0, failure: input.model ? (input.callsLeft < 1 ? "budget" : "too_few_items") : "model_off" };
  }
  let calls = 0;
  let draft: EnglishDraft | null = null;
  try {
    calls += 1;
    draft = acceptEnglishDraft(await input.model({ purpose: "pulse-editor", system: EDITOR_SYSTEM, user: editorPrompt(candidates, date), maxTokens: 4000 }), candidates);
  } catch {
    draft = null;
  }
  if (!draft) return { document: fallbackEdition(candidates, date, now), modelCalls: calls, failure: "editor_invalid" };

  let arabic: ReturnType<typeof acceptArabic> = { editorNote: null, copies: new Map() };
  if (input.callsLeft - calls >= 1) {
    const english = {
      editorNote: draft.editorNote ?? "",
      stories: draft.stories.filter((s) => s.copy).map((s) => ({ id: s.candidate.id, ...s.copy })),
    };
    try {
      calls += 1;
      arabic = acceptArabic(
        await input.model({ purpose: "pulse-translate", system: TRANSLATE_SYSTEM, user: JSON.stringify(english), maxTokens: 6000 }),
        new Set(english.stories.map((s) => s.id)),
      );
    } catch {
      // English copy still ships; the app falls back to it in Arabic.
    }
  }
  const stories = draft.stories.map((s) => story(s.candidate, s.section, s.copy, s.copy ? arabic.copies.get(s.candidate.id) ?? null : null));
  const lead = stories.find((s) => s.id === draft!.leadId)!;
  const ordered = [lead, ...stories.filter((s) => s !== lead)];
  return {
    document: {
      version: 1,
      date,
      generatedAt: now.toISOString(),
      mode: "ai",
      leadId: lead.id,
      editorNote: { en: draft.editorNote, ar: arabic.editorNote },
      stories: ordered,
      sourceIds: [...new Set(ordered.map((s) => s.sourceId))],
    },
    modelCalls: calls,
    failure: null,
  };
}

export type LocalStory = {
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
  /** Language the copy is in; differs from the requested one when Arabic was missing. */
  copyLanguage: PulseLanguage | null;
  /** https URL of the story photo as delivered to apps (proxied), or null. */
  imageUrl?: string | null;
  imageAlt?: string | null;
  imageCredit?: string | null;
};

export type LocalEdition = {
  date: string;
  generatedAt: string;
  mode: "ai" | "sources";
  leadId: string;
  editorNote: string | null;
  sections: PulseSectionId[];
  stories: LocalStory[];
};

/** The edition in one language, as the app receives it. */
export function localizeEdition(doc: PulseEditionDocument, language: PulseLanguage, imagePath: (url: string | null | undefined) => string | null = (url) => url ?? null): LocalEdition {
  const stories = doc.stories.map((s): LocalStory => {
    const copy = language === "ar" ? (s.ar ?? s.en) : s.en;
    const copyLanguage: PulseLanguage | null = !copy ? null : language === "ar" && s.ar ? "ar" : "en";
    return {
      id: s.id,
      title: s.title,
      headline: copy?.headline ?? s.title,
      link: s.link,
      sourceName: s.sourceName,
      domain: s.domain,
      publishedAt: s.publishedAt,
      excerpt: s.excerpt,
      section: s.section,
      summary: copy?.summary ?? null,
      why: copy?.why ?? null,
      think: copy?.think ?? null,
      copyLanguage,
      imageUrl: imagePath(s.imageUrl),
      imageAlt: s.imageUrl ? s.imageAlt ?? null : null,
      imageCredit: s.imageUrl ? s.imageCredit ?? null : null,
    };
  });
  const sections = PULSE_SECTIONS.filter((id) => stories.some((s) => s.section === id));
  return {
    date: doc.date,
    generatedAt: doc.generatedAt,
    mode: doc.mode,
    leadId: doc.leadId,
    editorNote: language === "ar" ? (doc.editorNote.ar ?? doc.editorNote.en) : doc.editorNote.en,
    sections,
    stories,
  };
}
