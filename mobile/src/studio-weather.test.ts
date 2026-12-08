import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeScene, PARTICLE_CAPS, SCENE_PRESETS } from "../../frontend/lib/sophia/studio-scene";
import {
  flashEnvelope,
  fogDensityFor,
  initialTier,
  lightRigFor,
  nextLightningDelay,
  particleSeeds,
  starPositions,
  TierWatchdog,
  wantsSky,
  weatherPlan,
} from "./studio-weather-math";

describe("studio weather plan", () => {
  it("draws the rainy night with rain, splashes, clouds, lightning and a wet floor", () => {
    const plan = weatherPlan(SCENE_PRESETS["rainy-night"]!, "mid");
    expect(plan.sky).toBe(true);
    expect(plan.particles).toBeGreaterThan(500);
    expect(plan.particles).toBeLessThanOrEqual(PARTICLE_CAPS.mid.rain);
    expect(plan.capacity).toBe(PARTICLE_CAPS.high.rain);
    expect(plan.splashes).toBeGreaterThan(0);
    expect(plan.clouds).toBeGreaterThan(0);
    expect(plan.lightning).toBe(true);
    expect(plan.wetLayer).toBe(true);
  });

  it("keeps the bare studio transparent and empty", () => {
    const plan = weatherPlan(SCENE_PRESETS["studio-clean"]!, "high");
    expect(plan).toMatchObject({ sky: false, particles: 0, splashes: 0, clouds: 0, lightning: false, wetLayer: false });
    expect(wantsSky(null)).toBe(false);
  });

  it("caps every weather type on the low tier and drops splashes there", () => {
    for (const weather of ["rain", "snow", "fireflies", "stars", "dust"] as const) {
      const scene = normalizeScene({ preset: "rainy-night", weather, intensity: 1 });
      expect(weatherPlan(scene, "low").particles).toBeLessThanOrEqual(PARTICLE_CAPS.low[weather]);
      expect(weatherPlan(scene, "low").capacity).toBeGreaterThanOrEqual(weatherPlan(scene, "high").particles);
    }
    expect(weatherPlan(SCENE_PRESETS["rainy-night"]!, "low").splashes).toBe(0);
  });

  it("maps fog 0..1 to a gentle exponential density", () => {
    expect(fogDensityFor(normalizeScene({ preset: "rainy-night", fogDensity: 0 }))).toBe(0);
    const thick = fogDensityFor(normalizeScene({ preset: "rainy-night", fogDensity: 1 }));
    expect(thick).toBeGreaterThan(0.1);
    // At her distance (about 3.5 units) even thick fog leaves her readable.
    expect(1 - Math.exp(-((thick * 3.5) ** 2))).toBeLessThan(0.2);
  });
});

describe("light rig", () => {
  it("keeps the key light bright and near white so the GLB shows its true colours", () => {
    for (const scene of Object.values(SCENE_PRESETS)) {
      const rig = lightRigFor(scene);
      expect(rig.key.intensity).toBeGreaterThanOrEqual(1.35);
      expect(Math.min(rig.key.color.r, rig.key.color.g, rig.key.color.b)).toBeGreaterThan(0.6);
      expect(rig.hemi.intensity).toBeGreaterThanOrEqual(0.55);
    }
  });

  it("lets neon moods colour the rim with the accent", () => {
    const rig = lightRigFor(SCENE_PRESETS["neon-city"]!);
    expect(rig.rim.intensity).toBeGreaterThan(lightRigFor(SCENE_PRESETS["studio-clean"]!).rim.intensity);
  });
});

