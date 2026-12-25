import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { encode as encodePng } from "fast-png";
import { AnimationMixer, Box3, SkinnedMesh, Vector3 } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { decodeAvatarImage, prepareAvatarGlb } from "../src/avatar-textures";
import { normaliseAvatar } from "../src/avatar-measure";

const OUT_DIR = "/workspace/avatar-preview-b72/sophia";
mkdirSync(OUT_DIR, { recursive: true });

type ShotSpec = {
  filename: string;
  width: number;
  height: number;
  clipName: string;
  timeSec: number;
  morphs: Partial<Record<"blink" | "jawOpen" | "smile" | "cheekRaise", number>>;
  /** Camera vertical window in normalised avatar meters (feet=0, head top=1.75). */
  yMin: number;
  yMax: number;
};

const SHOTS: ShotSpec[] = [
  {
    filename: "idle.png",
    width: 540,
    height: 960,
    clipName: "05 Listening | gaze and nod",
    timeSec: 1.8,
    morphs: { smile: 0.12 },
    yMin: -0.05,
    yMax: 1.85,
  },
  {
    filename: "talk.png",
    width: 540,
    height: 960,
    clipName: "01 Conversation | gesture and silent mouth acting",
    timeSec: 1.4,
    morphs: { jawOpen: 0.65, smile: 0.22 },
    yMin: -0.05,
    yMax: 1.85,
  },
  {
    filename: "laugh.png",
    width: 540,
    height: 960,
    clipName: "07 Soft laugh | cheeks and shoulders",
    timeSec: 1.5,
    morphs: { smile: 0.9, cheekRaise: 0.8 },
    yMin: -0.05,
    yMax: 1.85,
  },
  {
    filename: "face-neutral.png",
    width: 600,
    height: 600,
    clipName: "05 Listening | gaze and nod",
    timeSec: 0.5,
    morphs: {},
    yMin: 1.38,
    yMax: 1.78,
  },
  {
    filename: "face-blink.png",
    width: 600,
    height: 600,
    clipName: "05 Listening | gaze and nod",
    timeSec: 0.5,
    morphs: { blink: 1.0 },
    yMin: 1.38,
    yMax: 1.78,
  },
  {
    filename: "face-jaw-open.png",
    width: 600,
    height: 600,
    clipName: "05 Listening | gaze and nod",
    timeSec: 0.5,
    morphs: { jawOpen: 0.9 },
    yMin: 1.38,
    yMax: 1.78,
  },
  {
    filename: "face-smile.png",
    width: 600,
    height: 600,
    clipName: "05 Listening | gaze and nod",
    timeSec: 0.5,
    morphs: { smile: 1.0, cheekRaise: 0.9 },
    yMin: 1.38,
    yMax: 1.78,
  },
];

function sampleRgb(image: { rgba: Uint8Array; width: number; height: number }, u: number, v: number) {
  const uu = u - Math.floor(u);
  const vv = v - Math.floor(v);
  const x = Math.min(image.width - 1, Math.max(0, Math.floor(uu * image.width)));
  const y = Math.min(image.height - 1, Math.max(0, Math.floor(vv * image.height)));
  const off = (y * image.width + x) * 4;
  return [image.rgba[off] ?? 0, image.rgba[off + 1] ?? 0, image.rgba[off + 2] ?? 0] as const;
}

