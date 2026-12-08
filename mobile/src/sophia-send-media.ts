/**
 * send_media: turn a Sophia-generated image or video into a normal chat
 * attachment. The phone downloads the file over the authenticated media
 * route, then hands it to the same `prepareNativeChatMediaPlaintext` used for
 * gallery photos and videos: encrypted on the device, ciphertext uploaded,
 * and the returned payload sent through the E2EE thread. The server that made
 * the media never sees the chat keys.
 */

import type { PreparedNativeChatMedia } from "./prepare-chat-media-validate";
import type { SophiaMedia } from "./sophia-agent-api";

export type SendMediaDeps = {
  download: (mediaId: string) => Promise<{ bytes: Uint8Array; mime: string }>;
  prepare: (conversationId: string, media: PreparedNativeChatMedia) => Promise<string>;
};

const IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

/** Build the attachment for a generated media item (pure, apart from the injected deps). */
export function attachmentFor(media: SophiaMedia, bytes: Uint8Array, mime: string, caption: string): PreparedNativeChatMedia {
  const type = (mime || media.mime || "").split(";")[0]!.trim().toLowerCase();
  const asset = { uri: `sophia-media://${media.id}`, bytes, fileName: `sophia-${media.id}` };
  if (media.kind === "video") {
    return {
      kind: "video",
      asset: { ...asset, mime: type.startsWith("video/") ? type : "video/mp4", duration: media.durationSeconds && media.durationSeconds > 0 ? media.durationSeconds : 6 },
      caption,
    };
  }
  return { kind: "photo", asset: { ...asset, mime: IMAGE_MIMES.has(type) ? type : media.mime ?? "image/jpeg" }, caption };
}

export async function encodeGeneratedMedia(conversationId: string, media: SophiaMedia, caption: string, deps: SendMediaDeps): Promise<string> {
  if (media.status !== "ready") throw new Error(`The ${media.kind} isn't ready yet.`);
  if (!media.sendable) throw new Error(`The ${media.kind} is too large to send in a chat.`);
  const file = await deps.download(media.id);
  if (file.bytes.byteLength === 0) throw new Error(`The ${media.kind} download was empty; it may have expired.`);
  return deps.prepare(conversationId, attachmentFor(media, file.bytes, file.mime, caption.trim()));
}
