import type { ModelClientConfig } from "./model-provider.js";
import { chatCompletionsUrl, resolveModelMode } from "./model-provider.js";
import { relativeLuminance } from "./contrast.js";
import { consumeRateLimit, pruneRateLimits, type RateBucket } from "./rate-limit.js";
import { screenThemeText, themeJsonTooLarge } from "./theme-content.js";
import {
  THEME_RESPONSE_SCHEMA,
  acceptTheme,
  type ContrastAdjustment,
  type GeneratedTheme,
} from "./theme-tokens.js";

export const THEME_GENERATE_LIMIT = 8;
export const THEME_GENERATE_WINDOW_MS = 60 * 60 * 1000;

export const THEME_NOTICES = ["model_auth", "model_not_found", "model_invalid", "model_unavailable"] as const;
export type ThemeNotice = (typeof THEME_NOTICES)[number];
export type ThemeSource = "model" | "mock" | "fallback";

const SYSTEM_PROMPT = [
  "You design original app themes for a private messenger.",
  "Return one JSON object that matches the schema exactly.",
  "Express the request only as a name, one emoji, font weight, bubble style, corner radius, and hex colors.",
  "Include a gradient (angle plus 2 to 4 hex colors) and a wallpaper motif.",
  "Wallpaper is a geometric motif (gradient, dots, waves, grid, rings, rays, or diagonal) and 2 to 4 hex colors.",
  "bubbleStyle is rounded, soft, square, or cloud.",
  "Do not include logos, trademarked artwork, celebrity likenesses, photographs, SVG, URLs, or image data.",
  "A character or person named in the request is inspiration for color and motif only. Do not copy a logo or costume art.",
  "Light and dark palettes must both be readable: text on backgrounds and bubble fills at least WCAG AA (4.5:1), and accents at least 3:1.",
  "If a tweak is provided, change the previous theme in that direction instead of ignoring it.",
].join(" ");

export type GenerateThemeResult =
  | {
      ok: true;
      status: 200;
      theme: GeneratedTheme;
      adjustments: ContrastAdjustment[];
      source: ThemeSource;
      notice: ThemeNotice | null;
      fallbackReason?: string;
    }
  | { ok: false; status: number; error: string };

type CatalogEntry = {
  keys: string[];
  name: string;
  emoji: string;
  motif: GeneratedTheme["wallpaper"]["motif"];
  bubbleStyle: GeneratedTheme["bubbleStyle"];
  hue: number;
  accent: string;
  secondary: string;
};

const CATALOG: CatalogEntry[] = [
  { keys: ["spider-man", "spiderman", "spider man", "tom holland", "peter parker"], name: "Spider-Man", emoji: "🕷️", motif: "grid", bubbleStyle: "rounded", hue: 354, accent: "#c8102e", secondary: "#1d4e89" },
  { keys: ["batman", "gotham", "dark knight", "bruce wayne"], name: "Gotham", emoji: "🦇", motif: "rays", bubbleStyle: "square", hue: 48, accent: "#f5c518", secondary: "#1c1c1c" },
  { keys: ["ocean", "sea", "harbor", "beach", "marine"], name: "Ocean", emoji: "🌊", motif: "waves", bubbleStyle: "soft", hue: 196, accent: "#0e7490", secondary: "#155e75" },
  { keys: ["sunset", "sunrise", "dusk", "golden hour"], name: "Sunset", emoji: "🌅", motif: "gradient", bubbleStyle: "cloud", hue: 18, accent: "#c2410c", secondary: "#9d174d" },
  { keys: ["forest", "jungle", "woodland", "nature"], name: "Forest", emoji: "🌿", motif: "diagonal", bubbleStyle: "soft", hue: 140, accent: "#166534", secondary: "#3f6212" },
  { keys: ["midnight", "night sky", "aurora"], name: "Midnight", emoji: "🌙", motif: "dots", bubbleStyle: "rounded", hue: 252, accent: "#6d28d9", secondary: "#312e81" },
];

function hashString(input: string): number {
  let hash = 2166136261;
  for (const char of input) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function hslToHex(h: number, s: number, l: number): string {
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const light = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const hp = ((h % 360) + 360) % 360 / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r1, g1, b1] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = light - c / 2;
  const channel = (value: number) => Math.round((value + m) * 255).toString(16).padStart(2, "0");
  return `#${channel(r1)}${channel(g1)}${channel(b1)}`;
}

