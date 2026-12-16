/**
 * Sends a forwarded copy of a message to one chat, end to end encrypted.
 *
 * 1. Each attachment is downloaded from the source chat, decrypted and encrypted again with a new
 *    key on this phone (rekeyCiphertext), then uploaded into the destination chat.
 * 2. The message is marked forwarded and sent like any new message: pairwise-encrypted for every
 *    device in a one-to-one chat, or as an MLS application message in a group.
 */
import { forwardContent, markForwarded, mediaRefs, withMediaRefs, type MediaRef } from "../../frontend/lib/forwarding";
import { parseChatPayload } from "../../frontend/lib/chat-payload";
import { rekeyCiphertext } from "../../frontend/lib/crypto/rekey";
import { encryptOutgoing, isUnlocked, storeSentMessage } from "../../frontend/lib/session";
import { api, type Conversation } from "./api";
import { sendGroupHeadless } from "./group-sync";
import { readRemoteCiphertext, uploadCiphertextFile } from "./media-cache";
import { threadHandle } from "./thread-bridge";

function uploadKind(plaintext: string): "photo" | "video" | "voice" | "file" {
  const type = parseChatPayload(plaintext).type;
  if (type === "video") return "video";
  if (type === "voice") return "voice";
  if (type === "file") return "file";
  return "photo";
}

/** Re-keys and re-uploads attachments once per destination, so no two chats share a key. */
async function moveAttachments(sourceConversationId: string, plaintext: string, target: Conversation): Promise<string> {
  const refs = mediaRefs(plaintext);
  if (!refs.length) return plaintext;
  const kind = uploadKind(plaintext);
  const moved = new Map<string, MediaRef>();
  for (const ref of refs) {
    const { downloadUrl } = await api.mediaDownload(sourceConversationId, ref.id);
    const ciphertext = await readRemoteCiphertext(downloadUrl, ref.bytes, ref.bytes);
    const fresh = await rekeyCiphertext(ciphertext, ref.k, ref.n);
    const upload = await api.mediaUpload(target.id, fresh.ciphertext.byteLength, kind);
    await uploadCiphertextFile(upload.uploadUrl, upload.headers, fresh.ciphertext);
    moved.set(ref.id, { id: upload.mediaId, k: fresh.key, n: fresh.nonce, bytes: fresh.ciphertext.byteLength });
  }
  return withMediaRefs(plaintext, moved);
}

export async function forwardMessage(source: { conversationId: string; plaintext: string }, target: Conversation) {
  if (!isUnlocked()) throw new Error("Unlock this device to forward messages.");
  const content = forwardContent(source.plaintext);
  if (!content) throw new Error("This message can't be forwarded.");
  const plaintext = markForwarded(await moveAttachments(source.conversationId, content, target));
  // If that chat is open (for example, forwarding into the chat you're in), use its own send path.
  const handle = threadHandle(target.id);
  if (handle && !handle.isLocked()) {
    await handle.send(plaintext);
    return;
  }
  if (target.type === "DIRECT") {
    const payload = await encryptOutgoing(target.id, plaintext);
    const result = await api.sendMessage(target.id, payload);
    await storeSentMessage({ id: result.logicalMessageId, conversationId: target.id, plaintext, createdAt: result.createdAt });
    return;
  }
  await sendGroupHeadless(target, plaintext);
}
