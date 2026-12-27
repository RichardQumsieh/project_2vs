/**
 * LLM outline + structured spec planner for Sophia Presentations and Documents.
 *
 * Strictly cloud-AI backed with ZERO generic boilerplate fallback:
 *  - Stage 1: Outline & visual architecture plan
 *  - Stage 2: Batched structured JSON generation against strict Zod schemas
 *  - Stage 3: Per-slide / per-section validation + topic-relevance check +
 *             targeted repair retries (regenerating only failing slides)
 *  - On persistent failure: throws DocGenerationError (retryable, zero credits metered).
 */

import type { ModelClientConfig } from "./model-provider.js";
import { callSophiaCompletion } from "./sophia-model.js";
import { meterUsage } from "./usage-meter.js";
import {
  DOC_THEME_IDS,
  ELEMENT_ANIMATIONS,
  SLIDE_LAYOUTS,
  SLIDE_TRANSITIONS,
  documentSpecSchema,
  presentationSpecSchema,
  type DocThemeId,
  type DocType,
  type DocumentSpec,
  type ElementAnimation,
  type PresentationSpec,
  type SlideLayout,
  type SlideTransition,
} from "./sophia-docs-spec.js";

export type DocGenerationErrorCode = "MODEL_UNAVAILABLE" | "GENERATION_FAILED";

export class DocGenerationError extends Error {
  readonly code: DocGenerationErrorCode;
  readonly retryable: boolean;
  readonly details: string[];

  constructor(
    code: DocGenerationErrorCode,
    message: string,
    options?: { retryable?: boolean; details?: string[] },
  ) {
    super(message);
    this.name = "DocGenerationError";
    this.code = code;
    this.retryable = options?.retryable ?? true;
    this.details = options?.details ?? [];
  }
}

export type PlanPresentationInput = {
  topic: string;
  title?: string;
  slidesCount?: number;
  theme?: DocThemeId;
  language?: "en" | "ar";
  audience?: string;
  style?: "executive" | "keynote" | "academic" | "pitch" | "lesson";
  includeMath?: boolean;
  dataNotes?: string;
};

export type PlanDocumentInput = {
  topic: string;
  title?: string;
  docType?: DocType;
  theme?: DocThemeId;
  language?: "en" | "ar";
  includeToc?: boolean;
  includeAnswerKey?: boolean;
  dataNotes?: string;
};

export type PresentationRequestAnalysis = {
  lang: "en" | "ar";
  slidesCount: number;
  theme: DocThemeId;
  wantsChart: boolean;
  wantsMultipleCharts: boolean;
  wantsTimeline: boolean;
  wantsMath: boolean;
};

function extractJsonObject(raw: string): unknown {
  const unfenced = raw
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/, "")
    .trim();
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Model did not return a JSON object");
  }
  return JSON.parse(unfenced.slice(start, end + 1));
}

function chooseDefaultTheme(topic: string, style?: string): DocThemeId {
  const lower = topic.toLowerCase();
  if (/petra|jordan|desert|archaeolog|history|heritage|البتراء|الأردن/.test(lower)) return "petra_sand";
  if (/math|physics|calculus|chemistry|biology|worksheet|lesson|رياضيات|فيزياء/.test(lower) || style === "academic" || style === "lesson") {
    return "emerald_scholar";
  }
  if (/finance|strategy|investor|pitch|luxury|architecture|executive/.test(lower) || style === "executive" || style === "pitch") {
    return "obsidian_gold";
  }
  if (/ai|tech|cloud|software|quantum|space|engineering/.test(lower)) return "midnight_cobalt";
  return "ivory_editorial";
}

export function analyzePresentationRequest(input: PlanPresentationInput): PresentationRequestAnalysis {
  const combined = [input.topic, input.title ?? "", input.dataNotes ?? ""].join(" ");
  const lower = combined.toLowerCase();
  const lang = input.language ?? (/[\u0600-\u06FF]/.test(input.topic) ? "ar" : "en");
  const wantsMultipleCharts = /\bcharts\b|\bgraphs\b|رسوم\s*بيانية/i.test(combined);
  const wantsChart =
    wantsMultipleCharts ||
    /\b(chart|graph|data|metrics|statistics|numbers|comparison|breakdown)\b|رسم\s*بياني|إحصائيات/i.test(combined);
  const wantsTimeline =
    /\b(timeline|chronolog|history|historical|evolution|era|eras|milestones|centuries|roadmap)\b|خط\s*زمني|تاريخ|مراحل/i.test(
      combined,
    );
  const wantsMath = Boolean(
    input.includeMath ||
      /\b(math|physics|calculus|equation|projectile|kinematics|integral|derivative|formula)\b|فيزياء|رياضيات/i.test(
        combined,
      ),
  );
  const defaultSlides = wantsMultipleCharts && wantsTimeline ? 9 : 8;
  const slidesCount = Math.max(5, Math.min(18, input.slidesCount ?? defaultSlides));
  const theme = input.theme ?? chooseDefaultTheme(lower, input.style);
  return { lang, slidesCount, theme, wantsChart, wantsMultipleCharts, wantsTimeline, wantsMath };
}

const LAYOUT_ALIASES: Record<string, SlideLayout> = {
  title: "title",
  cover: "title",
  hero: "title",
  section: "section",
  divider: "section",
  chapter: "section",
  bullets: "bullets",
  bullet: "bullets",
  key_points: "bullets",
  overview: "bullets",
  content: "bullets",
  two_column: "two_column",
  columns: "two_column",
  split: "two_column",
  chart: "chart",
  graph: "chart",
  data: "chart",
  table: "table",
  matrix: "table",
  comparison: "table",
  quote: "quote",
  callout: "quote",
  image: "image",
  photo: "image",
  visual: "image",
  timeline: "timeline",
  chronology: "timeline",
  roadmap: "timeline",
  summary: "summary",
  conclusion: "summary",
  takeaways: "summary",
  closing: "summary",
  math: "math",
};

