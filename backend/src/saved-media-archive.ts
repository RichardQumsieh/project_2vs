/**
 * Durable copies of Sophia media (images and videos).
 *
 * Uses Backblaze B2 / S3 via MEDIA_S3_* (falling back to B2_*) when configured,
 * otherwise falls back gracefully to the database / local disk.
 */

import { b2Configured, mediaS3Configured } from "./env.js";
import { createLiveMediaVault } from "./media-vault.js";

export type SavedArchive = {
  /** True when S3/Backblaze (MEDIA_S3_* or B2_*) is configured on this server. */
  remote: boolean;
  put(key: string, bytes: Uint8Array, mime: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
};

export const b2SavedArchive: SavedArchive = {
  get remote() {
    return mediaS3Configured || b2Configured;
  },
  async put(key, bytes, mime) {
    const vault = createLiveMediaVault();
    if (vault.backend !== "s3") throw new Error("Remote media storage is not configured.");
    await vault.uploadBuffer(key, bytes, mime);
  },
  async get(key) {
    const vault = createLiveMediaVault();
    if (vault.backend !== "s3" || !vault.readBuffer) return null;
    return vault.readBuffer(key);
  },
  async delete(key) {
    const vault = createLiveMediaVault();
    if (vault.backend !== "s3") return;
    await vault.deleteObject(key);
  },
};

/** Archive that never uses remote storage (tests, or servers without B2/S3). */
export const databaseOnlyArchive: SavedArchive = {
  remote: false,
  async put() {
    throw new Error("Remote media storage is not configured.");
  },
  async get() {
    return null;
  },
  async delete() {},
};

export function savedObjectKey(userId: string, mediaId: string) {
  return "sophia-saved/" + userId + "/" + mediaId;
}

/** Saved items never expire; expiresAt holds this far-future date while saved. */
export const SAVED_FOREVER = new Date("9999-12-31T00:00:00.000Z");
