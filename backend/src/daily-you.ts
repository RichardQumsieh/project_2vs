/**
 * "Daily You" — one shared, AI-authored life lesson and photorealistic editorial image
 * per UTC calendar day per language ("en" | "ar"), rotating deterministically across 8 life categories.
 *
 * Cost & reliability guarantees:
 * - Cached in PostgreSQL (DailyLesson) + MediaVault (S3/B2 when configured, local disk otherwise).
 * - In-flight promise lock per (dayKey, language) + unique-constraint race recovery prevents duplicate generation.
 * - Zero per-user credit charges.
 * - Zero fallback or template lessons: if model or image generation fails, returns an honest error and caches nothing.
 */

import { randomUUID } from "node:crypto";
import { prisma } from "./db.js";
import { env } from "./env.js";
import { createLiveMediaVault, safeVaultSegment, type MediaVault } from "./media-vault.js";
import { callSophiaModel, type SophiaLogger, type SophiaModelRequest, type SophiaModelResult } from "./sophia-model.js";
import { XaiMediaProvider, type MediaProvider } from "./sophia-media.js";
import { liveModelConfig } from "./routes/sophia-avatar.js";
import type { ModelClientConfig } from "./model-provider.js";

export type DailyYouLanguage = "en" | "ar";

export type DailyCategoryId =
  | "work"
  | "family"
  | "faith"
  | "character"
  | "health"
  | "money"
  | "friendships"
  | "mind";

export type DailyCategory = {
  id: DailyCategoryId;
  labelEn: string;
  labelAr: string;
  subtitleEn: string;
  subtitleAr: string;
  icon: string;
  promptGuidance: string;
  visualDirection: string;
};