const BOILERPLATE_SIGNATURES = [
  "context & strategic framing",
  "current landscape vs. opportunity",
  "performance trajectory by quarter",
  "fragmented workflows slow down",
  "phased execution timeline",
  "discovery & outline",
  "visual architecture",
  "clarity score",
  "native editable",
  "3.4×",
  "faster delivery",
  "execution matrix & benchmarks",
  "lorem ipsum",
  "executive deck with native charts, structured visuals",
];

const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "of", "on", "in", "to", "for", "with", "about", "by", "from", "at", "as", "into",
  "create", "make", "build", "generate", "write", "animated", "presentation", "deck", "slides", "slide", "document",
  "report", "chart", "charts", "graph", "graphs", "timeline", "table", "summary", "overview", "using", "include",
  "please", "sophia", "show", "give", "that", "this", "these", "those", "how", "why", "what", "when", "where",
  "عرض", "تقديمي", "شرائح", "مستند", "تقرير", "عن", "مع", "في", "من", "على", "إلى",
]);

export function extractTopicKeywords(topic: string, title?: string): string[] {
  const combined = `${topic} ${title ?? ""}`
    .toLowerCase()
    .replace(/['’]s\b/g, "")
    .replace(/[^a-z0-9\u0600-\u06FF\s-]+/g, " ");
  const tokens = combined
    .split(/[\s-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
  return [...new Set(tokens)].slice(0, 12);
}

function clampStr(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== "string") return undefined;
  const s = val.replace(/\s+/g, " ").trim();
  if (!s) return undefined;
  if (s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > maxLen * 0.6 ? cut.slice(0, lastSpace) : cut).trim() + "…";
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const cleaned = val.replace(/[,\s%$€£]/g, "").trim();
    if (!cleaned) return null;
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function normalizeStringArray(val: unknown, maxItems: number, maxItemLen: number): string[] | undefined {
  if (!Array.isArray(val)) return undefined;
  const out: string[] = [];
  for (const item of val) {
    const s = clampStr(item, maxItemLen);
    if (s) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : undefined;
}

function normalizeChartRaw(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const c = raw as Record<string, unknown>;
  const labels = normalizeStringArray(c.labels, 24, 48);
  const chartTypeRaw = typeof c.type === "string" ? c.type.trim().toLowerCase() : "bar";
  const chartType = ["bar", "line", "area", "pie", "doughnut"].includes(chartTypeRaw) ? chartTypeRaw : "bar";
  if (!labels || labels.length < 2 || !Array.isArray(c.series)) return undefined;
  const series = c.series
    .map((s, sIdx) => {
      if (!s || typeof s !== "object") return null;
      const sr = s as Record<string, unknown>;
      const name = clampStr(sr.name, 60) ?? `Series ${sIdx + 1}`;
      if (!Array.isArray(sr.values)) return null;
      const values: number[] = [];
      for (let i = 0; i < labels.length; i++) {
        values.push(toFiniteNumber(sr.values[i]) ?? 0);
      }
      if (values.every((v) => v === 0)) return null;
      return { name, values };
    })
    .filter((x): x is { name: string; values: number[] } => Boolean(x))
    .slice(0, 5);
  if (series.length === 0) return undefined;
  const chartObj: Record<string, unknown> = { type: chartType, labels, series };
  const cTitle = clampStr(c.title, 120);
  if (cTitle) chartObj.title = cTitle;
  const unit = clampStr(c.unit, 24);
  if (unit) chartObj.unit = unit;
  return chartObj;
}

function normalizeTableRaw(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const t = raw as Record<string, unknown>;
  const headers = normalizeStringArray(t.headers, 8, 80);
  if (!headers || headers.length < 2 || !Array.isArray(t.rows)) return undefined;
  const rows = t.rows
    .map((row) => {
      if (!Array.isArray(row)) return null;
      const cells: string[] = [];
      for (let i = 0; i < headers.length; i++) {
        cells.push(clampStr(row[i], 160) ?? "—");
      }
      return cells;
    })
    .filter((x): x is string[] => Boolean(x))
    .slice(0, 16);
  if (rows.length === 0) return undefined;
  const tableObj: Record<string, unknown> = { headers, rows };
  const caption = clampStr(t.caption, 160);
  if (caption) tableObj.caption = caption;
  return tableObj;
}

export function normalizeSlideRaw(raw: unknown, index: number): Record<string, unknown> {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawLayout = typeof obj.layout === "string" ? obj.layout.trim().toLowerCase() : "";
  const layout: SlideLayout = index === 0 ? "title" : (LAYOUT_ALIASES[rawLayout] ?? "bullets");

  const transitionRaw = typeof obj.transition === "string" ? obj.transition.trim().toLowerCase() : "";
  const transition: SlideTransition = (SLIDE_TRANSITIONS as readonly string[]).includes(transitionRaw)
    ? (transitionRaw as SlideTransition)
    : "fade";

  const animRaw = typeof obj.animation === "string" ? obj.animation.trim().toLowerCase() : "";
  const animation: ElementAnimation = (ELEMENT_ANIMATIONS as readonly string[]).includes(animRaw)
    ? (animRaw as ElementAnimation)
    : "fly_up";

  const slide: Record<string, unknown> = {
    layout,
    title: clampStr(obj.title, 160) ?? `Slide ${index + 1}`,
    transition,
    animation,
  };

  const kicker = clampStr(obj.kicker, 60);
  if (kicker) slide.kicker = kicker;
  const subtitle = clampStr(obj.subtitle, 260);
  if (subtitle) slide.subtitle = subtitle;
  const callout = clampStr(obj.callout, 260);
  if (callout) slide.callout = callout;
  const source = clampStr(obj.source, 220);
  if (source) slide.source = source;
  const speakerNotes = clampStr(obj.speakerNotes, 800);
  if (speakerNotes) slide.speakerNotes = speakerNotes;
  const imagePrompt = clampStr(obj.imagePrompt, 400);
  if (imagePrompt) slide.imagePrompt = imagePrompt;
  const imageCaption = clampStr(obj.imageCaption, 180);
  if (imageCaption) slide.imageCaption = imageCaption;

  const bullets = normalizeStringArray(obj.bullets, 8, 260);
  if (bullets) slide.bullets = bullets;

  const leftTitle = clampStr(obj.leftTitle, 100);
  if (leftTitle) slide.leftTitle = leftTitle;
  const leftBullets = normalizeStringArray(obj.leftBullets, 6, 240);
  if (leftBullets) slide.leftBullets = leftBullets;
  const rightTitle = clampStr(obj.rightTitle, 100);
  if (rightTitle) slide.rightTitle = rightTitle;
  const rightBullets = normalizeStringArray(obj.rightBullets, 6, 240);
  if (rightBullets) slide.rightBullets = rightBullets;

  if (Array.isArray(obj.metrics)) {
    const metrics = obj.metrics
      .map((m) => {
        if (!m || typeof m !== "object") return null;
        const mr = m as Record<string, unknown>;
        const value = clampStr(mr.value, 32);
        const label = clampStr(mr.label, 60);
        return value && label ? { value, label } : null;
      })
      .filter((x): x is { value: string; label: string } => Boolean(x))
      .slice(0, 4);
    if (metrics.length > 0) slide.metrics = metrics;
  }

  const chart = normalizeChartRaw(obj.chart);
  if (chart) slide.chart = chart;

  const table = normalizeTableRaw(obj.table);
  if (table) slide.table = table;

  if (obj.quote && typeof obj.quote === "object") {
    const q = obj.quote as Record<string, unknown>;
    const qText = clampStr(q.text, 420);
    const qAuthor = clampStr(q.author, 100);
    if (qText && qAuthor) {
      const quoteObj: Record<string, unknown> = { text: qText, author: qAuthor };
      const role = clampStr(q.role, 100);
      if (role) quoteObj.role = role;
      slide.quote = quoteObj;
    }
  }

  if (Array.isArray(obj.timeline)) {
    const timeline = obj.timeline
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const ir = item as Record<string, unknown>;
        const date = clampStr(ir.date, 40);
        const title = clampStr(ir.title, 80);
        if (!date || !title) return null;
        const detail = clampStr(ir.detail, 220) ?? "";
        return { date, title, detail };
      })
      .filter((x): x is { date: string; title: string; detail: string } => Boolean(x))
      .slice(0, 6);
    if (timeline.length >= 2) slide.timeline = timeline;
  }

  if (obj.math && typeof obj.math === "object") {
    slide.math = obj.math;
  }

  return slide;
}

export function normalizeRawPresentationSpec(raw: unknown, input: PlanPresentationInput): Record<string, unknown> {
  const analysis = analyzePresentationRequest(input);
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawSlides = Array.isArray(obj.slides) ? obj.slides : [];
  const slides = rawSlides.slice(0, 24).map((s, idx) => normalizeSlideRaw(s, idx));

  const themeRaw = typeof obj.theme === "string" ? obj.theme.trim() : "";
  const theme: DocThemeId = (DOC_THEME_IDS as readonly string[]).includes(themeRaw)
    ? (themeRaw as DocThemeId)
    : analysis.theme;

  const lang = obj.language === "ar" || obj.language === "en" ? obj.language : analysis.lang;
  const title = clampStr(obj.title, 160) ?? clampStr(input.title, 160) ?? clampStr(input.topic, 120) ?? "Presentation";
  const subtitle = clampStr(obj.subtitle, 260) ?? "";
  const author = clampStr(obj.author, 80) ?? "Sophia Studio";
  const outline = normalizeStringArray(obj.outline, 24, 160) ?? slides.map((s) => String(s.title ?? ""));

  return { title, subtitle, author, language: lang, theme, outline, slides };
}

export type SlideQualityIssue = {
  slideIndex: number; // -1 for deck-level issue
  message: string;
};

function slideTextBlob(s: PresentationSpec["slides"][number]): string {
  return [
    s.kicker ?? "",
    s.title,
    s.subtitle ?? "",
    ...(s.bullets ?? []),
    s.leftTitle ?? "",
    ...(s.leftBullets ?? []),
    s.rightTitle ?? "",
    ...(s.rightBullets ?? []),
    s.callout ?? "",
    s.source ?? "",
    s.imageCaption ?? "",
    ...(s.metrics ?? []).map((m) => `${m.value} ${m.label}`),
    ...(s.timeline ?? []).map((t) => `${t.date} ${t.title} ${t.detail}`),
    s.chart?.title ?? "",
    ...(s.chart?.labels ?? []),
    ...(s.chart?.series ?? []).map((sr) => sr.name),
    ...(s.table?.headers ?? []),
    ...(s.table?.rows ?? []).flat(),
    s.quote?.text ?? "",
    s.quote?.author ?? "",
  ]
    .join(" ")
    .toLowerCase();
}

export function validatePresentationQualityDetailed(
  spec: PresentationSpec,
  input: PlanPresentationInput,
): SlideQualityIssue[] {
  const issues: SlideQualityIssue[] = [];
  const analysis = analyzePresentationRequest(input);
  const topicLower = input.topic.toLowerCase();
  const isMetaPresentationTopic = /presentation\s*tool|slide\s*software|workflow\s*software/i.test(topicLower);
  const keywords = extractTopicKeywords(input.topic, input.title);

  if (spec.slides.length < 4) {
    issues.push({ slideIndex: -1, message: `Deck has only ${spec.slides.length} slides; expected at least 4.` });
  }
  if (spec.slides[0]?.layout !== "title") {
    issues.push({ slideIndex: 0, message: "Slide 1 must use layout 'title'." });
  }

  let chartSlides = 0;
  let timelineSlides = 0;
  let topicMatchedSlides = 0;

  spec.slides.forEach((s, idx) => {
    const n = idx + 1;
    const blob = slideTextBlob(s);

    if (!isMetaPresentationTopic) {
      for (const sig of BOILERPLATE_SIGNATURES) {
        if (blob.includes(sig)) {
          issues.push({
            slideIndex: idx,
            message: `Slide ${n} contains generic boilerplate ("${sig}") instead of topic-specific content.`,
          });
          break;
        }
      }
    }

    if (keywords.length > 0 && keywords.some((kw) => blob.includes(kw))) {
      topicMatchedSlides += 1;
    }

    if (s.layout === "chart") {
      if (!s.chart || s.chart.labels.length < 2 || s.chart.series.length < 1) {
        issues.push({ slideIndex: idx, message: `Slide ${n} (chart) is missing valid chart labels/series.` });
      } else {
        chartSlides += 1;
      }
    } else if (s.layout === "timeline") {
      if (!s.timeline || s.timeline.length < 3) {
        issues.push({ slideIndex: idx, message: `Slide ${n} (timeline) must contain at least 3 chronological milestones.` });
      } else {
        timelineSlides += 1;
      }
    } else if (s.layout === "table") {
      if (!s.table || s.table.headers.length < 2 || s.table.rows.length < 2) {
        issues.push({ slideIndex: idx, message: `Slide ${n} (table) must contain at least 2 columns and 2 rows.` });
      }
    } else if (s.layout === "two_column") {
      if ((!s.leftBullets || s.leftBullets.length === 0) && (!s.rightBullets || s.rightBullets.length === 0)) {
        issues.push({ slideIndex: idx, message: `Slide ${n} (two_column) is empty; needs leftBullets and rightBullets.` });
      }
    } else if (s.layout === "bullets" || s.layout === "summary") {
      if ((!s.bullets || s.bullets.length < 2) && (!s.metrics || s.metrics.length < 2)) {
        issues.push({ slideIndex: idx, message: `Slide ${n} (${s.layout}) needs at least 2 bullets or metrics.` });
      }
    } else if (s.layout === "quote") {
      if (!s.quote?.text) {
        issues.push({ slideIndex: idx, message: `Slide ${n} (quote) is missing quote text.` });
      }
    } else if (s.layout === "image") {
      if (!s.imagePrompt && (!s.bullets || s.bullets.length === 0)) {
        issues.push({ slideIndex: idx, message: `Slide ${n} (image) needs imagePrompt and supporting bullets.` });
      }
    }
  });

  // Topic-relevance check: at least half of all slides (and >=2 slides) must visibly reference the user's subject
  if (keywords.length > 0 && spec.slides.length >= 4) {
    const minRelevant = Math.max(2, Math.ceil(spec.slides.length * 0.5));
    if (topicMatchedSlides < minRelevant) {
      issues.push({
        slideIndex: -1,
        message: `Deck lacks topic relevance: only ${topicMatchedSlides}/${spec.slides.length} slides mention key subject terms (${keywords.slice(0, 5).join(", ")}).`,
      });
    }
  }

  if (analysis.wantsChart && chartSlides === 0) {
    issues.push({ slideIndex: -1, message: "User requested charts/data, but the deck has no valid 'chart' slide." });
  }
  if (analysis.wantsTimeline && timelineSlides === 0) {
    issues.push({
      slideIndex: -1,
      message: "User requested a timeline, but the deck has no valid 'timeline' slide with >=3 milestones.",
    });
  }

  return issues;
}

export function validatePresentationQuality(spec: PresentationSpec, input: PlanPresentationInput): string[] {
  return validatePresentationQualityDetailed(spec, input).map((i) => i.message);
}

type CompletionFn = typeof callSophiaCompletion;

type OutlineSlidePlan = {
  layout: SlideLayout;
  kicker?: string;
  title: string;
  focus: string;
  sourceHint?: string;
};

type OutlinePlan = {
  title: string;
  subtitle: string;
  author: string;
  theme: DocThemeId;
  language: "en" | "ar";
  slides: OutlineSlidePlan[];
};

function parseOutlinePlan(
  raw: unknown,
  analysis: PresentationRequestAnalysis,
  input: PlanPresentationInput,
): OutlinePlan | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.slides) || obj.slides.length < 4) return null;
  const slides: OutlineSlidePlan[] = [];
  for (let i = 0; i < obj.slides.length && i < 18; i++) {
    const s = obj.slides[i];
    if (!s || typeof s !== "object") continue;
    const sr = s as Record<string, unknown>;
    const rawLayout = typeof sr.layout === "string" ? sr.layout.trim().toLowerCase() : "";
    const layout: SlideLayout = i === 0 ? "title" : (LAYOUT_ALIASES[rawLayout] ?? "bullets");
    const title = clampStr(sr.title, 160);
    const focus = clampStr(sr.focus, 360) ?? title ?? "";
    if (!title) continue;
    slides.push({
      layout,
      kicker: clampStr(sr.kicker, 60),
      title,
      focus,
      sourceHint: clampStr(sr.sourceHint, 180),
    });
  }
  if (slides.length < 4) return null;
  return {
    title: clampStr(obj.title, 160) ?? clampStr(input.title, 160) ?? clampStr(input.topic, 120) ?? "Presentation",
    subtitle: clampStr(obj.subtitle, 260) ?? "",
    author: clampStr(obj.author, 80) ?? "Sophia Studio",
    theme: (DOC_THEME_IDS as readonly string[]).includes(String(obj.theme ?? ""))
      ? (obj.theme as DocThemeId)
      : analysis.theme,
    language: obj.language === "ar" || obj.language === "en" ? obj.language : analysis.lang,
    slides,
  };
}

