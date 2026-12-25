/**
 * Headless previews of Sophia through the real AvatarRuntime (pose, gaze, idle
 * head lift and hair follow-through), for reviewing hair motion.
 * Usage: node scripts/.render-hair.mjs   (bundled with esbuild)
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { encode as encodePng } from "fast-png";
import { PerspectiveCamera, Quaternion, SkinnedMesh, Vector3, type Object3D } from "three";
import { loadAvatar } from "../src/avatar-test-harness";
import { AvatarRuntime } from "../src/avatar-runtime";
import { decodeAvatarImage } from "../src/avatar-textures";
import { roomCameraPose } from "../src/avatar-framing";

const OUT_DIR = process.env.HAIR_OUT ?? "/workspace/avatar-preview-b72/sophia/after-hair";
mkdirSync(OUT_DIR, { recursive: true });

function sampleRgb(image: { rgba: Uint8Array; width: number; height: number }, u: number, v: number) {
  const uu = u - Math.floor(u);
  const vv = v - Math.floor(v);
  const x = Math.min(image.width - 1, Math.max(0, Math.floor(uu * image.width)));
  const y = Math.min(image.height - 1, Math.max(0, Math.floor(vv * image.height)));
  const off = (y * image.width + x) * 4;
  return [image.rgba[off] ?? 0, image.rgba[off + 1] ?? 0, image.rgba[off + 2] ?? 0] as const;
}

type View = { yMin: number; yMax: number; yaw?: number };

function render(mesh: SkinnedMesh, albedo: { rgba: Uint8Array; width: number; height: number }, width: number, height: number, view: View) {
  const geom = mesh.geometry;
  const posAttr = geom.attributes.position!;
  const uvAttr = geom.attributes.uv!;
  const idxAttr = geom.index!;
  const vertCount = posAttr.count;
  const triCount = idxAttr.count / 3;
  mesh.skeleton.update();
  mesh.updateMatrixWorld(true);
  const yaw = view.yaw ?? 0;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const worldPos = new Float32Array(vertCount * 3);
  const tmp = new Vector3();
  for (let i = 0; i < vertCount; i += 1) {
    mesh.getVertexPosition(i, tmp);
    tmp.applyMatrix4(mesh.matrixWorld);
    const x = tmp.x * cy + tmp.z * sy;
    const z = -tmp.x * sy + tmp.z * cy;
    worldPos[i * 3] = x;
    worldPos[i * 3 + 1] = tmp.y;
    worldPos[i * 3 + 2] = z;
  }
  const pixels = new Uint8Array(width * height * 4);
  const zbuf = new Float32Array(width * height).fill(-Infinity);
  for (let py = 0; py < height; py += 1) {
    const t = py / Math.max(1, height - 1);
    const r = Math.round(18 + 26 * t);
    const g = Math.round(44 + 48 * t);
    const b = Math.round(35 + 36 * t);
    for (let px = 0; px < width; px += 1) {
      const off = (py * width + px) * 4;
      pixels[off] = r; pixels[off + 1] = g; pixels[off + 2] = b; pixels[off + 3] = 255;
    }
  }
  const { yMin, yMax } = view;
  const scale = height / (yMax - yMin);
  const cx = width * 0.5;
  const keyDir = new Vector3(0.32, 0.52, 0.79).normalize();
  const fillDir = new Vector3(-0.6, 0.25, 0.75).normalize();
  const idx = idxAttr.array;
  const vA = new Vector3(); const vB = new Vector3(); const vC = new Vector3();
  const e1 = new Vector3(); const e2 = new Vector3(); const n = new Vector3();
  for (let t = 0; t < triCount; t += 1) {
    const i0 = idx[t * 3]!; const i1 = idx[t * 3 + 1]!; const i2 = idx[t * 3 + 2]!;
    const x0 = worldPos[i0 * 3]!; const y0 = worldPos[i0 * 3 + 1]!; const z0 = worldPos[i0 * 3 + 2]!;
    const x1 = worldPos[i1 * 3]!; const y1 = worldPos[i1 * 3 + 1]!; const z1 = worldPos[i1 * 3 + 2]!;
    const x2 = worldPos[i2 * 3]!; const y2 = worldPos[i2 * 3 + 1]!; const z2 = worldPos[i2 * 3 + 2]!;
    if (Math.max(y0, y1, y2) < yMin || Math.min(y0, y1, y2) > yMax) continue;
    const sx0 = cx + x0 * scale; const sy0 = (yMax - y0) * scale;
    const sx1 = cx + x1 * scale; const sy1 = (yMax - y1) * scale;
    const sx2 = cx + x2 * scale; const sy2 = (yMax - y2) * scale;
    const minPx = Math.max(0, Math.floor(Math.min(sx0, sx1, sx2)));
    const maxPx = Math.min(width - 1, Math.ceil(Math.max(sx0, sx1, sx2)));
    const minPy = Math.max(0, Math.floor(Math.min(sy0, sy1, sy2)));
    const maxPy = Math.min(height - 1, Math.ceil(Math.max(sy0, sy1, sy2)));
    if (minPx > maxPx || minPy > maxPy) continue;
    const denom = (sy1 - sy2) * (sx0 - sx2) + (sx2 - sx1) * (sy0 - sy2);
    if (Math.abs(denom) < 1e-6) continue;
    vA.set(x0, y0, z0); vB.set(x1, y1, z1); vC.set(x2, y2, z2);
    e1.subVectors(vB, vA); e2.subVectors(vC, vA);
    n.crossVectors(e1, e2).normalize();
    if (n.z < 0) n.negate();
    const shade = Math.min(1.22, 0.34 + 0.72 * Math.max(0, n.dot(keyDir)) + 0.22 * Math.max(0, n.dot(fillDir)));
    const u0 = uvAttr.getX(i0); const v0 = uvAttr.getY(i0);
    const u1 = uvAttr.getX(i1); const v1 = uvAttr.getY(i1);
    const u2 = uvAttr.getX(i2); const v2 = uvAttr.getY(i2);
    for (let py = minPy; py <= maxPy; py += 1) {
      const pyc = py + 0.5;
      for (let px = minPx; px <= maxPx; px += 1) {
        const pxc = px + 0.5;
        const w0 = ((sy1 - sy2) * (pxc - sx2) + (sx2 - sx1) * (pyc - sy2)) / denom;
        if (w0 < 0) continue;
        const w1 = ((sy2 - sy0) * (pxc - sx2) + (sx0 - sx2) * (pyc - sy2)) / denom;
        if (w1 < 0) continue;
        const w2 = 1 - w0 - w1;
        if (w2 < 0) continue;
        const z = w0 * z0 + w1 * z1 + w2 * z2;
        const pIdx = py * width + px;
        if (z <= zbuf[pIdx]!) continue;
        zbuf[pIdx] = z;
        const [r, g, b] = sampleRgb(albedo, w0 * u0 + w1 * u1 + w2 * u2, w0 * v0 + w1 * v1 + w2 * v2);
        const off = pIdx * 4;
        pixels[off] = Math.min(255, Math.round(r * shade));
        pixels[off + 1] = Math.min(255, Math.round(g * shade));
        pixels[off + 2] = Math.min(255, Math.round(b * shade));
        pixels[off + 3] = 255;
      }
    }
  }
  return pixels;
}

function save(name: string, width: number, height: number, pixels: Uint8Array) {
  const out = path.join(OUT_DIR, name);
  writeFileSync(out, encodePng({ width, height, data: pixels, channels: 4, depth: 8 }));
  console.log("rendered", out);
}

function stitch(frames: Uint8Array[], w: number, h: number) {
  const W = w * frames.length;
  const out = new Uint8Array(W * h * 4);
  frames.forEach((f, k) => {
    for (let y = 0; y < h; y += 1) {
      out.set(f.subarray(y * w * 4, (y + 1) * w * 4), (y * W + k * w) * 4);
    }
  });
  return { data: out, width: W, height: h };
}

function orbitAt(t: number) {
  // Hold, swing 70° to one side over 0.6 s, hold, swing back.
  const a = 70 * Math.PI / 180;
  const ease = (u: number) => { const x = Math.min(1, Math.max(0, u)); return x * x * (3 - 2 * x); };
  if (t < 8) return 0;
  if (t < 8.6) return a * ease((t - 8) / 0.6);
  if (t < 10.5) return a;
  if (t < 11.1) return a * (1 - ease((t - 10.5) / 0.6));
  return 0;
}

function findMesh(model: Object3D) {
  let mesh: SkinnedMesh | null = null;
  model.traverse((o) => { if (!mesh && (o as SkinnedMesh).isSkinnedMesh) mesh = o as SkinnedMesh; });
  if (!mesh) throw new Error("no skinned mesh");
  return mesh as SkinnedMesh;
}

(async () => {
  process.env.SOPHIA_AVATAR_GLB = "sophia.glb";
  const albedo = decodeAvatarImage(
    "sophia-image0-base-color-jpg.bin",
    new Uint8Array(readFileSync(new URL("../assets/avatars/sophia-image0-base-color-jpg.bin", import.meta.url))),
    "srgb",
  );
  const { model, animations } = await loadAvatar();
  const mesh = findMesh(model);
  // HAIR_OFF: hide the hair bone names so the follow-through is a no-op (clip-only hair), for A/B comparison.
  const rt = new AvatarRuntime(model, animations);
  if (process.env.HAIR_OFF === "1") rt.hair.bones.length = 0;
  console.log("hair enabled", rt.hair.enabled);
  const pose = roomCameraPose(412 / 915);
  const camera = new PerspectiveCamera(pose.fov, 412 / 915, 0.1, 50);
  const fps = 60;
  const dt = 1 / fps;
  const log: string[] = [];
  const total = 30;
  const strip: { t: number; px: Uint8Array }[] = [];
  const stripTimes = (process.env.STRIP_TIMES ?? "19.0,19.25,19.5").split(",").map(Number);
  const shots: Record<string, number> = { "idle-full.png": 7.0, "talk-full.png": 0, "laugh-full.png": 0 };
  void shots;
  for (let f = 0; f < total * fps; f += 1) {
    const t = f * dt;
    const now = 1000 + t * 1000;
    const speaking = t >= 12 && t < 16;
    const music = t >= 18 && t < 26;
    rt.step({
      delta: dt, nowMs: now, directives: [], legacyAction: speaking ? "talk" : "idle", musicPlaying: music,
      speech: speaking ? { amplitude: 0.6, emphasis: 0.3 } : null,
    });
    // Optional viewer orbit (like the user dragging to turn her), which makes her head turn to follow.
    const orbit = process.env.ORBIT ? orbitAt(t) : 0;
    camera.position.set(Math.sin(orbit) * pose.distance, pose.cameraY, Math.cos(orbit) * pose.distance);
    camera.lookAt(0, pose.cameraY, 0);
    camera.updateMatrixWorld(true);
    rt.pose(camera.getWorldPosition(new Vector3()), dt, now);
    const face = rt.rig.faceDirection(new Vector3());
    const hair = rt.hair.offsetsDeg().map((o) => `${o.bone.replace("Hair_", "")}=${o.x.toFixed(1)}/${o.y.toFixed(1)}/${o.z.toFixed(1)}`).join(" ");
    if (f % 3 === 0) log.push(`t=${t.toFixed(2)} clip=${rt.playing} ctx=${rt.context} facePitch=${(Math.asin(face.y) * 180 / Math.PI).toFixed(1)} headYaw=${(Math.atan2(face.x, face.z) * 180 / Math.PI).toFixed(1)} ${hair}`);
    const near = (target: number) => Math.abs(t - target) < dt / 2;
    if (near(7.0)) save("idle-full.png", 540, 960, render(mesh, albedo, 540, 960, { yMin: -0.05, yMax: 1.85 }));
    if (near(7.0)) save("idle-head.png", 600, 600, render(mesh, albedo, 600, 600, { yMin: 1.36, yMax: 1.8 }));
    if (near(14.0)) save("talk-full.png", 540, 960, render(mesh, albedo, 540, 960, { yMin: -0.05, yMax: 1.85 }));
    if (near(1.5)) save("greet-laugh-full.png", 540, 960, render(mesh, albedo, 540, 960, { yMin: -0.05, yMax: 1.85 }));
    if (near(22.0)) save("dance-full.png", 540, 960, render(mesh, albedo, 540, 960, { yMin: -0.05, yMax: 1.85 }));
    if (stripTimes.some(near)) strip.push({ t, px: render(mesh, albedo, 480, 560, { yMin: 1.22, yMax: 1.82, yaw: Number(process.env.VIEW_YAW ?? 0) }) });
  }
  if (strip.length) {
    const s = stitch(strip.map((x) => x.px), 480, 560);
    save(`turn-strip-${strip.map((x) => x.t.toFixed(2)).join("_")}.png`, s.width, s.height, s.data);
  }
  writeFileSync(path.join(OUT_DIR, process.env.LOG_NAME ?? "hair-log.txt"), log.join("\n") + "\n");

  // Hair weight check: rotate each hair bone to its clamp on a still idle pose and compare.
  if (process.env.WEIGHT_CHECK) {
    const frames: Uint8Array[] = [];
    const bones = rt.hair.bones;
    frames.push(render(mesh, albedo, 480, 560, { yMin: 1.22, yMax: 1.82 }));
    frames.push(render(mesh, albedo, 480, 560, { yMin: 1.22, yMax: 1.82, yaw: Math.PI }));
    for (const b of bones) {
      const before = b.bone.quaternion.clone();
      b.bone.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), b.spec.maxAngle));
      model.updateMatrixWorld(true);
      frames.push(render(mesh, albedo, 480, 560, { yMin: 1.22, yMax: 1.82, yaw: b.spec.kind === "back" ? Math.PI : 0 }));
      b.bone.quaternion.copy(before);
    }
    for (const b of bones) {
      const before = b.bone.quaternion.clone();
      b.bone.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), b.spec.maxAngle));
      model.updateMatrixWorld(true);
      frames.push(render(mesh, albedo, 480, 560, { yMin: 1.22, yMax: 1.82 }));
      b.bone.quaternion.copy(before);
    }
    const s = stitch(frames, 480, 560);
    save("weight-check-clamp-rolls-then-pitches.png", s.width, s.height, s.data);
  }
})();
