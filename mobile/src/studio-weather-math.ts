/**
 * Pure maths behind the Avatar Studio weather: light rig per mood, lightning
 * timing, the frame-time watchdog and particle seeding. No three.js or React
 * Native imports, so it is unit-tested directly.
 */

import type { QualityTier, SceneMood, StudioScene } from "../../frontend/lib/sophia/studio-scene";
import { PARTICLE_CAPS, particleBudget, splashBudget, stepDownTier } from "../../frontend/lib/sophia/studio-scene";

export type Rgb = { r: number; g: number; b: number };

export function hexToRgb(hex: string): Rgb {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : "FFFFFF";
  return {
    r: parseInt(clean.slice(0, 2), 16) / 255,
    g: parseInt(clean.slice(2, 4), 16) / 255,
    b: parseInt(clean.slice(4, 6), 16) / 255,
  };
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = Math.min(1, Math.max(0, t));
  return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k };
}

const WHITE: Rgb = { r: 1, g: 1, b: 1 };

export type LightRig = {
  key: { color: Rgb; intensity: number };
  fill: { color: Rgb; intensity: number };
  rim: { color: Rgb; intensity: number };
  hemi: { sky: Rgb; ground: Rgb; intensity: number };
  exposure: number;
};

/** How far the mood may tint the lights; low so the GLB keeps its true colours. */
const MOOD_TINT: Record<SceneMood, number> = { studio: 0, day: 0.25, golden: 0.45, dusk: 0.35, night: 0.4, neon: 0.5, storm: 0.35 };
const MOOD_RIM: Record<SceneMood, number> = { studio: 0.5, day: 0.6, golden: 0.9, dusk: 0.8, night: 1.0, neon: 1.4, storm: 0.9 };
const MOOD_EXPOSURE: Record<SceneMood, number> = { studio: 1.05, day: 1.1, golden: 1.05, dusk: 1.0, night: 1.0, neon: 1.05, storm: 0.98 };

/**
 * Lights for a scene. The key light stays mostly white (her albedo must read
 * true); mood shows in the rim, the sky bounce and a gentle key tint. Faces
 * never drop below a readable floor even in night and storm scenes.
 */
export function lightRigFor(scene: StudioScene): LightRig {
  const tint = MOOD_TINT[scene.mood];
  const light = hexToRgb(scene.lightColor);
  const accent = hexToRgb(scene.accent);
  const strength = Math.max(0.2, Math.min(2, scene.lightIntensity));
  return {
    key: { color: mixRgb(WHITE, light, tint), intensity: Math.max(1.35, 2.15 * strength) },
    fill: { color: mixRgb({ r: 0.906, g: 0.933, b: 1 }, hexToRgb(scene.skyHorizon), tint * 0.6), intensity: Math.max(0.45, 0.7 * strength) },
    rim: { color: mixRgb(light, accent, scene.mood === "neon" ? 0.7 : 0.3), intensity: MOOD_RIM[scene.mood] * Math.max(0.6, strength) },
    hemi: {
      sky: mixRgb({ r: 0.969, g: 0.973, b: 0.984 }, hexToRgb(scene.skyHorizon), tint),
      ground: mixRgb({ r: 0.773, g: 0.8, b: 0.831 }, hexToRgb(scene.groundColor), tint),
      intensity: Math.max(0.55, 0.8 * Math.min(1.4, strength)),
    },
    exposure: MOOD_EXPOSURE[scene.mood],
  };
}

/** The bare studio keeps the transparent backdrop; every other scene draws a sky. */
export function wantsSky(scene: StudioScene | null | undefined) {
  return Boolean(scene) && scene!.preset !== "studio-clean";
}

/** FogExp2 density in scene units for the 0..1 fog parameter. */
export function fogDensityFor(scene: StudioScene) {
  return scene.fogDensity <= 0 ? 0 : 0.012 + scene.fogDensity * 0.11;
}

/**
 * Seconds until the next lightning flash for `perMinute` flashes. Exponential
 * spacing (a Poisson process) feels natural; clamped so flashes never stack.
 */
export function nextLightningDelay(perMinute: number, random: () => number = Math.random): number {
  if (perMinute <= 0) return Number.POSITIVE_INFINITY;
  const mean = 60 / Math.min(12, perMinute);
  const sample = -Math.log(1 - Math.min(0.999, Math.max(0, random()))) * mean;
  return Math.min(mean * 3, Math.max(1.5, sample));
}

