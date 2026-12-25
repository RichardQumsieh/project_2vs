#!/usr/bin/env node
/**
 * Builds the runtime Sophia GLB (assets/avatars/sophia.glb) from the full-detail
 * Girl Performance Rig v7 source, keeping 100% of the 310k-triangle mesh, all 7
 * animations and all 4 face morph targets (blink, jawOpen, smile, cheekRaise).
 *
 * Optimisations (all bit-for-bit lossless):
 *  1. Prunes unreferenced bufferViews and accessors (~23 MB of orphaned buffers).
 *  2. Moves embedded images to external URIs (`sophia-image<N>.<ext>`), bound at
 *     runtime from the baked `.bin` sidecars (scripts/bake-avatar-skins.mjs).
 *  3. Encodes morph-target deltas as glTF 2.0 sparse accessors (only the ~1k
 *     non-zero facial vertices per target are stored, 9.2 MB -> ~60 KB).
 *
 *   node scripts/build-sophia-avatar.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = path.join(root, "avatar-source/Girl - Performance Rig-v7.glb");
const targetPath = path.join(root, "assets/avatars/sophia.glb");

const GLTF_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

const COMPONENT_SIZE = {
  5120: 1, // BYTE
  5121: 1, // UNSIGNED_BYTE
  5122: 2, // SHORT
  5123: 2, // UNSIGNED_SHORT
  5125: 4, // UNSIGNED_INT
  5126: 4, // FLOAT
};

const TYPE_COMPONENTS = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

function readGlb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
  const binStart = 20 + jsonLength + 8;
  const binLength = view.getUint32(20 + jsonLength, true);
  return { json, binary: bytes.subarray(binStart, binStart + binLength) };
}

function align4(n) {
  return (n + 3) & ~3;
}

const raw = new Uint8Array(readFileSync(sourcePath));
const { json, binary } = readGlb(raw);

// Collect every accessor actually referenced by meshes, skins, or animations.
const usedAccessors = new Set();
const morphAccessorSet = new Set();
for (const mesh of json.meshes ?? []) {
  for (const prim of mesh.primitives ?? []) {
    if (typeof prim.indices === "number") usedAccessors.add(prim.indices);
    for (const acc of Object.values(prim.attributes ?? {})) usedAccessors.add(acc);
    for (const target of prim.targets ?? []) {
      for (const acc of Object.values(target)) {
        usedAccessors.add(acc);
        morphAccessorSet.add(acc);
      }
    }
  }
}
for (const skin of json.skins ?? []) {
  if (typeof skin.inverseBindMatrices === "number") usedAccessors.add(skin.inverseBindMatrices);
}
for (const anim of json.animations ?? []) {
  for (const sampler of anim.samplers ?? []) {
    if (typeof sampler.input === "number") usedAccessors.add(sampler.input);
    if (typeof sampler.output === "number") usedAccessors.add(sampler.output);
  }
}

// Rebuild binary buffer + bufferViews + accessors compactly.
const chunks = [];
let cursor = 0;
function appendBytes(bytes) {
  const offset = cursor;
  chunks.push(bytes);
  cursor += bytes.byteLength;
  const pad = align4(cursor) - cursor;
  if (pad > 0) {
    chunks.push(new Uint8Array(pad));
    cursor += pad;
  }
  return offset;
}

const newBufferViews = [];
const newAccessors = [];
const accessorRemap = new Map();

function addBufferView(bytes, target) {
  const byteOffset = appendBytes(bytes);
  const bv = { buffer: 0, byteOffset, byteLength: bytes.byteLength };
  if (target !== undefined) bv.target = target;
  newBufferViews.push(bv);
  return newBufferViews.length - 1;
}

for (const oldIdx of [...usedAccessors].sort((a, b) => a - b)) {
  const acc = json.accessors[oldIdx];
  const compSize = COMPONENT_SIZE[acc.componentType];
  const numComp = TYPE_COMPONENTS[acc.type];
  const elemSize = compSize * numComp;

  // Pass through accessors that are already glTF 2.0 sparse (e.g. from Blender export).
  if (acc.sparse && acc.bufferView === undefined) {
    const idxCompSize = COMPONENT_SIZE[acc.sparse.indices.componentType];
    const oldIdxBv = json.bufferViews[acc.sparse.indices.bufferView];
    const oldValBv = json.bufferViews[acc.sparse.values.bufferView];
    const idxOff = (oldIdxBv.byteOffset ?? 0) + (acc.sparse.indices.byteOffset ?? 0);
    const valOff = (oldValBv.byteOffset ?? 0) + (acc.sparse.values.byteOffset ?? 0);
    const idxBytes = binary.subarray(idxOff, idxOff + acc.sparse.count * idxCompSize);
    const valBytes = binary.subarray(valOff, valOff + acc.sparse.count * elemSize);
    const idxBv = addBufferView(idxBytes);
    const valBv = addBufferView(valBytes);
    const nextAcc = {
      ...acc,
      sparse: {
        count: acc.sparse.count,
        indices: { bufferView: idxBv, byteOffset: 0, componentType: acc.sparse.indices.componentType },
        values: { bufferView: valBv, byteOffset: 0 },
      },
    };
    accessorRemap.set(oldIdx, newAccessors.length);
    newAccessors.push(nextAcc);
    continue;
  }

  const oldBv = json.bufferViews[acc.bufferView];
  const stride = oldBv.byteStride ?? elemSize;
  const baseOffset = (oldBv.byteOffset ?? 0) + (acc.byteOffset ?? 0);

  // Encode VEC3 float32 morph targets as glTF 2.0 sparse accessors.
  if (morphAccessorSet.has(oldIdx) && acc.type === "VEC3" && acc.componentType === 5126) {
    const view = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
    const nonZeroIndices = [];
    const nonZeroValues = [];
    for (let i = 0; i < acc.count; i += 1) {
      const off = baseOffset + i * stride;
      const x = view.getFloat32(off, true);
      const y = view.getFloat32(off + 4, true);
      const z = view.getFloat32(off + 8, true);
      if (x !== 0 || y !== 0 || z !== 0) {
        nonZeroIndices.push(i);
        nonZeroValues.push(x, y, z);
      }
    }
    const idxArray = new Uint32Array(nonZeroIndices);
    const valArray = new Float32Array(nonZeroValues);
    const idxBv = addBufferView(new Uint8Array(idxArray.buffer));
    const valBv = addBufferView(new Uint8Array(valArray.buffer));
    const sparseAcc = {
      componentType: 5126,
      count: acc.count,
      type: "VEC3",
      ...(acc.min ? { min: acc.min } : {}),
      ...(acc.max ? { max: acc.max } : {}),
      sparse: {
        count: nonZeroIndices.length,
        indices: {
          bufferView: idxBv,
          byteOffset: 0,
          componentType: 5125, // UNSIGNED_INT
        },
        values: {
          bufferView: valBv,
          byteOffset: 0,
        },
      },
    };
    accessorRemap.set(oldIdx, newAccessors.length);
    newAccessors.push(sparseAcc);
    continue;
  }

  // Tightly pack dense accessor data.
  let slice;
  if (stride === elemSize) {
    slice = binary.subarray(baseOffset, baseOffset + acc.count * elemSize);
  } else {
    slice = new Uint8Array(acc.count * elemSize);
    for (let i = 0; i < acc.count; i += 1) {
      slice.set(binary.subarray(baseOffset + i * stride, baseOffset + i * stride + elemSize), i * elemSize);
    }
  }
  const newBvIdx = addBufferView(slice, oldBv.target);
  const nextAcc = { ...acc, bufferView: newBvIdx };
  delete nextAcc.byteOffset;
  accessorRemap.set(oldIdx, newAccessors.length);
  newAccessors.push(nextAcc);
}

// Remap all accessor references in the JSON.
const outJson = structuredClone(json);
outJson.bufferViews = newBufferViews;
outJson.accessors = newAccessors;
outJson.buffers = [{ byteLength: cursor }];

for (const mesh of outJson.meshes ?? []) {
  for (const prim of mesh.primitives ?? []) {
    if (typeof prim.indices === "number") prim.indices = accessorRemap.get(prim.indices);
    for (const [k, v] of Object.entries(prim.attributes ?? {})) {
      prim.attributes[k] = accessorRemap.get(v);
    }
    for (const target of prim.targets ?? []) {
      for (const [k, v] of Object.entries(target)) {
        target[k] = accessorRemap.get(v);
      }
    }
  }
}
for (const skin of outJson.skins ?? []) {
  if (typeof skin.inverseBindMatrices === "number") {
    skin.inverseBindMatrices = accessorRemap.get(skin.inverseBindMatrices);
  }
}
for (const anim of outJson.animations ?? []) {
  for (const sampler of anim.samplers ?? []) {
    if (typeof sampler.input === "number") sampler.input = accessorRemap.get(sampler.input);
    if (typeof sampler.output === "number") sampler.output = accessorRemap.get(sampler.output);
  }
}

// Sort animations deterministically by name (Blender NLA export order is bottom-to-top).
if (Array.isArray(outJson.animations)) {
  outJson.animations.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
}

// Replace embedded images with external URIs matching scripts/bake-avatar-skins.mjs.
outJson.images = (outJson.images ?? []).map((image, index) => ({
  uri: `sophia-image${index}.${image.mimeType === "image/jpeg" ? "jpg" : "png"}`,
}));

// Assemble GLB.
const jsonBytes = new TextEncoder().encode(JSON.stringify(outJson));
const jsonPadded = align4(jsonBytes.length);
const totalLength = 12 + 8 + jsonPadded + 8 + cursor;
const out = new Uint8Array(totalLength);
const view = new DataView(out.buffer);
view.setUint32(0, GLTF_MAGIC, true);
view.setUint32(4, 2, true);
view.setUint32(8, totalLength, true);
view.setUint32(12, jsonPadded, true);
view.setUint32(16, JSON_CHUNK, true);
out.set(jsonBytes, 20);
out.fill(0x20, 20 + jsonBytes.length, 20 + jsonPadded);
const binHeader = 20 + jsonPadded;
view.setUint32(binHeader, cursor, true);
view.setUint32(binHeader + 4, BIN_CHUNK, true);
let writeOff = binHeader + 8;
for (const chunk of chunks) {
  out.set(chunk, writeOff);
  writeOff += chunk.byteLength;
}

writeFileSync(targetPath, out);
console.log(
  `sophia.glb written: ${raw.byteLength} -> ${out.byteLength} bytes (${(out.byteLength / 1024 / 1024).toFixed(2)} MB); ` +
  `accessors ${json.accessors.length} -> ${newAccessors.length}; ` +
  `clips ${outJson.animations?.length ?? 0}; ` +
  `morphs ${outJson.meshes?.[0]?.extras?.targetNames?.join(",") ?? "none"}`
);
