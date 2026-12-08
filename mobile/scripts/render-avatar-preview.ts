import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { encode as encodePng } from "fast-png";
import { decodeAvatarImage } from "../src/avatar-textures";

const glbPath = new URL("../assets/avatars/companion.glb", import.meta.url);
const albedoPath = new URL("../assets/avatars/companion-albedo-png.bin", import.meta.url);
const outDir = "/opt/cursor/artifacts";
const width = 540;
const height = 960;

type Accessor = {
  count: number;
  componentType: number;
  type: string;
  bufferView: number;
  byteOffset?: number;
};

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

function readGlb(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let json: Record<string, unknown> | null = null;
  let binary: Uint8Array | null = null;
  while (offset + 8 <= bytes.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === JSON_CHUNK) json = JSON.parse(new TextDecoder().decode(chunk)) as Record<string, unknown>;
    if (type === BIN_CHUNK) binary = chunk;
    offset += 8 + length;
  }
  if (!json || !binary) throw new Error("GLB is incomplete.");
  return { json, binary };
}

function accessorBytes(json: Record<string, unknown>, binary: Uint8Array, index: number) {
  const accessors = json.accessors as Accessor[];
  const views = json.bufferViews as Array<{ byteOffset?: number; byteLength: number; byteStride?: number }>;
  const accessor = accessors[index];
  if (!accessor) throw new Error(`Missing accessor ${index}.`);
  const view = views[accessor.bufferView];
  if (!view) throw new Error(`Missing buffer view ${accessor.bufferView}.`);
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  return { accessor, start, stride: view.byteStride ?? 0 };
}

function floats(json: Record<string, unknown>, binary: Uint8Array, index: number, components: number) {
  const { accessor, start, stride } = accessorBytes(json, binary, index);
  const step = stride || components * 4;
  const out = new Float32Array(accessor.count * components);
  const view = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
  for (let item = 0; item < accessor.count; item += 1) {
    for (let component = 0; component < components; component += 1) {
      out[item * components + component] = view.getFloat32(start + item * step + component * 4, true);
    }
  }
  return out;
}

function indices(json: Record<string, unknown>, binary: Uint8Array, index: number) {
  const { accessor, start } = accessorBytes(json, binary, index);
  const view = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
  const out = new Uint32Array(accessor.count);
  for (let item = 0; item < accessor.count; item += 1) out[item] = view.getUint16(start + item * 2, true);
  return out;
}

function sample(image: { rgba: Uint8Array; width: number; height: number }, u: number, v: number) {
  const x = Math.min(image.width - 1, Math.max(0, Math.floor(u * image.width)));
  // glTF UV (0, 0) is the top-left of the decoded image. DataTexture.flipY stays false for the same reason.
  const y = Math.min(image.height - 1, Math.max(0, Math.floor(v * image.height)));
  const offset = (y * image.width + x) * 4;
  return [image.rgba[offset] ?? 0, image.rgba[offset + 1] ?? 0, image.rgba[offset + 2] ?? 0] as const;
}

const glb = readGlb(readFileSync(glbPath));
const mesh = (glb.json.meshes as Array<{ primitives: Array<{ attributes: Record<string, number>; indices: number }> }>)[0]?.primitives[0];
if (!mesh) throw new Error("The avatar mesh is missing.");
const positions = floats(glb.json, glb.binary, mesh.attributes.POSITION, 3);
const normals = floats(glb.json, glb.binary, mesh.attributes.NORMAL, 3);
const uvs = floats(glb.json, glb.binary, mesh.attributes.TEXCOORD_0, 2);
const index = indices(glb.json, glb.binary, mesh.indices);
const albedo = decodeAvatarImage("companion-albedo-png.bin", readFileSync(albedoPath));

let minX = Infinity;
let minY = Infinity;
let minZ = Infinity;
let maxX = -Infinity;
let maxY = -Infinity;
let maxZ = -Infinity;
let normalZ = 0;
for (let vertex = 0; vertex < positions.length; vertex += 3) {
  const x = positions[vertex] ?? 0;
  const y = positions[vertex + 1] ?? 0;
  const z = positions[vertex + 2] ?? 0;
  minX = Math.min(minX, x);
  minY = Math.min(minY, y);
  minZ = Math.min(minZ, z);
  maxX = Math.max(maxX, x);
  maxY = Math.max(maxY, y);
  maxZ = Math.max(maxZ, z);
  normalZ += normals[vertex + 2] ?? 0;
}
const facing = normalZ >= 0 ? 1 : -1;
const centerX = (minX + maxX) / 2;
const centerY = (minY + maxY) / 2;
const span = Math.max(maxX - minX, maxY - minY);
const scale = (height * 0.86) / span;
const originX = width / 2;
const originY = height * 0.56;

const pixels = new Uint8Array(width * height * 4);
const depth = new Float32Array(width * height);
depth.fill(Infinity);
for (let y = 0; y < height; y += 1) {
  for (let x = 0; x < width; x += 1) {
    const t = y / height;
    const offset = (y * width + x) * 4;
    pixels[offset] = 213 + (239 - 213) * t;
    pixels[offset + 1] = 227 + (230 - 227) * t;
    pixels[offset + 2] = 243 + (218 - 243) * t;
    pixels[offset + 3] = 255;
  }
}