export const DAILY_CATEGORIES: readonly DailyCategory[] = [
  {
    id: "work",
    labelEn: "Work & Vocation",
    labelAr: "العمل والمهنة",
    subtitleEn: "Craft, integrity, focus & leadership",
    subtitleAr: "الإتقان، النزاهة، التركيز والقيادة",
    icon: "briefcase-outline",
    promptGuidance:
      "Focus on meaningful craft, quiet excellence, strategic focus, integrity under pressure, or leading with steadiness. Avoid cliché startup hustle slogans.",
    visualDirection:
      "Photorealistic 4K cinematic editorial photograph of a calm sunlit desk or architectural workspace at golden morning hour, warm wood, linen notebook, soft depth of field, natural light.",
  },
  {
    id: "family",
    labelEn: "Family & Marriage",
    labelAr: "الأسرة والزواج",
    subtitleEn: "Spouse, children, warmth & home",
    subtitleAr: "الزوجة والأبناء والدفء الأسري",
    icon: "heart-outline",
    promptGuidance:
      "Focus on building a loving, faithful marriage (cherishing a wife/husband, listening without defensiveness), raising children with both warmth and firm character, or shaping a peaceful home.",
    visualDirection:
      "Photorealistic 4K cinematic editorial photograph of a warm sunlit family dining table or cozy living room at dusk, gentle golden lamp glow, tea cups, quiet intimacy and home warmth, shallow depth of field.",
  },
  {
    id: "faith",
    labelEn: "Christian Faith",
    labelAr: "الإيمان المسيحي",
    subtitleEn: "Walking with Christ, Scripture & grace",
    subtitleAr: "السير مع المسيح والكتاب المقدس والنعمة",
    icon: "sparkles-outline",
    promptGuidance:
      "Write a sincere, deeply grounded Christian reflection rooted in Scripture and walking with Jesus Christ — grace, prayer, humility, courage, forgiveness, or trusting God in ordinary life. Always include an accurate, well-known Bible verse with exact book, chapter, and verse.",
    visualDirection:
      "Photorealistic 4K cinematic editorial photograph of warm morning sunlight streaming through a quiet stone chapel window or onto an open leather Bible beside an olive branch, serene golden light, reverent and calm.",
  },
  {
    id: "character",
    labelEn: "Character & Discipline",
    labelAr: "الشخصية والانضباط",
    subtitleEn: "Self-mastery, courage & keeping promises",
    subtitleAr: "ضبط النفس والشجاعة والوفاء بالوعد",
    icon: "shield-checkmark-outline",
    promptGuidance:
      "Focus on quiet self-mastery, keeping promises made to yourself, patience when provoked, moral courage, or choosing long-term honor over short-term impulse.",
    visualDirection:
      "Photorealistic 4K cinematic editorial photograph of a lone mountain ridge path at crisp dawn light, clear mist lifting over stone steps, steady and grounded atmosphere.",
  },
  {
    id: "health",
    labelEn: "Body & Renewal",
    labelAr: "الصحة والتجدد",
    subtitleEn: "Energy, rest, movement & stewardship",
    subtitleAr: "الطاقة والراحة والحركة وحسن العناية بالجسد",
    icon: "leaf-outline",
    promptGuidance:
      "Focus on treating the body with wise stewardship — restorative sleep, unhurried movement, nervous-system calm, nutrition, or sustainable daily rhythm.",
    visualDirection:
      "Photorealistic 4K cinematic editorial photograph of a tranquil sunlit garden path or morning coastal walk with fresh dew and warm sunrise light, crisp air, calm editorial aesthetic.",
  },
  {
    id: "money",
    labelEn: "Stewardship & Money",
    labelAr: "المال وحسن التدبير",
    subtitleEn: "Wise provision, margin & generosity",
    subtitleAr: "حسن التدبير والادخار والكرم",
    icon: "wallet-outline",
    promptGuidance:
      "Focus on sound financial stewardship: building real value, living with margin, avoiding debt traps and status spending, patient provision for a family, and cheerful generosity.",
    visualDirection:
      "Photorealistic 4K cinematic editorial photograph of an artisan craft workshop or classic warm study with brass compass, leather ledger, and soft window light, timeless quiet prosperity.",
  },
  {
    id: "friendships",
    labelEn: "Friendships & Community",
    labelAr: "الصداقات والمجتمع",
    subtitleEn: "Loyalty, real presence & wise counsel",
    subtitleAr: "الوفاء والحضور الصادق والصحبة الحكيمة",
    icon: "people-outline",
    promptGuidance:
      "Focus on cultivating authentic, iron-sharpening friendships — showing up unhurriedly, listening deeply, speaking truth in love, and choosing companions of character.",
    visualDirection:
      "Photorealistic 4K cinematic editorial photograph of two warm coffee cups on a stone cafe terrace overlooking olive trees at late afternoon golden hour, inviting conversation atmosphere.",
  },
  {
    id: "mind",
    labelEn: "Learning & Mind",
    labelAr: "العقل والتعلم",
    subtitleEn: "Clear thinking, reading & discernment",
    subtitleAr: "صفاء التفكير والقراءة العميقة والتمييز",
    icon: "book-outline",
    promptGuidance:
      "Focus on intellectual clarity, reading deeply rather than skimming feeds, asking sharper questions, discernment in a noisy age, and lifelong curiosity.",
    visualDirection:
      "Photorealistic 4K cinematic editorial photograph of a serene classical library alcove with warm afternoon sunbeams illuminating hardwood shelves and an open book, calm cinematic depth.",
  },
] as const;

export const DAILY_CATEGORY_MAP: Readonly<Record<DailyCategoryId, DailyCategory>> = Object.fromEntries(
  DAILY_CATEGORIES.map((c) => [c.id, c]),
) as Record<DailyCategoryId, DailyCategory>;

export class DailyYouError extends Error {
  constructor(
    public readonly code: "unconfigured" | "generation_failed" | "image_failed" | "not_found" | "storage_failed",
    message: string,
    public readonly statusCode: number = 502,
  ) {
    super(message);
    this.name = "DailyYouError";
  }
}

export function normalizeDailyLanguage(raw: unknown): DailyYouLanguage {
  if (typeof raw === "string" && raw.trim().toLowerCase().startsWith("ar")) return "ar";
  return "en";
}

