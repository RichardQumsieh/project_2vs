/**
 * Pure chat colour customisation model and curated presets.
 */

export type ChatBubbleStyleId = "rounded" | "soft" | "square" | "cloud";

export type ChatColorConfig = {
  presetId?: string;
  outgoingLight: string;
  outgoingLightEnd?: string;
  outgoingDark: string;
  outgoingDarkEnd?: string;
  incomingLight: string;
  incomingDark: string;
  accentLight: string;
  accentDark: string;
  bubbleStyle?: ChatBubbleStyleId;
};

export type ChatColorPreset = {
  id: string;
  name: string;
  subtitle: string;
  config: ChatColorConfig;
};

export const CHAT_COLOR_PRESETS: readonly ChatColorPreset[] = [
  {
    id: "sophia-violet",
    name: "Sophia Violet",
    subtitle: "Signature iris & plum",
    config: {
      presetId: "sophia-violet",
      outgoingLight: "#6D55A5",
      outgoingLightEnd: "#8B5CF6",
      outgoingDark: "#7C5CFF",
      outgoingDarkEnd: "#A855F7",
      incomingLight: "#F3F0FA",
      incomingDark: "#1B1830",
      accentLight: "#6D55A5",
      accentDark: "#A78BFA",
      bubbleStyle: "rounded",
    },
  },
  {
    id: "ocean-breeze",
    name: "Ocean Breeze",
    subtitle: "Deep sky & aqua",
    config: {
      presetId: "ocean-breeze",
      outgoingLight: "#0284C7",
      outgoingLightEnd: "#06B6D4",
      outgoingDark: "#0EA5E9",
      outgoingDarkEnd: "#14B8A6",
      incomingLight: "#EDF7FD",
      incomingDark: "#112233",
      accentLight: "#0284C7",
      accentDark: "#38BDF8",
      bubbleStyle: "soft",
    },
  },
  {
    id: "emerald-forest",
    name: "Emerald Forest",
    subtitle: "Fresh jade & pine",
    config: {
      presetId: "emerald-forest",
      outgoingLight: "#059669",
      outgoingLightEnd: "#10B981",
      outgoingDark: "#10B981",
      outgoingDarkEnd: "#0D9488",
      incomingLight: "#ECFDF5",
      incomingDark: "#102822",
      accentLight: "#059669",
      accentDark: "#34D399",
      bubbleStyle: "rounded",
    },
  },
  {
    id: "sunset-coral",
    name: "Sunset Coral",
    subtitle: "Warm amber & rose",
    config: {
      presetId: "sunset-coral",
      outgoingLight: "#EA580C",
      outgoingLightEnd: "#F43F5E",
      outgoingDark: "#F97316",
      outgoingDarkEnd: "#EC4899",
      incomingLight: "#FFF4EE",
      incomingDark: "#2A1816",
      accentLight: "#EA580C",
      accentDark: "#FB923C",
      bubbleStyle: "cloud",
    },
  },
  {
    id: "midnight-rose",
    name: "Midnight Rose",
    subtitle: "Velvet berry & blush",
    config: {
      presetId: "midnight-rose",
      outgoingLight: "#BE185D",
      outgoingLightEnd: "#DB2777",
      outgoingDark: "#EC4899",
      outgoingDarkEnd: "#A855F7",
      incomingLight: "#FDF2F8",
      incomingDark: "#291426",
      accentLight: "#BE185D",
      accentDark: "#F472B6",
      bubbleStyle: "soft",
    },
  },
  {
    id: "royal-gold",
    name: "Royal Gold",
    subtitle: "Champagne & bronze",
    config: {
      presetId: "royal-gold",
      outgoingLight: "#B45309",
      outgoingLightEnd: "#D97706",
      outgoingDark: "#D97706",
      outgoingDarkEnd: "#F59E0B",
      incomingLight: "#FFFBEB",
      incomingDark: "#271E10",
      accentLight: "#B45309",
      accentDark: "#FBBF24",
      bubbleStyle: "rounded",
    },
  },
  {
    id: "obsidian-mono",
    name: "Obsidian Mono",
    subtitle: "Crisp graphite & slate",
    config: {
      presetId: "obsidian-mono",
      outgoingLight: "#1E293B",
      outgoingLightEnd: "#334155",
      outgoingDark: "#334155",
      outgoingDarkEnd: "#475569",
      incomingLight: "#F1F5F9",
      incomingDark: "#151A24",
      accentLight: "#334155",
      accentDark: "#94A3B8",
      bubbleStyle: "square",
    },
  },
  {
    id: "arctic-cyan",
    name: "Arctic Cyan",
    subtitle: "Glacial frost & indigo",
    config: {
      presetId: "arctic-cyan",
      outgoingLight: "#0891B2",
      outgoingLightEnd: "#4F46E5",
      outgoingDark: "#06B6D4",
      outgoingDarkEnd: "#6366F1",
      incomingLight: "#ECFEFF",
      incomingDark: "#10222E",
      accentLight: "#0891B2",
      accentDark: "#22D3EE",
      bubbleStyle: "cloud",
    },
  },
];

