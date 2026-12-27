/**
 * Structured specifications, theme packs, and Zod validators for Sophia's
 * Presentations (.pptx) and Living Documents (.docx / .pdf) studio.
 */

import { z } from "zod";

export const DOC_THEME_IDS = [
  "obsidian_gold",
  "ivory_editorial",
  "midnight_cobalt",
  "emerald_scholar",
  "petra_sand",
  "arctic_minimal",
] as const;

export type DocThemeId = (typeof DOC_THEME_IDS)[number];

export type DocThemePalette = {
  id: DocThemeId;
  name: string;
  dark: boolean;
  /** Hex colors WITHOUT leading '#' for pptxgenjs/docx convenience; helpers add '#' for SVG/CSS. */
  bg: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  muted: string;
  accent: string;
  accentAlt: string;
  border: string;
  chartSeries: readonly [string, string, string, string, string];
};

export const DOC_THEMES: Record<DocThemeId, DocThemePalette> = {
  obsidian_gold: {
    id: "obsidian_gold",
    name: "Obsidian Gold",
    dark: true,
    bg: "0B0F17",
    surface: "141B29",
    surfaceAlt: "1C2538",
    text: "F4F6FA",
    muted: "9AA6BC",
    accent: "E0B35A",
    accentAlt: "6FA8DC",
    border: "27334B",
    chartSeries: ["E0B35A", "5DA9E9", "68D391", "F687B3", "B794F4"],
  },
  ivory_editorial: {
    id: "ivory_editorial",
    name: "Ivory Editorial",
    dark: false,
    bg: "FAF8F4",
    surface: "FFFFFF",
    surfaceAlt: "F1ECE2",
    text: "181A1F",
    muted: "5C6370",
    accent: "B45309",
    accentAlt: "1E3A5F",
    border: "E2DACB",
    chartSeries: ["B45309", "1E3A5F", "2F855A", "9B2C2C", "6B46C1"],
  },
  midnight_cobalt: {
    id: "midnight_cobalt",
    name: "Midnight Cobalt",
    dark: true,
    bg: "0A1224",
    surface: "111E3A",
    surfaceAlt: "182A50",
    text: "F1F5F9",
    muted: "94A3B8",
    accent: "38BDF8",
    accentAlt: "818CF8",
    border: "233A6B",
    chartSeries: ["38BDF8", "818CF8", "34D399", "FBBF24", "F472B6"],
  },
  emerald_scholar: {
    id: "emerald_scholar",
    name: "Emerald Scholar",
    dark: false,
    bg: "F4F9F6",
    surface: "FFFFFF",
    surfaceAlt: "E6F2EC",
    text: "0F241D",
    muted: "4B665D",
    accent: "0F766E",
    accentAlt: "0369A1",
    border: "CCE2D8",
    chartSeries: ["0F766E", "0369A1", "D97706", "7C3AED", "DC2626"],
  },
  petra_sand: {
    id: "petra_sand",
    name: "Petra Sandstone",
    dark: true,
    bg: "1A1110",
    surface: "261917",
    surfaceAlt: "342320",
    text: "FAF3EE",
    muted: "C5A99E",
    accent: "E07A5F",
    accentAlt: "F2CC8F",
    border: "47302C",
    chartSeries: ["E07A5F", "F2CC8F", "81B29A", "A8DADC", "C9ADA7"],
  },
  arctic_minimal: {
    id: "arctic_minimal",
    name: "Arctic Minimal",
    dark: false,
    bg: "F8FAFC",
    surface: "FFFFFF",
    surfaceAlt: "EEF2F6",
    text: "0F172A",
    muted: "64748B",
    accent: "2563EB",
    accentAlt: "0EA5E9",
    border: "CBD5E1",
    chartSeries: ["2563EB", "0EA5E9", "10B981", "F59E0B", "8B5CF6"],
  },
};

export function getDocTheme(id?: string | null): DocThemePalette {
  if (id && (DOC_THEME_IDS as readonly string[]).includes(id)) {
    return DOC_THEMES[id as DocThemeId];
  }
  return DOC_THEMES.obsidian_gold;
}

export const SLIDE_LAYOUTS = [
  "title",
  "section",
  "bullets",
  "two_column",
  "chart",
  "table",
  "quote",
  "image",
  "timeline",
  "summary",
  "math",
] as const;

export type SlideLayout = (typeof SLIDE_LAYOUTS)[number];

export const SLIDE_TRANSITIONS = ["fade", "push", "wipe", "morph"] as const;
export type SlideTransition = (typeof SLIDE_TRANSITIONS)[number];

