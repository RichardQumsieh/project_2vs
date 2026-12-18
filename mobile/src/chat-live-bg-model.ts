/**
 * Curated live animated and static chat wallpaper models.
 * Pure data and helpers so they can be unit tested without React Native.
 */

export type ChatLiveBgId =
  | "aurora"
  | "velvet-waves"
  | "starfield"
  | "sunset-drift"
  | "ocean-pulse"
  | "nebula-mist"
  | "golden-bokeh"
  | "emerald-rain"
  | "midnight-silk"
  | "prism-glow";

export type ChatLiveBgStyle = "aurora" | "waves" | "particles" | "bokeh" | "silk";

export type ChatLiveBgTemplate = {
  id: ChatLiveBgId;
  name: string;
  subtitle: string;
  style: ChatLiveBgStyle;
  /** [base, glowA, glowB, accent] for dark scheme */
  dark: readonly [string, string, string, string];
  /** [base, glowA, glowB, accent] for light scheme */
  light: readonly [string, string, string, string];
  /** Cycle duration in ms for smooth non-spring sinusoidal drift */
  periodMs: number;
};

export type CustomLiveBgSpec = {
  id: string;
  name: string;
  subtitle?: string;
  style: ChatLiveBgStyle;
  dark: readonly [string, string, string, string];
  light: readonly [string, string, string, string];
  periodMs: number;
  intensity?: number;
};

export type StaticWallpaperId =
  | "botanical-dusk"
  | "marble-silk"
  | "desert-sand"
  | "midnight-grid"
  | "rose-quartz"
  | "arctic-glass";

export type StaticWallpaperPreset = {
  id: StaticWallpaperId;
  name: string;
  subtitle: string;
  pattern: "waves" | "rings" | "grid" | "diagonal" | "dots";
  dark: readonly [string, string, string];
  light: readonly [string, string, string];
};

export type ChatWallpaperChoice =
  | { kind: "live"; templateId: ChatLiveBgId }
  | { kind: "custom-live"; spec: CustomLiveBgSpec }
  | { kind: "static-preset"; presetId: StaticWallpaperId }
  | { kind: "static-image"; uri: string; name?: string; accent?: string }
  | { kind: "none" };

export const CHAT_LIVE_BG_TEMPLATES: readonly ChatLiveBgTemplate[] = [
  {
    id: "aurora",
    name: "Aurora",
    subtitle: "Northern light curtains",
    style: "aurora",
    dark: ["#070B18", "#10B981", "#22D3EE", "#8B5CF6"],
    light: ["#EEF5FF", "#34D399", "#38BDF8", "#A78BFA"],
    periodMs: 5200,
  },
  {
    id: "velvet-waves",
    name: "Velvet Waves",
    subtitle: "Layered indigo silk",
    style: "waves",
    dark: ["#0B0718", "#7C3AED", "#D946EF", "#38BDF8"],
    light: ["#F6F1FF", "#8B5CF6", "#D946EF", "#60A5FA"],
    periodMs: 5600,
  },
  {
    id: "starfield",
    name: "Starfield",
    subtitle: "Drifting night stars",
    style: "particles",
    dark: ["#050712", "#3B82F6", "#A855F7", "#E0F2FE"],
    light: ["#EDF3FF", "#60A5FA", "#A78BFA", "#1D4ED8"],
    periodMs: 6200,
  },
  {
    id: "sunset-drift",
    name: "Desert Dusk",
    subtitle: "Warm amber & rose",
    style: "aurora",
    dark: ["#160A12", "#F97316", "#EC4899", "#8B5CF6"],
    light: ["#FFF5EE", "#FB923C", "#F472B6", "#C084FC"],
    periodMs: 5800,
  },
  {
    id: "ocean-pulse",
    name: "Deep Ocean",
    subtitle: "Tranquil teal currents",
    style: "waves",
    dark: ["#04101A", "#0EA5E9", "#14B8A6", "#6366F1"],
    light: ["#ECFAFF", "#38BDF8", "#2DD4BF", "#818CF8"],
    periodMs: 5000,
  },
  {
    id: "nebula-mist",
    name: "Nebula Mist",
    subtitle: "Breathing cosmic clouds",
    style: "bokeh",
    dark: ["#090616", "#9333EA", "#EC4899", "#22D3EE"],
    light: ["#F9F1FF", "#A855F7", "#F472B6", "#38BDF8"],
    periodMs: 5500,
  },
  {
    id: "golden-bokeh",
    name: "Golden Bokeh",
    subtitle: "Soft champagne orbs",
    style: "bokeh",
    dark: ["#130E06", "#F59E0B", "#FDE047", "#FB7185"],
    light: ["#FFF9EC", "#F59E0B", "#FBBF24", "#FB923C"],
    periodMs: 5400,
  },
  {
    id: "emerald-rain",
    name: "Emerald Mist",
    subtitle: "Serene jade glow",
    style: "particles",
    dark: ["#05120E", "#10B981", "#34D399", "#A7F3D0"],
    light: ["#ECFCF5", "#10B981", "#34D399", "#059669"],
    periodMs: 6000,
  },
  {
    id: "midnight-silk",
    name: "Midnight Silk",
    subtitle: "Subtle silver sheen",
    style: "silk",
    dark: ["#080B12", "#475569", "#64748B", "#CBD5E1"],
    light: ["#F2F5FA", "#94A3B8", "#CBD5E1", "#64748B"],
    periodMs: 6400,
  },
  {
    id: "prism-glow",
    name: "Prism Glow",
    subtitle: "Iridescent light sweep",
    style: "silk",
    dark: ["#0A0817", "#38BDF8", "#A855F7", "#FB7185"],
    light: ["#F5F4FF", "#38BDF8", "#A78BFA", "#FB7185"],
    periodMs: 4800,
  },
];