const EMOJI = ["✨", "🌊", "🌙", "🔥", "🌿", "🎨", "⚡", "🌸"];
const MOTIFS = ["gradient", "dots", "waves", "grid", "rings", "rays", "diagonal"] as const;
const WEIGHTS = ["regular", "medium", "semibold", "bold"] as const;
const BUBBLES = ["rounded", "soft", "square", "cloud"] as const;

function catalogFor(prompt: string): CatalogEntry | null {
  const lower = prompt.toLowerCase();
  let best: { entry: CatalogEntry; index: number; length: number } | null = null;
  for (const entry of CATALOG) {
    for (const key of entry.keys) {
      const index = lower.indexOf(key);
      if (index < 0) continue;
      if (!best || index < best.index || (index === best.index && key.length > best.length)) {
        best = { entry, index, length: key.length };
      }
    }
  }
  return best?.entry ?? null;
}

function channel(hex: string, start: number): number {
  return Number.parseInt(hex.slice(start, start + 2), 16);
}

export function isRedHex(hex: string): boolean {
  const r = channel(hex, 1);
  const g = channel(hex, 3);
  const b = channel(hex, 5);
  return r > 140 && r > g + 30 && r > b + 20;
}

export function isBlueHex(hex: string): boolean {
  const r = channel(hex, 1);
  const g = channel(hex, 3);
  const b = channel(hex, 5);
  return b > 80 && b > r + 15 && b >= g - 10;
}

export function isYellowHex(hex: string): boolean {
  const r = channel(hex, 1);
  const g = channel(hex, 3);
  const b = channel(hex, 5);
  return r > 180 && g > 140 && b < 90;
}

export function mockTheme(prompt: string, tweak?: string, previous?: GeneratedTheme): GeneratedTheme {
  const catalog = catalogFor(prompt);
  const seed = hashString(`${prompt}:${previous && !tweak ? "again" : ""}`);
  const lower = tweak?.toLowerCase() ?? "";
  const vary = Boolean(previous) && !lower;
  const hueShift = lower.includes("warmer") ? -24 : lower.includes("cooler") ? 28 : vary ? 37 : lower.includes("darker") || lower.includes("lighter") ? 0 : (tweak ? hashString(tweak) % 36 : 0);
  const hue = ((catalog?.hue ?? seed) + hueShift) % 360;
  let lightL = 94;
  let darkL = 10;
  if (lower.includes("darker")) {
    lightL = 78;
    darkL = 5;
  } else if (lower.includes("lighter")) {
    lightL = 97;
    darkL = 18;
  }
  const accent = catalog?.accent ?? hslToHex(hue, 62, 42);
  const secondary = catalog?.secondary ?? hslToHex((hue + 28) % 360, 48, 36);
  const rounder = lower.includes("round");
  const sharper = lower.includes("sharp") || lower.includes("square");
  const light = {
    primary: accent,
    secondary,
    accent,
    background: hslToHex(hue, 28, lightL),
    surface: hslToHex(hue, 22, Math.min(99, lightL + 3)),
    bubbleMine: hslToHex(hue, 58, 32),
    bubbleTheirs: "#ffffff",
    text: "#1a1a1a",
    textMuted: "#3a3a3a",
    textOnMine: "#ffffff",
    textOnTheirs: "#1a1a1a",
  };
  const dark = {
    primary: hslToHex(hue, 70, 72),
    secondary: hslToHex((hue + 28) % 360, 55, 68),
    accent: hslToHex(hue, 70, 72),
    background: hslToHex(hue, 24, darkL),
    surface: hslToHex(hue, 18, Math.min(24, darkL + 6)),
    bubbleMine: hslToHex(hue, 55, 46),
    bubbleTheirs: hslToHex(hue, 16, 18),
    text: "#f7f7f5",
    textMuted: "#d5d5d2",
    textOnMine: "#111111",
    textOnTheirs: "#f7f7f5",
  };
  const words = prompt.split(/\s+/).slice(0, 3).join(" ").slice(0, 32);
  const wallpaperColors = [accent, secondary, light.background];
  const accepted = acceptTheme({
    name: catalog?.name ?? (words || "Custom theme"),
    emoji: catalog?.emoji ?? EMOJI[seed % EMOJI.length],
    fontWeight: WEIGHTS[seed % WEIGHTS.length],
    cornerRadius: sharper ? 8 : rounder ? 28 : 12 + (seed % 4) * 4,
    iconAccent: accent,
    bubbleStyle: sharper ? "square" : rounder ? "soft" : catalog?.bubbleStyle ?? BUBBLES[seed % BUBBLES.length],
    light,
    dark,
    wallpaper: {
      motif: catalog?.motif ?? MOTIFS[seed % MOTIFS.length],
      angle: (seed % 12) * 30,
      colors: wallpaperColors,
    },
    gradient: {
      angle: (seed % 12) * 30,
      colors: wallpaperColors,
    },
  });
  if (!accepted.ok) {
    throw new Error(accepted.error);
  }
  return accepted.theme;
}

