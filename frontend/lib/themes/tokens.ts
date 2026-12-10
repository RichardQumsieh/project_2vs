import { parseThemeVibe } from "./vibe";
import { TEXT_CONTRAST, UI_CONTRAST, contrastRatio, mixHex } from "../appearance/contrast";
export const THEME_FONT_WEIGHTS = ["regular", "medium", "semibold", "bold"] as const;
export const THEME_MOTIFS = ["gradient", "dots", "waves", "grid", "rings", "rays", "diagonal"] as const;
export const THEME_BUBBLE_STYLES = ["rounded", "soft", "square", "cloud"] as const;

export type ThemeFontWeight = (typeof THEME_FONT_WEIGHTS)[number];
export type ThemeMotif = (typeof THEME_MOTIFS)[number];
export type ThemeBubbleStyle = (typeof THEME_BUBBLE_STYLES)[number];
export type ThemeGradient = { angle: number; colors: string[] };
export type ThemeFinish = { glass: number; blur: number; neon: number; glow: string };

export const DEFAULT_THEME_FINISH: ThemeFinish = {
  glass: 58,
  blur: 18,
  neon: 46,
  glow: "#67e8f9",
};

export type ThemePalette = {
  primary: string;
  secondary: string;
  accent: string;
  background: string;
  surface: string;
  bubbleMine: string;
  bubbleTheirs: string;
  text: string;
  textMuted: string;
  textOnMine: string;
  textOnTheirs: string;
};

export type ThemeWallpaper = {
  motif: ThemeMotif;
  angle: number;
  colors: string[];
};

export type { ThemeVibe } from "./vibe";

export type GeneratedTheme = {
  name: string;
  emoji: string;
  fontWeight: ThemeFontWeight;
  cornerRadius: number;
  iconAccent: string;
  bubbleStyle: ThemeBubbleStyle;
  light: ThemePalette;
  dark: ThemePalette;
  wallpaper: ThemeWallpaper;
  gradient: ThemeGradient;
  finish: ThemeFinish;
  /** Optional motion and sound personality (older themes have none). */
  vibe?: import("./vibe").ThemeVibe;
};

