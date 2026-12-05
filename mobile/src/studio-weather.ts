/**
 * Live 3D weather for the Avatar Studio stage: gradient sky, exponential fog,
 * drifting clouds, instanced rain (with ground splashes), snow, fireflies,
 * stars and dust, a wet reflective floor, and lightning.
 *
 * Every particle moves in its vertex shader from a per-instance seed and a time
 * uniform, so the CPU cost per frame is a handful of uniform writes no matter
 * how many drops there are. Instance buffers are allocated once at the high
 * cap; quality tiers only change `instanceCount`, so stepping down on a slow
 * mid-range Android never reallocates.
 */

import * as THREE from "three";
import type { QualityTier, StudioScene } from "../../frontend/lib/sophia/studio-scene";
import { particleBudget, splashBudget } from "../../frontend/lib/sophia/studio-scene";
import {
  flashEnvelope,
  fogDensityFor,
  hexToRgb,
  lightRigFor,
  nextLightningDelay,
  particleSeeds,
  seededRandom,
  starPositions,
  TierWatchdog,
  weatherPlan,
  type Rgb,
} from "./studio-weather-math";

export type StageLights = {
  hemi: THREE.HemisphereLight;
  key: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  rim: THREE.DirectionalLight;
};

const color = (rgb: Rgb) => new THREE.Color(rgb.r, rgb.g, rgb.b);
const hexColor = (hex: string) => color(hexToRgb(hex));

// ---------------------------------------------------------------- shaders --

const HASH = /* glsl */ `
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
`;

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uBelow; uniform vec3 uAccent;
uniform float uGlow; uniform float uFlash;
varying vec3 vDir;
void main() {
  float h = vDir.y;
  vec3 col = mix(uHorizon, uTop, smoothstep(-0.02, 0.62, h));
  col = mix(col, uBelow, smoothstep(0.0, -0.25, h));
  col += uAccent * exp(-abs(h) * 11.0) * uGlow;
  col += vec3(0.62, 0.68, 0.86) * uFlash * (0.35 + 0.65 * clamp(h + 0.2, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
}
`;

const CLOUD_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

const CLOUD_FRAGMENT = /* glsl */ `
uniform vec3 uLit; uniform vec3 uShade; uniform float uCover; uniform float uTime; uniform float uSeed;
uniform float uFlash; uniform int uOctaves;
varying vec2 vUv;
${HASH}
float fbm(vec2 p) {
  float total = 0.0; float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    if (i >= uOctaves) break;
    total += vnoise(p) * amp; p = p * 2.03 + 17.1; amp *= 0.5;
  }
  return total;
}
void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float shape = 1.0 - smoothstep(0.25, 1.0, length(c * vec2(0.8, 1.6)));
  float n = fbm(vUv * vec2(3.0, 1.6) + vec2(uTime * 0.012 + uSeed, uSeed * 1.7));
  float density = smoothstep(0.62 - uCover * 0.32, 0.92, n + shape * 0.55) * shape;
  vec3 col = mix(uShade, uLit, smoothstep(0.2, 0.9, n + c.y * 0.3));
  col += vec3(0.75, 0.8, 1.0) * uFlash * 0.9;
  gl_FragColor = vec4(col, density * (0.35 + uCover * 0.6));
}
`;

/** Shared header for instanced particles: per-instance seed and the volume they live in. */
const PARTICLE_HEAD = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime; uniform vec3 uCenter; uniform vec3 uBox; uniform float uSpeed; uniform float uWind; uniform float uSize;
varying vec2 vUv; varying float vAlpha;
float wrap(float v, float hw) { return mod(v + hw, hw * 2.0) - hw; }
float nearFar(float depth, float far) { return smoothstep(0.25, 1.1, depth) * (1.0 - smoothstep(far * 0.7, far, depth)); }
`;