const light = normalize([0.35, 0.8, 0.45 * facing]);
for (let triangle = 0; triangle < index.length; triangle += 3) {
  const a = index[triangle] ?? 0;
  const b = index[triangle + 1] ?? 0;
  const c = index[triangle + 2] ?? 0;
  const pa = project(a);
  const pb = project(b);
  const pc = project(c);
  const area = edge(pa, pb, pc);
  if (area <= 0) continue;
  const minPx = Math.max(0, Math.floor(Math.min(pa.x, pb.x, pc.x)));
  const maxPx = Math.min(width - 1, Math.ceil(Math.max(pa.x, pb.x, pc.x)));
  const minPy = Math.max(0, Math.floor(Math.min(pa.y, pb.y, pc.y)));
  const maxPy = Math.min(height - 1, Math.ceil(Math.max(pa.y, pb.y, pc.y)));
  for (let y = minPy; y <= maxPy; y += 1) {
    for (let x = minPx; x <= maxPx; x += 1) {
      const point = { x: x + 0.5, y: y + 0.5, z: 0 };
      const w0 = edge(pb, pc, point) / area;
      const w1 = edge(pc, pa, point) / area;
      const w2 = edge(pa, pb, point) / area;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = w0 * pa.z + w1 * pb.z + w2 * pc.z;
      const pixel = y * width + x;
      if (z >= (depth[pixel] ?? Infinity)) continue;
      depth[pixel] = z;
      const u = w0 * (uvs[a * 2] ?? 0) + w1 * (uvs[b * 2] ?? 0) + w2 * (uvs[c * 2] ?? 0);
      const v = w0 * (uvs[a * 2 + 1] ?? 0) + w1 * (uvs[b * 2 + 1] ?? 0) + w2 * (uvs[c * 2 + 1] ?? 0);
      const nx = w0 * (normals[a * 3] ?? 0) + w1 * (normals[b * 3] ?? 0) + w2 * (normals[c * 3] ?? 0);
      const ny = w0 * (normals[a * 3 + 1] ?? 0) + w1 * (normals[b * 3 + 1] ?? 0) + w2 * (normals[c * 3 + 1] ?? 0);
      const nz = w0 * (normals[a * 3 + 2] ?? 0) + w1 * (normals[b * 3 + 2] ?? 0) + w2 * (normals[c * 3 + 2] ?? 0);
      const nl = normalize([nx, ny, nz]);
      const shade = Math.max(0.28, Math.min(1, 0.34 + 0.9 * Math.max(0, nl[0] * light[0] + nl[1] * light[1] + nl[2] * light[2])));
      const color = sample(albedo, u, v);
      const offset = pixel * 4;
      pixels[offset] = color[0] * shade;
      pixels[offset + 1] = color[1] * shade;
      pixels[offset + 2] = color[2] * shade;
      pixels[offset + 3] = 255;
    }
  }
}

let colored = 0;
let denim = 0;
let skin = 0;
let sand = 0;
for (let pixel = 0; pixel < width * height; pixel += 1) {
  if ((depth[pixel] ?? Infinity) === Infinity) continue;
  colored += 1;
  const offset = pixel * 4;
  const red = pixels[offset] ?? 0;
  const green = pixels[offset + 1] ?? 0;
  const blue = pixels[offset + 2] ?? 0;
  if (blue > red + 8 && blue > 30) denim += 1;
  if (red > 120 && green > 80 && red > blue + 18 && blue < 170) skin += 1;
  if (red > 170 && green > 140 && blue > 100 && red - blue < 40 && red - green < 30) sand += 1;
}
if (colored < 1000 || denim < 50 || skin < 30 || sand > colored * 0.85) {
  throw new Error(`Avatar render does not show the GLB colours (colored=${colored}, denim=${denim}, skin=${skin}, sand=${sand}).`);
}

mkdirSync(outDir, { recursive: true });
const png = encodePng({ width, height, data: pixels });
const full = `${outDir}/sophia-avatar-true-colors.png`;
writeFileSync(full, png);
const crop = cropHead(pixels, depth, width, height);
const closePath = `${outDir}/sophia-avatar-face-colors.png`;
writeFileSync(closePath, encodePng(crop));
console.log(`Wrote ${full} and ${closePath}`);
console.log(`colored=${colored} denim=${denim} skin=${skin} sand=${sand} facing=${facing}`);

function project(vertex: number) {
  const x = positions[vertex * 3] ?? 0;
  const y = positions[vertex * 3 + 1] ?? 0;
  const z = (positions[vertex * 3 + 2] ?? 0) * facing;
  return { x: originX + (x - centerX) * scale, y: originY - (y - centerY) * scale, z };
}

function edge(p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) {
  return (r.x - p.x) * (q.y - p.y) - (r.y - p.y) * (q.x - p.x);
}

function normalize(value: number[]) {
  const length = Math.hypot(value[0] ?? 0, value[1] ?? 0, value[2] ?? 0) || 1;
  return [(value[0] ?? 0) / length, (value[1] ?? 0) / length, (value[2] ?? 0) / length];
}

function cropHead(source: Uint8Array, z: Float32Array, sourceWidth: number, sourceHeight: number) {
  let top = sourceHeight;
  let bottom = 0;
  let left = sourceWidth;
  let right = 0;
  for (let y = 0; y < sourceHeight; y += 1) {
    for (let x = 0; x < sourceWidth; x += 1) {
      if ((z[y * sourceWidth + x] ?? Infinity) === Infinity) continue;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  const body = Math.max(1, bottom - top);
  const cropTop = top;
  const cropBottom = Math.min(sourceHeight - 1, top + Math.floor(body * 0.42));
  const cropHeight = cropBottom - cropTop + 1;
  const cropWidth = right - left + 1;
  const data = new Uint8Array(cropWidth * cropHeight * 4);
  for (let y = 0; y < cropHeight; y += 1) {
    const row = source.subarray(((cropTop + y) * sourceWidth + left) * 4, ((cropTop + y) * sourceWidth + left + cropWidth) * 4);
    data.set(row, y * cropWidth * 4);
  }
  return { width: cropWidth, height: cropHeight, data };
}
