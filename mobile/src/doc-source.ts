import { deleteAsync } from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { api } from "./api";
import { withExternalActivity } from "./app-lock";
import { decryptAesGcmBytes } from "./media-bytes";
import { readRemoteCiphertext, writeDecryptedFile } from "./media-cache";

export type AttachmentRef = { id: string; bytes: number; k: string; n: string };

/** Downloads the ciphertext and decrypts it in memory. Nothing is written to disk. */
export async function loadDecryptedAttachment(conversationId: string, ref: AttachmentRef, maxBytes = 450_000_016): Promise<Uint8Array> {
  const { downloadUrl } = await api.mediaDownload(conversationId, ref.id);
  const ciphertext = await readRemoteCiphertext(downloadUrl, ref.bytes, maxBytes);
  return decryptAesGcmBytes(ciphertext, ref.k, ref.n);
}

/**
 * Tracks decrypted copies written for "Open in another app" so they can be removed when the
 * viewer closes (the cache sweeper is only a backstop).
 */
export function createTempFileTracker() {
  const uris: string[] = [];
  return {
    async shareDecrypted(bytes: Uint8Array, name: string, mime: string) {
      const uri = await writeDecryptedFile(bytes, name);
      uris.push(uri);
      if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing is not available on this device.");
      await withExternalActivity(() => Sharing.shareAsync(uri, { mimeType: mime, dialogTitle: name }));
    },
    async cleanup() {
      const pending = uris.splice(0, uris.length);
      await Promise.all(pending.flatMap((uri) => [deleteAsync(uri, { idempotent: true }), deleteAsync(uri + ".exp", { idempotent: true })]).map((p) => p.catch(() => undefined)));
    },
  };
}
