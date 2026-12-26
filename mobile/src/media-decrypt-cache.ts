import { useEffect, useState } from "react";
import { api } from "./api";
import { decryptAesGcmBytes, extensionForMime, sanitizeCacheFileName } from "./media-bytes";
import { readRemoteCiphertext, writeDecryptedFile } from "./media-cache";

const resolvedUris = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();

export function getCachedDecryptedUri(mediaId: string): string | null {
  return resolvedUris.get(mediaId) ?? null;
}

export async function resolveDecryptedMedia(input: {
  conversationId: string;
  mediaId: string;
  bytes: number;
  maxBytes: number;
  key: string;
  nonce: string;
  fileName: string;
}): Promise<string> {
  const existing = resolvedUris.get(input.mediaId);
  if (existing) return existing;
  const pending = inflight.get(input.mediaId);
  if (pending) return pending;

  const task = (async () => {
    const { downloadUrl } = await api.mediaDownload(input.conversationId, input.mediaId);
    const ciphertext = await readRemoteCiphertext(downloadUrl, input.bytes, input.maxBytes);
    const plaintext = await decryptAesGcmBytes(ciphertext, input.key, input.nonce);
    const uri = await writeDecryptedFile(plaintext, sanitizeCacheFileName(input.fileName));
    resolvedUris.set(input.mediaId, uri);
    return uri;
  })().finally(() => {
    inflight.delete(input.mediaId);
  });

  inflight.set(input.mediaId, task);
  return task;
}

export function useDecryptedMedia(input: {
  conversationId: string;
  mediaId: string;
  bytes: number;
  maxBytes: number;
  key: string;
  nonce: string;
  mime: string;
  prefix: "photo" | "video" | "voice";
}) {
  const cached = resolvedUris.get(input.mediaId) ?? null;
  const [uri, setUri] = useState<string | null>(cached);
  const [phase, setPhase] = useState<"loading" | "ready" | "failed">(cached ? "ready" : "loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    const hit = resolvedUris.get(input.mediaId);
    if (hit) {
      setUri(hit);
      setPhase("ready");
      return;
    }
    setPhase("loading");
    setUri(null);
    void resolveDecryptedMedia({
      conversationId: input.conversationId,
      mediaId: input.mediaId,
      bytes: input.bytes,
      maxBytes: input.maxBytes,
      key: input.key,
      nonce: input.nonce,
      fileName: `${input.prefix}-${input.mediaId}.${extensionForMime(input.mime)}`,
    })
      .then((fileUri) => {
        if (!alive) return;
        setUri(fileUri);
        setPhase("ready");
      })
      .catch((error) => {
        console.warn("[sophia-mobile] decrypted media was not cached", error);
        if (alive) setPhase("failed");
      });
    return () => {
      alive = false;
    };
  }, [attempt, input.bytes, input.conversationId, input.key, input.maxBytes, input.mediaId, input.mime, input.nonce, input.prefix]);

  return { uri, phase, retry: () => setAttempt((value) => value + 1) };
}
