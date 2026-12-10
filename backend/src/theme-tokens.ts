import { z } from "zod";
import { VIBE_MOTIONS, VIBE_SOUNDS, parseThemeVibe } from "./theme-vibe.js";
import {
  TEXT_CONTRAST,
  UI_CONTRAST,
  contrastRatio,
  ensureTextContrast,
  ensureUiContrast,
} from "./contrast.js";

export const HEX = /^#[0-9a-fA-F]{6}$/;

const hex = z.string().regex(HEX);

export const FONT_WEIGHTS = ["regular", "medium", "semibold", "bold"] as const;
export const WALLPAPER_MOTIFS = ["gradient", "dots", "waves", "grid", "rings", "rays", "diagonal"] as const;
export const BUBBLE_STYLES = ["rounded", "soft", "square", "cloud"] as const;

const FONT_ALIASES: Record<string, (typeof FONT_WEIGHTS)[number]> = {
  regular: "regular",
  normal: "regular",
  "400": "regular",
  medium: "medium",
  "500": "medium",
  semibold: "semibold",
  "semi-bold": "semibold",
  semibolded: "semibold",
  "600": "semibold",
  bold: "bold",
  "700": "bold",
};

const MOTIF_ALIASES: Record<string, (typeof WALLPAPER_MOTIFS)[number]> = {
  gradient: "gradient",
  dots: "dots",
  dot: "dots",
  waves: "waves",
  wave: "waves",
  grid: "grid",
  web: "grid",
  rings: "rings",
  circles: "rings",
  rays: "rays",
  sunburst: "rays",
  diagonal: "diagonal",
  stripes: "diagonal",
};

const BUBBLE_ALIASES: Record<string, (typeof BUBBLE_STYLES)[number]> = {
  rounded: "rounded",
  round: "rounded",
  soft: "soft",
  cloud: "cloud",
  square: "square",
  sharp: "square",
};

const NAMED_COLORS: Record<string, string> = {
  red: "#c8102e",
  blue: "#1d4e89",
  white: "#ffffff",
  black: "#111111",
  yellow: "#f5c518",
  green: "#15803d",
  orange: "#ea580c",
  purple: "#6d28d9",
  pink: "#db2777",
  navy: "#0f2744",
  gold: "#d4a017",
  gray: "#4b5563",
  grey: "#4b5563",
};

export const paletteSchema = z.object({
  primary: hex,
  secondary: hex,
  accent: hex,
  background: hex,
  surface: hex,
  bubbleMine: hex,
  bubbleTheirs: hex,
  text: hex,
  textMuted: hex,
  textOnMine: hex,
  textOnTheirs: hex,
}).strict();

export const wallpaperSchema = z.object({
  motif: z.enum(WALLPAPER_MOTIFS),
  angle: z.number().int().min(0).max(360),
  colors: z.array(hex).min(2).max(4),
}).strict();

export const gradientSchema = z.object({
  angle: z.number().int().min(0).max(360),
  colors: z.array(hex).min(2).max(4),
}).strict();

export const finishSchema = z.object({
  glass: z.number().min(0).max(100),
  blur: z.number().int().min(0).max(40),
  neon: z.number().min(0).max(100),
  glow: hex,
}).strict();

export const DEFAULT_THEME_FINISH = {
  glass: 58,
  blur: 18,
  neon: 46,
  glow: "#67e8f9",
} as const;

export const vibeSchema = z.object({
  motion: z.enum(VIBE_MOTIONS),
  speed: z.number().min(0.6).max(1.6),
  sound: z.enum(VIBE_SOUNDS),
  pitch: z.number().min(0.7).max(1.4),
  volume: z.number().min(0).max(1),
}).strict();