function modelText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object" && "text" in part && typeof (part as { text?: unknown }).text === "string") {
        return (part as { text: string }).text;
      }
      return "";
    }).join("\n");
  }
  if (content && typeof content === "object") return JSON.stringify(content);
  return "";
}

function unwrapModelJson(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if ("light" in record || "wallpaper" in record || "iconAccent" in record) return record;
  for (const key of ["theme", "sophia_theme", "data", "result"]) {
    const inner = record[key];
    if (inner && typeof inner === "object") return unwrapModelJson(inner);
  }
  return record;
}

/** Pull a JSON object out of prose, fences, trailing commas, or content-part arrays. */
export function parseModelJson(content: unknown): unknown {
  if (content && typeof content === "object" && !Array.isArray(content)) return unwrapModelJson(content);
  const text = modelText(content).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("model theme was not JSON");
  const slice = text.slice(start, end + 1).replace(/,\s*([}\]])/g, "$1");
  return unwrapModelJson(JSON.parse(slice) as unknown);
}

export function themeFailureReason(error: unknown): string {
  const raw = error instanceof Error ? error.message : "theme generation failed";
  return raw.replace(/Bearer\s+\S+/gi, "Bearer [redacted]").replace(/\s+/g, " ").trim().slice(0, 180);
}

export function noticeForThemeFailure(reason: string): ThemeNotice {
  if (/status 401|status 403|api key/i.test(reason)) return "model_auth";
  if (/status 404|not found/i.test(reason)) return "model_not_found";
  if (/status 408|status 429|status 5\d\d|timeout|aborted|connect|network|fetch|unreachable/i.test(reason)) return "model_unavailable";
  return "model_invalid";
}

export function themeSystemPrompt(): string {
  return SYSTEM_PROMPT;
}

const PALETTE_KEYS = [
  "primary", "secondary", "accent", "background", "surface",
  "bubbleMine", "bubbleTheirs", "text", "textMuted", "textOnMine", "textOnTheirs",
] as const;

function overlayPalette(base: GeneratedTheme["light"], value: unknown): GeneratedTheme["light"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...base };
  const record = value as Record<string, unknown>;
  const next = { ...base };
  for (const key of PALETTE_KEYS) {
    if (typeof record[key] === "string" && record[key]) next[key] = record[key];
  }
  return next;
}

function mergeModelTheme(base: GeneratedTheme, parsed: unknown): unknown {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return parsed;
  const record = parsed as Record<string, unknown>;
  const wallpaper = record.wallpaper && typeof record.wallpaper === "object"
    ? { ...base.wallpaper, ...(record.wallpaper as object) }
    : base.wallpaper;
  return {
    name: typeof record.name === "string" ? record.name : base.name,
    emoji: typeof record.emoji === "string" ? record.emoji : base.emoji,
    fontWeight: record.fontWeight ?? base.fontWeight,
    cornerRadius: record.cornerRadius ?? base.cornerRadius,
    iconAccent: record.iconAccent ?? base.iconAccent,
    bubbleStyle: record.bubbleStyle ?? base.bubbleStyle,
    light: overlayPalette(base.light, record.light),
    dark: overlayPalette(base.dark, record.dark),
    wallpaper,
    gradient: record.gradient ?? base.gradient,
  };
}