export const STATIC_WALLPAPER_PRESETS: readonly StaticWallpaperPreset[] = [
  {
    id: "botanical-dusk",
    name: "Botanical Dusk",
    subtitle: "Sage & deep forest",
    pattern: "waves",
    dark: ["#081410", "#134E4A", "#10B981"],
    light: ["#EFFAF4", "#D1FAE5", "#059669"],
  },
  {
    id: "marble-silk",
    name: "Marble Silk",
    subtitle: "Minimal architectural grain",
    pattern: "diagonal",
    dark: ["#0D0F18", "#1E2235", "#6366F1"],
    light: ["#F8F9FC", "#E8ECF5", "#4F46E5"],
  },
  {
    id: "desert-sand",
    name: "Desert Sand",
    subtitle: "Warm terracotta dunes",
    pattern: "rings",
    dark: ["#18100B", "#451A03", "#F59E0B"],
    light: ["#FFF8F1", "#FDE68A", "#D97706"],
  },
  {
    id: "midnight-grid",
    name: "Midnight Grid",
    subtitle: "Crisp technical lines",
    pattern: "grid",
    dark: ["#060914", "#111827", "#38BDF8"],
    light: ["#F3F7FD", "#DBEAFE", "#0284C7"],
  },
  {
    id: "rose-quartz",
    name: "Rose Quartz",
    subtitle: "Blush velvet tones",
    pattern: "dots",
    dark: ["#180A14", "#4C1D42", "#F472B6"],
    light: ["#FFF2F8", "#FCE7F3", "#DB2777"],
  },
  {
    id: "arctic-glass",
    name: "Arctic Glass",
    subtitle: "Frosted glacial blue",
    pattern: "diagonal",
    dark: ["#06111B", "#0C4A6E", "#22D3EE"],
    light: ["#F0FAFF", "#E0F2FE", "#0891B2"],
  },
];

const BY_ID = new Map<string, ChatLiveBgTemplate>(CHAT_LIVE_BG_TEMPLATES.map((t) => [t.id, t]));
const STATIC_BY_ID = new Map<string, StaticWallpaperPreset>(STATIC_WALLPAPER_PRESETS.map((p) => [p.id, p]));
const HEX = /^#[0-9a-fA-F]{6}$/;
const STYLES = new Set<ChatLiveBgStyle>(["aurora", "waves", "particles", "bokeh", "silk"]);

export function findChatLiveBg(id: string | null | undefined): ChatLiveBgTemplate | null {
  if (!id) return null;
  return BY_ID.get(id) ?? null;
}

export function findStaticWallpaper(id: string | null | undefined): StaticWallpaperPreset | null {
  if (!id) return null;
  return STATIC_BY_ID.get(id) ?? null;
}

export function parseLiveBgId(raw: string | null | undefined): ChatLiveBgId | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return BY_ID.has(trimmed) ? (trimmed as ChatLiveBgId) : null;
}

function isPalette4(value: unknown): value is readonly [string, string, string, string] {
  return Array.isArray(value) && value.length === 4 && value.every((c) => typeof c === "string" && HEX.test(c));
}