export const generatedThemeSchema = z.object({
  name: z.string().trim().min(1).max(32),
  emoji: z.string().trim().min(1).max(8),
  fontWeight: z.enum(FONT_WEIGHTS),
  cornerRadius: z.number().int().min(8).max(28),
  iconAccent: hex,
  bubbleStyle: z.enum(BUBBLE_STYLES),
  light: paletteSchema,
  dark: paletteSchema,
  wallpaper: wallpaperSchema,
  gradient: gradientSchema,
  finish: finishSchema,
  vibe: vibeSchema.optional(),
}).strict();

export type ThemePalette = z.infer<typeof paletteSchema>;
export type ThemeFinish = z.infer<typeof finishSchema>;
export type GeneratedTheme = z.infer<typeof generatedThemeSchema>;

export type ContrastAdjustment = {
  path: string;
  from: string;
  to: string;
};

const NAME_PATTERN = /^[\p{L}\p{N}\p{Extended_Pictographic}\s'’.,!&+-]{1,32}$/u;
const MARKUP = /[<>]|https?:|data:/i;
const PALETTE_KEYS = [
  "primary", "secondary", "accent", "background", "surface",
  "bubbleMine", "bubbleTheirs", "text", "textMuted", "textOnMine", "textOnTheirs",
] as const;

export function themeIssue(theme: GeneratedTheme): string | null {
  if (!NAME_PATTERN.test(theme.name)) return "Theme names use letters, numbers, and a short emoji.";
  if (/[<>]|https?:|data:/i.test(theme.emoji) || /[<>]|https?:|data:/i.test(theme.name)) {
    return "Theme names cannot include links or markup.";
  }
  return null;
}

function normalizeHex(value: string): string {
  return value.toLowerCase();
}

function normalizePalette(palette: ThemePalette): ThemePalette {
  return {
    primary: normalizeHex(palette.primary),
    secondary: normalizeHex(palette.secondary),
    accent: normalizeHex(palette.accent),
    background: normalizeHex(palette.background),
    surface: normalizeHex(palette.surface),
    bubbleMine: normalizeHex(palette.bubbleMine),
    bubbleTheirs: normalizeHex(palette.bubbleTheirs),
    text: normalizeHex(palette.text),
    textMuted: normalizeHex(palette.textMuted),
    textOnMine: normalizeHex(palette.textOnMine),
    textOnTheirs: normalizeHex(palette.textOnTheirs),
  };
}

function assign(palette: ThemePalette, key: keyof ThemePalette, next: string, path: string, adjustments: ContrastAdjustment[]) {
  const from = palette[key];
  const to = next.toLowerCase();
  if (from.toLowerCase() !== to) {
    adjustments.push({ path, from: from.toLowerCase(), to });
    palette[key] = to;
  }
}

function enforcePalette(palette: ThemePalette, prefix: string, adjustments: ContrastAdjustment[]) {
  assign(palette, "text", ensureTextContrast(palette.text, palette.background, TEXT_CONTRAST), `${prefix}.text`, adjustments);
  assign(palette, "textMuted", ensureTextContrast(palette.textMuted, palette.background, TEXT_CONTRAST), `${prefix}.textMuted`, adjustments);
  assign(palette, "primary", ensureUiContrast(palette.primary, palette.background, UI_CONTRAST), `${prefix}.primary`, adjustments);
  assign(palette, "accent", ensureUiContrast(palette.accent, palette.background, UI_CONTRAST), `${prefix}.accent`, adjustments);
  assign(palette, "bubbleMine", ensureUiContrast(palette.bubbleMine, palette.background, UI_CONTRAST), `${prefix}.bubbleMine`, adjustments);
  assign(palette, "bubbleTheirs", ensureUiContrast(palette.bubbleTheirs, palette.background, UI_CONTRAST), `${prefix}.bubbleTheirs`, adjustments);
  assign(palette, "surface", ensureUiContrast(palette.surface, palette.background, UI_CONTRAST), `${prefix}.surface`, adjustments);
  assign(palette, "textOnMine", ensureTextContrast(palette.textOnMine, palette.bubbleMine, TEXT_CONTRAST), `${prefix}.textOnMine`, adjustments);
  assign(palette, "textOnTheirs", ensureTextContrast(palette.textOnTheirs, palette.bubbleTheirs, TEXT_CONTRAST), `${prefix}.textOnTheirs`, adjustments);
  assign(palette, "secondary", ensureUiContrast(palette.secondary, palette.background, UI_CONTRAST), `${prefix}.secondary`, adjustments);
}

function iconAgainstBoth(color: string, lightBackground: string, darkBackground: string): string {
  const score = (candidate: string) =>
    (contrastRatio(candidate, lightBackground) >= UI_CONTRAST ? 1 : 0) +
    (contrastRatio(candidate, darkBackground) >= UI_CONTRAST ? 1 : 0);
  const lightFixed = ensureUiContrast(color, lightBackground, UI_CONTRAST);
  const darkFixed = ensureUiContrast(color, darkBackground, UI_CONTRAST);
  return score(darkFixed) > score(lightFixed) ? darkFixed : lightFixed;
}

export function coerceHex(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const text = value.trim().toLowerCase();
  const named = NAMED_COLORS[text];
  if (named) return named;
  const short = /^#([0-9a-f]{3})$/.exec(text);
  if (short?.[1]) {
    const [r, g, b] = short[1];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const full = /^#?([0-9a-f]{6})$/.exec(text);
  if (full?.[1]) return `#${full[1]}`;
  return fallback;
}

function coerceInt(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === "number"
    ? value
    : typeof value === "string" && value.trim()
      ? Number(value)
      : Number.NaN;
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function unwrapTheme(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if ("light" in record || "dark" in record || "wallpaper" in record || "iconAccent" in record) return record;
  for (const key of ["theme", "sophia_theme", "data", "result"]) {
    const inner = record[key];
    if (inner && typeof inner === "object") return unwrapTheme(inner);
  }
  return record;
}

function sanitizeName(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const cleaned = value
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}\p{Extended_Pictographic}\s'’.,!&+-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 32);
  return cleaned || "Custom theme";
}

function coercePalette(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  const next: Record<string, string> = {};
  for (const key of PALETTE_KEYS) {
    if (!(key in record) || record[key] == null || record[key] === "") continue;
    const raw = record[key];
    next[key] = coerceHex(raw, typeof raw === "string" ? raw : "");
  }
  return next;
}

function normalizeWallpaper(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  const motifRaw = typeof record.motif === "string" ? record.motif.trim().toLowerCase() : "";
  const colors = Array.isArray(record.colors)
    ? record.colors.slice(0, 4).map((color) => coerceHex(color, typeof color === "string" ? color : ""))
    : record.colors;
  return {
    motif: MOTIF_ALIASES[motifRaw] ?? record.motif,
    angle: record.angle === undefined ? record.angle : coerceInt(record.angle, 0, 0, 360),
    colors,
  };
}

/**
 * Drop unknown keys, expand shorthand colors, and soften names the model
 * decorates with parentheses. Markup and links stay rejected.
 */
export function normalizeThemeInput(value: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  const unwrapped = unwrapTheme(value);
  if (!unwrapped || typeof unwrapped !== "object" || Array.isArray(unwrapped)) {
    return { ok: true, value: unwrapped };
  }
  const record = unwrapped as Record<string, unknown>;
  if (typeof record.name === "string" && MARKUP.test(record.name)) {
    return { ok: false, error: "Theme names cannot include links or markup." };
  }
  if (typeof record.emoji === "string" && MARKUP.test(record.emoji)) {
    return { ok: false, error: "Theme names cannot include links or markup." };
  }
  const fontRaw = typeof record.fontWeight === "string" ? record.fontWeight.trim().toLowerCase() : "";
  const bubbleRaw = typeof record.bubbleStyle === "string" ? record.bubbleStyle.trim().toLowerCase() : "";
  const wallpaper = normalizeWallpaper(record.wallpaper);
  const wallpaperRecord = wallpaper && typeof wallpaper === "object" ? wallpaper as { angle?: unknown; colors?: unknown } : null;
  const gradientSource = record.gradient && typeof record.gradient === "object" ? record.gradient as Record<string, unknown> : null;
  const gradient = gradientSource
    ? {
        angle: coerceInt(gradientSource.angle, 24, 0, 360),
        colors: Array.isArray(gradientSource.colors)
          ? gradientSource.colors.slice(0, 4).map((color) => coerceHex(color, typeof color === "string" ? color : ""))
          : gradientSource.colors,
      }
    : wallpaperRecord && Array.isArray(wallpaperRecord.colors)
      ? { angle: coerceInt(wallpaperRecord.angle, 24, 0, 360), colors: wallpaperRecord.colors }
      : record.gradient;
  return {
    ok: true,
    value: {
      name: typeof record.name === "string" ? sanitizeName(record.name) : record.name,
      emoji: typeof record.emoji === "string" && record.emoji.trim() ? record.emoji.trim().slice(0, 16) : record.emoji,
      fontWeight: FONT_ALIASES[fontRaw] ?? record.fontWeight,
      cornerRadius: record.cornerRadius === undefined ? record.cornerRadius : coerceInt(record.cornerRadius, 16, 8, 28),
      iconAccent: record.iconAccent === undefined
        ? record.iconAccent
        : coerceHex(record.iconAccent, typeof record.iconAccent === "string" ? record.iconAccent : ""),
      bubbleStyle: BUBBLE_ALIASES[bubbleRaw] ?? (record.bubbleStyle === undefined ? "rounded" : record.bubbleStyle),
      light: coercePalette(record.light),
      dark: coercePalette(record.dark),
      wallpaper,
      gradient,
      finish: coerceFinish(record.finish, typeof record.iconAccent === "string" ? record.iconAccent : DEFAULT_THEME_FINISH.glow),
      ...(record.vibe !== undefined ? { vibe: parseThemeVibe(record.vibe) } : {}),
    },
  };
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function coerceFinish(value: unknown, glowFallback: string): ThemeFinish {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const glow = coerceHex(record.glow, glowFallback);
  return {
    glass: Math.round(clampNumber(record.glass, 0, 100, DEFAULT_THEME_FINISH.glass)),
    blur: Math.round(clampNumber(record.blur, 0, 40, DEFAULT_THEME_FINISH.blur)),
    neon: Math.round(clampNumber(record.neon, 0, 100, DEFAULT_THEME_FINISH.neon)),
    glow: HEX.test(glow) ? glow.toLowerCase() : DEFAULT_THEME_FINISH.glow,
  };
}

/** Validate a model object and rewrite any pair that misses WCAG AA. */
export function acceptTheme(value: unknown): { ok: true; theme: GeneratedTheme; adjustments: ContrastAdjustment[] } | { ok: false; error: string } {
  const prepared = normalizeThemeInput(value);
  if (!prepared.ok) return prepared;
  const parsed = generatedThemeSchema.safeParse(prepared.value);
  if (!parsed.success) return { ok: false, error: "The theme did not match the required color schema." };
  const issue = themeIssue(parsed.data);
  if (issue) return { ok: false, error: issue };
  const theme: GeneratedTheme = {
    ...parsed.data,
    name: parsed.data.name.trim(),
    emoji: parsed.data.emoji.trim(),
    iconAccent: normalizeHex(parsed.data.iconAccent),
    light: normalizePalette(parsed.data.light),
    dark: normalizePalette(parsed.data.dark),
    wallpaper: {
      ...parsed.data.wallpaper,
      colors: parsed.data.wallpaper.colors.map(normalizeHex),
    },
    gradient: {
      angle: parsed.data.gradient.angle,
      colors: parsed.data.gradient.colors.map(normalizeHex),
    },
    finish: {
      ...parsed.data.finish,
      glow: normalizeHex(parsed.data.finish.glow),
    },
  };
  const adjustments: ContrastAdjustment[] = [];
  try {
    enforcePalette(theme.light, "light", adjustments);
    enforcePalette(theme.dark, "dark", adjustments);
  } catch {
    return { ok: false, error: "The theme colors could not be corrected for contrast." };
  }
  const icon = iconAgainstBoth(theme.iconAccent, theme.light.background, theme.dark.background);
  if (icon !== theme.iconAccent) {
    adjustments.push({ path: "iconAccent", from: theme.iconAccent, to: icon });
    theme.iconAccent = icon;
  }
  return { ok: true, theme, adjustments };
}

export function paletteMeetsContrast(palette: ThemePalette): boolean {
  return (
    contrastRatio(palette.secondary, palette.background) >= UI_CONTRAST &&
    contrastRatio(palette.surface, palette.background) >= UI_CONTRAST &&
    contrastRatio(palette.text, palette.background) >= TEXT_CONTRAST &&
    contrastRatio(palette.textMuted, palette.background) >= TEXT_CONTRAST &&
    contrastRatio(palette.textOnMine, palette.bubbleMine) >= TEXT_CONTRAST &&
    contrastRatio(palette.textOnTheirs, palette.bubbleTheirs) >= TEXT_CONTRAST &&
    contrastRatio(palette.primary, palette.background) >= UI_CONTRAST &&
    contrastRatio(palette.accent, palette.background) >= UI_CONTRAST &&
    contrastRatio(palette.bubbleMine, palette.background) >= UI_CONTRAST &&
    contrastRatio(palette.bubbleTheirs, palette.background) >= UI_CONTRAST
  );
}

const paletteJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "primary", "secondary", "accent", "background", "surface",
    "bubbleMine", "bubbleTheirs", "text", "textMuted", "textOnMine", "textOnTheirs",
  ],
  properties: {
    primary: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
    secondary: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
    accent: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
    background: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
    surface: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
    bubbleMine: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
    bubbleTheirs: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
    text: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
    textMuted: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
    textOnMine: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
    textOnTheirs: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
  },
} as const;

/** JSON schema sent to the model. Palettes are inlined; some providers reject $ref. */
export const THEME_RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["name", "emoji", "fontWeight", "cornerRadius", "iconAccent", "bubbleStyle", "light", "dark", "wallpaper", "gradient", "finish"],
  properties: {
    name: { type: "string", minLength: 1, maxLength: 32 },
    emoji: { type: "string", minLength: 1, maxLength: 8 },
    fontWeight: { type: "string", enum: [...FONT_WEIGHTS] },
    cornerRadius: { type: "integer", minimum: 8, maximum: 28 },
    iconAccent: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
    bubbleStyle: { type: "string", enum: [...BUBBLE_STYLES] },
    light: paletteJsonSchema,
    dark: paletteJsonSchema,
    wallpaper: {
      type: "object",
      additionalProperties: false,
      required: ["motif", "angle", "colors"],
      properties: {
        motif: { type: "string", enum: [...WALLPAPER_MOTIFS] },
        angle: { type: "integer", minimum: 0, maximum: 360 },
        colors: {
          type: "array",
          minItems: 2,
          maxItems: 4,
          items: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
        },
      },
    },
    gradient: {
      type: "object",
      additionalProperties: false,
      required: ["angle", "colors"],
      properties: {
        angle: { type: "integer", minimum: 0, maximum: 360 },
        colors: {
          type: "array",
          minItems: 2,
          maxItems: 4,
          items: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
        },
      },
    },
    finish: {
      type: "object",
      additionalProperties: false,
      required: ["glass", "blur", "neon", "glow"],
      properties: {
        glass: { type: "number", minimum: 0, maximum: 100 },
        blur: { type: "integer", minimum: 0, maximum: 40 },
        neon: { type: "number", minimum: 0, maximum: 100 },
        glow: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
      },
    },
  },
} as const;
