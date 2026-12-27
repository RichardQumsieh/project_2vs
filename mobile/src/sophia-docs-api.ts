/**
 * Client types, theme palettes, bidi text helpers, safe math graph sampler,
 * and download/share client for Sophia's Presentations & Documents Studio.
 */

import { cacheDirectory, EncodingType, writeAsStringAsync } from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { API_URL, request, requestBytes } from "./api";

export type DocThemeId =
  | "obsidian_gold"
  | "ivory_editorial"
  | "midnight_cobalt"
  | "emerald_scholar"
  | "petra_sand"
  | "arctic_minimal";

export type DocFileFormat = "pptx" | "docx" | "pdf";

export type SlideLayout =
  | "title"
  | "section"
  | "bullets"
  | "two_column"
  | "chart"
  | "table"
  | "quote"
  | "image"
  | "timeline"
  | "summary"
  | "math";

export type DocThemePalette = {
  id: DocThemeId;
  name: string;
  dark: boolean;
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

export const DOC_THEME_PALETTES: Record<DocThemeId, DocThemePalette> = {
  obsidian_gold: {
    id: "obsidian_gold",
    name: "Obsidian Gold",
    dark: true,
    bg: "#0B0F17",
    surface: "#141B29",
    surfaceAlt: "#1C2538",
    text: "#F4F6FA",
    muted: "#9AA6BC",
    accent: "#E0B35A",
    accentAlt: "#6FA8DC",
    border: "#27334B",
    chartSeries: ["#E0B35A", "#5DA9E9", "#68D391", "#F687B3", "#B794F4"],
  },
  ivory_editorial: {
    id: "ivory_editorial",
    name: "Ivory Editorial",
    dark: false,
    bg: "#FAF8F4",
    surface: "#FFFFFF",
    surfaceAlt: "#F1ECE2",
    text: "#181A1F",
    muted: "#5C6370",
    accent: "#B45309",
    accentAlt: "#1E3A5F",
    border: "#E2DACB",
    chartSeries: ["#B45309", "#1E3A5F", "#2F855A", "#9B2C2C", "#6B46C1"],
  },
  midnight_cobalt: {
    id: "midnight_cobalt",
    name: "Midnight Cobalt",
    dark: true,
    bg: "#0A1224",
    surface: "#111E3A",
    surfaceAlt: "#182A50",
    text: "#F1F5F9",
    muted: "#94A3B8",
    accent: "#38BDF8",
    accentAlt: "#818CF8",
    border: "#233A6B",
    chartSeries: ["#38BDF8", "#818CF8", "#34D399", "#FBBF24", "#F472B6"],
  },
  emerald_scholar: {
    id: "emerald_scholar",
    name: "Emerald Scholar",
    dark: false,
    bg: "#F4F9F6",
    surface: "#FFFFFF",
    surfaceAlt: "#E6F2EC",
    text: "#0F241D",
    muted: "#4B665D",
    accent: "#0F766E",
    accentAlt: "#0369A1",
    border: "#CCE2D8",
    chartSeries: ["#0F766E", "#0369A1", "#D97706", "#7C3AED", "#DC2626"],
  },
  petra_sand: {
    id: "petra_sand",
    name: "Petra Sandstone",
    dark: true,
    bg: "#1A1110",
    surface: "#261917",
    surfaceAlt: "#342320",
    text: "#FAF3EE",
    muted: "#C5A99E",
    accent: "#E07A5F",
    accentAlt: "#F2CC8F",
    border: "#47302C",
    chartSeries: ["#E07A5F", "#F2CC8F", "#81B29A", "#A8DADC", "#C9ADA7"],
  },
  arctic_minimal: {
    id: "arctic_minimal",
    name: "Arctic Minimal",
    dark: false,
    bg: "#F8FAFC",
    surface: "#FFFFFF",
    surfaceAlt: "#EEF2F6",
    text: "#0F172A",
    muted: "#64748B",
    accent: "#2563EB",
    accentAlt: "#0EA5E9",
    border: "#CBD5E1",
    chartSeries: ["#2563EB", "#0EA5E9", "#10B981", "#F59E0B", "#8B5CF6"],
  },
};

export function getDocPalette(id?: string | null): DocThemePalette {
  if (id && id in DOC_THEME_PALETTES) return DOC_THEME_PALETTES[id as DocThemeId];
  return DOC_THEME_PALETTES.obsidian_gold;
}

export type ChartSpec = {
  type: "bar" | "line" | "area" | "pie" | "doughnut";
  title?: string;
  labels: string[];
  series: Array<{ name: string; values: number[] }>;
  unit?: string;
};

export type TableSpec = {
  headers: string[];
  rows: string[][];
  caption?: string;
};

export type TimelineItem = { date: string; title: string; detail: string };

export type MathGraphSpec = {
  title?: string;
  xLabel: string;
  yLabel: string;
  xMin: number;
  xMax: number;
  yMin?: number;
  yMax?: number;
  curves: Array<{ label: string; expression: string; color?: string }>;
  shade?: { curveIndex: number; from: number; to: number; label?: string };
  points?: Array<{ x: number; y: number; label: string }>;
};

export type MathBlockSpec = {
  problemTitle?: string;
  given?: string;
  formulaLatex: string;
  steps: Array<{ title: string; latex?: string; explanation: string }>;
  finalAnswerLatex?: string;
  graph?: MathGraphSpec;
};

export type SlideSpec = {
  layout: SlideLayout;
  kicker?: string;
  title: string;
  subtitle?: string;
  bullets?: string[];
  leftTitle?: string;
  leftBullets?: string[];
  rightTitle?: string;
  rightBullets?: string[];
  metrics?: Array<{ value: string; label: string }>;
  chart?: ChartSpec;
  table?: TableSpec;
  quote?: { text: string; author: string; role?: string };
  timeline?: TimelineItem[];
  math?: MathBlockSpec;
  imagePrompt?: string;
  imageCaption?: string;
  imageUrl?: string;
  callout?: string;
  source?: string;
  speakerNotes?: string;
  transition?: "fade" | "push" | "wipe" | "morph";
  animation?: "fade" | "fly_up" | "fly_in" | "none";
};

export type PresentationSpec = {
  title: string;
  subtitle: string;
  author: string;
  language: "en" | "ar";
  theme: DocThemeId;
  outline: string[];
  slides: SlideSpec[];
};

export type DocumentSection = {
  heading: string;
  kicker?: string;
  paragraphs: string[];
  bullets?: string[];
  callout?: { title: string; body: string };
  table?: TableSpec;
  chart?: ChartSpec;
  math?: MathBlockSpec;
  problems?: Array<{ number: number; prompt: string; formulaLatex?: string; points?: number; workspaceLines?: number }>;
  imageCaption?: string;
};

export type DocumentSpec = {
  title: string;
  subtitle: string;
  docType: string;
  author: string;
  language: "en" | "ar";
  theme: DocThemeId;
  includeToc: boolean;
  abstract: string;
  coverImageUrl?: string;
  sections: DocumentSection[];
  answerKey?: Array<{ number: number; answer: string; answerLatex?: string; steps: string[] }>;
};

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
  previewSlides?: Array<{ layout: SlideLayout; title: string; subtitle?: string; kicker?: string }>;
  previewSections?: string[];
};

