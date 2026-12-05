/**
 * Avatar Studio scene parameters: one shared, dependency-free definition.
 *
 * The canonical copy lives in backend/src/studio-scene.ts and an identical copy in
 * frontend/lib/sophia/studio-scene.ts (used by the mobile app). A backend test fails
 * if the two drift apart.
 *
 * Sophia (the model) can pick a preset or compose a custom scene from these params;
 * normalizeScene clamps everything so any model output renders safely.
 */

export const SCENE_WEATHER = ["none", "rain", "snow", "fireflies", "stars", "dust"] as const;
export type SceneWeather = (typeof SCENE_WEATHER)[number];

export const SCENE_MOODS = ["studio", "day", "golden", "dusk", "night", "neon", "storm"] as const;
export type SceneMood = (typeof SCENE_MOODS)[number];

export type StudioScene = {
  /** Preset id this scene came from, or "custom". */
  preset: string;
  /** Human label, e.g. "Rainy night". */
  label: string;
  /** Sky gradient, top to horizon. */
  skyTop: string;
  skyHorizon: string;
  /** Fog colour and density (0 = clear, 1 = thick). */
  fogColor: string;
  fogDensity: number;
  /** Lighting mood; drives light colours and intensities. */
  mood: SceneMood;
  /** Key light tint. */
  lightColor: string;
  /** 0.2 to 2. */
  lightIntensity: number;
  /** Floor colour and wetness (0 = dry, 1 = mirror-wet puddles). */
  groundColor: string;
  wetness: number;
  /** Particle weather and how much of it (0 to 1). */
  weather: SceneWeather;
  intensity: number;
  /** Wind pushes rain and snow sideways (-1 to 1). */
  wind: number;
  /** Drifting clouds (0 = none, 1 = overcast). */
  clouds: number;
  /** Lightning flashes per minute (0 = none, max 12). */
  lightning: number;
  /** Accent glow colour for neon moods and fireflies. */
  accent: string;
};

const HEX = /^#[0-9a-fA-F]{6}$/;