export const ELEMENT_ANIMATIONS = ["fade", "fly_up", "fly_in", "none"] as const;
export type ElementAnimation = (typeof ELEMENT_ANIMATIONS)[number];

export const chartSeriesSchema = z.object({
  name: z.string().trim().min(1).max(60),
  values: z.array(z.number().finite()).min(1).max(24),
});

export const chartSpecSchema = z.object({
  type: z.enum(["bar", "line", "area", "pie", "doughnut"]).default("bar"),
  title: z.string().trim().max(120).optional(),
  labels: z.array(z.string().trim().min(1).max(48)).min(1).max(24),
  series: z.array(chartSeriesSchema).min(1).max(5),
  unit: z.string().trim().max(24).optional(),
});

export type ChartSpec = z.infer<typeof chartSpecSchema>;

export const tableSpecSchema = z.object({
  headers: z.array(z.string().trim().min(1).max(80)).min(2).max(8),
  rows: z.array(z.array(z.string().trim().max(160)).min(1).max(8)).min(1).max(16),
  caption: z.string().trim().max(160).optional(),
});

export type TableSpec = z.infer<typeof tableSpecSchema>;

export const timelineItemSchema = z.object({
  date: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1).max(80),
  detail: z.string().trim().max(220).default(""),
});

export type TimelineItem = z.infer<typeof timelineItemSchema>;

export const mathGraphCurveSchema = z.object({
  label: z.string().trim().min(1).max(60),
  expression: z.string().trim().min(1).max(160),
  color: z.string().regex(/^[0-9a-fA-F]{6}$/).optional(),
});

export const mathGraphPointSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  label: z.string().trim().min(1).max(40),
});

export const mathGraphSpecSchema = z.object({
  title: z.string().trim().max(120).optional(),
  xLabel: z.string().trim().max(40).default("x"),
  yLabel: z.string().trim().max(40).default("y"),
  xMin: z.number().finite().default(-6),
  xMax: z.number().finite().default(6),
  yMin: z.number().finite().optional(),
  yMax: z.number().finite().optional(),
  curves: z.array(mathGraphCurveSchema).min(1).max(4),
  shade: z.object({
    curveIndex: z.number().int().min(0).max(3).default(0),
    from: z.number().finite(),
    to: z.number().finite(),
    label: z.string().trim().max(40).optional(),
  }).optional(),
  points: z.array(mathGraphPointSchema).max(8).optional(),
});

export type MathGraphSpec = z.infer<typeof mathGraphSpecSchema>;

export const mathStepSchema = z.object({
  title: z.string().trim().min(1).max(100),
  latex: z.string().trim().max(300).optional(),
  explanation: z.string().trim().min(1).max(320),
});

export const mathBlockSchema = z.object({
  problemTitle: z.string().trim().max(140).optional(),
  given: z.string().trim().max(360).optional(),
  formulaLatex: z.string().trim().min(1).max(320),
  steps: z.array(mathStepSchema).min(1).max(8),
  finalAnswerLatex: z.string().trim().max(240).optional(),
  graph: mathGraphSpecSchema.optional(),
});

export type MathBlockSpec = z.infer<typeof mathBlockSchema>;

export const kpiMetricSchema = z.object({
  value: z.string().trim().min(1).max(32),
  label: z.string().trim().min(1).max(60),
});

export const slideSpecSchema = z.object({
  layout: z.enum(SLIDE_LAYOUTS),
  kicker: z.string().trim().max(60).optional(),
  title: z.string().trim().min(1).max(160),
  subtitle: z.string().trim().max(260).optional(),
  bullets: z.array(z.string().trim().min(1).max(260)).max(8).optional(),
  leftTitle: z.string().trim().max(100).optional(),
  leftBullets: z.array(z.string().trim().min(1).max(240)).max(6).optional(),
  rightTitle: z.string().trim().max(100).optional(),
  rightBullets: z.array(z.string().trim().min(1).max(240)).max(6).optional(),
  metrics: z.array(kpiMetricSchema).max(4).optional(),
  chart: chartSpecSchema.optional(),
  table: tableSpecSchema.optional(),
  quote: z.object({
    text: z.string().trim().min(1).max(420),
    author: z.string().trim().min(1).max(100),
    role: z.string().trim().max(100).optional(),
  }).optional(),
  timeline: z.array(timelineItemSchema).min(2).max(6).optional(),
  math: mathBlockSchema.optional(),
  imagePrompt: z.string().trim().max(400).optional(),
  imageCaption: z.string().trim().max(180).optional(),
  imageUrl: z.string().trim().max(2048).optional(),
  callout: z.string().trim().max(280).optional(),
  source: z.string().trim().max(220).optional(),
  speakerNotes: z.string().trim().max(1200).optional(),
  transition: z.enum(SLIDE_TRANSITIONS).default("fade"),
  animation: z.enum(ELEMENT_ANIMATIONS).default("fly_up"),
});

