/**
 * Headless avatar harness (tests only): loads the shipped GLB the way the app
 * does, drives the real AvatarRuntime frame by frame, and can rasterise the
 * skinned mesh to RGBA for visual snapshots. Never imported by the app.
 */
import { readFileSync } from "node:fs";
import { Box3, PerspectiveCamera, Quaternion, Euler, Vector3, type AnimationClip, type Bone, type Group, type Object3D, type SkinnedMesh } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { AVATAR_HEIGHT, DEFAULT_FILL_FRAME, fillCameraPose } from "./avatar-framing";
import { BONES, RAISED_HAND_GESTURES, type MotionBeat, type SophiaActionDirective, type SpeechDrive } from "./avatar-motion";
import { JOINT_LIMITS } from "./avatar-pose";
import { AvatarRuntime } from "./avatar-runtime";
import { clipAllowsRaisedHands } from "./avatar-behavior";
import { decodeAvatarImage, detachGlbImageReferences, type DecodedImage } from "./avatar-textures";

const root = new URL("../assets/avatars/", import.meta.url);
const DEG = Math.PI / 180;

export async function loadAvatar() {
  const glb = new Uint8Array(readFileSync(new URL(process.env.SOPHIA_AVATAR_GLB ?? "cream-knit.glb", root)));
  const detached = detachGlbImageReferences(glb);
  const gltf = await new Promise<{ scene: Group; animations: AnimationClip[] }>((resolve, reject) => {
    new GLTFLoader().parse(detached.buffer as ArrayBuffer, "", (value) => resolve(value as never), reject);
  });
  const model = gltf.scene;
  // Same normalisation as configureCamera in avatar-stage.tsx.
  const size = new Box3().setFromObject(model).getSize(new Vector3());
  model.scale.setScalar(AVATAR_HEIGHT / size.y);
  model.updateMatrixWorld(true);
  const box = new Box3().setFromObject(model);
  const center = box.getCenter(new Vector3());
  model.position.x -= center.x;
  model.position.y -= box.min.y;
  model.position.z -= center.z;
  model.updateMatrixWorld(true);
  return { model, animations: gltf.animations };
}

export function phoneCamera(aspect = 412 / 915) {
  const pose = fillCameraPose(aspect, DEFAULT_FILL_FRAME);
  const camera = new PerspectiveCamera(pose.fov, aspect, 0.1, 50);
  camera.position.set(0, pose.cameraY, pose.distance);
  camera.lookAt(0, pose.cameraY, 0);
  camera.updateMatrixWorld(true);
  return { camera, pose };
}

export type ScenarioStep = {
  directives: SophiaActionDirective[];
  legacyAction?: string;
  speech?: (tMs: number) => SpeechDrive | null;
  beats?: (tMs: number) => MotionBeat[];
  /** Camera orbit (rad) and zoom over time, like the camera director. */
  camera?: (tMs: number) => { orbit: number; zoom: number; truckX: number };
  /** Music playing, so the companion dances along. */
  musicPlaying?: boolean | ((tMs: number) => boolean);
};

export type FrameSample = {
  tMs: number;
  clip: string;
  /** Real clip the runtime is playing. */
  playing: string;
  /** Behaviour context of the real clip playing (greet, idle, talk, ...), or null on older rigs. */
  context: string | null;
  /** Real clip fading out, if a crossfade is running. */
  fadingFrom: string | null;
  gazeErrorDeg: number;
  glancing: boolean;
  limitViolations: string[];
  handsAboveHead: boolean;
  raisedAllowed: boolean;
  headY: number;
  leftHandY: number;
  rightHandY: number;
  headingDeg: number;
  positionX: number;
  positionZ: number;
};

/** Independent joint-limit check (not the clamp itself). */
export function limitViolations(runtime: AvatarRuntime) {
  const out: string[] = [];
  for (const [key, limit] of Object.entries(JOINT_LIMITS)) {
    const entry = runtime.rig.bones.get(key);
    if (!entry) continue;
    const deviation = runtime.rig.deviation(entry.bone.name, new Quaternion());
    if ("cone" in limit) {
      const angle = 2 * Math.acos(Math.min(1, Math.abs(deviation.w)));
      if (angle > limit.cone + 0.5 * DEG) out.push(`${key} cone ${(angle / DEG).toFixed(1)}°`);
    } else {
      const euler = new Euler().setFromQuaternion(deviation, "YXZ");
      const check = (name: string, value: number, [min, max]: [number, number]) => {
        if (value < min - 0.5 * DEG || value > max + 0.5 * DEG) out.push(`${key} ${name} ${(value / DEG).toFixed(1)}°`);
      };
      check("pitch", euler.x, limit.pitch);
      check("yaw", euler.y, limit.yaw);
      check("roll", euler.z, limit.roll);
    }
  }
  return out;
}