export const SCENE_PRESETS: Record<string, StudioScene> = {
  "studio-clean": {
    preset: "studio-clean", label: "Studio clean",
    skyTop: "#ECE8F8", skyHorizon: "#D9E4F3", fogColor: "#E4E6F2", fogDensity: 0,
    mood: "studio", lightColor: "#FFFFFF", lightIntensity: 1,
    groundColor: "#D7DCE8", wetness: 0, weather: "none", intensity: 0, wind: 0, clouds: 0, lightning: 0, accent: "#6D55A5",
  },
  "rainy-night": {
    preset: "rainy-night", label: "Rainy night",
    skyTop: "#05070F", skyHorizon: "#1B2537", fogColor: "#141C2A", fogDensity: 0.55,
    mood: "storm", lightColor: "#AFC4FF", lightIntensity: 0.75,
    groundColor: "#1A1F29", wetness: 0.9, weather: "rain", intensity: 0.8, wind: 0.15, clouds: 0.85, lightning: 3, accent: "#5AA9FF",
  },
  "sunny-meadow": {
    preset: "sunny-meadow", label: "Sunny meadow",
    skyTop: "#5FA8F5", skyHorizon: "#CFE8FF", fogColor: "#DDEFFF", fogDensity: 0.12,
    mood: "day", lightColor: "#FFF4DC", lightIntensity: 1.4,
    groundColor: "#6FA65A", wetness: 0, weather: "dust", intensity: 0.25, wind: 0.2, clouds: 0.3, lightning: 0, accent: "#FFD66B",
  },
  "neon-city": {
    preset: "neon-city", label: "Neon city night",
    skyTop: "#0B0420", skyHorizon: "#3A0F52", fogColor: "#2A0B3E", fogDensity: 0.4,
    mood: "neon", lightColor: "#FF5FD2", lightIntensity: 1.1,
    groundColor: "#120A1E", wetness: 0.7, weather: "rain", intensity: 0.35, wind: -0.1, clouds: 0.2, lightning: 0, accent: "#00E5FF",
  },
  snowy: {
    preset: "snowy", label: "Snowy evening",
    skyTop: "#7D8DA8", skyHorizon: "#DCE3EE", fogColor: "#E3E9F2", fogDensity: 0.45,
    mood: "dusk", lightColor: "#E8F0FF", lightIntensity: 0.95,
    groundColor: "#F2F5FA", wetness: 0.1, weather: "snow", intensity: 0.7, wind: 0.1, clouds: 0.7, lightning: 0, accent: "#9CC7FF",
  },
  "starry-space": {
    preset: "starry-space", label: "Starry space",
    skyTop: "#010108", skyHorizon: "#0E1033", fogColor: "#05061A", fogDensity: 0.05,
    mood: "night", lightColor: "#B8C6FF", lightIntensity: 0.9,
    groundColor: "#0A0B1C", wetness: 0.3, weather: "stars", intensity: 0.9, wind: 0, clouds: 0, lightning: 0, accent: "#8F7CFF",
  },
  "sunset-beach": {
    preset: "sunset-beach", label: "Sunset beach",
    skyTop: "#3B2A6B", skyHorizon: "#FF9A5A", fogColor: "#F7A27A", fogDensity: 0.2,
    mood: "golden", lightColor: "#FFC08A", lightIntensity: 1.2,
    groundColor: "#E2C08D", wetness: 0.25, weather: "dust", intensity: 0.15, wind: 0.3, clouds: 0.35, lightning: 0, accent: "#FF7AA2",
  },
  "firefly-forest": {
    preset: "firefly-forest", label: "Firefly forest",
    skyTop: "#04110C", skyHorizon: "#16352A", fogColor: "#0F261D", fogDensity: 0.5,
    mood: "night", lightColor: "#B9FFD9", lightIntensity: 0.7,
    groundColor: "#13241A", wetness: 0.2, weather: "fireflies", intensity: 0.75, wind: 0.05, clouds: 0.1, lightning: 0, accent: "#D8FF6B",
  },
};

export const SCENE_PRESET_IDS = Object.keys(SCENE_PRESETS);

/** Keywords that pick a preset for loose asks such as "make it rainy". */
const PRESET_HINTS: Array<[RegExp, string]> = [
  [/rain|storm|thunder|drizzle|monsoon/i, "rainy-night"],
  [/neon|cyber|city|synth/i, "neon-city"],
  [/snow|winter|frost|christmas|ice/i, "snowy"],
  [/space|star|galaxy|cosmos|night sky/i, "starry-space"],
  [/sunset|beach|ocean|sea|tropical/i, "sunset-beach"],
  [/firefl|forest|woods|jungle/i, "firefly-forest"],
  [/sun|meadow|spring|garden|field|day/i, "sunny-meadow"],
  [/clean|studio|default|plain|reset/i, "studio-clean"],
];

export function presetForText(text: string): string | null {
  for (const [pattern, id] of PRESET_HINTS) if (pattern.test(text)) return id;
  return null;
}

