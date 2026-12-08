import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { AnimationMixer, PerspectiveCamera, Vector3, type AnimationClip, type Group } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { prepareAvatarGlb } from "./avatar-textures";
import { useBindPoseBounds } from "./avatar-skin";
import { AvatarRuntime } from "./avatar-runtime";
import { AVATAR_HEIGHT, DEFAULT_FILL_FRAME, fillCameraPose } from "./avatar-framing";
import { normaliseAvatar, skinnedBox } from "./avatar-measure";

/** Load exactly the way avatar-stage does on the phone: prepareAvatarGlb, GLTFLoader, applySkin bounds. */
async function loadLikeDevice() {
  const bytes = new Uint8Array(readFileSync(new URL("../assets/avatars/cream-knit.glb", import.meta.url)));
  const prepared = prepareAvatarGlb(bytes.slice());
  const loaded = await new Promise<{ scene: Group; animations: AnimationClip[] }>((resolve, reject) => {
    new GLTFLoader().parse(prepared.glb.buffer as ArrayBuffer, "", (value) => resolve(value as never), reject);
  });
  useBindPoseBounds(loaded.scene);
  return loaded;
}

describe("avatar measurement on the device load path", () => {
  it("normalises to her real height despite the 0.01 armature (was 92x too big)", async () => {
    const { scene, animations } = await loadLikeDevice();
    const measured = normaliseAvatar(scene);
    expect(measured.rawHeight).toBeGreaterThan(1.5);
    expect(measured.rawHeight).toBeLessThan(2.2);
    expect(measured.height).toBeCloseTo(AVATAR_HEIGHT, 2);
    const box = skinnedBox(scene);
    expect(box.min.y).toBeCloseTo(0, 2);
    expect(box.max.y).toBeCloseTo(AVATAR_HEIGHT, 1);

    // And she stays in frame while the real runtime animates her for 4 seconds.
    const runtime = new AvatarRuntime(scene, animations, new AnimationMixer(scene));
    const aspect = 412 / 915;
    const pose = fillCameraPose(aspect, DEFAULT_FILL_FRAME);
    const camera = new PerspectiveCamera(pose.fov, aspect, 0.05, 50);
    camera.position.set(0, pose.cameraY, pose.distance);
    camera.lookAt(0, pose.cameraY, 0);
    camera.updateMatrixWorld(true);
    for (let frame = 0; frame < 120; frame += 1) {
      runtime.step({ delta: 1 / 30, nowMs: frame * 33, directives: [], legacyAction: "idle", speechText: "", speechStartedAt: null, speech: null } as never);
      scene.updateMatrixWorld(true);
      runtime.pose(camera.position, 1 / 30, frame * 33);
    }
    const live = skinnedBox(scene);
    expect(live.max.y - live.min.y).toBeLessThan(2.2);
    const head = new Vector3(0, live.max.y, 0).project(camera);
    const feet = new Vector3(0, live.min.y, 0).project(camera);
    expect((1 - head.y) / 2).toBeGreaterThan(0);
    expect((1 - feet.y) / 2).toBeLessThan(1);
  }, 120000);
});

describe("skinnedBox sampling", () => {
  it("matches three's full precise box within a centimetre", async () => {
    const { Box3 } = await import("three");
    const { scene } = await loadLikeDevice();
    const sampled = skinnedBox(scene);
    const full = new Box3().setFromObject(scene, true);
    expect(Math.abs(sampled.max.y - full.max.y)).toBeLessThan(0.01);
    expect(Math.abs(sampled.min.y - full.min.y)).toBeLessThan(0.01);
    expect(Math.abs(sampled.max.x - full.max.x)).toBeLessThan(0.01);
  }, 120000);
});
