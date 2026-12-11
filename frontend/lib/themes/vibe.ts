/**
 * Theme "vibe": how a theme moves and sounds, not just how it looks.
 *
 * Shared, dependency-free file. The canonical copy lives in backend/src/theme-vibe.ts and an
 * identical copy in frontend/lib/themes/vibe.ts (used by the mobile app). A backend test fails if
 * the two drift apart. Themes without a vibe keep today's motion and sounds.
 */

export const VIBE_MOTIONS = ["calm", "smooth", "bouncy", "snappy"] as const;
export const VIBE_SOUNDS = ["toy", "glass", "soft", "arcade", "rain", "silent"] as const;
export type VibeMotion = (typeof VIBE_MOTIONS)[number];
export type VibeSound = (typeof VIBE_SOUNDS)[number];

export type ThemeVibe = {
  motion: VibeMotion;
  /** Animation speed multiplier: 0.6 (slow, dreamy) to 1.6 (quick). */
  speed: number;
  sound: VibeSound;
  /** Playback rate for UI sounds: 0.7 (deeper) to 1.4 (brighter). */
  pitch: number;
  /** UI sound volume multiplier, 0 to 1. */
  volume: number;
};

export const DEFAULT_VIBE: ThemeVibe = { motion: "smooth", speed: 1, sound: "toy", pitch: 1, volume: 1 };

function clamp(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(Math.max(min, Math.min(max, value)) * 100) / 100 : fallback;
}

export function parseThemeVibe(value: unknown): ThemeVibe | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const motion = (VIBE_MOTIONS as readonly string[]).includes(record.motion as string) ? record.motion as VibeMotion : DEFAULT_VIBE.motion;
  const sound = (VIBE_SOUNDS as readonly string[]).includes(record.sound as string) ? record.sound as VibeSound : DEFAULT_VIBE.sound;
  return {
    motion,
    speed: clamp(record.speed, 0.6, 1.6, DEFAULT_VIBE.speed),
    sound,
    pitch: clamp(record.pitch, 0.7, 1.4, DEFAULT_VIBE.pitch),
    volume: clamp(record.volume, 0, 1, DEFAULT_VIBE.volume),
  };
}

const RULES: { test: RegExp; vibe: ThemeVibe }[] = [
  { test: /\b(rain|rainy|storm|night|midnight|calm|sleep|ocean|sea|lofi|lo-fi|cozy|winter|snow|moon|zen|forest)\b/i, vibe: { motion: "calm", speed: 0.75, sound: "rain", pitch: 0.85, volume: 0.65 } },
  { test: /\b(arcade|retro|pixel|8-bit|game|gamer|party|disco|club)\b/i, vibe: { motion: "snappy", speed: 1.3, sound: "arcade", pitch: 1.25, volume: 0.9 } },
  { test: /\b(kid|kids|toy|candy|playful|fun|bubble|cute|cartoon|summer)\b/i, vibe: { motion: "bouncy", speed: 1.1, sound: "toy", pitch: 1.15, volume: 1 } },
  { test: /\b(glass|ice|crystal|minimal|luxury|elegant|marble|gold|classic)\b/i, vibe: { motion: "smooth", speed: 0.9, sound: "glass", pitch: 1.1, volume: 0.8 } },
  { test: /\b(neon|cyber|cyberpunk|synthwave|electric|future|space|galaxy)\b/i, vibe: { motion: "snappy", speed: 1.2, sound: "glass", pitch: 1.05, volume: 0.9 } },
  { test: /\b(paper|book|library|coffee|autumn|vintage|desert|sunset|warm)\b/i, vibe: { motion: "smooth", speed: 0.85, sound: "soft", pitch: 0.9, volume: 0.75 } },
];

/** A deterministic vibe from the theme request, used when the model does not provide one. */
export function vibeForPrompt(prompt: string): ThemeVibe {
  const rule = RULES.find((item) => item.test.test(prompt));
  return { ...(rule?.vibe ?? DEFAULT_VIBE) };
}

/** Spring and timing values for the app's motion language under a vibe. */
export function vibeMotion(vibe: ThemeVibe | null | undefined) {
  const v = vibe ?? DEFAULT_VIBE;
  const base = v.motion === "calm" ? { damping: 26, stiffness: 120 } : v.motion === "bouncy" ? { damping: 11, stiffness: 260 } : v.motion === "snappy" ? { damping: 22, stiffness: 380 } : { damping: 18, stiffness: 220 };
  return {
    durationScale: Math.round((1 / v.speed) * 100) / 100,
    spring: { damping: base.damping, stiffness: Math.round(base.stiffness * v.speed), mass: 0.8 },
    pressedScale: v.motion === "bouncy" ? 0.9 : v.motion === "calm" ? 0.97 : 0.95,
  };
}

/** Playback settings for UI sounds under a vibe. */
export function vibeSound(vibe: ThemeVibe | null | undefined) {
  const v = vibe ?? DEFAULT_VIBE;
  if (v.sound === "silent") return { muted: true, rate: 1, volume: 0 };
  const palette = { toy: [1, 1], glass: [1.15, 0.8], soft: [0.85, 0.7], arcade: [1.3, 0.95], rain: [0.8, 0.6] }[v.sound];
  return { muted: false, rate: Math.round(palette[0]! * v.pitch * 100) / 100, volume: Math.round(palette[1]! * v.volume * 100) / 100 };
}
