#!/usr/bin/env node
/**
 * Builds the runtime Cream Knit GLB from the full-detail source:
 *   weld → meshopt simplify (~1.7M → ~250k triangles) → prune,
 * keeping skin joints/weights, UVs, materials and every animation clip.
 * Embedded images are replaced by URIs (`cream-knit-image<N>.<ext>`); the app
 * binds them from the baked `.bin` sidecars (scripts/bake-avatar-skins.mjs).
 *
 * Needs @gltf-transform/core, @gltf-transform/functions and meshoptimizer
 * (not app dependencies):
 *   npm i --no-save @gltf-transform/core @gltf-transform/functions meshoptimizer
 *   node scripts/reduce-avatar.mjs [ratio=0.145]
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { prune, simplify, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "avatar-source/01 - Cream Knit - Ultra-v14.glb");
const target = path.join(root, "assets/avatars/cream-knit.glb");
const ratio = Number(process.argv[2] ?? 0.145);
// 1×1 PNG placeholder so texture → material links survive the rewrite.
const PIXEL = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));

const io = new NodeIO();
const document = await io.read(source);
const textures = document.getRoot().listTextures();
const names = textures.map((texture, index) => `cream-knit-image${index}.${texture.getMimeType() === "image/jpeg" ? "jpg" : "png"}`);
textures.forEach((texture, index) => texture.setName(names[index]).setImage(PIXEL).setMimeType("image/png"));

const count = () => document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())
  .reduce((sum, primitive) => sum + (primitive.getIndices()?.getCount() ?? primitive.getAttribute("POSITION").getCount()) / 3, 0);
const before = count();
await MeshoptSimplifier.ready;
await document.transform(
  weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.01, lockBorder: false }),
  prune({ keepAttributes: true, keepLeaves: true, keepSolidTextures: true }),
);
const after = count();

// Images → external URIs (the placeholders' few bytes stay as orphaned padding).
const glb = await io.writeBinary(document);
const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
const jsonLength = view.getUint32(12, true);
const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
// The writer orders images its own way; each keeps its texture's name, which is the URI.
json.images = (json.images ?? []).map((image) => {
  if (!names.includes(image.name)) throw new Error(`Unexpected image ${image.name}.`);
  return { uri: image.name };
});
const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
const padded = Math.ceil(jsonBytes.length / 4) * 4;
const binary = glb.subarray(20 + jsonLength);
const out = new Uint8Array(20 + padded + binary.length);
const outView = new DataView(out.buffer);
outView.setUint32(0, 0x46546c67, true);
outView.setUint32(4, 2, true);
outView.setUint32(8, out.length, true);
outView.setUint32(12, padded, true);
outView.setUint32(16, 0x4e4f534a, true);
out.set(jsonBytes, 20);
out.fill(0x20, 20 + jsonBytes.length, 20 + padded);
out.set(binary, 20 + padded);
writeFileSync(target, out);
console.log(`triangles ${Math.round(before)} -> ${Math.round(after)}; ${readFileSync(source).length} -> ${out.length} bytes; clips ${json.animations?.length ?? 0}`);