export async function runScenario(step: ScenarioStep, seconds: number, options: { fps?: number; onFrame?: (runtime: AvatarRuntime, camera: PerspectiveCamera, sample: FrameSample) => void; aspect?: number } = {}) {
  const { model, animations } = await loadAvatar();
  const runtime = new AvatarRuntime(model, animations);
  const { camera, pose } = phoneCamera(options.aspect);
  const fps = options.fps ?? 60;
  const dt = 1 / fps;
  const samples: FrameSample[] = [];
  const head = runtime.rig.get(BONES.head) as Bone;
  const leftHand = runtime.rig.get(BONES.leftHand) as Bone;
  const rightHand = runtime.rig.get(BONES.rightHand) as Bone;
  const start = 1000;
  for (let frame = 0; frame < seconds * fps; frame += 1) {
    const tMs = frame * dt * 1000;
    const nowMs = start + tMs;
    const beats = step.beats?.(tMs) ?? [];
    const motion = runtime.step({
      delta: dt,
      nowMs,
      directives: step.directives,
      legacyAction: step.legacyAction ?? "idle",
      speech: step.speech?.(tMs) ?? null,
      beats,
      musicPlaying: typeof step.musicPlaying === "function" ? step.musicPlaying(tMs) : step.musicPlaying ?? false,
    });
    // Camera follows her like the stage's home framing, plus director moves.
    const shot = step.camera?.(tMs) ?? { orbit: 0, zoom: 1, truckX: 0 };
    const distance = pose.distance * shot.zoom;
    camera.position.set(model.position.x + Math.sin(shot.orbit) * distance + shot.truckX, pose.cameraY, model.position.z + Math.cos(shot.orbit) * distance);
    camera.lookAt(model.position.x, pose.cameraY, model.position.z);
    camera.updateMatrixWorld(true);
    const error = runtime.pose(camera.getWorldPosition(new Vector3()), dt, nowMs);
    const headY = head.getWorldPosition(new Vector3()).y;
    const leftHandY = leftHand.getWorldPosition(new Vector3()).y;
    const rightHandY = rightHand.getWorldPosition(new Vector3()).y;
    // Real greeting waves and dances raise the hands on purpose, including while they crossfade in or out.
    const realClipRaised = clipAllowsRaisedHands(runtime.playing) || (runtime.fadingFrom !== null && clipAllowsRaisedHands(runtime.fadingFrom));
    const raisedAllowed = realClipRaised
      || motion.clip === "Wave_One_Hand"
      || step.directives.some((directive) => RAISED_HAND_GESTURES.has(directive.gesture))
      || beats.some((beat) => RAISED_HAND_GESTURES.has(beat.gesture));
    const sample: FrameSample = {
      tMs,
      clip: motion.clip,
      playing: runtime.playing,
      context: runtime.behavior.enabled ? runtime.context : null,
      fadingFrom: runtime.fadingFrom,
      gazeErrorDeg: error / DEG,
      glancing: runtime.presence.glancing,
      limitViolations: limitViolations(runtime),
      handsAboveHead: leftHandY > headY || rightHandY > headY,
      raisedAllowed,
      headY,
      leftHandY,
      rightHandY,
      headingDeg: runtime.heading / DEG,
      positionX: model.position.x,
      positionZ: model.position.z,
    };
    samples.push(sample);
    options.onFrame?.(runtime, camera, sample);
  }
  return { samples, runtime, camera, model };
}