const RAIN_VERTEX = /* glsl */ `
${PARTICLE_HEAD}
uniform float uLength;
void main() {
  float h = uBox.y;
  float speed = uSpeed * (0.85 + aSeed.w * 0.3);
  float fall = mod(aSeed.z * h + uTime * speed, h);
  float y = h - fall;
  vec3 head = vec3(uCenter.x + wrap(aSeed.x * uBox.x + uWind * fall * 0.35, uBox.x), y, uCenter.z + aSeed.y * uBox.z);
  vec3 dir = normalize(vec3(uWind * 0.35, -1.0, 0.0));
  vec3 tail = head - dir * uLength * (0.7 + aSeed.w * 0.6);
  vec4 a = modelViewMatrix * vec4(head, 1.0);
  vec4 b = modelViewMatrix * vec4(tail, 1.0);
  vec2 d = a.xy - b.xy; float len = length(d); d = len > 0.00001 ? d / len : vec2(0.0, 1.0);
  vec4 p = mix(b, a, position.y + 0.5);
  p.xy += vec2(-d.y, d.x) * position.x * uSize;
  gl_Position = projectionMatrix * p;
  vUv = position.xy + 0.5;
  vAlpha = nearFar(-p.z, uBox.z * 2.2) * smoothstep(0.0, 0.4, y);
}
`;

const RAIN_FRAGMENT = /* glsl */ `
uniform vec3 uColor; uniform float uOpacity; uniform float uFlash;
varying vec2 vUv; varying float vAlpha;
void main() {
  float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float a = vAlpha * uOpacity * across * (0.25 + 0.75 * vUv.y);
  gl_FragColor = vec4(uColor + uFlash * 0.6, a * (1.0 + uFlash));
}
`;

/** Snow, dust and fireflies: camera-facing soft discs. uMode: 0 snow, 1 dust, 2 fireflies. */
const BILLBOARD_VERTEX = /* glsl */ `
${PARTICLE_HEAD}
uniform int uMode;
varying float vGlow;
void main() {
  vec3 c;
  float size = uSize * (0.6 + aSeed.w * 0.8);
  vGlow = 1.0;
  if (uMode == 2) {
    float t = uTime * (0.25 + aSeed.w * 0.35);
    c = uCenter + vec3(aSeed.x * 2.6 + sin(t + aSeed.z * 20.0) * 0.45,
                       0.25 + aSeed.z * 2.1 + sin(t * 1.7 + aSeed.x * 9.0) * 0.25,
                       aSeed.y * 2.2 - 0.6 + cos(t * 1.3 + aSeed.y * 7.0) * 0.4);
    float pulse = 0.5 + 0.5 * sin(uTime * (1.1 + aSeed.w * 2.2) + aSeed.w * 31.0);
    vGlow = pow(pulse, 3.0);
  } else {
    float h = uBox.y;
    float speed = uSpeed * (0.7 + aSeed.w * 0.6);
    float fall = mod(aSeed.z * h + uTime * speed, h);
    float y = uMode == 1 ? mod(aSeed.z * h + uTime * speed * 0.15, h) : h - fall;
    float sway = sin(uTime * (0.6 + aSeed.w) + aSeed.z * 40.0) * (uMode == 1 ? 0.35 : 0.22);
    c = vec3(uCenter.x + wrap(aSeed.x * uBox.x + uWind * fall * 0.8 + sway, uBox.x), y, uCenter.z + aSeed.y * uBox.z);
  }
  vec4 mv = modelViewMatrix * vec4(c, 1.0);
  mv.xy += position.xy * size;
  gl_Position = projectionMatrix * mv;
  vUv = position.xy + 0.5;
  vAlpha = uMode == 2 ? smoothstep(0.2, 0.8, -mv.z) : nearFar(-mv.z, uBox.z * 2.2) * smoothstep(0.0, 0.3, c.y);
}
`;

