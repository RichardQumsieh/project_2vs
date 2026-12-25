#!/usr/bin/env node
/**
 * Bakes the runtime texture sidecars for every bundled avatar GLB and writes
 * src/avatar-skins.generated.ts, the manifest the app uses to bind them.
 *
 *   node scripts/bake-avatar-skins.mjs
 *
 * Why: React Native cannot decode the images inside a GLB during GLTF parse,
 * and Android release builds turn .jpg/.png assets into drawables. So each
 * image a material uses ships as a raw `.bin` sidecar (res/raw, byte-for-byte)
 * that the app decodes in JS. Embedded images larger than MAX_SIZE are halved
 * (a 4096² JPEG takes tens of seconds to decode on Hermes and 64 MB of RAM).
 *
 * Every sidecar is keyed by a fingerprint of the GLB image it replaces
 * (embedded: byte length + MIME type; external: URI), so a sidecar can never be
 * bound to a different model's material again. That mismatch is what painted
 * the companion atlas over Cream Knit's UVs.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import jpeg from "jpeg-js";
import { decode as decodePng, encode as encodePng } from "fast-png";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const avatars = path.join(root, "assets/avatars");
const MAX_SIZE = 2048;

/** Bundled models: GLB file, sidecar prefix, and (for external URIs) the sidecar that already ships. */
const MODELS = [
  {
    // Runtime GLB (scripts/reduce-avatar.mjs) refers to `cream-knit-image<N>.<ext>`;
    // the pixels come from the full-detail source, which is not bundled.
    glb: "cream-knit.glb",
    source: "../../avatar-source/01 - Cream Knit - Ultra-v14.glb",
    prefix: "cream-knit",
  },
  {
    // Runtime Sophia GLB (scripts/build-sophia-avatar.mjs) refers to `sophia-image<N>.<ext>`;
    // the pixels come from the full-detail Girl Performance Rig v7 source, which is not bundled.
    glb: "sophia.glb",
    source: "../../avatar-source/Girl - Performance Rig-v7.glb",
    prefix: "sophia",
  },
  // companion.glb is legacy and no longer bundled; add it back here (external
  // URIs → companion-*-png.bin) only if the app requires it again.
];

function readGlb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
  const binStart = 20 + jsonLength + 8;
  return { json, binary: bytes.subarray(binStart) };
}

function slotsByImage(json) {
  const usage = new Map();
  const mark = (info, slot) => {
    if (!info || typeof info.index !== "number") return;
    const source = json.textures?.[info.index]?.source;
    if (typeof source !== "number") return;
    const set = usage.get(source) ?? new Set();
    set.add(slot);
    usage.set(source, set);
  };
  for (const material of json.materials ?? []) {
    mark(material.pbrMetallicRoughness?.baseColorTexture, "baseColor");
    mark(material.pbrMetallicRoughness?.metallicRoughnessTexture, "metallicRoughness");
    mark(material.normalTexture, "normal");
  }
  return usage;
}

function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const image = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
    return { width: image.width, height: image.height, rgba: image.data, format: "jpeg" };
  }
  const image = decodePng(bytes);
  if (image.depth !== 8 || (image.channels !== 3 && image.channels !== 4)) throw new Error("Unsupported PNG layout.");
  const rgba = new Uint8Array(image.width * image.height * 4);
  for (let pixel = 0, source = 0; pixel < image.width * image.height; pixel += 1, source += image.channels) {
    rgba[pixel * 4] = image.data[source];
    rgba[pixel * 4 + 1] = image.data[source + 1];
    rgba[pixel * 4 + 2] = image.data[source + 2];
    rgba[pixel * 4 + 3] = image.channels === 4 ? image.data[source + 3] : 255;
  }
  return { width: image.width, height: image.height, rgba, format: "png" };
}

/** 2×2 box filter; normal maps are renormalised so lighting keeps its strength. */
function halve(image, isNormal) {
  const width = image.width >> 1;
  const height = image.height >> 1;
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sum = [0, 0, 0, 0];
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const source = ((y * 2 + dy) * image.width + (x * 2 + dx)) * 4;
        for (let channel = 0; channel < 4; channel += 1) sum[channel] += image.rgba[source + channel];
      }
      const target = (y * width + x) * 4;
      if (isNormal) {
        let nx = sum[0] / 4 / 127.5 - 1;
        let ny = sum[1] / 4 / 127.5 - 1;
        let nz = sum[2] / 4 / 127.5 - 1;
        const length = Math.hypot(nx, ny, nz) || 1;
        nx /= length; ny /= length; nz /= length;
        out[target] = Math.round((nx + 1) * 127.5);
        out[target + 1] = Math.round((ny + 1) * 127.5);
        out[target + 2] = Math.round((nz + 1) * 127.5);
        out[target + 3] = 255;
      } else {
        for (let channel = 0; channel < 4; channel += 1) out[target + channel] = Math.round(sum[channel] / 4);
      }
    }
  }
  return { width, height, rgba: out, format: image.format };
}

