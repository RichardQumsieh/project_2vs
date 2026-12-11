import type { StudioShareRef } from "../../frontend/lib/studio/spec";
import { api } from "./api";
import { decryptAesGcmBytes } from "./media-bytes";
import { readRemoteCiphertext } from "./media-cache";
import type { MiniAppTransferDeps } from "./mini-app-transfer";
import { prepareNativeFileAttachment, uploadEncryptedFileCiphertext } from "./prepare-chat-media";
import { loadStudioShare, studioSharePlaintext } from "./studio-transfer";
import type { StudioFiles } from "../../frontend/lib/studio/spec";

const nativeDeps: MiniAppTransferDeps = {
  encrypt: (bytes, fileName) => prepareNativeFileAttachment(bytes, fileName),
  upload: (conversationId, ciphertext) => uploadEncryptedFileCiphertext(conversationId, ciphertext),
  download: async (conversationId, mediaId, expectedBytes, maxBytes) => {
    const { downloadUrl } = await api.mediaDownload(conversationId, mediaId);
    return readRemoteCiphertext(downloadUrl, expectedBytes, maxBytes);
  },
  decrypt: decryptAesGcmBytes,
};

export function nativeStudioSharePlaintext(conversationId: string, app: { id: string; name: string; emoji: string; description?: string; version: number; files: StudioFiles }) {
  return studioSharePlaintext(nativeDeps, conversationId, app);
}

export function nativeLoadStudioShare(conversationId: string, ref: StudioShareRef) {
  return loadStudioShare(nativeDeps, conversationId, ref);
}