/** Brightness of a flash t seconds after it starts: a double flicker, then decay. 0 after 0.7s. */
export function flashEnvelope(t: number): number {
  if (t < 0 || t > 0.7) return 0;
  if (t < 0.06) return t / 0.06;
  if (t < 0.12) return 1 - (t - 0.06) / 0.06 * 0.75;
  if (t < 0.18) return 0.25 + (t - 0.12) / 0.06 * 0.75;
  return Math.max(0, Math.exp(-(t - 0.18) * 7));
}

/**
 * Watches frame times and steps the tier down once, after a sustained slow
 * window (never up again in the same session, to avoid flapping).
 */
export class TierWatchdog {
  private samples = 0;
  private total = 0;
  private elapsed = 0;
  private settle = 0;
  constructor(public tier: QualityTier, private readonly windowSeconds = 3, private readonly settleSeconds = 2) {}

  /** Feed one frame's duration in seconds; returns the new tier when it changes. */
  sample(dtSeconds: number): QualityTier | null {
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0 || dtSeconds > 0.5) return null;
    if (this.settle < this.settleSeconds) {
      this.settle += dtSeconds;
      return null;
    }
    this.samples += 1;
    this.total += dtSeconds;
    this.elapsed += dtSeconds;
    if (this.elapsed < this.windowSeconds) return null;
    const average = (this.total / this.samples) * 1000;
    this.samples = 0;
    this.total = 0;
    this.elapsed = 0;
    const next = stepDownTier(this.tier, average);
    if (next === this.tier) return null;
    this.tier = next;
    this.settle = 0;
    return next;
  }
}

/** Deterministic PRNG (mulberry32) so seeds are stable between rebuilds and tests. */
export function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Per-instance seeds: x, z in [-1, 1], phase and a spare random in [0, 1). */
export function particleSeeds(count: number, seed = 7): Float32Array {
  const random = seededRandom(seed);
  const out = new Float32Array(Math.max(0, count) * 4);
  for (let i = 0; i < count; i += 1) {
    out[i * 4] = random() * 2 - 1;
    out[i * 4 + 1] = random() * 2 - 1;
    out[i * 4 + 2] = random();
    out[i * 4 + 3] = random();
  }
  return out;
}

/** Stars sit on a dome above the horizon, denser towards the zenith. */
export function starPositions(count: number, radius: number, seed = 11): Float32Array {
  const random = seededRandom(seed);
  const out = new Float32Array(Math.max(0, count) * 4);
  for (let i = 0; i < count; i += 1) {
    const azimuth = random() * Math.PI * 2;
    const elevation = Math.asin(0.08 + random() * 0.92);
    out[i * 4] = Math.cos(elevation) * Math.cos(azimuth) * radius;
    out[i * 4 + 1] = Math.sin(elevation) * radius;
    out[i * 4 + 2] = Math.cos(elevation) * Math.sin(azimuth) * radius;
    out[i * 4 + 3] = random();
  }
  return out;
}

export type WeatherPlan = {
  sky: boolean;
  particles: number;
  /** Allocated instances: the cap for the starting tier, so stepping down never reallocates. */
  capacity: number;
  splashes: number;
  clouds: number;
  cloudOctaves: number;
  lightning: boolean;
  wetLayer: boolean;
};

/** Everything the renderer needs to build for a scene at a tier. */
export function weatherPlan(scene: StudioScene, tier: QualityTier): WeatherPlan {
  const sky = wantsSky(scene);
  return {
    sky,
    particles: particleBudget(scene, tier),
    capacity: PARTICLE_CAPS.high[scene.weather],
    splashes: splashBudget(scene, tier),
    clouds: sky && scene.clouds > 0.05 ? (tier === "low" ? 3 : tier === "mid" ? 5 : 7) : 0,
    cloudOctaves: tier === "low" ? 2 : tier === "mid" ? 3 : 4,
    lightning: scene.lightning > 0,
    wetLayer: scene.wetness > 0.05,
  };
}

/** Starting tier from what React Native knows without an extra native module. */
export function initialTier(input: { os: string; reduceMotion: boolean; androidApi?: number | null }): QualityTier {
  if (input.reduceMotion) return "low";
  if (input.os === "ios") return "high";
  if (input.os === "android" && (input.androidApi ?? 0) > 0 && (input.androidApi ?? 0) < 29) return "low";
  return "mid";
}
