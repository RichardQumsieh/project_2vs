import { api } from "./api";
import { decryptAesGcmBytes } from "./media-bytes";
import { readRemoteCiphertext } from "./media-cache";
import { loadMiniAppAttachment, miniAppChatPlaintext, type MiniAppTransferDeps } from "./mini-app-transfer";
import { prepareNativeFileAttachment, uploadEncryptedFileCiphertext } from "./prepare-chat-media";
import type { MiniAppDefinition, MiniAppFileRef } from "../../frontend/lib/living/ui-spec";

const nativeDeps: MiniAppTransferDeps = {
  encrypt: (bytes, fileName) => prepareNativeFileAttachment(bytes, fileName),
  upload: (conversationId, ciphertext) => uploadEncryptedFileCiphertext(conversationId, ciphertext),
  download: async (conversationId, mediaId, expectedBytes, maxBytes) => {
    const { downloadUrl } = await api.mediaDownload(conversationId, mediaId);
    return readRemoteCiphertext(downloadUrl, expectedBytes, maxBytes);
  },
  decrypt: decryptAesGcmBytes,
};

/** The plaintext to send for this app in this chat (inline, or an encrypted attachment card). */
export function nativeMiniAppPlaintext(conversationId: string, app: MiniAppDefinition) {
  return miniAppChatPlaintext(nativeDeps, conversationId, app);
}

export function nativeLoadMiniApp(conversationId: string, ref: MiniAppFileRef) {
  return loadMiniAppAttachment(nativeDeps, conversationId, ref);
}
