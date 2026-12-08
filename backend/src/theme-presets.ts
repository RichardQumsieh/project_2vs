import type { GeneratedTheme } from "./theme-tokens.js";

export type ThemePreset = {
  keys: string[];
  name: string;
  emoji: string;
  motif: GeneratedTheme["wallpaper"]["motif"];
  bubbleStyle: GeneratedTheme["bubbleStyle"];
  hue: number;
  accent: string;
  secondary: string;
  tertiary: string;
  glass: number;
  blur: number;
  neon: number;
  glow: string;
};

/**
 * Curated looks. Names are generic styles. Keywords can mention a character,
 * film, game, or brand only so a prompt finds the right palette. The theme
 * itself never copies a logo or costume art.
 */
export const THEME_PRESETS: ThemePreset[] = [
  { keys: ["spider-man", "spiderman", "spider man", "tom holland", "peter parker"], name: "Spider-Man", emoji: "🕷️", motif: "grid", bubbleStyle: "rounded", hue: 354, accent: "#c8102e", secondary: "#1d4e89", tertiary: "#f4f4f5", glass: 42, blur: 14, neon: 48, glow: "#ff4d6d" },
  { keys: ["batman", "gotham", "dark knight", "bruce wayne"], name: "Gotham", emoji: "🦇", motif: "rays", bubbleStyle: "square", hue: 48, accent: "#f5c518", secondary: "#1c1c1c", tertiary: "#3a3a3a", glass: 36, blur: 12, neon: 34, glow: "#f5c518" },
  { keys: ["superman", "krypton", "man of steel"], name: "Krypton", emoji: "🦸", motif: "rays", bubbleStyle: "rounded", hue: 214, accent: "#1d4ed8", secondary: "#dc2626", tertiary: "#facc15", glass: 40, blur: 14, neon: 42, glow: "#60a5fa" },
  { keys: ["wonder woman", "amazon", "themyscira"], name: "Amazon Gold", emoji: "⚡", motif: "rays", bubbleStyle: "soft", hue: 42, accent: "#b45309", secondary: "#7f1d1d", tertiary: "#fde68a", glass: 38, blur: 12, neon: 30, glow: "#fbbf24" },
  { keys: ["iron man", "arc reactor", "stark"], name: "Arc Reactor", emoji: "🔴", motif: "rings", bubbleStyle: "rounded", hue: 12, accent: "#b91c1c", secondary: "#f59e0b", tertiary: "#7dd3fc", glass: 58, blur: 18, neon: 72, glow: "#67e8f9" },
  { keys: ["hulk", "gamma"], name: "Gamma", emoji: "💚", motif: "diagonal", bubbleStyle: "square", hue: 128, accent: "#15803d", secondary: "#4d7c0f", tertiary: "#111827", glass: 34, blur: 10, neon: 28, glow: "#4ade80" },
  { keys: ["black panther", "wakanda", "vibranium"], name: "Vibranium", emoji: "🐾", motif: "grid", bubbleStyle: "square", hue: 262, accent: "#6d28d9", secondary: "#111827", tertiary: "#c4b5fd", glass: 52, blur: 16, neon: 58, glow: "#a78bfa" },
  { keys: ["wolverine", "adamantium"], name: "Adamantium", emoji: "🟡", motif: "diagonal", bubbleStyle: "square", hue: 46, accent: "#ca8a04", secondary: "#1f2937", tertiary: "#fef3c7", glass: 32, blur: 10, neon: 24, glow: "#facc15" },
  { keys: ["thor", "asgard", "lightning"], name: "Asgard", emoji: "🔨", motif: "rays", bubbleStyle: "soft", hue: 210, accent: "#1d4ed8", secondary: "#b45309", tertiary: "#e0f2fe", glass: 44, blur: 14, neon: 46, glow: "#38bdf8" },
  { keys: ["captain america", "shield"], name: "Shield", emoji: "⭐", motif: "rings", bubbleStyle: "rounded", hue: 216, accent: "#1e3a8a", secondary: "#b91c1c", tertiary: "#f8fafc", glass: 40, blur: 12, neon: 26, glow: "#93c5fd" },
  { keys: ["flash", "speed force"], name: "Speed Force", emoji: "⚡", motif: "diagonal", bubbleStyle: "rounded", hue: 8, accent: "#dc2626", secondary: "#facc15", tertiary: "#7f1d1d", glass: 48, blur: 16, neon: 64, glow: "#fb7185" },
  { keys: ["aquaman", "atlantis"], name: "Atlantis", emoji: "🔱", motif: "waves", bubbleStyle: "soft", hue: 188, accent: "#0e7490", secondary: "#b45309", tertiary: "#083344", glass: 56, blur: 18, neon: 40, glow: "#22d3ee" },
  { keys: ["deadpool", "chimichanga"], name: "Merc Red", emoji: "🗡️", motif: "diagonal", bubbleStyle: "square", hue: 350, accent: "#be123c", secondary: "#111827", tertiary: "#fda4af", glass: 36, blur: 10, neon: 44, glow: "#fb7185" },
  { keys: ["doctor strange", "sorcerer", "mystic arts"], name: "Mystic", emoji: "🌀", motif: "rings", bubbleStyle: "cloud", hue: 268, accent: "#6d28d9", secondary: "#b45309", tertiary: "#1e1b4b", glass: 60, blur: 20, neon: 66, glow: "#c4b5fd" },
  { keys: ["space opera", "lightsaber", "galaxy far"], name: "Space Opera", emoji: "🌌", motif: "rays", bubbleStyle: "rounded", hue: 220, accent: "#2563eb", secondary: "#f8fafc", tertiary: "#111827", glass: 50, blur: 16, neon: 52, glow: "#93c5fd" },
  { keys: ["neon noir", "blade runner", "rain city"], name: "Neon Noir", emoji: "🌃", motif: "grid", bubbleStyle: "square", hue: 300, accent: "#db2777", secondary: "#22d3ee", tertiary: "#0f172a", glass: 68, blur: 22, neon: 86, glow: "#22d3ee" },
  { keys: ["desert epic", "dune", "spice"], name: "Desert Epic", emoji: "🏜️", motif: "waves", bubbleStyle: "soft", hue: 32, accent: "#c2410c", secondary: "#f59e0b", tertiary: "#78350f", glass: 28, blur: 8, neon: 18, glow: "#fdba74" },
  { keys: ["wizard school", "wand", "house colors"], name: "Wizard Hall", emoji: "🪄", motif: "diagonal", bubbleStyle: "soft", hue: 270, accent: "#6d28d9", secondary: "#b45309", tertiary: "#166534", glass: 40, blur: 14, neon: 32, glow: "#c4b5fd" },
  { keys: ["ring quest", "middle earth", "shire"], name: "Ring Quest", emoji: "💍", motif: "rings", bubbleStyle: "soft", hue: 92, accent: "#3f6212", secondary: "#b45309", tertiary: "#14532d", glass: 34, blur: 12, neon: 16, glow: "#bef264" },
  { keys: ["ocean liner", "titanic", "ship"], name: "Liner Night", emoji: "🚢", motif: "waves", bubbleStyle: "rounded", hue: 208, accent: "#1e3a8a", secondary: "#0e7490", tertiary: "#e2e8f0", glass: 46, blur: 16, neon: 22, glow: "#7dd3fc" },
  { keys: ["dystopia", "big brother", "rain coat"], name: "Grey Rain", emoji: "🌧️", motif: "diagonal", bubbleStyle: "square", hue: 220, accent: "#334155", secondary: "#b91c1c", tertiary: "#0f172a", glass: 44, blur: 14, neon: 20, glow: "#94a3b8" },
  { keys: ["samurai", "edo", "katana"], name: "Edo Dusk", emoji: "⛩️", motif: "rays", bubbleStyle: "square", hue: 350, accent: "#9f1239", secondary: "#1c1917", tertiary: "#f5f5f4", glass: 38, blur: 12, neon: 24, glow: "#fb7185" },
  { keys: ["heist", "casino gold", "vault"], name: "Heist Gold", emoji: "💰", motif: "grid", bubbleStyle: "rounded", hue: 42, accent: "#d4a017", secondary: "#111827", tertiary: "#fef3c7", glass: 48, blur: 16, neon: 36, glow: "#fbbf24" },
  { keys: ["western", "dust", "canyon"], name: "Canyon Dust", emoji: "🤠", motif: "diagonal", bubbleStyle: "square", hue: 24, accent: "#c2410c", secondary: "#78350f", tertiary: "#fde68a", glass: 26, blur: 8, neon: 14, glow: "#fdba74" },
  { keys: ["pixel", "arcade", "8-bit", "8bit"], name: "Pixel Arcade", emoji: "🕹️", motif: "grid", bubbleStyle: "square", hue: 280, accent: "#7c3aed", secondary: "#06b6d4", tertiary: "#f43f5e", glass: 36, blur: 8, neon: 70, glow: "#22d3ee" },
  { keys: ["racing", "checkered", "formula"], name: "Night Race", emoji: "🏁", motif: "diagonal", bubbleStyle: "square", hue: 0, accent: "#dc2626", secondary: "#111827", tertiary: "#f8fafc", glass: 46, blur: 12, neon: 62, glow: "#fb7185" },
  { keys: ["fantasy rpg", "dragon", "tavern"], name: "Tavern", emoji: "🐉", motif: "rays", bubbleStyle: "soft", hue: 18, accent: "#b45309", secondary: "#7f1d1d", tertiary: "#14532d", glass: 32, blur: 12, neon: 20, glow: "#fbbf24" },
  { keys: ["stealth", "shadow", "assassin"], name: "Shadow", emoji: "🌑", motif: "dots", bubbleStyle: "square", hue: 230, accent: "#312e81", secondary: "#0f172a", tertiary: "#64748b", glass: 50, blur: 16, neon: 22, glow: "#818cf8" },
  { keys: ["block world", "minecraft", "voxel"], name: "Block World", emoji: "🟩", motif: "grid", bubbleStyle: "square", hue: 110, accent: "#16a34a", secondary: "#92400e", tertiary: "#0ea5e9", glass: 24, blur: 6, neon: 18, glow: "#4ade80" },
  { keys: ["space marine", "bolter", "hive"], name: "Hive Steel", emoji: "🪖", motif: "grid", bubbleStyle: "square", hue: 140, accent: "#166534", secondary: "#b45309", tertiary: "#111827", glass: 34, blur: 10, neon: 26, glow: "#86efac" },
  { keys: ["kart", "rainbow road"], name: "Rainbow Kart", emoji: "🌈", motif: "waves", bubbleStyle: "cloud", hue: 310, accent: "#db2777", secondary: "#2563eb", tertiary: "#facc15", glass: 52, blur: 16, neon: 74, glow: "#f472b6" },
  { keys: ["ocean", "sea", "harbor", "beach", "marine"], name: "Ocean", emoji: "🌊", motif: "waves", bubbleStyle: "soft", hue: 196, accent: "#0e7490", secondary: "#155e75", tertiary: "#a5f3fc", glass: 58, blur: 18, neon: 36, glow: "#22d3ee" },
  { keys: ["sunset", "sunrise", "dusk", "golden hour"], name: "Sunset", emoji: "🌅", motif: "gradient", bubbleStyle: "cloud", hue: 18, accent: "#c2410c", secondary: "#9d174d", tertiary: "#fdba74", glass: 44, blur: 16, neon: 40, glow: "#fb923c" },
  { keys: ["forest", "jungle", "woodland", "nature"], name: "Forest", emoji: "🌿", motif: "diagonal", bubbleStyle: "soft", hue: 140, accent: "#166534", secondary: "#3f6212", tertiary: "#bbf7d0", glass: 36, blur: 12, neon: 16, glow: "#4ade80" },
  { keys: ["midnight", "night sky", "aurora"], name: "Midnight", emoji: "🌙", motif: "dots", bubbleStyle: "rounded", hue: 252, accent: "#6d28d9", secondary: "#312e81", tertiary: "#67e8f9", glass: 62, blur: 20, neon: 68, glow: "#a78bfa" },
  { keys: ["desert", "dune sand", "sahara"], name: "Dune", emoji: "🌅", motif: "waves", bubbleStyle: "soft", hue: 34, accent: "#c2410c", secondary: "#f59e0b", tertiary: "#7c2d12", glass: 28, blur: 8, neon: 16, glow: "#fdba74" },
  { keys: ["glacier", "ice", "arctic", "snow"], name: "Glacier", emoji: "🧊", motif: "diagonal", bubbleStyle: "rounded", hue: 198, accent: "#0e7490", secondary: "#e0f2fe", tertiary: "#082f49", glass: 64, blur: 20, neon: 34, glow: "#7dd3fc" },
  { keys: ["volcano", "lava", "ember"], name: "Ember", emoji: "🌋", motif: "rays", bubbleStyle: "cloud", hue: 14, accent: "#ea580c", secondary: "#7f1d1d", tertiary: "#fde68a", glass: 40, blur: 12, neon: 58, glow: "#fb923c" },
  { keys: ["cherry", "blossom", "sakura"], name: "Blossom", emoji: "🌸", motif: "dots", bubbleStyle: "cloud", hue: 336, accent: "#db2777", secondary: "#fbcfe8", tertiary: "#831843", glass: 50, blur: 18, neon: 28, glow: "#f9a8d4" },
  { keys: ["storm", "thunder", "tempest"], name: "Tempest", emoji: "⚡", motif: "diagonal", bubbleStyle: "square", hue: 226, accent: "#1e3a8a", secondary: "#64748b", tertiary: "#f8fafc", glass: 48, blur: 16, neon: 44, glow: "#93c5fd" },
  { keys: ["meadow", "spring", "wildflower"], name: "Meadow", emoji: "🌼", motif: "dots", bubbleStyle: "soft", hue: 86, accent: "#4d7c0f", secondary: "#f472b6", tertiary: "#fef9c3", glass: 34, blur: 12, neon: 18, glow: "#bef264" },
  { keys: ["calm", "focus", "paper", "linen"], name: "Quiet Paper", emoji: "📄", motif: "gradient", bubbleStyle: "soft", hue: 40, accent: "#57534e", secondary: "#a8a29e", tertiary: "#fafaf9", glass: 22, blur: 8, neon: 8, glow: "#d6d3d1" },
  { keys: ["joy", "party", "confetti"], name: "Confetti", emoji: "🎉", motif: "dots", bubbleStyle: "cloud", hue: 320, accent: "#db2777", secondary: "#2563eb", tertiary: "#facc15", glass: 46, blur: 14, neon: 60, glow: "#f472b6" },
  { keys: ["melancholy", "blue hour", "rainy"], name: "Blue Hour", emoji: "🌧️", motif: "waves", bubbleStyle: "soft", hue: 222, accent: "#1d4ed8", secondary: "#312e81", tertiary: "#bfdbfe", glass: 54, blur: 18, neon: 30, glow: "#93c5fd" },
  { keys: ["cozy", "hearth", "sweater"], name: "Hearth", emoji: "🔥", motif: "gradient", bubbleStyle: "cloud", hue: 22, accent: "#c2410c", secondary: "#b45309", tertiary: "#ffedd5", glass: 30, blur: 12, neon: 16, glow: "#fdba74" },
  { keys: ["electric", "synth", "cyber", "neon"], name: "Neon Drift", emoji: "💠", motif: "grid", bubbleStyle: "rounded", hue: 186, accent: "#06b6d4", secondary: "#a855f7", tertiary: "#f472b6", glass: 70, blur: 22, neon: 88, glow: "#67e8f9" },
  { keys: ["dream", "lavender", "sleep"], name: "Dream", emoji: "💭", motif: "waves", bubbleStyle: "cloud", hue: 268, accent: "#7c3aed", secondary: "#c4b5fd", tertiary: "#1e1b4b", glass: 62, blur: 22, neon: 42, glow: "#c4b5fd" },
  { keys: ["crimson", "scarlet"], name: "Crimson", emoji: "🌹", motif: "diagonal", bubbleStyle: "rounded", hue: 348, accent: "#be123c", secondary: "#881337", tertiary: "#fecdd3", glass: 40, blur: 14, neon: 36, glow: "#fb7185" },
  { keys: ["gold", "gilded"], name: "Gilded", emoji: "✨", motif: "rays", bubbleStyle: "soft", hue: 44, accent: "#d4a017", secondary: "#78350f", tertiary: "#fef3c7", glass: 42, blur: 14, neon: 32, glow: "#fbbf24" },
  { keys: ["emerald", "jade"], name: "Emerald", emoji: "💚", motif: "waves", bubbleStyle: "soft", hue: 152, accent: "#047857", secondary: "#065f46", tertiary: "#a7f3d0", glass: 40, blur: 14, neon: 28, glow: "#34d399" },
  { keys: ["violet", "purple", "lilac"], name: "Violet", emoji: "💜", motif: "rings", bubbleStyle: "cloud", hue: 272, accent: "#7c3aed", secondary: "#4c1d95", tertiary: "#ddd6fe", glass: 52, blur: 18, neon: 48, glow: "#c4b5fd" },
  { keys: ["teal", "turquoise", "aqua"], name: "Lagoon", emoji: "💧", motif: "waves", bubbleStyle: "rounded", hue: 178, accent: "#0f766e", secondary: "#155e75", tertiary: "#99f6e4", glass: 56, blur: 18, neon: 40, glow: "#2dd4bf" },
  { keys: ["coral", "peach"], name: "Coral", emoji: "🐚", motif: "dots", bubbleStyle: "cloud", hue: 12, accent: "#ea580c", secondary: "#fb7185", tertiary: "#ffedd5", glass: 44, blur: 14, neon: 30, glow: "#fdba74" },
  { keys: ["indigo", "navy"], name: "Indigo", emoji: "🔷", motif: "grid", bubbleStyle: "rounded", hue: 236, accent: "#312e81", secondary: "#1e3a8a", tertiary: "#c7d2fe", glass: 48, blur: 16, neon: 34, glow: "#818cf8" },
  { keys: ["search blue", "browser blue"], name: "Search Blue", emoji: "🔎", motif: "dots", bubbleStyle: "rounded", hue: 217, accent: "#1d4ed8", secondary: "#38bdf8", tertiary: "#eff6ff", glass: 46, blur: 14, neon: 24, glow: "#60a5fa" },
  { keys: ["fruit silver", "metal fruit"], name: "Fruit Silver", emoji: "🍏", motif: "rings", bubbleStyle: "rounded", hue: 210, accent: "#64748b", secondary: "#0f172a", tertiary: "#e2e8f0", glass: 58, blur: 18, neon: 22, glow: "#cbd5e1" },
  { keys: ["coffee", "espresso", "cafe"], name: "Espresso", emoji: "☕", motif: "gradient", bubbleStyle: "soft", hue: 26, accent: "#92400e", secondary: "#451a03", tertiary: "#fde68a", glass: 30, blur: 10, neon: 12, glow: "#d6a15a" },
  { keys: ["sports stripe", "pitch", "stadium"], name: "Pitch", emoji: "⚽", motif: "diagonal", bubbleStyle: "square", hue: 142, accent: "#15803d", secondary: "#f8fafc", tertiary: "#111827", glass: 32, blur: 8, neon: 20, glow: "#4ade80" },
  { keys: ["luxury", "black gold", "evening wear"], name: "Black Gold", emoji: "🖤", motif: "diagonal", bubbleStyle: "square", hue: 42, accent: "#d4a017", secondary: "#111111", tertiary: "#292524", glass: 46, blur: 16, neon: 30, glow: "#fbbf24" },
  { keys: ["soda", "cola red", "fizz"], name: "Fizz", emoji: "🥤", motif: "waves", bubbleStyle: "cloud", hue: 355, accent: "#b91c1c", secondary: "#f8fafc", tertiary: "#7f1d1d", glass: 40, blur: 12, neon: 36, glow: "#fca5a5" },
  { keys: ["camera yellow", "film roll"], name: "Film Yellow", emoji: "📷", motif: "grid", bubbleStyle: "square", hue: 48, accent: "#eab308", secondary: "#111827", tertiary: "#fef9c3", glass: 34, blur: 10, neon: 28, glow: "#fde047" },
];