const BILLBOARD_FRAGMENT = /* glsl */ `
uniform vec3 uColor; uniform float uOpacity; uniform int uMode;
varying vec2 vUv; varying float vAlpha; varying float vGlow;
void main() {
  float d = length(vUv * 2.0 - 1.0);
  float core = 1.0 - smoothstep(0.0, 1.0, d);
  float a = uMode == 2 ? (pow(core, 2.2) * 0.9 + pow(core, 8.0)) * vGlow : pow(core, 1.6);
  gl_FragColor = vec4(uColor * (uMode == 2 ? 1.6 : 1.0), a * vAlpha * uOpacity);
}
`;

const STAR_VERTEX = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime; uniform float uSize; uniform vec3 uOrigin;
varying vec2 vUv; varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(uOrigin + aSeed.xyz, 1.0);
  mv.xy += position.xy * uSize * (0.5 + aSeed.w);
  gl_Position = projectionMatrix * mv;
  vUv = position.xy + 0.5;
  vAlpha = 0.55 + 0.45 * sin(uTime * (0.8 + aSeed.w * 2.5) + aSeed.w * 60.0);
}
`;

const STAR_FRAGMENT = /* glsl */ `
uniform vec3 uColor; uniform float uOpacity;
varying vec2 vUv; varying float vAlpha;
void main() {
  float d = length(vUv * 2.0 - 1.0);
  float a = pow(1.0 - smoothstep(0.0, 1.0, d), 3.0);
  gl_FragColor = vec4(uColor, a * vAlpha * uOpacity);
}
`;

const SPLASH_VERTEX = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime; uniform vec3 uCenter; uniform float uRate;
varying vec2 vUv; varying float vT;
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
void main() {
  float cycle = uTime * uRate * (0.8 + aSeed.w * 0.4) + aSeed.z;
  float idx = floor(cycle);
  vT = fract(cycle);
  float k = idx * 7.31 + aSeed.w * 113.0;
  vec3 c = vec3(uCenter.x + (hash11(k) * 2.0 - 1.0) * 3.2, 0.012, uCenter.z + (hash11(k + 1.7) * 2.0 - 1.0) * 2.4 + 0.6);
  float radius = 0.03 + vT * 0.16;
  vec3 p = c + vec3(position.x, 0.0, -position.y) * radius * 2.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  vUv = position.xy + 0.5;
}
`;

const SPLASH_FRAGMENT = /* glsl */ `
uniform vec3 uColor; uniform float uOpacity;
varying vec2 vUv; varying float vT;
void main() {
  float d = length(vUv * 2.0 - 1.0);
  float ring = 1.0 - smoothstep(0.0, 0.14, abs(d - 0.78));
  float drop = (1.0 - smoothstep(0.0, 0.25, d)) * (1.0 - smoothstep(0.0, 0.25, vT));
  gl_FragColor = vec4(uColor, (ring * (1.0 - vT) + drop) * uOpacity);
}
`;

const WET_VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const WET_FRAGMENT = /* glsl */ `
uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uAccent; uniform vec3 uLight;
uniform vec3 uCam; uniform vec3 uCenter; uniform float uWetness; uniform float uTime; uniform float uFlash; uniform float uRain;
varying vec3 vWorld;
${HASH}
void main() {
  vec3 v = normalize(uCam - vWorld);
  float fresnel = pow(1.0 - clamp(v.y, 0.0, 1.0), 3.0);
  vec3 reflected = mix(uHorizon, uTop, clamp(v.y * 1.4, 0.0, 1.0));
  float puddles = smoothstep(0.42 - uWetness * 0.4, 0.62, vnoise(vWorld.xz * 0.55) * 0.7 + vnoise(vWorld.xz * 1.9) * 0.3);
  float wet = uWetness * mix(0.35, 1.0, puddles);
  vec2 rel = vWorld.xz - uCenter.xz;
  // Light streaks: her rim light and the accent smear towards the camera on wet ground.
  float toward = smoothstep(-0.2, 0.6, rel.y) * (1.0 - smoothstep(1.5, 6.0, rel.y));
  float streak = exp(-pow(rel.x * 4.0, 2.0)) * toward;
  float side = exp(-pow((rel.x - 1.4) * 2.5, 2.0)) * toward * 0.5 + exp(-pow((rel.x + 1.6) * 2.5, 2.0)) * toward * 0.35;
  float ripple = uRain * 0.08 * sin(length(fract(vWorld.xz * 1.3) - 0.5) * 40.0 - uTime * 9.0);
  vec3 col = reflected * (0.55 + 0.45 * fresnel) + uLight * streak * 0.35 + uAccent * side * 0.4 + ripple;
  col += vec3(0.7, 0.75, 0.9) * uFlash * 0.6;
  float contact = exp(-dot(rel * vec2(2.2, 3.0), rel * vec2(2.2, 3.0)));
  float fade = 1.0 - smoothstep(6.0, 13.0, length(vWorld.xz - uCam.xz));
  float alpha = wet * (0.22 + 0.55 * fresnel) * fade;
  // A soft contact shadow keeps her grounded even on dry floors.
  gl_FragColor = vec4(mix(col, vec3(0.0), contact * 0.55), clamp(alpha + contact * 0.32, 0.0, 0.92));
}
`;