function clamp(value: unknown, min: number, max: number, fallback: number) {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function hex(value: unknown, fallback: string) {
  return typeof value === "string" && HEX.test(value.trim()) ? value.trim().toUpperCase() : fallback;
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? value as T : fallback;
}

/**
 * Turn anything (a preset id, a partial custom scene, model output) into a safe scene.
 * Unknown fields are dropped; numbers are clamped; bad colours fall back to the base preset.
 */
export function normalizeScene(input: unknown): StudioScene {
  const record = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const requested = typeof input === "string" ? input : typeof record.preset === "string" ? record.preset : "";
  const fromLabel = typeof record.label === "string" ? presetForText(record.label) : null;
  const baseId = SCENE_PRESETS[requested] ? requested : presetForText(requested) ?? fromLabel ?? "studio-clean";
  const base = SCENE_PRESETS[baseId]!;
  const customised = Object.keys(record).some((key) => key !== "preset" && key !== "label");
  const label = typeof record.label === "string" && record.label.trim()
    ? record.label.replace(/[^\p{L}\p{N}\s'&-]/gu, "").trim().slice(0, 40) || base.label
    : base.label;
  return {
    preset: customised ? "custom" : base.preset,
    label,
    skyTop: hex(record.skyTop, base.skyTop),
    skyHorizon: hex(record.skyHorizon, base.skyHorizon),
    fogColor: hex(record.fogColor, base.fogColor),
    fogDensity: clamp(record.fogDensity, 0, 1, base.fogDensity),
    mood: pick(record.mood, SCENE_MOODS, base.mood),
    lightColor: hex(record.lightColor, base.lightColor),
    lightIntensity: clamp(record.lightIntensity, 0.2, 2, base.lightIntensity),
    groundColor: hex(record.groundColor, base.groundColor),
    wetness: clamp(record.wetness, 0, 1, base.wetness),
    weather: pick(record.weather, SCENE_WEATHER, base.weather),
    intensity: clamp(record.intensity, 0, 1, base.intensity),
    wind: clamp(record.wind, -1, 1, base.wind),
    clouds: clamp(record.clouds, 0, 1, base.clouds),
    lightning: Math.round(clamp(record.lightning, 0, 12, base.lightning)),
    accent: hex(record.accent, base.accent),
  };
}

export type QualityTier = "low" | "mid" | "high";

/** Hard particle caps per tier keep mid-range Android near 60 fps. */
export const PARTICLE_CAPS: Record<QualityTier, Record<SceneWeather, number>> = {
  low: { none: 0, rain: 450, snow: 350, fireflies: 40, stars: 500, dust: 120 },
  mid: { none: 0, rain: 900, snow: 700, fireflies: 70, stars: 1000, dust: 220 },
  high: { none: 0, rain: 1600, snow: 1200, fireflies: 110, stars: 1800, dust: 360 },
};

/** How many particles to draw for this scene at this tier (never above the cap). */
export function particleBudget(scene: StudioScene, tier: QualityTier): number {
  const cap = PARTICLE_CAPS[tier][scene.weather];
  if (cap === 0 || scene.intensity <= 0) return 0;
  return Math.max(1, Math.round(cap * Math.min(1, Math.max(0.05, scene.intensity))));
}

/** Splash rings for rain; zero on low tier. */
export function splashBudget(scene: StudioScene, tier: QualityTier): number {
  if (scene.weather !== "rain" || tier === "low") return 0;
  return Math.round((tier === "high" ? 64 : 32) * Math.min(1, scene.intensity + 0.2));
}

/**
 * Pick a tier from what the device reports. Unknown devices get "mid"; a frame-time
 * watchdog in the renderer can step down at runtime.
 */
export function qualityTierFor(input: { totalMemoryBytes?: number | null; year?: number | null; reduceMotion?: boolean }): QualityTier {
  if (input.reduceMotion) return "low";
  const gb = (input.totalMemoryBytes ?? 0) / 1_073_741_824;
  if (gb > 0 && gb < 3.5) return "low";
  if ((input.year ?? 0) >= 2023 && gb >= 7.5) return "high";
  return "mid";
}

/** Step down one tier when frames run slow (average frame time over budget). */
export function stepDownTier(tier: QualityTier, averageFrameMs: number): QualityTier {
  if (averageFrameMs <= 20) return tier;
  return tier === "high" ? "mid" : "low";
}

/** Short sentence the model and the UI can use to describe a scene. */
export function describeScene(scene: StudioScene): string {
  const parts = [scene.label];
  if (scene.weather !== "none" && scene.intensity > 0) parts.push(`${scene.weather} at ${Math.round(scene.intensity * 100)}%`);
  if (scene.lightning > 0) parts.push(`lightning ${scene.lightning}/min`);
  if (scene.wetness >= 0.5) parts.push("wet reflective ground");
  parts.push(`${scene.mood} lighting`);
  return parts.join(", ");
}