export const NAMED_PROMPT_COLORS: Record<string, { hue: number; hex: string }> = {
  red: { hue: 350, hex: "#e11d48" },
  crimson: { hue: 348, hex: "#be123c" },
  scarlet: { hue: 0, hex: "#dc2626" },
  blue: { hue: 217, hex: "#1d4ed8" },
  navy: { hue: 226, hex: "#1e3a8a" },
  indigo: { hue: 250, hex: "#4338ca" },
  green: { hue: 142, hex: "#15803d" },
  emerald: { hue: 160, hex: "#047857" },
  teal: { hue: 174, hex: "#0f766e" },
  cyan: { hue: 188, hex: "#0891b2" },
  aqua: { hue: 180, hex: "#0e7490" },
  gold: { hue: 44, hex: "#d4a017" },
  yellow: { hue: 48, hex: "#eab308" },
  amber: { hue: 36, hex: "#d97706" },
  orange: { hue: 24, hex: "#ea580c" },
  coral: { hue: 12, hex: "#f43f5e" },
  pink: { hue: 330, hex: "#db2777" },
  magenta: { hue: 316, hex: "#c026d3" },
  purple: { hue: 272, hex: "#7c3aed" },
  violet: { hue: 268, hex: "#6d28d9" },
  lilac: { hue: 270, hex: "#8b5cf6" },
  silver: { hue: 215, hex: "#64748b" },
  black: { hue: 240, hex: "#111827" },
  white: { hue: 210, hex: "#f8fafc" },
};

