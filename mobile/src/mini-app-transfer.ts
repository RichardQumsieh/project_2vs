import {
  MINI_APP_FILE_MAX_BYTES, encodeMiniAppFileRef, encodeMiniAppPayload, miniAppFromAttachmentText, miniAppNeedsAttachment,
  type MiniAppDefinition, type MiniAppFileRef,
} from "../../frontend/lib/living/ui-spec";

/**
 * Small mini-apps travel inline (PM1APP:). Bigger ones are encrypted on-device as a UTF-8 .txt
 * attachment, uploaded through the same E2EE media pipeline as any file, and the chat message
 * carries only a card (PM1APPF:) with the attachment's id, key and nonce. No new server route.
 */
export type MiniAppTransferDeps = {
  encrypt: (bytes: Uint8Array, fileName: string) => Promise<{ ciphertext: Uint8Array; key: string; nonce: string }>;
  upload: (conversationId: string, ciphertext: Uint8Array) => Promise<string>;
  download: (conversationId: string, mediaId: string, expectedBytes: number, maxBytes: number) => Promise<Uint8Array>;
  decrypt: (ciphertext: Uint8Array, key: string, nonce: string) => Promise<Uint8Array>;
};

export function miniAppFileName(app: Pick<MiniAppDefinition, "id">) {
  return ("mini-app-" + app.id).replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 60) + ".txt";
}

export async function miniAppChatPlaintext(deps: MiniAppTransferDeps, conversationId: string, app: MiniAppDefinition): Promise<string> {
  if (!miniAppNeedsAttachment(app)) return encodeMiniAppPayload(app);
  const bytes = new TextEncoder().encode(JSON.stringify(app));
  if (bytes.byteLength > MINI_APP_FILE_MAX_BYTES) throw new Error("This mini-app is too large to share.");
  const encrypted = await deps.encrypt(bytes, miniAppFileName(app));
  const mediaId = await deps.upload(conversationId, encrypted.ciphertext);
  const ref: MiniAppFileRef = {
    v: 1, id: app.id, name: app.name, emoji: app.emoji,
    ...(app.description ? { description: app.description } : {}),
    ...(app.author ? { author: app.author } : {}),
    file: { id: mediaId, k: encrypted.key, n: encrypted.nonce, bytes: encrypted.ciphertext.byteLength },
  };
  return encodeMiniAppFileRef(ref);
}

const cache = new Map<string, Promise<MiniAppDefinition>>();

export function loadMiniAppAttachment(deps: MiniAppTransferDeps, conversationId: string, ref: MiniAppFileRef): Promise<MiniAppDefinition> {
  const key = conversationId + ":" + ref.file.id;
  const cached = cache.get(key);
  if (cached) return cached;
  const task = (async () => {
    const ciphertext = await deps.download(conversationId, ref.file.id, ref.file.bytes, MINI_APP_FILE_MAX_BYTES + 16);
    const plaintext = await deps.decrypt(ciphertext, ref.file.k, ref.file.n);
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
    } catch {
      throw new Error("The mini-app attachment is not valid text.");
    }
    const result = miniAppFromAttachmentText(text, ref);
    if (!result.ok) throw new Error(result.error);
    return result.app;
  })();
  cache.set(key, task);
  task.catch(() => cache.delete(key)); // a failed download can be retried
  return task;
}
