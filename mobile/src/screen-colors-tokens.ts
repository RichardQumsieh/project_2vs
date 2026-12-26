import type { Palette } from "./theme";


/**
 * Screen-level colour tokens for the Settings page (You) and the outer chat page (Inbox) only.
 * The app-wide palettes in theme.ts are untouched; these tokens refine surface hierarchy,
 * secondary-text contrast and accent usage on those two screens.
 */
export type ScreenColors = {
  tone: "light" | "dark" | "floating" | "custom";
  scheme: "light" | "dark";
  /** Page background (matches the app header, so no seam). */
  bg: string;
  /** Grouped card / conversation list surface. */
  card: string;
  cardBorder: string;
  /** Hairline between rows, inset to the text column. */
  separator: string;
  /** Row pressed fill. */
  pressed: string;
  ink: string;
  secondary: string;
  tertiary: string;
  accent: string;
  /** Soft accent wash (active round buttons, icon tiles). */
  accentSoft: string;
  accentSoftBorder: string;
  iconTile: string;
  icon: string;
  privacyTile: string;
  privacy: string;
  privacyWash: string;
  privacyWashBorder: string;
  chevron: string;
  badge: string;
  badgeInk: string;
  unreadInk: string;
  unreadTime: string;
  danger: string;
  skeleton: string;
  skeletonSoft: string;
  control: string;
  controlBorder: string;
  controlIcon: string;
  switchOff: string;
  switchOn: string;
  deviceFill: string;
  signOutFill: string;
  signOutInk: string;
  shadow: string;
  shadowOpacity: number;
  glass: boolean;
};

export const settingsLight: ScreenColors = {
  tone: "light", scheme: "light",
  bg: "#F7F6F2", card: "#FFFFFF", cardBorder: "#E9E5EE", separator: "#ECE8F0",
  pressed: "#F1EDF7",
  ink: "#272433", secondary: "#66616F", tertiary: "#6B6674",
  accent: "#6D55A5", accentSoft: "#EFEAF8", accentSoftBorder: "#DDD3EE",
  iconTile: "#EEE9F7", icon: "#5E4796",
  privacyTile: "#E4F0E9", privacy: "#35664F",
  privacyWash: "#E8F2EC", privacyWashBorder: "#D3E5DA",
  chevron: "#8C8796",
  badge: "#6D55A5", badgeInk: "#FFFFFF", unreadInk: "#1E1B29", unreadTime: "#5E4796",
  danger: "#A65058",
  skeleton: "#EAE5F1", skeletonSoft: "#F1EEF4",
  control: "#FFFFFF", controlBorder: "#E6E1EC", controlIcon: "#3A3546",
  switchOff: "#D9D4E0", switchOn: "#6D55A5",
  deviceFill: "#F1EFF4", signOutFill: "#FBEFEF", signOutInk: "#9A3F49",
  shadow: "#2A2238", shadowOpacity: 0.05, glass: false,
};

export const settingsDark: ScreenColors = {
  tone: "dark", scheme: "dark",
  bg: "#0F0E13", card: "#1B1922", cardBorder: "#2A2733", separator: "#2A2733",
  pressed: "#26232F",
  ink: "#F4F1EA", secondary: "#B7B1C2", tertiary: "#A39DB0",
  accent: "#C4B0F0", accentSoft: "#2C2640", accentSoftBorder: "#3E3557",
  iconTile: "#2A2438", icon: "#CDBBF5",
  privacyTile: "#1C2E26", privacy: "#8FCBB0",
  privacyWash: "#172820", privacyWashBorder: "#24402F",
  chevron: "#8E8798",
  badge: "#C4B0F0", badgeInk: "#1A1426", unreadInk: "#FFFFFF", unreadTime: "#CDBBF5",
  danger: "#E7A0A6",
  skeleton: "#2A2633", skeletonSoft: "#232029",
  control: "#1B1922", controlBorder: "#2E2A38", controlIcon: "#E6E1EE",
  switchOff: "#3A3546", switchOn: "#A992DE",
  deviceFill: "#17151D", signOutFill: "#2A1B20", signOutInk: "#F0AEB4",
  shadow: "#000000", shadowOpacity: 0.35, glass: false,
};