export type SophiaDocDetail = SophiaDocSummary & {
  spec: PresentationSpec | DocumentSpec;
};

// ---- Unicode bidi helper (Android ignores writingDirection) ----------------

const RLM = "\u200F";
const LRI = "\u2066";
const PDI = "\u2069";
const RTL_CHAR = /[\u0590-\u05FF\u0600-\u07BF\u0860-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LATIN_RUN = /[A-Za-z0-9][A-Za-z0-9._%+\-/:#@]*/g;

/** Formats mixed Arabic/English text with RLM + LRI/PDI isolates so Android renders Arabic word order accurately. */
export function bidiDocText(text: string, forceRtl = false): string {
  if (!text) return text;
  const isRtl = forceRtl || RTL_CHAR.test(text);
  if (!isRtl) return text;
  const isolated = text.replace(LATIN_RUN, (m) => LRI + m + PDI);
  return RLM + isolated;
}

/** Human-readable LaTeX pretty-printer for fast native Text rendering without a WebView. */
export function formatLatexReadable(latex: string): string {
  return latex
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, "($1) / ($2)")
    .replace(/\\sqrt\{([^}]+)\}/g, "√($1)")
    .replace(/\\int_\{([^}]+)\}\^\{([^}]+)\}/g, "∫[$1 → $2] ")
    .replace(/\\int/g, "∫")
    .replace(/\\sum/g, "∑")
    .replace(/\\theta/g, "θ")
    .replace(/\\alpha/g, "α")
    .replace(/\\beta/g, "β")
    .replace(/\\pi/g, "π")
    .replace(/\\approx/g, "≈")
    .replace(/\\implies/g, "⇒")
    .replace(/\\times/g, "×")
    .replace(/\\cdot/g, "·")
    .replace(/\\text\{([^}]+)\}/g, "$1")
    .replace(/\\left|\\right|\\quad|\\,|\\;/g, " ")
    .replace(/\\(sin|cos|tan|ln|log)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

// ---- Lightweight safe math expression sampler for mobile SVG curves --------

export function sampleMathCurve(expression: string, xMin: number, xMax: number, steps = 64): Array<{ x: number; y: number }> {
  const clean = expression
    .replace(/^[a-zA-Z]\s*\(\s*[a-zA-Z]\s*\)\s*=\s*/, "")
    .replace(/^[yY]\s*=\s*/, "")
    .replace(/π/g, "pi")
    .replace(/−/g, "-");

  const pts: Array<{ x: number; y: number }> = [];
  const fnMap: Record<string, (v: number) => number> = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt,
    abs: Math.abs, ln: Math.log, log: Math.log10, exp: Math.exp,
  };

  const evalAt = (xVal: number): number => {
    const tokens: string[] = [];
    const re = /(\d+(?:\.\d+)?|[a-zA-Z]+|[+\-*/^()])/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(clean)) !== null) {
      const tok = m[1]!;
      const prev = tokens[tokens.length - 1];
      if (prev) {
        const prevVal = /^\d/.test(prev) || prev === ")" || (/^[a-zA-Z]+$/.test(prev) && !(prev in fnMap));
        const curVal = /^\d/.test(tok) || tok === "(" || /^[a-zA-Z]+$/.test(tok);
        if (prevVal && curVal) tokens.push("*");
      }
      tokens.push(tok);
    }
    let pos = 0;
    const parseExpr = (): number => {
      let left = parseTerm();
      while (tokens[pos] === "+" || tokens[pos] === "-") {
        const op = tokens[pos++]!;
        left = op === "+" ? left + parseTerm() : left - parseTerm();
      }
      return left;
    };
    const parseTerm = (): number => {
      let left = parseUnary();
      while (tokens[pos] === "*" || tokens[pos] === "/") {
        const op = tokens[pos++]!;
        left = op === "*" ? left * parseUnary() : left / parseUnary();
      }
      return left;
    };
    const parseUnary = (): number => {
      if (tokens[pos] === "-") { pos++; return -parseUnary(); }
      if (tokens[pos] === "+") { pos++; return parseUnary(); }
      return parsePow();
    };
    const parsePow = (): number => {
      const b = parsePrim();
      if (tokens[pos] === "^") { pos++; return Math.pow(b, parseUnary()); }
      return b;
    };
    const parsePrim = (): number => {
      const t = tokens[pos++];
      if (!t) return Number.NaN;
      if (/^\d/.test(t)) return Number(t);
      if (t === "(") { const v = parseExpr(); if (tokens[pos] === ")") pos++; return v; }
      if (t in fnMap && tokens[pos] === "(") {
        pos++;
        const arg = parseExpr();
        if (tokens[pos] === ")") pos++;
        return fnMap[t]!(arg);
      }
      if (t === "x" || t === "t") return xVal;
      if (t === "pi") return Math.PI;
      if (t === "e") return Math.E;
      if (t === "g") return 9.81;
      return Number.NaN;
    };
    return parseExpr();
  };

  for (let i = 0; i <= steps; i += 1) {
    const x = xMin + ((xMax - xMin) * i) / steps;
    const y = evalAt(x);
    if (Number.isFinite(y)) pts.push({ x, y });
  }
  return pts;
}