export async function planPresentationSpec(
  input: PlanPresentationInput,
  modelConfig: ModelClientConfig | null,
  userId?: string,
  completeFn: CompletionFn = callSophiaCompletion,
): Promise<PresentationSpec> {
  if (!modelConfig) {
    throw new DocGenerationError(
      "MODEL_UNAVAILABLE",
      "Cloud AI is not configured right now, so I couldn't build this presentation. No credits were charged — please check your AI model settings and retry.",
      { retryable: true },
    );
  }

  const analysis = analyzePresentationRequest(input);
  const { lang, slidesCount, theme } = analysis;
  const usageCalls: Array<{ feature: string; inLen: number; outLen: number }> = [];
  const recordUsage = (feature: string, inLen: number, outLen: number) => {
    usageCalls.push({ feature, inLen, outLen });
  };
  const flushUsageOnSuccess = () => {
    for (const u of usageCalls) {
      meterUsage({
        feature: u.feature,
        kind: "ai",
        userId,
        inputTokens: Math.ceil(u.inLen / 4),
        outputTokens: Math.ceil(u.outLen / 4),
        estimated: true,
      });
    }
  };

  // Stage 1: Outline & visual architecture
  const outlineSystem = [
    "You are an elite presentation architect creating commercial-grade keynote decks (Genspark / McKinsey / Apple Keynote quality).",
    "Return ONLY one valid JSON object. No markdown fences, no commentary.",
    `Write all text in ${lang === "ar" ? "natural Modern Standard Arabic" : "English"}.`,
    `Theme: "${theme}". Plan exactly ${slidesCount} cohesive slides.`,
    `Allowed layouts: ${SLIDE_LAYOUTS.join(", ")}.`,
    "Strict design rules:",
    "- Slide 1 MUST be 'title'. The final slide should be 'summary' (or 'quote' if fitting).",
    "- Never repeat the same body layout on two consecutive slides.",
    "- Every title must be a crisp, specific claim or insight about the topic — NEVER generic filler.",
    analysis.wantsMultipleCharts
      ? "- The user asked for CHARTS (plural): include AT LEAST TWO 'chart' slides with distinct real, verifiable quantitative datasets and real published sources."
      : analysis.wantsChart
        ? "- The user asked for a chart/data: include AT LEAST ONE 'chart' slide with real, verifiable quantitative data and a real published source."
        : "- Include at least one 'chart' slide with real, verifiable quantitative data.",
    analysis.wantsTimeline
      ? "- The user asked for a TIMELINE: include a dedicated 'timeline' slide with 4–5 historically/chronologically accurate dated milestones."
      : "- Include a 'timeline' or 'table' slide where it clarifies chronology or comparison.",
    analysis.wantsMath
      ? "- Include a 'math' slide with valid LaTeX, step-by-step working, and a plottable curve."
      : "",
    "- NEVER invent fake Q1–Q4 metrics or placeholder statistics. Every number must come from real published history, science, engineering, or the user's notes.",
  ]
    .filter(Boolean)
    .join("\n");

  const outlineUser = [
    `Topic: ${input.topic}`,
    input.title ? `Preferred title: ${input.title}` : "",
    input.audience ? `Audience: ${input.audience}` : "",
    input.style ? `Style: ${input.style}` : "",
    input.dataNotes ? `Data & notes: ${input.dataNotes}` : "",
    'Return JSON: { "title": string, "subtitle": string, "author": "Sophia Studio", "language": "en"|"ar", "theme": string, "slides": [{ "layout": string, "kicker": string, "title": string, "focus": string, "sourceHint": string }] }',
  ]
    .filter(Boolean)
    .join("\n");

  let outline: OutlinePlan | null = null;
  try {
    const outStep = await completeFn({
      config: modelConfig,
      messages: [
        { role: "system", content: outlineSystem },
        { role: "user", content: outlineUser },
      ],
      tools: [],
      maxTokens: 1600,
      timeoutMs: 35_000,
      purpose: "docs_outline",
    });
    recordUsage("sophia:docs:outline", outlineSystem.length + outlineUser.length, outStep.text?.length ?? 0);
    outline = parseOutlinePlan(extractJsonObject(outStep.text), analysis, input);
  } catch (err) {
    console.warn("[sophia-docs] Stage 1 outline call failed:", err instanceof Error ? err.message : String(err));
  }

  // Stage 2: Batched structured slide generation
  const slidesSystem = [
    "You are an elite presentation writer and data visualizer.",
    "Return ONLY one valid JSON object matching the requested schema. No markdown fences, no commentary, no null values (omit optional keys instead of setting null).",
    `Write all visible text in ${lang === "ar" ? "natural Modern Standard Arabic" : "English"}.`,
    "Strict content & layout rules:",
    "- Every single slide MUST be 100% specific to the topic with real, accurate, sourced facts. NEVER output generic business boilerplate or fake Q1-Q4 progress indexes.",
    "- Keep bullets crisp (10–20 words each) so text fits cleanly with zero overflow.",
    "- For 'chart' slides: provide real numeric values matching labels.length exactly, a clear unit, a sharp callout stat, 2–3 takeaway bullets, and a real 'source' citation.",
    "- For 'timeline' slides: provide 4–5 chronological items with real dates, short titles (<=45 chars), concrete details (12–24 words), and a 'source' citation.",
    "- For 'bullets' and 'summary' slides: provide 3–5 crisp bullets, 2–3 real headline 'metrics' ({value, label}), and a 'callout' or 'source'.",
    "- For 'two_column' slides: provide 'leftTitle', 'leftBullets' (3–4), 'rightTitle', 'rightBullets' (3–4), and optional 2–3 'metrics'.",
    "- For 'table' slides: provide 'headers' (3–5) and 'rows' (3–5), each row matching headers.length, plus 'caption' and 'source'.",
    "- For 'title' and 'image' slides: write an 'imagePrompt' for pure 4K editorial photography/architecture with NO text, NO labels, NO embedded charts or infographics.",
    "- Use smooth timing transitions ('fade'|'push'|'wipe'|'morph') and subtle animations ('fly_up'|'fade'|'fly_in'). Include concise 'speakerNotes' on every slide.",
  ].join("\n");

  const schemaHint =
    'Schema: { "title", "subtitle", "author", "language", "theme", "outline": string[], "slides": [{ "layout", "kicker"?, "title", "subtitle"?, "bullets"?, "leftTitle"?, "leftBullets"?, "rightTitle"?, "rightBullets"?, "metrics"?: [{ "value", "label" }], "chart"?: { "type": "bar"|"line"|"area"|"pie"|"doughnut", "title"?, "labels": string[], "series": [{ "name": string, "values": number[] }], "unit"? }, "table"?: { "headers": string[], "rows": string[][], "caption"? }, "quote"?: { "text", "author", "role"? }, "timeline"?: [{ "date", "title", "detail" }], "math"?: { "problemTitle"?, "given"?, "formulaLatex", "steps": [{ "title", "latex"?, "explanation" }], "finalAnswerLatex"?, "graph"?: { "title"?, "xLabel", "yLabel", "xMin", "xMax", "yMin"?, "yMax"?, "curves": [{ "label", "expression" }], "shade"?, "points"? } }, "imagePrompt"?, "imageCaption"?, "callout"?, "source"?, "speakerNotes"?, "transition", "animation" }] }';

  const buildBatchPrompt = (batchSlides: OutlineSlidePlan[] | null, batchLabel?: string) =>
    [
      `Topic: ${input.topic}`,
      outline ? `Deck title: ${outline.title} | Subtitle: ${outline.subtitle} | Theme: ${outline.theme}` : `Theme: ${theme} | Slides: ${slidesCount}`,
      input.audience ? `Audience: ${input.audience}` : "",
      input.style ? `Style: ${input.style}` : "",
      input.dataNotes ? `Data & notes: ${input.dataNotes}` : "",
      batchSlides
        ? `Generate ONLY these ${batchSlides.length} slides${batchLabel ? ` (${batchLabel})` : ""} following this exact outline:\n${JSON.stringify(batchSlides)}`
        : `Generate all ${slidesCount} slides directly.`,
      schemaHint,
    ]
      .filter(Boolean)
      .join("\n");

  let candidateRaw: Record<string, unknown> | null = null;
  let lastErrors: string[] = [];

  try {
    if (outline && outline.slides.length > 10) {
      const mid = Math.ceil(outline.slides.length / 2);
      const [firstStep, secondStep] = await Promise.all([
        completeFn({
          config: modelConfig,
          messages: [
            { role: "system", content: slidesSystem },
            { role: "user", content: buildBatchPrompt(outline.slides.slice(0, mid), "part 1 of 2") },
          ],
          tools: [],
          maxTokens: 4500,
          timeoutMs: 60_000,
          purpose: "docs_slides_batch1",
        }),
        completeFn({
          config: modelConfig,
          messages: [
            { role: "system", content: slidesSystem },
            { role: "user", content: buildBatchPrompt(outline.slides.slice(mid), "part 2 of 2") },
          ],
          tools: [],
          maxTokens: 4500,
          timeoutMs: 60_000,
          purpose: "docs_slides_batch2",
        }),
      ]);
      recordUsage("sophia:docs:plan", slidesSystem.length * 2, (firstStep.text?.length ?? 0) + (secondStep.text?.length ?? 0));
      const p1 = extractJsonObject(firstStep.text) as Record<string, unknown>;
      const p2 = extractJsonObject(secondStep.text) as Record<string, unknown>;
      candidateRaw = {
        ...p1,
        title: outline.title,
        subtitle: outline.subtitle,
        author: outline.author,
        theme: outline.theme,
        language: outline.language,
        slides: [
          ...(Array.isArray(p1.slides) ? p1.slides : []),
          ...(Array.isArray(p2.slides) ? p2.slides : []),
        ],
      };
    } else {
      const userPrompt = buildBatchPrompt(outline ? outline.slides : null);
      const step = await completeFn({
        config: modelConfig,
        messages: [
          { role: "system", content: slidesSystem },
          { role: "user", content: userPrompt },
        ],
        tools: [],
        maxTokens: 5500,
        timeoutMs: 60_000,
        purpose: "docs_plan",
      });
      recordUsage("sophia:docs:plan", slidesSystem.length + userPrompt.length, step.text?.length ?? 0);
      candidateRaw = extractJsonObject(step.text) as Record<string, unknown>;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    lastErrors = [`Initial slide generation failed: ${msg}`];
    console.warn("[sophia-docs] Stage 2 slide generation failed:", msg);
  }

  // Stage 3: Validate + up to 2 targeted repair retries (regenerating ONLY failed slides when possible)
  const MAX_REPAIR_ATTEMPTS = 2;
  for (let attempt = 0; attempt <= MAX_REPAIR_ATTEMPTS && candidateRaw; attempt++) {
    const normalized = normalizeRawPresentationSpec(candidateRaw, input);
    const parsed = presentationSpecSchema.safeParse(normalized);

    if (parsed.success) {
      const detailedIssues = validatePresentationQualityDetailed(parsed.data, input);
      if (detailedIssues.length === 0) {
        flushUsageOnSuccess();
        return parsed.data;
      }
      lastErrors = detailedIssues.map((d) => d.message);
      console.warn(`[sophia-docs] Deck quality check failed (attempt ${attempt + 1}):`, lastErrors.join(" | "));
      if (attempt === MAX_REPAIR_ATTEMPTS) break;

      const failedIndices = [...new Set(detailedIssues.filter((d) => d.slideIndex >= 0).map((d) => d.slideIndex))];
      const hasDeckLevelIssue = detailedIssues.some((d) => d.slideIndex === -1);

      try {
        if (!hasDeckLevelIssue && failedIndices.length > 0 && failedIndices.length < parsed.data.slides.length) {
          // Targeted per-slide repair: regenerate ONLY the failed slides
          const repairPrompt = [
            `Topic: ${input.topic}`,
            `Regenerate ONLY the ${failedIndices.length} failed slide(s) listed below so every issue is resolved with real, topic-specific, sourced facts.`,
            "Issues to fix:",
            detailedIssues.map((d, i) => `${i + 1}. ${d.message}`).join("\n"),
            "Failed slides (with 0-based index):",
            JSON.stringify(failedIndices.map((idx) => ({ index: idx, slide: parsed.data.slides[idx] }))),
            'Return ONLY JSON: { "patches": [{ "index": number, "slide": { ...SlideSpec } }] }',
          ].join("\n");
          const patchStep = await completeFn({
            config: modelConfig,
            messages: [
              { role: "system", content: slidesSystem },
              { role: "user", content: repairPrompt },
            ],
            tools: [],
            maxTokens: 3200,
            timeoutMs: 45_000,
            purpose: "docs_slide_repair",
          });
          recordUsage("sophia:docs:repair", slidesSystem.length + repairPrompt.length, patchStep.text?.length ?? 0);
          const patchObj = extractJsonObject(patchStep.text) as { patches?: Array<{ index?: unknown; slide?: unknown }> };
          if (Array.isArray(patchObj.patches)) {
            const nextSlides = [...parsed.data.slides] as unknown[];
            for (const p of patchObj.patches) {
              if (typeof p.index === "number" && p.index >= 0 && p.index < nextSlides.length && p.slide) {
                nextSlides[p.index] = p.slide;
              }
            }
            candidateRaw = { ...parsed.data, slides: nextSlides };
            continue;
          }
        }

        // Full-deck repair when a deck-level requirement (e.g. missing chart/timeline or topic relevance) failed
        const repairUser = [
          `Topic: ${input.topic}`,
          "Fix ALL of these validation issues in the presentation JSON below and return the complete repaired JSON object (no markdown fences, no nulls):",
          lastErrors.map((q, i) => `${i + 1}. ${q}`).join("\n"),
          schemaHint,
          "Current JSON:",
          JSON.stringify(parsed.data),
        ].join("\n");
        const repaired = await completeFn({
          config: modelConfig,
          messages: [
            { role: "system", content: slidesSystem },
            { role: "user", content: repairUser },
          ],
          tools: [],
          maxTokens: 5500,
          timeoutMs: 55_000,
          purpose: "docs_repair",
        });
        recordUsage("sophia:docs:repair", slidesSystem.length + repairUser.length, repaired.text?.length ?? 0);
        candidateRaw = extractJsonObject(repaired.text) as Record<string, unknown>;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastErrors.push(`Repair attempt ${attempt + 1} failed: ${msg}`);
        console.warn("[sophia-docs] Repair call failed:", msg);
        break;
      }
    } else {
      const zodIssues = parsed.error.issues.slice(0, 8).map((i) => `${i.path.join(".")}: ${i.message}`);
      lastErrors = zodIssues;
      console.warn(`[sophia-docs] Zod schema validation failed (attempt ${attempt + 1}):`, zodIssues.join(" | "));
      if (attempt === MAX_REPAIR_ATTEMPTS) break;
      try {
        const repairUser = [
          `Topic: ${input.topic}`,
          "The JSON failed schema validation. Fix these exact schema errors and return ONLY the repaired JSON object:",
          zodIssues.map((q, i) => `${i + 1}. ${q}`).join("\n"),
          schemaHint,
          "Current JSON:",
          JSON.stringify(normalized),
        ].join("\n");
        const repaired = await completeFn({
          config: modelConfig,
          messages: [
            { role: "system", content: slidesSystem },
            { role: "user", content: repairUser },
          ],
          tools: [],
          maxTokens: 5500,
          timeoutMs: 55_000,
          purpose: "docs_repair",
        });
        recordUsage("sophia:docs:repair", slidesSystem.length + repairUser.length, repaired.text?.length ?? 0);
        candidateRaw = extractJsonObject(repaired.text) as Record<string, unknown>;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastErrors.push(`Schema repair attempt ${attempt + 1} failed: ${msg}`);
        console.warn("[sophia-docs] Schema repair call failed:", msg);
        break;
      }
    }
  }

  throw new DocGenerationError(
    "GENERATION_FAILED",
    "I couldn't generate a quality presentation for that topic after multiple attempts, so I stopped instead of sending filler slides. No credits were charged — please retry.",
    { retryable: true, details: lastErrors },
  );
}

export function validateDocumentQuality(spec: DocumentSpec, input: PlanDocumentInput): string[] {
  const issues: string[] = [];
  const keywords = extractTopicKeywords(input.topic, input.title);
  if (spec.sections.length < 2) {
    issues.push(`Document has only ${spec.sections.length} sections; expected at least 2.`);
  }
  const fullText = [
    spec.title,
    spec.subtitle,
    spec.abstract,
    ...spec.sections.flatMap((s) => [s.heading, ...s.paragraphs, ...(s.bullets ?? [])]),
  ]
    .join(" ")
    .toLowerCase();

  for (const sig of BOILERPLATE_SIGNATURES) {
    if (fullText.includes(sig)) {
      issues.push(`Document contains generic boilerplate ("${sig}").`);
      break;
    }
  }

  if (keywords.length > 0 && !keywords.some((kw) => fullText.includes(kw))) {
    issues.push(`Document does not mention key subject terms (${keywords.slice(0, 5).join(", ")}).`);
  }
  return issues;
}

export async function planDocumentSpec(
  input: PlanDocumentInput,
  modelConfig: ModelClientConfig | null,
  userId?: string,
  completeFn: CompletionFn = callSophiaCompletion,
): Promise<DocumentSpec> {
  if (!modelConfig) {
    throw new DocGenerationError(
      "MODEL_UNAVAILABLE",
      "Cloud AI is not configured right now, so I couldn't build this document. No credits were charged — please check your AI model settings and retry.",
      { retryable: true },
    );
  }

  const lang = input.language ?? (/[\u0600-\u06FF]/.test(input.topic) ? "ar" : "en");
  const docType = input.docType ?? "report";
  const theme = input.theme ?? chooseDefaultTheme(input.topic, docType === "worksheet" ? "lesson" : "executive");

  const systemPrompt = [
    "You are an elite editorial document architect and master educator.",
    "Return ONLY one valid JSON object matching the DocumentSpec schema. No markdown fences, no commentary, no null values (omit optional fields instead of null).",
    `Write all visible text in ${lang === "ar" ? "Arabic (natural modern standard Arabic)" : "English"}.`,
    `Use theme "${theme}" and docType "${docType}".`,
    "Include 4 to 6 rich, topic-specific sections with substantive paragraphs, bullet highlights, a styled comparison table, a quantitative chart with real sourced data, and a callout.",
    "NEVER output generic boilerplate or invented placeholder statistics.",
    "If the topic is math, physics, a worksheet, lesson plan, or study guide, include a math block with valid LaTeX formulaLatex, step-by-step derivation, a plottable math.graph, worksheet problems, and a matching answerKey.",
  ].join("\n");

  const userPrompt = [
    `Topic: ${input.topic}`,
    input.title ? `Preferred title: ${input.title}` : "",
    `Document type: ${docType}`,
    input.includeAnswerKey ? "Include practice problems and a complete worked Answer Key." : "",
    input.dataNotes ? `Data & notes: ${input.dataNotes}` : "",
    "Schema keys: { title, subtitle, docType, author, language, theme, includeToc, abstract, coverImagePrompt?, sections: [{ heading, kicker?, paragraphs, bullets?, callout?: {title,body}, table?: {headers,rows,caption?}, chart?: {type,title?,labels,series:[{name,values}],unit?}, math?: {problemTitle?,given?,formulaLatex,steps:[{title,latex?,explanation}],finalAnswerLatex?,graph?:{title?,xLabel,yLabel,xMin,xMax,curves:[{label,expression}],shade?:{curveIndex,from,to},points?:[{x,y,label}]}}, problems?: [{number,prompt,formulaLatex?,points?,workspaceLines}], imagePrompt?, imageCaption? }], answerKey?: [{number,answer,answerLatex?,steps}] }",
  ]
    .filter(Boolean)
    .join("\n");

  let lastErrors: string[] = [];
  let candidate: unknown = null;
  let totalIn = 0;
  let totalOut = 0;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const promptMsg =
        attempt === 0
          ? userPrompt
          : [
              `Topic: ${input.topic}`,
              "Fix these exact validation issues and return ONLY the repaired DocumentSpec JSON (no nulls, no markdown fences):",
              lastErrors.map((e, i) => `${i + 1}. ${e}`).join("\n"),
              candidate ? `Current JSON:\n${JSON.stringify(candidate)}` : "",
            ]
              .filter(Boolean)
              .join("\n");

      const step = await completeFn({
        config: modelConfig,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: promptMsg },
        ],
        tools: [],
        maxTokens: 5000,
        timeoutMs: 55_000,
        purpose: attempt === 0 ? "docs_plan" : "docs_repair",
      });
      totalIn += systemPrompt.length + promptMsg.length;
      totalOut += step.text?.length ?? 0;

      const parsedRaw = extractJsonObject(step.text);
      // Strip top-level & section nulls cleanly
      const cleaned = JSON.parse(
        JSON.stringify(parsedRaw, (_k, v) => (v === null ? undefined : v)),
      );
      candidate = cleaned;
      const result = documentSpecSchema.safeParse(cleaned);
      if (result.success) {
        const qualityIssues = validateDocumentQuality(result.data, input);
        if (qualityIssues.length === 0) {
          meterUsage({
            feature: "sophia:docs:plan",
            kind: "ai",
            userId,
            inputTokens: Math.ceil(totalIn / 4),
            outputTokens: Math.ceil(totalOut / 4),
            estimated: true,
          });
          return result.data;
        }
        lastErrors = qualityIssues;
      } else {
        lastErrors = result.error.issues.slice(0, 8).map((i) => `${i.path.join(".")}: ${i.message}`);
      }
    } catch (err) {
      lastErrors = [err instanceof Error ? err.message : String(err)];
    }
  }

  throw new DocGenerationError(
    "GENERATION_FAILED",
    "I couldn't generate a quality document for that topic after multiple attempts, so I stopped instead of sending filler content. No credits were charged — please retry.",
    { retryable: true, details: lastErrors },
  );
}