export const settingsFloating: ScreenColors = {
  tone: "floating", scheme: "dark",
  bg: "#070914", card: "rgba(16, 22, 42, 0.80)", cardBorder: "rgba(186, 230, 253, 0.18)", separator: "rgba(186, 230, 253, 0.13)",
  pressed: "rgba(103, 232, 249, 0.09)",
  ink: "#F4F7FF", secondary: "#BCC7E2", tertiary: "#A3B1CF",
  accent: "#67E8F9", accentSoft: "rgba(103, 232, 249, 0.14)", accentSoftBorder: "rgba(103, 232, 249, 0.32)",
  iconTile: "rgba(103, 232, 249, 0.12)", icon: "#7DEBFA",
  privacyTile: "rgba(134, 239, 172, 0.13)", privacy: "#86EFAC",
  privacyWash: "rgba(20, 48, 36, 0.62)", privacyWashBorder: "rgba(134, 239, 172, 0.22)",
  chevron: "#8F9DBB",
  badge: "#67E8F9", badgeInk: "#071018", unreadInk: "#FFFFFF", unreadTime: "#7DEBFA",
  danger: "#FDA4AF",
  skeleton: "rgba(148, 163, 184, 0.26)", skeletonSoft: "rgba(148, 163, 184, 0.16)",
  control: "rgba(16, 22, 42, 0.72)", controlBorder: "rgba(186, 230, 253, 0.22)", controlIcon: "#E6ECFA",
  switchOff: "rgba(255,255,255,0.18)", switchOn: "#22D3EE",
  deviceFill: "rgba(16, 22, 42, 0.62)", signOutFill: "rgba(68, 24, 32, 0.55)", signOutInk: "#FECDD3",
  shadow: "#22D3EE", shadowOpacity: 0.10, glass: true,
};

// ---- colour math (hex / rgb / rgba), used to keep custom AI themes legible on these screens ----

type Rgba = { r: number; g: number; b: number; a: number };

export function parseColor(value: string): Rgba | null {
  const v = value.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(v);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(v);
  if (rgb) return { r: +rgb[1], g: +rgb[2], b: +rgb[3], a: rgb[4] === undefined ? 1 : +rgb[4] };
  return null;
}