/** UTC calendar day YYYY-MM-DD. */
export function utcDayKey(now: Date = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Deterministic daily rotation across the 8 categories using UTC epoch day. */
export function categoryForDay(dayKey: string): DailyCategory {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return DAILY_CATEGORIES[0]!;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const epochDay = Math.floor(ms / 86_400_000);
  const idx = ((epochDay % DAILY_CATEGORIES.length) + DAILY_CATEGORIES.length) % DAILY_CATEGORIES.length;
  return DAILY_CATEGORIES[idx]!;
}

export function dailyYouImageKey(dayKey: string, language: DailyYouLanguage, category: DailyCategoryId, ext = "png"): string {
  return `daily-you/${safeVaultSegment(dayKey)}/${safeVaultSegment(language)}/${safeVaultSegment(category)}.${safeVaultSegment(ext)}`;
}

function extFromMime(mime: string): string {
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  if (mime.includes("webp")) return "webp";
  return "png";
}

export type DailyLessonRow = {
  id: string;
  dayKey: string;
  language: string;
  category: string;
  title: string;
  hook: string;
  paragraphsJson: string;
  actionsJson: string;
  quoteText: string | null;
  quoteSource: string | null;
  imagePrompt: string;
  imageKey: string | null;
  imageMime: string | null;
  imageBytes: number;
  imageBackend: string;
  model: string | null;
  createdAt: Date;
};

export type DailyLessonDto = {
  id: string;
  dayKey: string;
  language: DailyYouLanguage;
  category: DailyCategoryId;
  categoryLabel: string;
  categorySubtitle: string;
  categoryIcon: string;
  title: string;
  hook: string;
  paragraphs: string[];
  actions: string[];
  quote: { text: string; source: string } | null;
  imageUrl: string | null;
  imagePath: string | null;
  bookmarked: boolean;
  artifactId: string | null;
  createdAt: string;
};

export type DailyLessonDelegate = {
  findUnique(args: { where: { id?: string; dayKey_language?: { dayKey: string; language: string } } }): Promise<DailyLessonRow | null>;
  findMany(args: {
    where?: Record<string, unknown>;
    orderBy?: Record<string, "asc" | "desc">;
    take?: number;
    select?: Record<string, boolean>;
  }): Promise<DailyLessonRow[]>;
  create(args: { data: Omit<DailyLessonRow, "createdAt"> }): Promise<DailyLessonRow>;
};

export type ArtifactRowLike = {
  id: string;
  userId: string;
  kind: string;
  groupId: string | null;
  slot: string | null;
  title: string | null;
  filename: string;
  mimeType: string;
  bytes: number;
  objectKey: string | null;
  backend: string;
  metaJson: string | null;
  bookmarked?: boolean;
};

export type ArtifactDelegateLike = {
  findMany(args: { where: Record<string, unknown> }): Promise<ArtifactRowLike[]>;
  findUnique(args: { where: { groupId_slot: { groupId: string; slot: string } } }): Promise<ArtifactRowLike | null>;
  upsert(args: {
    where: { groupId_slot: { groupId: string; slot: string } };
    create: Record<string, unknown>;
    update: Record<string, unknown>;
  }): Promise<ArtifactRowLike>;
};

export type DailyYouDeps = {
  lessonDb?: DailyLessonDelegate;
  artifactDb?: ArtifactDelegateLike;
  vault?: MediaVault;
  modelConfig?: ModelClientConfig & { reasoningEffort?: string };
  callModel?: (req: SophiaModelRequest) => Promise<SophiaModelResult>;
  mediaProvider?: MediaProvider | null;
  now?: () => Date;
  log?: SophiaLogger;
};

function getLessonDb(deps: DailyYouDeps): DailyLessonDelegate {
  if (deps.lessonDb) return deps.lessonDb;
  const delegate = (prisma as unknown as { dailyLesson?: DailyLessonDelegate }).dailyLesson;
  if (!delegate) {
    throw new DailyYouError(
      "storage_failed",
      "Daily You database table is not ready yet. Please run prisma db push and restart the server.",
      503,
    );
  }
  return delegate;
}

function getArtifactDb(deps: DailyYouDeps): ArtifactDelegateLike | null {
  if (deps.artifactDb) return deps.artifactDb;
  const delegate = (prisma as unknown as { sophiaArtifact?: ArtifactDelegateLike }).sophiaArtifact;
  return delegate ?? null;
}

function getVault(deps: DailyYouDeps): MediaVault {
  return deps.vault ?? createLiveMediaVault();
}

function defaultMediaProvider(): MediaProvider | null {
  if (!env.SOPHIA_MEDIA_ENABLED) return null;
  const apiKey = env.SOPHIA_MEDIA_API_KEY || env.SOPHIA_MODEL_API_KEY;
  if (!apiKey) return null;
  return new XaiMediaProvider({
    apiKey,
    baseUrl: env.SOPHIA_MEDIA_BASE_URL || env.SOPHIA_MODEL_BASE_URL,
    imageModel: env.SOPHIA_IMAGE_MODEL,
    videoModel: env.SOPHIA_VIDEO_MODEL,
    videoResolution: env.SOPHIA_VIDEO_RESOLUTION,
  });
}

type ParsedLessonPayload = {
  title: string;
  hook: string;
  paragraphs: string[];
  actions: string[];
  quote: { text: string; source: string } | null;
  imagePrompt: string;
};

export function parseLessonJson(raw: string): ParsedLessonPayload {
  const trimmed = raw.trim();
  const fenced = /^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i.exec(trimmed);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(candidate.slice(start, end + 1));
      } catch {
        throw new DailyYouError("generation_failed", "Could not read today's lesson from the AI model.", 502);
      }
    } else {
      throw new DailyYouError("generation_failed", "Could not read today's lesson from the AI model.", 502);
    }
  }
  if (!parsed || typeof parsed !== "object") {
    throw new DailyYouError("generation_failed", "The AI model returned an invalid lesson payload.", 502);
  }
  const obj = parsed as Record<string, unknown>;
  const title = typeof obj.title === "string" ? obj.title.trim() : "";
  const hook = typeof obj.hook === "string" ? obj.hook.trim() : "";
  const imagePrompt = typeof obj.imagePrompt === "string" ? obj.imagePrompt.trim() : "";
  const paragraphs = Array.isArray(obj.paragraphs)
    ? obj.paragraphs.map((p) => (typeof p === "string" ? p.trim() : "")).filter((p) => p.length > 0)
    : [];
  const actions = Array.isArray(obj.actions)
    ? obj.actions.map((a) => (typeof a === "string" ? a.trim() : "")).filter((a) => a.length > 0)
    : [];

  let quote: { text: string; source: string } | null = null;
  if (obj.quote && typeof obj.quote === "object") {
    const q = obj.quote as Record<string, unknown>;
    const text = typeof q.text === "string" ? q.text.trim() : "";
    const source = typeof q.source === "string" ? q.source.trim() : "";
    if (text && source) quote = { text, source };
  }

  if (!title || !hook || paragraphs.length < 2 || actions.length < 2 || !imagePrompt) {
    throw new DailyYouError("generation_failed", "Today's lesson was incomplete. Please try again in a moment.", 502);
  }

  return {
    title: title.slice(0, 140),
    hook: hook.slice(0, 260),
    paragraphs: paragraphs.slice(0, 5),
    actions: actions.slice(0, 4),
    quote,
    imagePrompt: imagePrompt.slice(0, 700),
  };
}