async function requestThemeJson(input: {
  prompt: string;
  tweak?: string;
  previous?: GeneratedTheme;
  repair?: string;
  config: ModelClientConfig;
}): Promise<string> {
  const fetchImpl = input.config.fetchImpl ?? fetch;
  const url = chatCompletionsUrl(input.config.baseUrl!);
  const user = {
    prompt: input.prompt,
    tweak: input.tweak ?? null,
    previous: input.previous ?? null,
    repair: input.repair ?? null,
  };
  const responseFormat = input.repair
    ? { type: "json_object" }
    : {
        type: "json_schema",
        json_schema: {
          name: "sophia_theme",
          strict: true,
          schema: THEME_RESPONSE_SCHEMA,
        },
      };
  const body = {
    model: input.config.model || "grok-4.7",
    temperature: input.repair ? 0.2 : 0.4,
    max_tokens: input.config.maxOutputTokens ?? 1_200,
    stream: false,
    messages: [
      { role: "system", content: input.repair ? `${SYSTEM_PROMPT} The previous reply was rejected (${input.repair}). Return one JSON object and nothing else.` : SYSTEM_PROMPT },
      { role: "user", content: JSON.stringify(user) },
    ],
    response_format: responseFormat,
  };
  const response = await fetchImpl(url, {
    method: "POST",
    redirect: "error",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${input.config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(input.config.timeoutMs ?? 20_000),
  });
  if (!response.ok) {
    throw new Error(`model status ${response.status}`);
  }
  const payload = await response.json() as { choices?: { message?: { content?: unknown } }[] };
  const content = payload.choices?.[0]?.message?.content;
  const text = modelText(content);
  if (!text.trim()) throw new Error("empty model theme");
  return text;
}

function interpretModelTheme(content: string, prompt: string, tweak?: string, previous?: GeneratedTheme) {
  const parsed = parseModelJson(content);
  const base = previous ?? mockTheme(prompt, tweak);
  return acceptTheme(mergeModelTheme(base, parsed));
}

export async function generateThemeForUser(input: {
  userId: string;
  prompt: string;
  tweak?: string;
  previous?: unknown;
  now: number;
  buckets: Map<string, RateBucket>;
  config?: ModelClientConfig;
}): Promise<GenerateThemeResult> {
  const prompt = screenThemeText(input.prompt, 180);
  if (!prompt.ok) return { ok: false, status: 400, error: prompt.error };
  let tweak: string | undefined;
  if (input.tweak && input.tweak.trim()) {
    const screened = screenThemeText(input.tweak, 120);
    if (!screened.ok) return { ok: false, status: 400, error: screened.error };
    tweak = screened.text;
  }
  let previous: GeneratedTheme | undefined;
  if (input.previous !== undefined) {
    const acceptedPrevious = acceptTheme(input.previous);
    if (!acceptedPrevious.ok) return { ok: false, status: 400, error: "The previous theme is not valid." };
    previous = acceptedPrevious.theme;
  }
  pruneRateLimits(input.buckets, THEME_GENERATE_WINDOW_MS, input.now);
  const rate = consumeRateLimit(
    input.buckets,
    `theme:${input.userId}`,
    THEME_GENERATE_LIMIT,
    THEME_GENERATE_WINDOW_MS,
    input.now,
  );
  if (!rate.ok) {
    return { ok: false, status: 429, error: "Theme generation is limited. Try again later." };
  }
  const config = input.config ?? {};
  if (resolveModelMode(config) === "mock") {
    const theme = mockTheme(prompt.text, tweak, previous);
    return { ok: true, status: 200, theme, adjustments: [], source: "mock", notice: null };
  }
  let failure = "empty model theme";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const content = await requestThemeJson({
        prompt: prompt.text,
        tweak,
        previous,
        repair: attempt === 0 ? undefined : failure,
        config,
      });
      if (themeJsonTooLarge(content)) {
        failure = "response too large";
        continue;
      }
      const accepted = interpretModelTheme(content, prompt.text, tweak, previous);
      if (!accepted.ok) {
        failure = accepted.error;
        continue;
      }
      if (themeJsonTooLarge(accepted.theme)) {
        failure = "theme too large";
        continue;
      }
      return {
        ok: true,
        status: 200,
        theme: accepted.theme,
        adjustments: accepted.adjustments,
        source: "model",
        notice: null,
      };
    } catch (error) {
      failure = themeFailureReason(error);
    }
  }
  const theme = mockTheme(prompt.text, tweak, previous);
  return {
    ok: true,
    status: 200,
    theme,
    adjustments: [],
    source: "fallback",
    notice: noticeForThemeFailure(failure),
    fallbackReason: failure,
  };
}

export function backgroundLuminance(theme: GeneratedTheme, mode: "light" | "dark"): number {
  return relativeLuminance(theme[mode].background);
}
