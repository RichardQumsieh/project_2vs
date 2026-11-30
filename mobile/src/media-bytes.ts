/**
 * Byte-level helpers shared by every attachment type: local file access,
 * AES-GCM envelope encryption, and base64/byte conversions.
 *
 * All media leaves the device as ciphertext; the key and nonce travel inside
 * the end-to-end encrypted message payload (see `payload.ts`).
 */

import { File, Paths } from "expo-file-system";

export type EncryptedBlob = {
  ciphertext: Uint8Array;
  key: string;
  nonce: string;
};

export function randomBytes(length: number): Uint8Array {
  const result = new Uint8Array(length);
  crypto.getRandomValues(result);
  return result;
}

export function bytesToB64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)),
    );
  }
  return btoa(binary);
}

export function b64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** Copies into a fresh ArrayBuffer so TS's ArrayBufferLike never leaks in. */
export function asBufferSource(value: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy.buffer;
}

export async function encryptBlob(plaintext: Uint8Array): Promise<EncryptedBlob> {
  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
  const nonce = randomBytes(12);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: asBufferSource(nonce) },
      key,
      asBufferSource(plaintext),
    ),
  );
  const rawKey = new Uint8Array(await crypto.subtle.exportKey("raw", key));
  return {
    ciphertext,
    key: bytesToB64(rawKey),
    nonce: bytesToB64(nonce),
  };
}

export async function decryptBlob(
  ciphertext: Uint8Array,
  keyB64: string,
  nonceB64: string,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    asBufferSource(b64ToBytes(keyB64)),
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: asBufferSource(b64ToBytes(nonceB64)) },
      key,
      asBufferSource(ciphertext),
    ),
  );
}

export async function readLocalBytes(uri: string): Promise<Uint8Array> {
  const file = new File(uri);
  if (!file.exists) {
    throw new Error("That file is no longer available on this device.");
  }
  return await file.bytes();
}

/** Writes bytes into the cache directory and returns a playable file URI. */
export async function writeCacheFile(bytes: Uint8Array, name: string): Promise<string> {
  const safeName = name.replace(/[^\w.-]+/g, "_") || "attachment";
  const file = new File(Paths.cache, safeName);
  file.create({ overwrite: true, intermediates: true });
  await file.write(bytes);
  return file.uri;
}

export function deleteCacheFile(uri: string | null | undefined) {
  if (!uri || !uri.startsWith("file:")) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Cache cleanup is best effort.
  }
}

export function dataUri(bytes: Uint8Array, mime: string): string {
  return `data:${mime};base64,${bytesToB64(bytes)}`;
}

/** Reads the plaintext bytes behind an already-decrypted media reference. */
export async function decryptToBytes(
  ciphertext: Uint8Array,
  key: string,
  nonce: string,
): Promise<Uint8Array> {
  return decryptBlob(ciphertext, key, nonce);
}