const FORMAT_MIME: Record<DocFileFormat, string> = {
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
};

export const sophiaDocsApi = {
  list: (cookie: string) => request<{ docs: SophiaDocSummary[] }>("/sophia/docs", {}, cookie),
  get: (cookie: string, id: string) => request<{ doc: SophiaDocDetail }>(`/sophia/docs/${id}`, {}, cookie),
  remove: (cookie: string, id: string) => request<{ ok: true }>(`/sophia/docs/${id}`, { method: "DELETE" }, cookie),
  async downloadAndShare(cookie: string, doc: SophiaDocSummary, format: DocFileFormat): Promise<string> {
    const file = doc.files[format];
    if (!file) throw new Error("Format not available.");
    const { bytes } = await requestBytes(file.url, cookie);
    const safeName = (file.filename || `sophia-studio.${format}`).replace(/[^a-zA-Z0-9._-]/g, "_");
    const targetUri = (cacheDirectory ?? "") + safeName;
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let b64 = "";
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes[i]!;
      const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
      const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
      const trip = (a << 16) | (b << 8) | c;
      b64 += chars[(trip >> 18) & 63] + chars[(trip >> 12) & 63] + (i + 1 < bytes.length ? chars[(trip >> 6) & 63] : "=") + (i + 2 < bytes.length ? chars[trip & 63] : "=");
    }
    await writeAsStringAsync(targetUri, b64, { encoding: EncodingType.Base64 });
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(targetUri, {
        mimeType: FORMAT_MIME[format],
        dialogTitle: doc.title,
      });
    }
    return targetUri;
  },
};


/**
 * Resolves a slide/cover image URL to a React Native <Image> source.
 * Handles presigned https:// B2/S3 URLs, inline data: URIs, and authenticated
 * backend paths (/sophia/docs/:id/image/:slot) with the session Cookie header.
 */
export function resolveDocImageSource(url: string | undefined | null, cookie?: string): { uri: string; headers?: Record<string, string> } | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (/^(https?:|data:)/i.test(trimmed)) {
    return { uri: trimmed };
  }
  const fullUri = trimmed.startsWith("/") ? `${API_URL}${trimmed}` : `${API_URL}/${trimmed}`;
  return cookie ? { uri: fullUri, headers: { Cookie: cookie } } : { uri: fullUri };
}