function buildLessonMessages(category: DailyCategory, dayKey: string, language: DailyYouLanguage, recentTitles: string[]) {
  const isArabic = language === "ar";
  const avoidBlock = recentTitles.length > 0
    ? `\nRecent lesson titles to avoid repeating in theme, angle, or quote:\n- ${recentTitles.join("\n- ")}`
    : "";

  const system = [
    "You are an extraordinarily thoughtful, calm, and refined mentor writing one daily life lesson for an intelligent adult reader.",
    "Your voice is warm, grounded, lucid, and deeply human — never preachy, never generic self-help clichés, never shallow listicles.",
    "Every paragraph must earn its place with concrete insight, psychological depth, or timeless wisdom.",
    category.id === "faith"
      ? "For Christian Faith lessons, write with sincere, reverent, scripture-grounded conviction centered on Jesus Christ and real daily discipleship. Always include an accurate Bible verse with exact book, chapter, and verse in quote.source."
      : "When including a quote or Scripture verse, ensure both the wording and the attribution (quote.source) are historically and textually accurate; omit quote (set null) rather than inventing or misattributing one.",
    "Return ONLY valid JSON matching the exact schema requested.",
  ].join(" ");

  const user = [
    `Date: ${dayKey}`,
    `Category: ${category.labelEn} (${category.id})`,
    `Editorial focus: ${category.promptGuidance}`,
    isArabic
      ? "Language: Write title, hook, paragraphs, actions, and quote in eloquent, natural Modern Standard Arabic (الفصحى السلسة الراقية). Write imagePrompt in English for the image generator."
      : "Language: Write all fields in crisp, elegant English.",
    avoidBlock,
    "",
    "Return strict JSON with this exact shape:",
    "{",
    '  "title": "A memorable, poetic yet clear title (4-9 words)",',
    '  "hook": "One compelling opening sentence that frames why this matters today (14-28 words)",',
    '  "paragraphs": ["Paragraph 1 (2-4 crisp sentences)", "Paragraph 2 (2-4 crisp sentences)", "Paragraph 3 (2-4 crisp sentences)"],',
    '  "actions": ["Concrete, doable practice for today #1", "Concrete, doable practice for today #2", "Concrete, doable practice for today #3"],',
    '  "quote": { "text": "Accurate Scripture verse or timeless quote", "source": "Exact book/chapter:verse or author & work" } | null,',
    '  "imagePrompt": "Photorealistic 4K cinematic editorial photograph description in English matching the lesson mood. Strictly NO text, NO letters, NO logos, NO watermarks."',
    "}",
  ].join("\n");

  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ];
}

function safeParseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : [];
  } catch {
    return [];
  }
}

export function dailyArtifactGroupId(userId: string, lessonId: string): string {
  return `daily-you:${userId}:${lessonId}`;
}

async function toDto(
  row: DailyLessonRow,
  bookmark: { bookmarked: boolean; artifactId: string | null },
  vault: MediaVault,
): Promise<DailyLessonDto> {
  const lang = normalizeDailyLanguage(row.language);
  const cat = DAILY_CATEGORY_MAP[row.category as DailyCategoryId] ?? categoryForDay(row.dayKey);
  const imagePath = row.imageKey ? `/daily-you/${row.id}/image` : null;
  let imageUrl: string | null = imagePath;
  if (row.imageKey && row.imageBackend === "s3") {
    const signed = await vault.getStreamUrl(row.imageKey, { expiresSeconds: 60 * 60 }).catch(() => null);
    if (signed) imageUrl = signed;
  }
  return {
    id: row.id,
    dayKey: row.dayKey,
    language: lang,
    category: cat.id,
    categoryLabel: lang === "ar" ? cat.labelAr : cat.labelEn,
    categorySubtitle: lang === "ar" ? cat.subtitleAr : cat.subtitleEn,
    categoryIcon: cat.icon,
    title: row.title,
    hook: row.hook,
    paragraphs: safeParseStringArray(row.paragraphsJson),
    actions: safeParseStringArray(row.actionsJson),
    quote: row.quoteText && row.quoteSource ? { text: row.quoteText, source: row.quoteSource } : null,
    imageUrl,
    imagePath,
    bookmarked: bookmark.bookmarked,
    artifactId: bookmark.artifactId,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  };
}

async function loadUserBookmarks(
  userId: string,
  lessonIds: string[],
  deps: DailyYouDeps,
): Promise<Map<string, { bookmarked: boolean; artifactId: string | null }>> {
  const out = new Map<string, { bookmarked: boolean; artifactId: string | null }>();
  if (lessonIds.length === 0) return out;
  const artifactDb = getArtifactDb(deps);
  if (!artifactDb) return out;
  const groupIds = lessonIds.map((id) => dailyArtifactGroupId(userId, id));
  const rows = await artifactDb.findMany({
    where: { userId, groupId: { in: groupIds }, slot: "daily-you" },
  }).catch(() => []);
  for (const row of rows) {
    if (!row.groupId) continue;
    const prefix = `daily-you:${userId}:`;
    if (!row.groupId.startsWith(prefix)) continue;
    const lessonId = row.groupId.slice(prefix.length);
    out.set(lessonId, { bookmarked: Boolean(row.bookmarked), artifactId: row.id });
  }
  return out;
}

/** In-flight deduplication lock so concurrent requests for the same (dayKey, language) generate only once. */
const inFlight = new Map<string, Promise<DailyLessonRow>>();

