/**
 * Opt-in visual snapshots of the presence pose (software-rasterised skinned mesh).
 *   AVATAR_SNAPSHOTS=/tmp/avatar-shots npx vitest run src/avatar-snapshots.test.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { encode as encodePng } from "fast-png";
import { PerspectiveCamera, Vector3 } from "three";
import { describe, it } from "vitest";
import { normalizeDirective, type MotionBeat } from "./avatar-motion";
import { loadAlbedo, renderSkinned, runScenario, type ScenarioStep } from "./avatar-test-harness";

const outDir = process.env.AVATAR_SNAPSHOTS;

const beat = (gesture: string, at: number, duration: number) => (tMs: number): MotionBeat[] =>
  tMs > at && tMs < at + duration ? [{ gesture, phase: (tMs - at) / duration, intensity: 0.85 }] : [];

const SHOTS: Array<{ name: string; atMs: number; seconds: number; step: ScenarioStep }> = [
  { name: "idle", atMs: 2500, seconds: 2.6, step: { directives: [normalizeDirective({ clip: "idle" })] } },
  { name: "talk-open-palms", atMs: 1100, seconds: 1.2, step: { directives: [normalizeDirective({ clip: "talk" })], speech: (t) => ({ amplitude: 0.6 + 0.3 * Math.sin(t / 90), emphasis: 0.3 }), beats: beat("open-palms", 300, 1600) } },
  { name: "wave", atMs: 900, seconds: 1, step: { directives: [normalizeDirective({ clip: "idle", gesture: "wave", intensity: 0.85 })] } },
  { name: "wave-done", atMs: 2600, seconds: 2.7, step: { directives: [normalizeDirective({ clip: "idle", gesture: "wave", intensity: 0.85 })] } },
  { name: "celebrate", atMs: 900, seconds: 1, step: { directives: [normalizeDirective({ clip: "idle" })], beats: beat("celebrate", 100, 1600) } },
  { name: "think", atMs: 2000, seconds: 2.1, step: { directives: [normalizeDirective({ clip: "think", emotion: "thinking" })] } },
  { name: "count", atMs: 1200, seconds: 1.3, step: { directives: [normalizeDirective({ clip: "idle" })], beats: beat("count", 200, 1800) } },
  { name: "walk-side", atMs: 280, seconds: 0.3, step: { directives: [normalizeDirective({ clip: "walk", moveTo: { x: -0.55, z: 0 }, intensity: 0.5 })] } },
  { name: "walk-back", atMs: 300, seconds: 0.32, step: { directives: [normalizeDirective({ clip: "walk", moveTo: { x: 0.1, z: -0.5 }, intensity: 0.5 })] } },
  { name: "orbit-camera", atMs: 1500, seconds: 1.6, step: { directives: [normalizeDirective({ clip: "listen" })], camera: () => ({ orbit: 0.24, zoom: 0.85, truckX: 0 }) } },
];

describe.skipIf(!outDir)("avatar snapshots", () => {
  it("renders phone and inspector views", async () => {
    mkdirSync(outDir!, { recursive: true });
    const albedo = loadAlbedo();
    for (const shot of SHOTS) {
      let rendered = false;
      await runScenario(shot.step, shot.seconds, {
        onFrame: (runtime, camera, sample) => {
          if (rendered || sample.tMs < shot.atMs) return;
          rendered = true;
          const model = runtime.rig.root;
          const phone = renderSkinned(model, camera, albedo, 270, 600);
          writeFileSync(`${outDir}/${shot.name}-phone.png`, encodePng(phone));
          const inspector = new PerspectiveCamera(32, 0.8, 0.1, 50);
          const at = model.position.clone().add(new Vector3(0, 0.95, 0));
          inspector.position.copy(at).add(new Vector3(2.0, 0.35, 3.0));
          inspector.lookAt(at);
          writeFileSync(`${outDir}/${shot.name}-side.png`, encodePng(renderSkinned(model, inspector, albedo, 320, 400)));
          console.log(`${shot.name}: clip=${sample.clip} gaze=${sample.gazeErrorDeg.toFixed(1)}° heading=${sample.headingDeg.toFixed(0)}°`);
        },
      });
    }
  }, 300_000);
});