export function bubbleRadius(theme: Pick<GeneratedTheme, "cornerRadius" | "bubbleStyle">): number {
  if (theme.bubbleStyle === "square") return 8;
  if (theme.bubbleStyle === "soft") return Math.min(28, theme.cornerRadius + 8);
  if (theme.bubbleStyle === "cloud") return 28;
  return theme.cornerRadius;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

export function isHex(value: string): boolean {
  return HEX.test(value);
}

export function parseGeneratedTheme(value: unknown): GeneratedTheme | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const palette = (input: unknown): ThemePalette | null => {
    if (!input || typeof input !== "object") return null;
    const colors = input as Record<string, unknown>;
    const keys = ["primary", "secondary", "accent", "background", "surface", "bubbleMine", "bubbleTheirs", "text", "textMuted", "textOnMine", "textOnTheirs"] as const;
    const next = {} as ThemePalette;
    for (const key of keys) {
      if (typeof colors[key] !== "string" || !isHex(colors[key])) return null;
      next[key] = colors[key].toLowerCase();
    }
    return next;
  };
  const lightRaw = palette(record.light);
  const darkRaw = palette(record.dark);
  const light = lightRaw ? ensureReadablePalette(lightRaw) : null;
  const dark = darkRaw ? ensureReadablePalette(darkRaw) : null;
  const wallpaper = record.wallpaper;
  if (!light || !dark || !wallpaper || typeof wallpaper !== "object") return null;
  const paper = wallpaper as Record<string, unknown>;
  if (
    typeof record.name !== "string" ||
    record.name.trim().length < 1 ||
    record.name.trim().length > 32 ||
    /[<>]|https?:|data:/i.test(record.name) ||
    typeof record.emoji !== "string" ||
    /[<>]|https?:|data:/i.test(record.emoji) ||
    record.emoji.trim().length < 1 ||
    record.emoji.trim().length > 16 ||
    !THEME_FONT_WEIGHTS.includes(record.fontWeight as ThemeFontWeight) ||
    typeof record.cornerRadius !== "number" ||
    record.cornerRadius < 8 ||
    record.cornerRadius > 28 ||
    typeof record.iconAccent !== "string" ||
    !isHex(record.iconAccent) ||
    !THEME_MOTIFS.includes(paper.motif as ThemeMotif) ||
    typeof paper.angle !== "number" ||
    !Array.isArray(paper.colors) ||
    paper.colors.length < 2 ||
    paper.colors.length > 4 ||
    paper.colors.some((color) => typeof color !== "string" || !isHex(color))
  ) {
    return null;
  }
  const parsedWallpaper: ThemeWallpaper = {
    motif: paper.motif as ThemeMotif,
    angle: Math.round(paper.angle) % 361,
    colors: (paper.colors as string[]).map((color) => color.toLowerCase()),
  };
  const bubbleRaw = typeof record.bubbleStyle === "string" ? record.bubbleStyle : "rounded";
  const bubbleStyle = THEME_BUBBLE_STYLES.includes(bubbleRaw as ThemeBubbleStyle) ? bubbleRaw as ThemeBubbleStyle : "rounded";
  const gradientSource = record.gradient;
  let gradient: ThemeGradient = { angle: parsedWallpaper.angle, colors: parsedWallpaper.colors };
  if (gradientSource && typeof gradientSource === "object") {
    const gradientRecord = gradientSource as Record<string, unknown>;
    if (
      typeof gradientRecord.angle === "number" &&
      Array.isArray(gradientRecord.colors) &&
      gradientRecord.colors.length >= 2 &&
      gradientRecord.colors.length <= 4 &&
      gradientRecord.colors.every((color) => typeof color === "string" && isHex(color))
    ) {
      gradient = {
        angle: Math.round(gradientRecord.angle) % 361,
        colors: (gradientRecord.colors as string[]).map((color) => color.toLowerCase()),
      };
    }
  }
  return {
    name: record.name.trim(),
    emoji: record.emoji.trim(),
    fontWeight: record.fontWeight as ThemeFontWeight,
    cornerRadius: Math.round(record.cornerRadius),
    iconAccent: record.iconAccent.toLowerCase(),
    bubbleStyle,
    light,
    dark,
    wallpaper: parsedWallpaper,
    gradient,
    finish: readFinish(record.finish),
    ...(parseThemeVibe(record.vibe) ? { vibe: parseThemeVibe(record.vibe) } : {}),
  };
}

/**
 * Move `foreground` toward black or white (whichever the background allows)
 * until it reaches `minimum` contrast. Colours that already pass are untouched.
 */
export function ensureContrast(foreground: string, background: string, minimum: number = TEXT_CONTRAST): string {
  if (contrastRatio(foreground, background) >= minimum) return foreground;
  const target = contrastRatio("#000000", background) >= contrastRatio("#ffffff", background) ? "#000000" : "#ffffff";
  for (let step = 1; step <= 20; step += 1) {
    const candidate = mixHex(foreground, target, step / 20);
    if (contrastRatio(candidate, background) >= minimum) return candidate;
  }
  return target;
}

/**
 * WCAG AA for every text/surface pair a theme paints, including AI-generated
 * themes: body and muted text on the background and surface, bubble text on
 * both bubbles (4.5:1), and the accent as a UI colour on the background (3:1).
 */
export function ensureReadablePalette(palette: ThemePalette): ThemePalette {
  const onBoth = (color: string) => ensureContrast(ensureContrast(color, palette.background), palette.surface);
  return {
    ...palette,
    text: onBoth(palette.text),
    textMuted: onBoth(palette.textMuted),
    textOnMine: ensureContrast(palette.textOnMine, palette.bubbleMine),
    textOnTheirs: ensureContrast(palette.textOnTheirs, palette.bubbleTheirs),
    accent: ensureContrast(palette.accent, palette.background, UI_CONTRAST),
  };
}