async function generateAndStoreLesson(
  dayKey: string,
  language: DailyYouLanguage,
  deps: DailyYouDeps,
): Promise<DailyLessonRow> {
  const db = getLessonDb(deps);
  const vault = getVault(deps);
  const config = deps.modelConfig ?? liveModelConfig();
  if (!config.apiKey) {
    throw new DailyYouError(
      "unconfigured",
      "Daily You is not configured on the server yet (missing AI model key).",
      503,
    );
  }
  const mediaProvider = deps.mediaProvider !== undefined ? deps.mediaProvider : defaultMediaProvider();
  if (!mediaProvider || !mediaProvider.supports("image")) {
    throw new DailyYouError(
      "unconfigured",
      "Daily You image generation is not configured on the server yet.",
      503,
    );
  }

  const category = categoryForDay(dayKey);
  const recentRows = await db.findMany({
    where: { language },
    orderBy: { dayKey: "desc" },
    take: 14,
  }).catch(() => []);
  const recentTitles = recentRows.map((r) => r.title).filter(Boolean);

  const callModel = deps.callModel ?? callSophiaModel;
  let modelResult: SophiaModelResult;
  try {
    modelResult = await callModel({
      config,
      messages: buildLessonMessages(category, dayKey, language, recentTitles),
      responseFormat: { type: "json_object" },
      temperature: 0.75,
      maxTokens: 1200,
      timeoutMs: 45_000,
      log: deps.log,
      purpose: "daily-you",
    });
  } catch (err) {
    if (err instanceof DailyYouError) throw err;
    throw new DailyYouError(
      "generation_failed",
      err instanceof Error && err.message ? err.message : "Could not generate today's lesson right now. Please try again.",
      502,
    );
  }

  const lesson = parseLessonJson(modelResult.text);
  const fullImagePrompt = `${lesson.imagePrompt}. ${category.visualDirection} Strictly no text, no letters, no words, no watermarks, no UI overlays.`;

  let imageBytes: Uint8Array;
  let imageMime: string;
  try {
    const generated = await mediaProvider.generateImage({
      prompt: fullImagePrompt,
      aspectRatio: "16:9",
    });
    imageBytes = generated.bytes;
    imageMime = generated.mime || "image/png";
  } catch (err) {
    throw new DailyYouError(
      "image_failed",
      err instanceof Error && err.message ? err.message : "Could not create today's illustration right now. Please try again.",
      502,
    );
  }

  const key = dailyYouImageKey(dayKey, language, category.id, extFromMime(imageMime));
  let uploaded: { key: string; backend: string; bytes: number };
  try {
    uploaded = await vault.uploadBuffer(key, imageBytes, imageMime);
  } catch (err) {
    throw new DailyYouError(
      "storage_failed",
      err instanceof Error && err.message ? err.message : "Could not save today's illustration.",
      502,
    );
  }

  const id = randomUUID();
  try {
    return await db.create({
      data: {
        id,
        dayKey,
        language,
        category: category.id,
        title: lesson.title,
        hook: lesson.hook,
        paragraphsJson: JSON.stringify(lesson.paragraphs),
        actionsJson: JSON.stringify(lesson.actions),
        quoteText: lesson.quote?.text ?? null,
        quoteSource: lesson.quote?.source ?? null,
        imagePrompt: lesson.imagePrompt,
        imageKey: uploaded.key,
        imageMime,
        imageBytes: uploaded.bytes,
        imageBackend: uploaded.backend,
        model: modelResult.model,
      },
    });
  } catch (err) {
    // Handle multi-instance race where another worker inserted (dayKey, language) first.
    const code = (err as { code?: string })?.code;
    if (code === "P2002") {
      const existing = await db.findUnique({ where: { dayKey_language: { dayKey, language } } });
      if (existing) return existing;
    }
    throw new DailyYouError("storage_failed", "Could not save today's lesson.", 502);
  }
}

export async function getTodayDailyLesson(
  userId: string,
  language: DailyYouLanguage,
  deps: DailyYouDeps = {},
): Promise<{ todayKey: string; lesson: DailyLessonDto; categories: { id: DailyCategoryId; label: string; icon: string; active: boolean }[] }> {
  const db = getLessonDb(deps);
  const vault = getVault(deps);
  const dayKey = utcDayKey((deps.now ?? (() => new Date()))());
  const todayCategory = categoryForDay(dayKey);

  let row = await db.findUnique({ where: { dayKey_language: { dayKey, language } } });
  if (!row) {
    const lockKey = `${dayKey}:${language}`;
    let pending = inFlight.get(lockKey);
    if (!pending) {
      pending = generateAndStoreLesson(dayKey, language, deps).finally(() => {
        inFlight.delete(lockKey);
      });
      inFlight.set(lockKey, pending);
    }
    row = await pending;
  }

  const bookmarks = await loadUserBookmarks(userId, [row.id], deps);
  const lesson = await toDto(row, bookmarks.get(row.id) ?? { bookmarked: false, artifactId: null }, vault);
  const categories = DAILY_CATEGORIES.map((c) => ({
    id: c.id,
    label: language === "ar" ? c.labelAr : c.labelEn,
    icon: c.icon,
    active: c.id === todayCategory.id,
  }));

  return { todayKey: dayKey, lesson, categories };
}