/** Software rasteriser for the skinned mesh: flat-shaded albedo, z-buffered. */
export function renderSkinned(model: Object3D, camera: PerspectiveCamera, albedo: DecodedImage, width: number, height: number) {
  const pixels = new Uint8Array(width * height * 4);
  const depth = new Float32Array(width * height).fill(Infinity);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const t = y / height;
      const offset = (y * width + x) * 4;
      pixels[offset] = 40 + 30 * t;
      pixels[offset + 1] = 44 + 30 * t;
      pixels[offset + 2] = 70 + 40 * t;
      pixels[offset + 3] = 255;
    }
  }
  model.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const meshes: SkinnedMesh[] = [];
  model.traverse((object) => {
    if ((object as SkinnedMesh).isSkinnedMesh) meshes.push(object as SkinnedMesh);
  });
  const light = new Vector3(0.4, 0.8, 0.6).normalize();
  const vertex = new Vector3();
  for (const mesh of meshes) {
    const geometry = mesh.geometry;
    const count = geometry.attributes.position!.count;
    const world = new Float32Array(count * 3);
    const screen = new Float32Array(count * 3);
    for (let index = 0; index < count; index += 1) {
      mesh.getVertexPosition(index, vertex);
      vertex.applyMatrix4(mesh.matrixWorld);
      world.set([vertex.x, vertex.y, vertex.z], index * 3);
      const view = vertex.clone().applyMatrix4(camera.matrixWorldInverse);
      vertex.project(camera);
      screen.set([(vertex.x * 0.5 + 0.5) * width, (0.5 - vertex.y * 0.5) * height, -view.z], index * 3);
    }
    const uv = geometry.attributes.uv;
    // Untextured parts (eyes, teeth) render with their material colour.
    const flat = (mesh.material as { color?: { r: number; g: number; b: number } }).color;
    const indexAttr = geometry.index!;
    for (let tri = 0; tri < indexAttr.count; tri += 3) {
      const a = indexAttr.getX(tri);
      const b = indexAttr.getX(tri + 1);
      const c = indexAttr.getX(tri + 2);
      const ax = screen[a * 3]!, ay = screen[a * 3 + 1]!, az = screen[a * 3 + 2]!;
      const bx = screen[b * 3]!, by = screen[b * 3 + 1]!, bz = screen[b * 3 + 2]!;
      const cx = screen[c * 3]!, cy = screen[c * 3 + 1]!, cz = screen[c * 3 + 2]!;
      if (az <= 0.05 || bz <= 0.05 || cz <= 0.05) continue;
      const area = (cx - ax) * (by - ay) - (cy - ay) * (bx - ax);
      if (Math.abs(area) < 1e-9) continue;
      const e1 = new Vector3(world[b * 3]! - world[a * 3]!, world[b * 3 + 1]! - world[a * 3 + 1]!, world[b * 3 + 2]! - world[a * 3 + 2]!);
      const e2 = new Vector3(world[c * 3]! - world[a * 3]!, world[c * 3 + 1]! - world[a * 3 + 1]!, world[c * 3 + 2]! - world[a * 3 + 2]!);
      const normal = e1.cross(e2).normalize();
      const shade = Math.max(0.3, Math.min(1.1, 0.4 + 0.8 * Math.abs(normal.dot(light))));
      const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
      const maxX = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)));
      const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)));
      const maxY = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)));
      for (let y = minY; y <= maxY; y += 1) {
        for (let x = minX; x <= maxX; x += 1) {
          const px = x + 0.5;
          const py = y + 0.5;
          const w0 = ((cx - bx) * (py - by) - (cy - by) * (px - bx)) / area;
          const w1 = ((ax - cx) * (py - cy) - (ay - cy) * (px - cx)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * az + w1 * bz + w2 * cz;
          const pixel = y * width + x;
          if (z >= depth[pixel]!) continue;
          depth[pixel] = z;
          const offset = pixel * 4;
          if (!uv) {
            pixels[offset] = Math.min(255, 255 * (flat?.r ?? 0.5) * shade);
            pixels[offset + 1] = Math.min(255, 255 * (flat?.g ?? 0.5) * shade);
            pixels[offset + 2] = Math.min(255, 255 * (flat?.b ?? 0.5) * shade);
            continue;
          }
          const u = w0 * uv.getX(a) + w1 * uv.getX(b) + w2 * uv.getX(c);
          const v = w0 * uv.getY(a) + w1 * uv.getY(b) + w2 * uv.getY(c);
          const sx = Math.min(albedo.width - 1, Math.max(0, Math.floor(u * albedo.width)));
          const sy = Math.min(albedo.height - 1, Math.max(0, Math.floor(v * albedo.height)));
          const source = (sy * albedo.width + sx) * 4;
          pixels[offset] = Math.min(255, albedo.rgba[source]! * shade);
          pixels[offset + 1] = Math.min(255, albedo.rgba[source + 1]! * shade);
          pixels[offset + 2] = Math.min(255, albedo.rgba[source + 2]! * shade);
        }
      }
    }
  }
  return { width, height, data: pixels };
}

export function loadAlbedo() {
  return decodeAvatarImage("cream-knit-image0-base-color-jpg.bin", new Uint8Array(readFileSync(new URL("cream-knit-image0-base-color-jpg.bin", root))), "srgb");
}