const toHex = (c: Rgba) => "#" + [c.r, c.g, c.b].map((n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0")).join("").toUpperCase();

/** Flattens a (possibly translucent) colour over an opaque backdrop. */
export function flatten(color: string, backdrop: string): string {
  const c = parseColor(color);
  const b = parseColor(backdrop) ?? { r: 255, g: 255, b: 255, a: 1 };
  if (!c) return backdrop;
  return toHex({ r: c.r * c.a + b.r * (1 - c.a), g: c.g * c.a + b.g * (1 - c.a), b: c.b * c.a + b.b * (1 - c.a), a: 1 });
}

function luminance(color: string): number {
  const c = parseColor(color) ?? { r: 0, g: 0, b: 0, a: 1 };
  const [r, g, b] = [c.r, c.g, c.b].map((n) => { const s = n / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio; translucent colours are flattened over `under` (default: the second colour). */
export function contrastRatio(fg: string, bg: string, under = "#FFFFFF"): number {
  const base = flatten(bg, under);
  const top = flatten(fg, base);
  const [hi, lo] = [luminance(top), luminance(base)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

export function mix(a: string, b: string, amount: number): string {
  const x = parseColor(a) ?? { r: 0, g: 0, b: 0, a: 1 };
  const y = parseColor(b) ?? { r: 0, g: 0, b: 0, a: 1 };
  return toHex({ r: x.r + (y.r - x.r) * amount, g: x.g + (y.g - x.g) * amount, b: x.b + (y.b - x.b) * amount, a: 1 });
}

export function withAlpha(color: string, alpha: number): string {
  const c = parseColor(color) ?? { r: 0, g: 0, b: 0, a: 1 };
  return `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${alpha})`;
}

/** Nudges `fg` toward `ink` (or black/white) until it reaches `target` contrast on every surface. */
export function ensureContrast(fg: string, surfaces: string[], target: number, ink: string): string {
  const worst = (c: string) => Math.min(...surfaces.map((s) => contrastRatio(c, s)));
  if (worst(fg) >= target) return fg;
  for (const toward of [ink, "#000000", "#FFFFFF"]) {
    for (let step = 1; step <= 20; step++) {
      const candidate = mix(fg, toward, step / 20);
      if (worst(candidate) >= target) return candidate;
    }
  }
  return ink;
}

/** Readable label colour for a filled accent (badges). */
export function inkOn(fill: string): string {
  const dark = "#0B0A10";
  const light = "#FFFFFF";
  return contrastRatio(dark, fill) >= contrastRatio(light, fill) ? dark : light;
}

/** Tokens for an AI-generated theme: follows the user's palette, then fixes weak contrast. */
export function customScreenColors(p: Palette): ScreenColors {
  const dark = p.scheme === "dark";
  const bg = flatten(p.bg, dark ? "#0F0E13" : "#F7F6F2");
  const card = flatten(p.paper, bg);
  const surfaces = [bg, card];
  const ink = ensureContrast(p.ink, surfaces, 7, dark ? "#FFFFFF" : "#111111");
  const secondary = ensureContrast(p.muted, surfaces, 4.6, ink);
  const tertiary = ensureContrast(p.faint, surfaces, 4.6, ink);
  const accent = ensureContrast(p.purple, surfaces, 3.2, ink);
  const base = dark ? settingsDark : settingsLight;
  return {
    ...base,
    tone: "custom", scheme: p.scheme,
    bg, card,
    cardBorder: mix(card, ink, dark ? 0.14 : 0.09),
    separator: mix(card, ink, dark ? 0.12 : 0.08),
    pressed: mix(card, p.purple, dark ? 0.16 : 0.08),
    ink, secondary, tertiary, accent,
    accentSoft: mix(card, p.purple, dark ? 0.22 : 0.1),
    accentSoftBorder: mix(card, p.purple, dark ? 0.4 : 0.24),
    iconTile: mix(card, p.purple, dark ? 0.22 : 0.1),
    icon: ensureContrast(p.purple, [mix(card, p.purple, dark ? 0.22 : 0.1)], 3.2, ink),
    privacyTile: mix(card, p.green, dark ? 0.22 : 0.12),
    privacy: ensureContrast(p.green, surfaces, 4.6, ink),
    privacyWash: mix(card, p.green, dark ? 0.16 : 0.09),
    privacyWashBorder: mix(card, p.green, dark ? 0.32 : 0.2),
    chevron: ensureContrast(p.faint, [card], 3, ink),
    badge: p.purple, badgeInk: inkOn(flatten(p.purple, card)),
    unreadInk: ink, unreadTime: accent,
    danger: ensureContrast(p.red, surfaces, 4.6, ink),
    skeleton: mix(card, ink, 0.12), skeletonSoft: mix(card, ink, 0.07),
    control: card, controlBorder: mix(card, ink, dark ? 0.16 : 0.1), controlIcon: ink,
    switchOff: mix(card, ink, 0.22), switchOn: p.purple,
    deviceFill: mix(bg, card, 0.5), signOutFill: mix(card, p.red, dark ? 0.18 : 0.08), signOutInk: ensureContrast(p.red, [mix(card, p.red, dark ? 0.18 : 0.08)], 4.6, ink),
    shadow: dark ? "#000000" : "#2A2238", shadowOpacity: dark ? 0.35 : 0.05, glass: false,
  };
}

export function screenColorsFor(p: Palette, floating: boolean, generated: boolean): ScreenColors {
  if (generated) return customScreenColors(p);
  if (floating) return settingsFloating;
  return p.scheme === "dark" ? settingsDark : settingsLight;
}