export function matchPreset(prompt: string): ThemePreset | null {
  const lower = prompt.toLowerCase();
  let best: { entry: ThemePreset; index: number; length: number } | null = null;
  for (const entry of THEME_PRESETS) {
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

export function promptColorHits(prompt: string): { hue: number; hex: string }[] {
  const lower = prompt.toLowerCase();
  const hits: { index: number; hue: number; hex: string }[] = [];
  for (const [word, color] of Object.entries(NAMED_PROMPT_COLORS)) {
    const index = lower.indexOf(word);
    if (index >= 0) hits.push({ index, ...color });
  }
  const hexes = prompt.matchAll(/#([0-9a-fA-F]{6})\b/g);
  for (const match of hexes) {
    const hex = `#${match[1]!.toLowerCase()}`;
    hits.push({ index: match.index ?? 0, hue: hueOfHex(hex), hex });
  }
  hits.sort((left, right) => left.index - right.index);
  const unique: { hue: number; hex: string }[] = [];
  for (const hit of hits) {
    if (unique.some((item) => item.hex === hit.hex)) continue;
    unique.push({ hue: hit.hue, hex: hit.hex });
  }
  return unique.slice(0, 4);
}

export function hueOfHex(hex: string): number {
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return 220;
  const channel = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return Math.round(((channel * 60) + 360) % 360);
}

export type HarmonyName = "analogous" | "complement" | "triad" | "split";

export function harmonyHues(base: number, kind: HarmonyName): [number, number, number] {
  const hue = ((base % 360) + 360) % 360;
  if (kind === "complement") return [hue, (hue + 180) % 360, (hue + 32) % 360];
  if (kind === "triad") return [hue, (hue + 120) % 360, (hue + 240) % 360];
  if (kind === "split") return [hue, (hue + 150) % 360, (hue + 210) % 360];
  return [hue, (hue + 28) % 360, (hue + 332) % 360];
}
