/**
 * Durable copies of Sophia media the person saved (bookmarked).
 *
 * Generated files normally live in temporary disk storage that a redeploy can wipe and
 * that the hourly sweep clears. When someone saves an item, its bytes are copied here:
 * to Backblaze B2 when the bucket is configured, otherwise into the database row.
 * Saved items never expire.
 */

import { b2Configured } from "./env.js";
import { deleteMediaObject, getMediaObject, putMediaObject } from "./media-storage.js";

export type SavedArchive = {
  /** True when Backblaze B2 is configured on this server. */
  remote: boolean;
  put(key: string, bytes: Uint8Array, mime: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
};

export const b2SavedArchive: SavedArchive = {
  get remote() {
    return b2Configured;
  },
  put: (key, bytes, mime) => putMediaObject(key, bytes, mime),
  get: (key) => getMediaObject(key),
  delete: (key) => deleteMediaObject(key),
};

/** Archive that never uses remote storage (tests, or servers without B2). */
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
