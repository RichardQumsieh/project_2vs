import { asBufferSource, bytesToB64, b64ToBytes, randomBytes } from "./bytes";

/**
 * Re-encrypts an attachment under a brand-new AES-256-GCM key and nonce, on the device.
 * Used when forwarding: the copy in the destination chat shares no key or ciphertext with the
 * original, so the server can't link the two and the original key never leaves its chat.
 */
export async function rekeyCiphertext(ciphertext: Uint8Array, keyB64: string, nonceB64: string): Promise<{ ciphertext: Uint8Array; key: string; nonce: string }> {
  const oldKey = await crypto.subtle.importKey("raw", asBufferSource(b64ToBytes(keyB64)), { name: "AES-GCM" }, false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: asBufferSource(b64ToBytes(nonceB64)) }, oldKey, asBufferSource(ciphertext)));
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const nonce = randomBytes(12);
  const next = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: asBufferSource(nonce) }, key, asBufferSource(plain)));
  plain.fill(0);
  return { ciphertext: next, key: bytesToB64(new Uint8Array(await crypto.subtle.exportKey("raw", key))), nonce: bytesToB64(nonce) };
}