const entries = [];
for (const model of MODELS) {
  const file = path.join(avatars, model.source ?? model.glb);
  if (!existsSync(file)) {
    console.warn(`skip ${model.glb}: not on disk`);
    continue;
  }
  const { json, binary } = readGlb(new Uint8Array(readFileSync(file)));
  const runtimeUris = model.source ? new Set((readGlb(new Uint8Array(readFileSync(path.join(avatars, model.glb)))).json.images ?? []).map((image) => image.uri)) : null;
  const usage = slotsByImage(json);
  for (const [index, slots] of [...usage.entries()].sort((a, b) => a[0] - b[0])) {
    const image = json.images[index];
    const slotList = [...slots].sort();
    if (typeof image.uri === "string") {
      const sidecar = model.external?.[path.basename(image.uri)];
      if (!sidecar) throw new Error(`${model.glb} image ${index} (${image.uri}) has no sidecar.`);
      entries.push({ key: `uri:${path.basename(image.uri)}`, sidecar, slots: slotList, model: model.glb });
      continue;
    }
    const viewDef = json.bufferViews[image.bufferView];
    const start = viewDef.byteOffset ?? 0;
    const bytes = binary.subarray(start, start + viewDef.byteLength);
    let decoded = decode(bytes);
    const isNormal = slots.has("normal");
    const original = `${decoded.width}x${decoded.height}`;
    while (decoded.width > MAX_SIZE || decoded.height > MAX_SIZE) decoded = halve(decoded, isNormal);
    const role = slotList.join("+").replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    let out;
    let ext;
    if (decoded.format === "jpeg" && !isNormal) {
      out = jpeg.encode({ data: Buffer.from(decoded.rgba), width: decoded.width, height: decoded.height }, 92).data;
      ext = "jpg";
    } else if (original === `${decoded.width}x${decoded.height}`) {
      out = bytes;
      ext = decoded.format === "jpeg" ? "jpg" : "png";
    } else {
      out = encodePng({ width: decoded.width, height: decoded.height, data: decoded.rgba, channels: 4, depth: 8 });
      ext = "png";
    }
    const sidecar = `${model.prefix}-image${index}-${role}-${ext}.bin`;
    writeFileSync(path.join(avatars, sidecar), out);
    let key = `embedded:${viewDef.byteLength}:${image.mimeType}`;
    if (runtimeUris) {
      const uri = `${model.prefix}-image${index}.${image.mimeType === "image/jpeg" ? "jpg" : "png"}`;
      if (!runtimeUris.has(uri)) throw new Error(`${model.glb} does not reference ${uri}; rerun scripts/reduce-avatar.mjs.`);
      key = `uri:${uri}`;
    }
    entries.push({ key, sidecar, slots: slotList, model: model.glb, from: original, to: `${decoded.width}x${decoded.height}`, sha: createHash("sha256").update(bytes).digest("hex").slice(0, 16) });
    console.log(`${model.glb} image ${index} ${slotList.join(",")} ${original} -> ${decoded.width}x${decoded.height} ${sidecar} (${out.length} bytes)`);
  }
}

const lines = [
  "/* Generated by scripts/bake-avatar-skins.mjs. Do not edit by hand. */",
  "/**",
  " * Runtime texture sidecars keyed by the GLB image they replace:",
  " * `embedded:<byteLength>:<mimeType>` for images inside a GLB, `uri:<file>` for external ones.",
  " * Sidecars stay `.bin` so Android release builds keep them byte-for-byte in res/raw.",
  " */",
  "export type AvatarSkinSidecar = { module: number; sidecar: string; model: string };",
  "",
  "export const AVATAR_SKIN_SIDECARS: Record<string, AvatarSkinSidecar> = {",
];
for (const entry of entries) {
  const note = entry.from ? ` // ${entry.slots.join(", ")}; ${entry.from} -> ${entry.to}; source sha256 ${entry.sha}` : ` // ${entry.slots.join(", ")}`;
  lines.push(`  ${JSON.stringify(entry.key)}: { module: require("../assets/avatars/${entry.sidecar}") as number, sidecar: ${JSON.stringify(entry.sidecar)}, model: ${JSON.stringify(entry.model)} },${note}`);
}
lines.push("};", "");
writeFileSync(path.join(root, "src/avatar-skins.generated.ts"), lines.join("\n"));
console.log(`wrote src/avatar-skins.generated.ts (${entries.length} sidecars)`);