export function parseCustomLiveBgSpec(value: unknown): CustomLiveBgSpec | null {
  if (!value || typeof value !== "object") return null;
  const rec = value as Record<string, unknown>;
  if (typeof rec.id !== "string" || !rec.id.trim()) return null;
  if (typeof rec.name !== "string" || !rec.name.trim()) return null;
  if (typeof rec.style !== "string" || !STYLES.has(rec.style as ChatLiveBgStyle)) return null;
  if (!isPalette4(rec.dark) || !isPalette4(rec.light)) return null;
  const rawPeriod = typeof rec.periodMs === "number" && Number.isFinite(rec.periodMs) ? rec.periodMs : 5400;
  const periodMs = Math.max(3200, Math.min(9000, Math.round(rawPeriod)));
  const rawIntensity = typeof rec.intensity === "number" && Number.isFinite(rec.intensity) ? rec.intensity : 1;
  const intensity = Math.max(0.6, Math.min(1.4, rawIntensity));
  return {
    id: rec.id.trim().slice(0, 64),
    name: rec.name.trim().slice(0, 48),
    subtitle: typeof rec.subtitle === "string" ? rec.subtitle.trim().slice(0, 80) : undefined,
    style: rec.style as ChatLiveBgStyle,
    dark: [rec.dark[0], rec.dark[1], rec.dark[2], rec.dark[3]],
    light: [rec.light[0], rec.light[1], rec.light[2], rec.light[3]],
    periodMs,
    intensity,
  };
}

export function parseWallpaperChoice(raw: string | null | undefined): ChatWallpaperChoice | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Backward compatibility: older versions stored plain ChatLiveBgId strings.
  const legacyId = parseLiveBgId(trimmed);
  if (legacyId) return { kind: "live", templateId: legacyId };
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed.kind === "none") return { kind: "none" };
    if (parsed.kind === "live") {
      const id = parseLiveBgId(typeof parsed.templateId === "string" ? parsed.templateId : null);
      return id ? { kind: "live", templateId: id } : null;
    }
    if (parsed.kind === "custom-live") {
      const spec = parseCustomLiveBgSpec(parsed.spec);
      return spec ? { kind: "custom-live", spec } : null;
    }
    if (parsed.kind === "static-preset") {
      const preset = findStaticWallpaper(typeof parsed.presetId === "string" ? parsed.presetId : null);
      return preset ? { kind: "static-preset", presetId: preset.id } : null;
    }
        if (parsed.kind === "static-image" && typeof parsed.uri === "string" && /^https?:\/\/|^file:\/\//i.test(parsed.uri.trim())) {
      return {
        kind: "static-image",
        uri: parsed.uri.trim(),
        name: typeof parsed.name === "string" ? parsed.name.trim().slice(0, 48) : undefined,
        accent: typeof parsed.accent === "string" && HEX.test(parsed.accent) ? parsed.accent : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function serializeWallpaperChoice(choice: ChatWallpaperChoice): string {
  return JSON.stringify(choice);
}

export function wallpaperChoiceKey(choice: ChatWallpaperChoice | null): string {
  if (!choice) return "default";
  if (choice.kind === "none") return "none";
  if (choice.kind === "live") return "live:" + choice.templateId;
  if (choice.kind === "custom-live") return "custom-live:" + choice.spec.id;
  if (choice.kind === "static-preset") return "static-preset:" + choice.presetId;
  return "static-image:" + choice.uri;
}

export function wallpaperChoiceLabel(choice: ChatWallpaperChoice | null): string {
  if (!choice || choice.kind === "none") return "Default";
  if (choice.kind === "live") return findChatLiveBg(choice.templateId)?.name ?? "Live";
  if (choice.kind === "custom-live") return choice.spec.name;
  if (choice.kind === "static-preset") return findStaticWallpaper(choice.presetId)?.name ?? "Wallpaper";
  return choice.name || "Custom Wallpaper";
}

/** SecureStore keys allow only [A-Za-z0-9._-]. */
export function liveBgStorageKey(conversationId: string): string {
  const safe = conversationId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80) || "default";
  return "sophia.chatLiveBg." + safe;
}

export const GLOBAL_WALLPAPER_STORAGE_KEY = "sophia.chatWallpaper.global";
export const SAVED_WALLPAPERS_STORAGE_KEY = "sophia.chatWallpaper.saved";