export type SlideSpec = z.infer<typeof slideSpecSchema>;

export const presentationSpecSchema = z.object({
  title: z.string().trim().min(1).max(160),
  subtitle: z.string().trim().max(260).default(""),
  author: z.string().trim().max(80).default("Sophia Studio"),
  language: z.enum(["en", "ar"]).default("en"),
  theme: z.enum(DOC_THEME_IDS).default("obsidian_gold"),
  outline: z.array(z.string().trim().min(1).max(140)).max(24).default([]),
  slides: z.array(slideSpecSchema).min(2).max(22),
});

export type PresentationSpec = z.infer<typeof presentationSpecSchema>;

export const DOC_TYPES = [
  "report",
  "brief",
  "proposal",
  "worksheet",
  "lesson_plan",
  "study_guide",
  "research_paper",
] as const;

export type DocType = (typeof DOC_TYPES)[number];

export const worksheetProblemSchema = z.object({
  number: z.number().int().min(1).max(50),
  prompt: z.string().trim().min(1).max(500),
  formulaLatex: z.string().trim().max(240).optional(),
  points: z.number().int().min(1).max(100).optional(),
  workspaceLines: z.number().int().min(1).max(10).default(3),
});

export const answerKeyItemSchema = z.object({
  number: z.number().int().min(1).max(50),
  answer: z.string().trim().min(1).max(300),
  answerLatex: z.string().trim().max(240).optional(),
  steps: z.array(z.string().trim().min(1).max(280)).max(6).default([]),
});

export const documentSectionSchema = z.object({
  heading: z.string().trim().min(1).max(160),
  kicker: z.string().trim().max(60).optional(),
  paragraphs: z.array(z.string().trim().min(1).max(1600)).max(10).default([]),
  bullets: z.array(z.string().trim().min(1).max(300)).max(12).optional(),
  callout: z.object({
    title: z.string().trim().min(1).max(100),
    body: z.string().trim().min(1).max(500),
  }).optional(),
  table: tableSpecSchema.optional(),
  chart: chartSpecSchema.optional(),
  math: mathBlockSchema.optional(),
  problems: z.array(worksheetProblemSchema).max(20).optional(),
  imagePrompt: z.string().trim().max(400).optional(),
  imageCaption: z.string().trim().max(180).optional(),
});

export type DocumentSection = z.infer<typeof documentSectionSchema>;

export const documentSpecSchema = z.object({
  title: z.string().trim().min(1).max(160),
  subtitle: z.string().trim().max(260).default(""),
  docType: z.enum(DOC_TYPES).default("report"),
  author: z.string().trim().max(80).default("Sophia Studio"),
  language: z.enum(["en", "ar"]).default("en"),
  theme: z.enum(DOC_THEME_IDS).default("ivory_editorial"),
  includeToc: z.boolean().default(true),
  abstract: z.string().trim().max(800).default(""),
  coverImagePrompt: z.string().trim().max(400).optional(),
  coverImageUrl: z.string().trim().max(2048).optional(),
  sections: z.array(documentSectionSchema).min(1).max(18),
  answerKey: z.array(answerKeyItemSchema).max(30).optional(),
});

export type DocumentSpec = z.infer<typeof documentSpecSchema>;

export type DocFileFormat = "pptx" | "docx" | "pdf";

export type SophiaDocSummary = {
  id: string;
  kind: "presentation" | "document";
  title: string;
  subtitle: string;
  language: "en" | "ar";
  theme: DocThemeId;
  itemCount: number;
  formats: DocFileFormat[];
  files: Partial<Record<DocFileFormat, { url: string; signedUrl?: string; bytes: number; filename: string }>>;
  createdAt: string;
  expiresAt: string;
  /** Compact inline preview so chat cards render immediately without an extra round-trip. */
  previewSlides?: Array<{
    layout: SlideLayout;
    title: string;
    subtitle?: string;
    kicker?: string;
  }>;
  previewSections?: string[];
};

export type SophiaDocDetail = SophiaDocSummary & {
  spec: PresentationSpec | DocumentSpec;
};