function readFinish(value: unknown): ThemeFinish {
  if (!value || typeof value !== "object") return { ...DEFAULT_THEME_FINISH };
  const record = value as Record<string, unknown>;
  const numberIn = (input: unknown, min: number, max: number, fallback: number) => {
    const parsed = typeof input === "number" ? input : Number.NaN;
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  };
  const glow = typeof record.glow === "string" && isHex(record.glow) ? record.glow.toLowerCase() : DEFAULT_THEME_FINISH.glow;
  return {
    glass: numberIn(record.glass, 0, 100, DEFAULT_THEME_FINISH.glass),
    blur: Math.round(numberIn(record.blur, 0, 40, DEFAULT_THEME_FINISH.blur)),
    neon: numberIn(record.neon, 0, 100, DEFAULT_THEME_FINISH.neon),
    glow,
  };
}

const FONT_WEIGHT: Record<ThemeFontWeight, string> = {
  regular: "400",
  medium: "500",
  semibold: "600",
  bold: "700",
};

export function themeCssVariables(theme: GeneratedTheme, mode: "light" | "dark"): Record<string, string> {
  const palette = theme[mode];
  const channels = (hex: string) => {
    const value = hex.slice(1);
    return `${Number.parseInt(value.slice(0, 2), 16)}, ${Number.parseInt(value.slice(2, 4), 16)}, ${Number.parseInt(value.slice(4, 6), 16)}`;
  };
  return {
    "--background": palette.background,
    "--foreground": palette.text,
    "--muted": palette.textMuted,
    "--accent": palette.accent,
    "--accent-rgb": channels(palette.accent),
    "--accent-ink": palette.textOnMine,
    "--surface": palette.surface,
    "--primary": palette.primary,
    "--secondary": palette.secondary,
    "--bubble-mine": palette.bubbleMine,
    "--bubble-mine-text": palette.textOnMine,
    "--bubble-theirs": palette.bubbleTheirs,
    "--bubble-theirs-text": palette.textOnTheirs,
    "--theme-radius": `${bubbleRadius(theme)}px`,
    "--theme-font-weight": FONT_WEIGHT[theme.fontWeight],
    "--icon-accent": theme.iconAccent,
    "--theme-gradient-angle": `${theme.gradient.angle}deg`,
    "--theme-gradient-from": theme.gradient.colors[0] ?? palette.accent,
    "--theme-gradient-to": theme.gradient.colors[theme.gradient.colors.length - 1] ?? palette.background,
    "--bubble-style": theme.bubbleStyle,
    "--glass-alpha": String(Math.min(0.86, 0.38 + theme.finish.glass / 200)),
    "--glass-blur": `${theme.finish.blur}px`,
    "--neon": String(theme.finish.neon / 100),
    "--glow": theme.finish.glow,
  };
}

export type SavedTheme = {
  id: string;
  name: string;
  emoji: string;
  tokens: GeneratedTheme;
  published: boolean;
  flagged: boolean;
  likeCount: number;
  liked: boolean;
  mine: boolean;
  createdAt: string;
  prompt?: string;
};

export function readSavedTheme(value: unknown): SavedTheme | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const tokens = parseGeneratedTheme(record.tokens);
  if (!tokens || typeof record.id !== "string" || typeof record.name !== "string") return null;
  return {
    id: record.id,
    name: record.name,
    emoji: typeof record.emoji === "string" ? record.emoji : tokens.emoji,
    tokens,
    published: record.published === true,
    flagged: record.flagged === true,
    likeCount: typeof record.likeCount === "number" ? record.likeCount : 0,
    liked: record.liked === true,
    mine: record.mine === true,
    createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
    prompt: typeof record.prompt === "string" ? record.prompt : undefined,
  };
}