describe("lightning", () => {
  it("spaces flashes by the per-minute rate and never stacks them", () => {
    expect(nextLightningDelay(0)).toBe(Number.POSITIVE_INFINITY);
    let total = 0;
    let state = 0;
    const random = () => { state = (state + 0.618) % 1; return state; };
    for (let i = 0; i < 200; i += 1) {
      const delay = nextLightningDelay(6, random);
      expect(delay).toBeGreaterThanOrEqual(1.5);
      expect(delay).toBeLessThanOrEqual(30);
      total += delay;
    }
    expect(total / 200).toBeGreaterThan(6);
    expect(total / 200).toBeLessThan(14);
  });

  it("flickers twice and fades out within 0.7 s", () => {
    expect(flashEnvelope(-0.1)).toBe(0);
    expect(flashEnvelope(0.06)).toBeCloseTo(1);
    expect(flashEnvelope(0.12)).toBeLessThan(0.4);
    expect(flashEnvelope(0.18)).toBeCloseTo(1);
    expect(flashEnvelope(0.69)).toBeLessThan(0.05);
    expect(flashEnvelope(0.8)).toBe(0);
  });
});

describe("quality tier", () => {
  it("starts mid on Android, high on iOS, low with reduce motion or old Android", () => {
    expect(initialTier({ os: "android", reduceMotion: false, androidApi: 34 })).toBe("mid");
    expect(initialTier({ os: "android", reduceMotion: false, androidApi: 26 })).toBe("low");
    expect(initialTier({ os: "ios", reduceMotion: false })).toBe("high");
    expect(initialTier({ os: "ios", reduceMotion: true })).toBe("low");
  });

  it("steps down after a sustained slow window, not on one hitch", () => {
    const watchdog = new TierWatchdog("high", 3, 2);
    for (let i = 0; i < 120; i += 1) expect(watchdog.sample(1 / 60)).toBeNull();
    expect(watchdog.sample(0.4)).toBeNull();
    let changed: string | null = null;
    for (let i = 0; i < 400 && !changed; i += 1) changed = watchdog.sample(1 / 30);
    expect(changed).toBe("mid");
    for (let i = 0; i < 400; i += 1) watchdog.sample(1 / 30);
    expect(watchdog.tier).toBe("low");
  });
});

describe("seeds", () => {
  it("are deterministic and in range", () => {
    const a = particleSeeds(50, 3);
    expect(Array.from(a)).toEqual(Array.from(particleSeeds(50, 3)));
    for (let i = 0; i < 50; i += 1) {
      expect(Math.abs(a[i * 4]!)).toBeLessThanOrEqual(1);
      expect(a[i * 4 + 2]!).toBeGreaterThanOrEqual(0);
      expect(a[i * 4 + 2]!).toBeLessThan(1);
    }
  });

  it("puts stars above the horizon on the dome", () => {
    const stars = starPositions(100, 30);
    for (let i = 0; i < 100; i += 1) {
      const [x, y, z] = [stars[i * 4]!, stars[i * 4 + 1]!, stars[i * 4 + 2]!];
      expect(y).toBeGreaterThan(0);
      expect(Math.hypot(x, y, z)).toBeCloseTo(30, 3);
    }
  });
});

function hasGlslang() {
  try { execFileSync("glslangValidator", ["--version"], { stdio: "pipe" }); return true; } catch { return false; }
}

describe.skipIf(!hasGlslang())("weather shaders", () => {
  it("compile as GLSL ES 3.00 the way three.js wraps them", async () => {
    const { WEATHER_SHADERS } = await import("./studio-weather");
    const dir = mkdtempSync(join(tmpdir(), "weather-glsl-"));
    const vertexHead = "#version 300 es\nprecision highp float; precision highp int;\n#define attribute in\n#define varying out\nuniform mat4 modelMatrix; uniform mat4 modelViewMatrix; uniform mat4 projectionMatrix; uniform mat4 viewMatrix;\nin vec3 position; in vec2 uv;\n";
    const fragmentHead = "#version 300 es\nprecision highp float; precision highp int;\n#define varying in\nout highp vec4 pc_fragColor;\n#define gl_FragColor pc_fragColor\n";
    for (const [name, [vertex, fragment]] of Object.entries(WEATHER_SHADERS)) {
      for (const [stage, source] of [["vert", vertexHead + vertex], ["frag", fragmentHead + fragment]] as const) {
        const file = join(dir, `${name}.${stage}`);
        writeFileSync(file, source);
        expect(() => execFileSync("glslangValidator", [file], { stdio: "pipe" }), `${name}.${stage}`).not.toThrow();
      }
    }
  });
});
