/**
 * Curated live animated chat background templates.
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

export const CHAT_LIVE_BG_TEMPLATES: readonly ChatLiveBgTemplate[] = [
  {
    id: "aurora",
    name: "Aurora",
    subtitle: "Northern light curtains",
    style: "aurora",
    dark: ["#070B18", "#10B981", "#22D3EE", "#8B5CF6"],
    light: ["#F3F7FF", "#34D399", "#38BDF8", "#A78BFA"],
    periodMs: 11000,
  },
  {
    id: "velvet-waves",
    name: "Velvet Waves",
    subtitle: "Layered indigo silk",
    style: "waves",
    dark: ["#0B0718", "#6D28D9", "#C026D3", "#38BDF8"],
    light: ["#F8F5FF", "#8B5CF6", "#D946EF", "#60A5FA"],
    periodMs: 12000,
  },
  {
    id: "starfield",
    name: "Starfield",
    subtitle: "Drifting night stars",
    style: "particles",
    dark: ["#050712", "#3B82F6", "#A855F7", "#E0F2FE"],
    light: ["#EFF4FF", "#60A5FA", "#A78BFA", "#1D4ED8"],
    periodMs: 14000,
  },
  {
    id: "sunset-drift",
    name: "Desert Dusk",
    subtitle: "Warm amber & rose",
    style: "aurora",
    dark: ["#140A12", "#F97316", "#EC4899", "#8B5CF6"],
    light: ["#FFF7F2", "#FB923C", "#F472B6", "#C084FC"],
    periodMs: 13000,
  },
  {
    id: "ocean-pulse",
    name: "Deep Ocean",
    subtitle: "Tranquil teal currents",
    style: "waves",
    dark: ["#04101A", "#0EA5E9", "#14B8A6", "#6366F1"],
    light: ["#F0FAFF", "#38BDF8", "#2DD4BF", "#818CF8"],
    periodMs: 10500,
  },
  {
    id: "nebula-mist",
    name: "Nebula Mist",
    subtitle: "Breathing cosmic clouds",
    style: "bokeh",
    dark: ["#090616", "#9333EA", "#EC4899", "#22D3EE"],
    light: ["#FAF4FF", "#A855F7", "#F472B6", "#38BDF8"],
    periodMs: 12500,
  },
  {
    id: "golden-bokeh",
    name: "Golden Bokeh",
    subtitle: "Soft champagne orbs",
    style: "bokeh",
    dark: ["#120E07", "#F59E0B", "#FDE047", "#FB7185"],
    light: ["#FFFBF0", "#F59E0B", "#FBBF24", "#FB923C"],
    periodMs: 11500,
  },
  {
    id: "emerald-rain",
    name: "Emerald Mist",
    subtitle: "Serene jade glow",
    style: "particles",
    dark: ["#05120E", "#10B981", "#34D399", "#A7F3D0"],
    light: ["#F0FDF8", "#10B981", "#34D399", "#059669"],
    periodMs: 13500,
  },
  {
    id: "midnight-silk",
    name: "Midnight Silk",
    subtitle: "Subtle silver sheen",
    style: "silk",
    dark: ["#080A10", "#334155", "#64748B", "#94A3B8"],
    light: ["#F5F7FA", "#94A3B8", "#CBD5E1", "#64748B"],
    periodMs: 15000,
  },
  {
    id: "prism-glow",
    name: "Prism Glow",
    subtitle: "Iridescent light sweep",
    style: "silk",
    dark: ["#0A0817", "#38BDF8", "#A855F7", "#FB7185"],
    light: ["#F8F7FF", "#38BDF8", "#A78BFA", "#FB7185"],
    periodMs: 10000,
  },
];

const BY_ID = new Map<string, ChatLiveBgTemplate>(CHAT_LIVE_BG_TEMPLATES.map((t) => [t.id, t]));

export function findChatLiveBg(id: string | null | undefined): ChatLiveBgTemplate | null {
  if (!id) return null;
  return BY_ID.get(id) ?? null;
}

export function parseLiveBgId(raw: string | null | undefined): ChatLiveBgId | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return BY_ID.has(trimmed) ? (trimmed as ChatLiveBgId) : null;
}

/** SecureStore keys allow only [A-Za-z0-9._-]. */
export function liveBgStorageKey(conversationId: string): string {
  const safe = conversationId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80) || "default";
  return "sophia.chatLiveBg." + safe;
}