export const OUTGOING_SWATCHES = [
  "#6D55A5", "#7C3AED", "#0284C7", "#0891B2",
  "#059669", "#D97706", "#EA580C", "#DB2777",
  "#4F46E5", "#1E293B",
] as const;

export const INCOMING_LIGHT_SWATCHES = [
  "#FFFFFF", "#F3F0FA", "#EDF7FD", "#ECFDF5",
  "#FFF4EE", "#FDF2F8", "#FFFBEB", "#F1F5F9",
] as const;

export const INCOMING_DARK_SWATCHES = [
  "#181B2B", "#1B1830", "#112233", "#102822",
  "#2A1816", "#291426", "#271E10", "#151A24",
] as const;

export const ACCENT_SWATCHES = [
  "#6D55A5", "#8B5CF6", "#38BDF8", "#10B981",
  "#F59E0B", "#F97316", "#EC4899", "#6366F1",
] as const;

const HEX = /^#[0-9a-fA-F]{6}$/;
const BUBBLE_STYLES = new Set<ChatBubbleStyleId>(["rounded", "soft", "square", "cloud"]);

export function bubbleStyleRadius(style?: ChatBubbleStyleId): number {
  if (style === "square") return 10;
  if (style === "soft") return 22;
  if (style === "cloud") return 26;
  return 18;
}

/** Returns "#FFFFFF" or "#0E1117" for maximum legibility on any 6-digit hex fill. */
export function readableTextOn(hex: string): string {
  if (!HEX.test(hex)) return "#FFFFFF";
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return lum > 0.42 ? "#0E1117" : "#FFFFFF";
}

export function parseChatColorConfig(raw: string | null | undefined): ChatColorConfig | null {
  if (!raw) return null;
  try {
    const rec = JSON.parse(raw) as Record<string, unknown>;
    if (!rec || typeof rec !== "object") return null;
    const keys = [
      "outgoingLight",
      "outgoingDark",
      "incomingLight",
      "incomingDark",
      "accentLight",
      "accentDark",
    ] as const;
    for (const k of keys) {
      if (typeof rec[k] !== "string" || !HEX.test(rec[k] as string)) return null;
    }
    return {
      presetId: typeof rec.presetId === "string" ? rec.presetId.slice(0, 48) : undefined,
      outgoingLight: rec.outgoingLight as string,
      outgoingLightEnd: typeof rec.outgoingLightEnd === "string" && HEX.test(rec.outgoingLightEnd) ? rec.outgoingLightEnd : undefined,
      outgoingDark: rec.outgoingDark as string,
      outgoingDarkEnd: typeof rec.outgoingDarkEnd === "string" && HEX.test(rec.outgoingDarkEnd) ? rec.outgoingDarkEnd : undefined,
      incomingLight: rec.incomingLight as string,
      incomingDark: rec.incomingDark as string,
      accentLight: rec.accentLight as string,
      accentDark: rec.accentDark as string,
      bubbleStyle: typeof rec.bubbleStyle === "string" && BUBBLE_STYLES.has(rec.bubbleStyle as ChatBubbleStyleId)
        ? (rec.bubbleStyle as ChatBubbleStyleId)
        : "rounded",
    };
  } catch {
    return null;
  }
}

export const CHAT_COLORS_STORAGE_KEY = "sophia.chatColors.v1";