// ----------------------------------------------------------------- builder --

function quadGeometry(count: number, seeds: Float32Array) {
  const plane = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = plane.index;
  geometry.setAttribute("position", plane.getAttribute("position"));
  geometry.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = count;
  return geometry;
}

type Built = {
  scene: StudioScene;
  objects: THREE.Object3D[];
  sky?: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  stars?: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  clouds: Array<THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>>;
  particles?: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  splashes?: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  ground?: THREE.Mesh<THREE.CircleGeometry, THREE.MeshStandardMaterial>;
  wet?: THREE.Mesh<THREE.CircleGeometry, THREE.ShaderMaterial>;
  bolt?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  flashLight?: THREE.DirectionalLight;
};

type LightSnapshot = { color: THREE.Color; intensity: number };

export class StudioWeather {
  private built: Built | null = null;
  private readonly watchdog: TierWatchdog;
  private readonly defaults: { hemiSky: THREE.Color; hemiGround: THREE.Color; hemi: number; key: LightSnapshot; fill: LightSnapshot; rim: LightSnapshot; exposure: number };
  private time = 0;
  private nextFlashIn = Number.POSITIVE_INFINITY;
  private flashAge = Number.POSITIVE_INFINITY;
  private readonly random = seededRandom(Date.now() & 0xffff);
  /** Called when the tier steps down so the UI can mention it (optional). */
  onTierChange?: (tier: QualityTier) => void;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly lights: StageLights,
    private readonly renderer: { toneMappingExposure: number },
    tier: QualityTier,
    private readonly reduceMotion = false,
  ) {
    this.watchdog = new TierWatchdog(tier);
    this.defaults = {
      hemiSky: lights.hemi.color.clone(),
      hemiGround: lights.hemi.groundColor.clone(),
      hemi: lights.hemi.intensity,
      key: { color: lights.key.color.clone(), intensity: lights.key.intensity },
      fill: { color: lights.fill.color.clone(), intensity: lights.fill.intensity },
      rim: { color: lights.rim.color.clone(), intensity: lights.rim.intensity },
      exposure: renderer.toneMappingExposure,
    };
  }

  get tier() {
    return this.watchdog.tier;
  }

  get current() {
    return this.built?.scene ?? null;
  }

  /** Swap to a new scene (or back to the bare studio with null). */
  setScene(next: StudioScene | null) {
    if (next && this.built && JSON.stringify(next) === JSON.stringify(this.built.scene)) return;
    this.teardown();
    if (!next) {
      this.restoreLights();
      return;
    }
    this.built = this.build(next);
    this.applyLights(next);
    this.nextFlashIn = nextLightningDelay(next.lightning, this.random);
  }

  /** Per-frame: a few uniform writes. `focus` is where she stands. */
  update(dt: number, camera: THREE.Camera, focus: THREE.Vector3) {
    const built = this.built;
    if (!built) return;
    const stepped = this.watchdog.sample(dt);
    if (stepped) this.applyTier(stepped);
    this.time += dt;
    const t = this.time;
    const center = new THREE.Vector3(focus.x, 0, focus.z + 0.4);

    let flash = 0;
    if (built.scene.lightning > 0) {
      this.nextFlashIn -= dt;
      if (this.nextFlashIn <= 0) {
        this.flashAge = 0;
        this.nextFlashIn = nextLightningDelay(built.scene.lightning, this.random);
        this.shapeBolt(built, focus);
      }
      if (this.flashAge < 1) {
        this.flashAge += dt;
        // Reduced motion: one soft glow, no strobe.
        flash = this.reduceMotion ? Math.max(0, 0.3 * Math.sin(Math.min(1, this.flashAge / 0.7) * Math.PI)) : flashEnvelope(this.flashAge);
      }
    }

    if (built.sky) {
      built.sky.position.copy(camera.position);
      built.sky.material.uniforms.uFlash!.value = flash;
    }
    if (built.stars) {
      built.stars.material.uniforms.uTime!.value = t;
      built.stars.material.uniforms.uOrigin!.value.copy(camera.position).setY(0);
    }
    for (const cloud of built.clouds) {
      cloud.material.uniforms.uTime!.value = t;
      cloud.material.uniforms.uFlash!.value = flash;
      const drift = cloud.userData.speed as number;
      cloud.position.x += drift * dt;
      if (cloud.position.x > 26) cloud.position.x = -26;
      if (cloud.position.x < -26) cloud.position.x = 26;
    }
    if (built.particles) {
      const uniforms = built.particles.material.uniforms;
      uniforms.uTime!.value = t;
      uniforms.uCenter!.value.copy(center);
      if (uniforms.uFlash) uniforms.uFlash.value = flash;
    }
    if (built.splashes) {
      built.splashes.material.uniforms.uTime!.value = t;
      built.splashes.material.uniforms.uCenter!.value.copy(center);
    }
    if (built.wet) {
      const uniforms = built.wet.material.uniforms;
      uniforms.uCam!.value.copy(camera.position);
      uniforms.uCenter!.value.set(focus.x, 0, focus.z);
      uniforms.uTime!.value = t;
      uniforms.uFlash!.value = flash;
    }
    if (built.bolt) {
      built.bolt.visible = flash > 0.05 && !this.reduceMotion;
      built.bolt.material.opacity = Math.min(1, flash * 1.3);
    }
    if (built.flashLight) built.flashLight.intensity = flash * 3.2;
    this.lights.hemi.intensity = (this.lights.hemi.userData.base as number ?? this.lights.hemi.intensity) + flash * 0.9;
  }

  dispose() {
    this.teardown();
    this.restoreLights();
  }

  // ------------------------------------------------------------- internals --

  private build(scene: StudioScene): Built {
    const plan = weatherPlan(scene, this.tier);
    const built: Built = { scene, objects: [], clouds: [] };
    const add = <T extends THREE.Object3D>(object: T, order: number) => {
      object.renderOrder = order;
      object.frustumCulled = false;
      this.scene.add(object);
      built.objects.push(object);
      return object;
    };

    if (plan.sky) {
      const below = hexColor(scene.fogDensity > 0.15 ? scene.fogColor : scene.groundColor);
      const glow = scene.mood === "neon" ? 0.55 : scene.mood === "golden" ? 0.4 : scene.mood === "dusk" ? 0.2 : 0.08;
      built.sky = add(new THREE.Mesh(
        new THREE.SphereGeometry(40, 32, 16),
        new THREE.ShaderMaterial({
          vertexShader: SKY_VERTEX,
          fragmentShader: SKY_FRAGMENT,
          side: THREE.BackSide,
          depthWrite: false,
          fog: false,
          uniforms: {
            uTop: { value: hexColor(scene.skyTop) },
            uHorizon: { value: hexColor(scene.skyHorizon) },
            uBelow: { value: below },
            uAccent: { value: hexColor(scene.accent) },
            uGlow: { value: glow },
            uFlash: { value: 0 },
          },
        }),
      ), -20);

      const density = fogDensityFor(scene);
      this.scene.fog = density > 0 ? new THREE.FogExp2(hexColor(scene.fogColor).getHex(), density) : null;

      built.ground = add(new THREE.Mesh(
        new THREE.CircleGeometry(18, 48),
        new THREE.MeshStandardMaterial({
          color: hexColor(scene.groundColor),
          roughness: 0.95 - scene.wetness * 0.6,
          metalness: scene.wetness * 0.15,
        }),
      ), -15);
      built.ground.rotation.x = -Math.PI / 2;
    }

    if (plan.sky || plan.wetLayer) {
      built.wet = add(new THREE.Mesh(
        new THREE.CircleGeometry(14, 48),
        new THREE.ShaderMaterial({
          vertexShader: WET_VERTEX,
          fragmentShader: WET_FRAGMENT,
          transparent: true,
          depthWrite: false,
          fog: false,
          uniforms: {
            uTop: { value: hexColor(scene.skyTop) },
            uHorizon: { value: hexColor(scene.skyHorizon) },
            uAccent: { value: hexColor(scene.accent) },
            uLight: { value: hexColor(scene.lightColor) },
            uCam: { value: new THREE.Vector3() },
            uCenter: { value: new THREE.Vector3() },
            uWetness: { value: plan.sky ? scene.wetness : scene.wetness * 0.6 },
            uTime: { value: 0 },
            uFlash: { value: 0 },
            uRain: { value: scene.weather === "rain" ? scene.intensity : 0 },
          },
        }),
      ), -14);
      built.wet.rotation.x = -Math.PI / 2;
      built.wet.position.y = 0.004;
    }

    if (plan.sky && (scene.weather === "stars" || scene.mood === "night" || scene.mood === "neon")) {
      const count = scene.weather === "stars" ? Math.max(200, plan.particles) : 260;
      const seeds = starPositions(count, 30);
      built.stars = add(new THREE.Mesh(quadGeometry(count, seeds), new THREE.ShaderMaterial({
        vertexShader: STAR_VERTEX,
        fragmentShader: STAR_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
        uniforms: {
          uTime: { value: 0 },
          uSize: { value: 0.11 },
          uOrigin: { value: new THREE.Vector3() },
          uColor: { value: hexColor(scene.weather === "stars" ? "#E8EEFF" : scene.accent).lerp(new THREE.Color(1, 1, 1), 0.6) },
          uOpacity: { value: scene.weather === "stars" ? 0.95 : 0.35 * (1 - scene.clouds) },
        },
      })), -19);
    }

    for (let i = 0; i < plan.clouds; i += 1) {
      const random = seededRandom(31 + i * 17);
      const width = 9 + random() * 8;
      const cloud = add(new THREE.Mesh(
        new THREE.PlaneGeometry(width, width * 0.42),
        new THREE.ShaderMaterial({
          vertexShader: CLOUD_VERTEX,
          fragmentShader: CLOUD_FRAGMENT,
          transparent: true,
          depthWrite: false,
          fog: false,
          uniforms: {
            uLit: { value: hexColor(scene.skyHorizon).lerp(new THREE.Color(1, 1, 1), scene.mood === "storm" ? 0.15 : 0.45) },
            uShade: { value: hexColor(scene.skyTop).lerp(hexColor(scene.fogColor), 0.4) },
            uCover: { value: scene.clouds },
            uTime: { value: 0 },
            uSeed: { value: random() * 50 },
            uFlash: { value: 0 },
            uOctaves: { value: plan.cloudOctaves },
          },
        }),
      ), -18);
      cloud.position.set(-22 + random() * 44, 5.5 + random() * 5, -14 - random() * 10);
      cloud.userData.speed = (0.15 + random() * 0.25) * (scene.wind === 0 ? 0.3 : scene.wind * 2);
    }

    if (plan.capacity > 0 && plan.particles > 0) {
      built.particles = add(this.particleMesh(scene, plan.capacity, plan.particles), 10);
    }

    if (scene.weather === "rain") {
      const capacity = 64;
      built.splashes = add(new THREE.Mesh(quadGeometry(plan.splashes, particleSeeds(capacity, 23)), new THREE.ShaderMaterial({
        vertexShader: SPLASH_VERTEX,
        fragmentShader: SPLASH_FRAGMENT,
        transparent: true,
        depthWrite: false,
        fog: false,
        uniforms: {
          uTime: { value: 0 },
          uCenter: { value: new THREE.Vector3() },
          uRate: { value: 1.6 + scene.intensity * 1.4 },
          uColor: { value: hexColor(scene.lightColor).lerp(new THREE.Color(1, 1, 1), 0.5) },
          uOpacity: { value: 0.35 + scene.wetness * 0.25 },
        },
      })), 9);
      built.splashes.visible = plan.splashes > 0;
    }

    if (plan.lightning) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(16 * 2 * 3), 3));
      const index: number[] = [];
      for (let i = 0; i < 15; i += 1) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
      geometry.setIndex(index);
      built.bolt = add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.85, 0.9, 1),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
        side: THREE.DoubleSide,
      })), -17);
      built.bolt.visible = false;
      built.flashLight = add(new THREE.DirectionalLight(0xdfe6ff, 0), 0);
      built.flashLight.position.set(-2, 8, 4);
    }
    return built;
  }

  private particleMesh(scene: StudioScene, capacity: number, count: number) {
    const seeds = particleSeeds(capacity, scene.weather.length * 13 + 5);
    const box = new THREE.Vector3(5.5, scene.weather === "rain" ? 7 : 5.5, 4.5);
    const accent = hexColor(scene.accent);
    const light = hexColor(scene.lightColor);
    if (scene.weather === "rain") {
      const tint = scene.mood === "neon" ? light.clone().lerp(accent, 0.5) : light.clone().lerp(new THREE.Color(0.85, 0.9, 1), 0.6);
      return new THREE.Mesh(quadGeometry(count, seeds), new THREE.ShaderMaterial({
        vertexShader: RAIN_VERTEX,
        fragmentShader: RAIN_FRAGMENT,
        transparent: true,
        depthWrite: false,
        fog: false,
        uniforms: {
          uTime: { value: 0 },
          uCenter: { value: new THREE.Vector3() },
          uBox: { value: box },
          uSpeed: { value: 8.5 + scene.intensity * 3 },
          uWind: { value: scene.wind },
          uSize: { value: 0.011 },
          uLength: { value: 0.32 + scene.intensity * 0.18 },
          uColor: { value: tint },
          uOpacity: { value: 0.32 + scene.intensity * 0.28 },
          uFlash: { value: 0 },
        },
      }));
    }
    const mode = scene.weather === "snow" ? 0 : scene.weather === "dust" ? 1 : 2;
    const tint = mode === 0 ? new THREE.Color(1, 1, 1) : mode === 1 ? light.clone().lerp(new THREE.Color(1, 0.95, 0.85), 0.5) : accent;
    return new THREE.Mesh(quadGeometry(count, seeds), new THREE.ShaderMaterial({
      vertexShader: BILLBOARD_VERTEX,
      fragmentShader: BILLBOARD_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: mode === 2 ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uCenter: { value: new THREE.Vector3() },
        uBox: { value: box },
        uSpeed: { value: mode === 0 ? 0.55 + scene.intensity * 0.5 : 0.3 },
        uWind: { value: scene.wind },
        uSize: { value: mode === 0 ? 0.045 : mode === 1 ? 0.018 : 0.07 },
        uMode: { value: mode },
        uColor: { value: tint },
        uOpacity: { value: mode === 0 ? 0.9 : mode === 1 ? 0.45 : 1 },
      },
    }));
  }

  /** A fresh jagged bolt somewhere behind her, each flash. */
  private shapeBolt(built: Built, focus: THREE.Vector3) {
    if (!built.bolt) return;
    const position = built.bolt.geometry.getAttribute("position") as THREE.BufferAttribute;
    let x = focus.x + (this.random() * 2 - 1) * 9;
    const z = -16 - this.random() * 6;
    const top = 11;
    for (let i = 0; i < 16; i += 1) {
      const y = top - (i / 15) * (top + 0.5);
      const width = 0.14 * (1 - i / 22);
      position.setXYZ(i * 2, x - width, y, z);
      position.setXYZ(i * 2 + 1, x + width, y, z);
      x += (this.random() * 2 - 1) * 0.9;
    }
    position.needsUpdate = true;
  }

  private applyTier(tier: QualityTier) {
    const built = this.built;
    if (!built) return;
    if (built.particles) built.particles.geometry.instanceCount = particleBudget(built.scene, tier);
    if (built.splashes) {
      const count = splashBudget(built.scene, tier);
      built.splashes.geometry.instanceCount = count;
      built.splashes.visible = count > 0;
    }
    const plan = weatherPlan(built.scene, tier);
    built.clouds.forEach((cloud, index) => {
      cloud.visible = index < plan.clouds;
      cloud.material.uniforms.uOctaves!.value = plan.cloudOctaves;
    });
    this.onTierChange?.(tier);
  }

  private applyLights(scene: StudioScene) {
    const rig = lightRigFor(scene);
    this.lights.key.color.copy(color(rig.key.color));
    this.lights.key.intensity = rig.key.intensity;
    this.lights.fill.color.copy(color(rig.fill.color));
    this.lights.fill.intensity = rig.fill.intensity;
    this.lights.rim.color.copy(color(rig.rim.color));
    this.lights.rim.intensity = rig.rim.intensity;
    this.lights.hemi.color.copy(color(rig.hemi.sky));
    this.lights.hemi.groundColor.copy(color(rig.hemi.ground));
    this.lights.hemi.intensity = rig.hemi.intensity;
    this.lights.hemi.userData.base = rig.hemi.intensity;
    this.renderer.toneMappingExposure = rig.exposure;
  }

  private restoreLights() {
    const d = this.defaults;
    this.lights.hemi.color.copy(d.hemiSky);
    this.lights.hemi.groundColor.copy(d.hemiGround);
    this.lights.hemi.intensity = d.hemi;
    this.lights.hemi.userData.base = d.hemi;
    this.lights.key.color.copy(d.key.color);
    this.lights.key.intensity = d.key.intensity;
    this.lights.fill.color.copy(d.fill.color);
    this.lights.fill.intensity = d.fill.intensity;
    this.lights.rim.color.copy(d.rim.color);
    this.lights.rim.intensity = d.rim.intensity;
    this.renderer.toneMappingExposure = d.exposure;
    this.scene.fog = null;
  }

  private teardown() {
    const built = this.built;
    this.built = null;
    this.flashAge = Number.POSITIVE_INFINITY;
    if (!built) return;
    for (const object of built.objects) {
      this.scene.remove(object);
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(material)) material.forEach((item) => item.dispose());
      else material?.dispose();
    }
    this.scene.fog = null;
  }
}

/** Shader sources, exported so a test can compile-check them offline. */
export const WEATHER_SHADERS = {
  sky: [SKY_VERTEX, SKY_FRAGMENT],
  cloud: [CLOUD_VERTEX, CLOUD_FRAGMENT],
  rain: [RAIN_VERTEX, RAIN_FRAGMENT],
  billboard: [BILLBOARD_VERTEX, BILLBOARD_FRAGMENT],
  star: [STAR_VERTEX, STAR_FRAGMENT],
  splash: [SPLASH_VERTEX, SPLASH_FRAGMENT],
  wet: [WET_VERTEX, WET_FRAGMENT],
} as const;
