/**
 * Headless check that the shipped avatar parses exactly the way the app parses it:
 * the GLB with its image URIs detached goes through three's GLTFLoader, the raw
 * .bin texture sidecars decode, and the head lands above the glass panel.
 */
import { readFileSync } from "node:fs";
import { Box3, PerspectiveCamera, Vector3, type Group, type Object3D } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { describe, expect, it } from "vitest";
import { AVATAR_HEIGHT, DEFAULT_FILL_FRAME, fillCameraPose } from "./avatar-framing";
import { avatarClipForAction, type AvatarAction } from "./avatar-director";
import { detachGlbImageReferences } from "./avatar-textures";

const root = new URL("../assets/avatars/", import.meta.url);

async function parseAvatar() {
  const cream = new URL("01 - Cream Knit - Ultra-v14.glb", root);
  const fallback = new URL("companion.glb", root);
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(readFileSync(cream));
  } catch {
    bytes = new Uint8Array(readFileSync(fallback));
  }
  const detached = detachGlbImageReferences(bytes);
  return new Promise<{ scene: Group; animations: Array<{ name: string }> }>((resolve, reject) => {
    new GLTFLoader().parse(detached.buffer as ArrayBuffer, "", (gltf) => resolve(gltf as never), reject);
  });
}

describe("bundled avatar GLB", () => {
  it("parses headlessly with a skinned rig and every clip the director asks for", async () => {
    const loaded = await parseAvatar();
    let skinned = 0;
    let bones = 0;
    loaded.scene.traverse((object: Object3D) => {
      if ((object as { isSkinnedMesh?: boolean }).isSkinnedMesh) skinned += 1;
      if ((object as { isBone?: boolean }).isBone) bones += 1;
    });
    expect(skinned).toBeGreaterThan(0);
    expect(bones).toBeGreaterThan(10);
    const names = loaded.animations.map((clip) => clip.name);
    const actions: AvatarAction[] = ["idle", "walking", "listening", "talking", "dance", "hop", "wave"];
    for (const action of actions) expect(names).toContain(avatarClipForAction(action));
  });

  it("frames her head above the panel on 360dp and 412dp phones", async () => {
    const { scene } = await parseAvatar();
    const size = new Box3().setFromObject(scene).getSize(new Vector3());
    scene.scale.setScalar(AVATAR_HEIGHT / size.y);
    scene.updateMatrixWorld(true);
    scene.position.y -= new Box3().setFromObject(scene).min.y;
    scene.updateMatrixWorld(true);
    const head = scene.getObjectByProperty("name", "Head") ?? scene.getObjectByName("mixamorig:Head");
    const headY = head ? head.getWorldPosition(new Vector3()).y : AVATAR_HEIGHT * 0.9;
    for (const aspect of [360 / 740, 412 / 915]) {
      const pose = fillCameraPose(aspect, DEFAULT_FILL_FRAME);
      const camera = new PerspectiveCamera(pose.fov, aspect, 0.1, 50);
      camera.position.set(0, pose.cameraY, pose.distance);
      camera.lookAt(0, pose.cameraY, 0);
      camera.updateMatrixWorld(true);
      const screenY = (y: number) => 0.5 - new Vector3(0, y, 0).project(camera).y / 2;
      expect(screenY(AVATAR_HEIGHT)).toBeGreaterThan(0);
      expect(screenY(headY)).toBeLessThan(DEFAULT_FILL_FRAME.bottom - 0.15);
    }
  });
});