export async function listDailyLessonHistory(
  userId: string,
  language: DailyYouLanguage,
  opts: { limit?: number; cursor?: string; includeToday?: boolean } = {},
  deps: DailyYouDeps = {},
): Promise<{ items: DailyLessonDto[]; nextCursor: string | null }> {
  const db = getLessonDb(deps);
  const vault = getVault(deps);
  const todayKey = utcDayKey((deps.now ?? (() => new Date()))());
  const limit = Math.max(1, Math.min(opts.limit ?? 20, 50));

  const dayFilter: Record<string, string> = {};
  if (opts.cursor && /^\d{4}-\d{2}-\d{2}$/.test(opts.cursor)) {
    dayFilter.lt = opts.cursor;
  } else if (!opts.includeToday) {
    dayFilter.lt = todayKey;
  }

  const rows = await db.findMany({
    where: {
      language,
      ...(Object.keys(dayFilter).length > 0 ? { dayKey: dayFilter } : {}),
    },
    orderBy: { dayKey: "desc" },
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const bookmarks = await loadUserBookmarks(userId, page.map((r) => r.id), deps);
  const items = await Promise.all(
    page.map((r) => toDto(r, bookmarks.get(r.id) ?? { bookmarked: false, artifactId: null }, vault)),
  );
  const nextCursor = hasMore && page.length > 0 ? page[page.length - 1]!.dayKey : null;
  return { items, nextCursor };
}

export async function readDailyLessonImage(
  lessonId: string,
  deps: DailyYouDeps = {},
): Promise<{ bytes?: Uint8Array; signedUrl?: string; mimeType: string } | null> {
  const db = getLessonDb(deps);
  const vault = getVault(deps);
  const row = await db.findUnique({ where: { id: lessonId } });
  if (!row || !row.imageKey) return null;
  const mimeType = row.imageMime || "image/png";
  if (row.imageBackend === "s3") {
    const signedUrl = await vault.getStreamUrl(row.imageKey, { expiresSeconds: 60 * 60 }).catch(() => null);
    if (signedUrl) return { signedUrl, mimeType };
  }
  if (vault.readBuffer) {
    const bytes = await vault.readBuffer(row.imageKey).catch(() => null);
    if (bytes) return { bytes, mimeType };
  }
  return null;
}

export async function toggleDailyLessonBookmark(
  userId: string,
  lessonId: string,
  desired: boolean | undefined,
  deps: DailyYouDeps = {},
): Promise<{ bookmarked: boolean; artifactId: string }> {
  const db = getLessonDb(deps);
  const artifactDb = getArtifactDb(deps);
  if (!artifactDb) {
    throw new DailyYouError("storage_failed", "Bookmark storage is not available right now.", 503);
  }
  const lesson = await db.findUnique({ where: { id: lessonId } });
  if (!lesson) {
    throw new DailyYouError("not_found", "That daily lesson could not be found.", 404);
  }

  const groupId = dailyArtifactGroupId(userId, lesson.id);
  const slot = "daily-you";
  const existing = await artifactDb.findUnique({ where: { groupId_slot: { groupId, slot } } });
  const nextBookmarked = typeof desired === "boolean" ? desired : !(existing?.bookmarked ?? false);
  const ext = extFromMime(lesson.imageMime || "image/png");
  const filename = `daily-you-${lesson.dayKey}-${lesson.category}.${ext}`;
  const metaJson = JSON.stringify({
    source: "daily-you",
    lessonId: lesson.id,
    dayKey: lesson.dayKey,
    category: lesson.category,
    language: normalizeDailyLanguage(lesson.language),
    prompt: `${lesson.title} — ${lesson.hook}`,
  });

  const saved = await artifactDb.upsert({
    where: { groupId_slot: { groupId, slot } },
    create: {
      id: randomUUID(),
      userId,
      kind: "image",
      groupId,
      slot,
      title: lesson.title,
      filename,
      mimeType: lesson.imageMime || "image/png",
      bytes: lesson.imageBytes || 0,
      objectKey: lesson.imageKey,
      backend: lesson.imageBackend || "disk",
      metaJson,
      bookmarked: nextBookmarked,
    },
    update: {
      title: lesson.title,
      objectKey: lesson.imageKey,
      backend: lesson.imageBackend || "disk",
      metaJson,
      bookmarked: nextBookmarked,
    },
  });

  return { bookmarked: Boolean(saved.bookmarked), artifactId: saved.id };
}