(async () => {
  const raw = new Uint8Array(readFileSync(new URL("../assets/avatars/sophia.glb", import.meta.url)));
  const { glb } = prepareAvatarGlb(raw);
  const albedo = decodeAvatarImage(
    "sophia-image0-base-color-jpg.bin",
    new Uint8Array(readFileSync(new URL("../assets/avatars/sophia-image0-base-color-jpg.bin", import.meta.url))),
    "srgb",
  );

  const loaded: any = await new Promise((resolve, reject) => {
    new GLTFLoader().parse(glb.buffer as ArrayBuffer, "", resolve, reject);
  });
  const scene = loaded.scene;
  normaliseAvatar(scene);
  scene.updateMatrixWorld(true);

  let skinnedMesh: SkinnedMesh | null = null;
  scene.traverse((obj: any) => {
    if (!skinnedMesh && obj.isSkinnedMesh) skinnedMesh = obj as SkinnedMesh;
  });
  if (!skinnedMesh) throw new Error("No SkinnedMesh found in sophia.glb");

  const mesh: SkinnedMesh = skinnedMesh;
  const geom = mesh.geometry;
  const posAttr = geom.attributes.position;
  const uvAttr = geom.attributes.uv;
  const idxAttr = geom.index;
  if (!posAttr || !uvAttr || !idxAttr) throw new Error("Missing geometry attributes");

  const vertCount = posAttr.count;
  const triCount = idxAttr.count / 3;
  const morphPos = geom.morphAttributes.position ?? [];
  const morphDict = mesh.morphTargetDictionary ?? {};
  const mixer = new AnimationMixer(scene);
  const clipByName = new Map<string, any>(loaded.animations.map((c: any) => [c.name, c]));

  const worldPos = new Float32Array(vertCount * 3);
  const tmp = new Vector3();
  const vA = new Vector3();
  const vB = new Vector3();
  const vC = new Vector3();
  const e1 = new Vector3();
  const e2 = new Vector3();
  const faceN = new Vector3();
  const keyDir = new Vector3(0.32, 0.52, 0.79).normalize();
  const fillDir = new Vector3(-0.6, 0.25, 0.75).normalize();

  for (const shot of SHOTS) {
    mixer.stopAllAction();
    const clip = clipByName.get(shot.clipName);
    if (!clip) throw new Error(`Missing clip ${shot.clipName}`);
    const action = mixer.clipAction(clip);
    action.reset();
    action.play();
    mixer.setTime(shot.timeSec);
    scene.updateMatrixWorld(true);
    mesh.skeleton.update();

    const influences = [0, 0, 0, 0];
    for (const [mName, weight] of Object.entries(shot.morphs)) {
      const idx = morphDict[mName];
      if (idx !== undefined && typeof weight === "number") influences[idx] = weight;
    }

    // Compute world-space skinned + morphed vertex positions.
    const matWorld = mesh.matrixWorld;
    for (let i = 0; i < vertCount; i += 1) {
      let x = posAttr.getX(i);
      let y = posAttr.getY(i);
      let z = posAttr.getZ(i);
      for (let m = 0; m < morphPos.length; m += 1) {
        const w = influences[m] ?? 0;
        if (w !== 0) {
          const mp = morphPos[m]!;
          x += mp.getX(i) * w;
          y += mp.getY(i) * w;
          z += mp.getZ(i) * w;
        }
      }
      tmp.set(x, y, z);
      mesh.applyBoneTransform(i, tmp);
      tmp.applyMatrix4(matWorld);
      worldPos[i * 3] = tmp.x;
      worldPos[i * 3 + 1] = tmp.y;
      worldPos[i * 3 + 2] = tmp.z;
    }

    // For face close-ups, recenter X/Y on the upper-head bounding box so face is dead-center.
    let centerX = 0;
    let yMin = shot.yMin;
    let yMax = shot.yMax;
    if (shot.filename.startsWith("face-")) {
      let sumX = 0;
      let countHead = 0;
      let maxY = -Infinity;
      for (let i = 0; i < vertCount; i += 1) {
        const y = worldPos[i * 3 + 1]!;
        if (y > maxY) maxY = y;
      }
      for (let i = 0; i < vertCount; i += 1) {
        const y = worldPos[i * 3 + 1]!;
        if (y >= maxY - 0.32) {
          sumX += worldPos[i * 3]!;
          countHead += 1;
        }
      }
      if (countHead > 0) centerX = sumX / countHead;
      yMax = maxY + 0.04;
      yMin = maxY - 0.34;
    }

    const { width, height } = shot;
    const pixels = new Uint8Array(width * height * 4);
    const zbuf = new Float32Array(width * height);
    zbuf.fill(-Infinity);

    // Studio dark-emerald gradient backdrop matching the app screenshot.
    for (let py = 0; py < height; py += 1) {
      const t = py / Math.max(1, height - 1);
      const r = Math.round(18 + 26 * t);
      const g = Math.round(44 + 48 * t);
      const b = Math.round(35 + 36 * t);
      for (let px = 0; px < width; px += 1) {
        const off = (py * width + px) * 4;
        pixels[off] = r;
        pixels[off + 1] = g;
        pixels[off + 2] = b;
        pixels[off + 3] = 255;
      }
    }

    const worldH = yMax - yMin;
    const scale = height / worldH;
    const cx = width * 0.5;
    const idxArray = idxAttr.array;

    for (let t = 0; t < triCount; t += 1) {
      const i0 = idxArray[t * 3]!;
      const i1 = idxArray[t * 3 + 1]!;
      const i2 = idxArray[t * 3 + 2]!;
      const x0 = worldPos[i0 * 3]!; const y0 = worldPos[i0 * 3 + 1]!; const z0 = worldPos[i0 * 3 + 2]!;
      const x1 = worldPos[i1 * 3]!; const y1 = worldPos[i1 * 3 + 1]!; const z1 = worldPos[i1 * 3 + 2]!;
      const x2 = worldPos[i2 * 3]!; const y2 = worldPos[i2 * 3 + 1]!; const z2 = worldPos[i2 * 3 + 2]!;

      // Frustum Y cull
      if (Math.max(y0, y1, y2) < yMin || Math.min(y0, y1, y2) > yMax) continue;

      const sx0 = cx + (x0 - centerX) * scale;
      const sy0 = (yMax - y0) * scale;
      const sx1 = cx + (x1 - centerX) * scale;
      const sy1 = (yMax - y1) * scale;
      const sx2 = cx + (x2 - centerX) * scale;
      const sy2 = (yMax - y2) * scale;

      const minPx = Math.max(0, Math.floor(Math.min(sx0, sx1, sx2)));
      const maxPx = Math.min(width - 1, Math.ceil(Math.max(sx0, sx1, sx2)));
      const minPy = Math.max(0, Math.floor(Math.min(sy0, sy1, sy2)));
      const maxPy = Math.min(height - 1, Math.ceil(Math.max(sy0, sy1, sy2)));
      if (minPx > maxPx || minPy > maxPy) continue;

      const denom = (sy1 - sy2) * (sx0 - sx2) + (sx2 - sx1) * (sy0 - sy2);
      if (Math.abs(denom) < 1e-6) continue;

      vA.set(x0, y0, z0);
      vB.set(x1, y1, z1);
      vC.set(x2, y2, z2);
      e1.subVectors(vB, vA);
      e2.subVectors(vC, vA);
      faceN.crossVectors(e1, e2).normalize();
      // Backface / double-sided normal flip toward viewer (+Z)
      if (faceN.z < 0) faceN.negate();

      const key = Math.max(0, faceN.dot(keyDir));
      const fill = Math.max(0, faceN.dot(fillDir));
      const shade = Math.min(1.22, 0.34 + 0.72 * key + 0.22 * fill);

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

          const u = w0 * u0 + w1 * u1 + w2 * u2;
          const v = w0 * v0 + w1 * v1 + w2 * v2;
          const [r, g, b] = sampleRgb(albedo, u, v);
          const off = pIdx * 4;
          pixels[off] = Math.min(255, Math.round(r * shade));
          pixels[off + 1] = Math.min(255, Math.round(g * shade));
          pixels[off + 2] = Math.min(255, Math.round(b * shade));
          pixels[off + 3] = 255;
        }
      }
    }

    const outPath = path.join(OUT_DIR, shot.filename);
    writeFileSync(outPath, encodePng({ width, height, data: pixels, channels: 4, depth: 8 }));
    console.log("rendered", outPath);
  }
})();
