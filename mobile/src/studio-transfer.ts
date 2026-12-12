import {
  encodeStudioShare, isSketch3dFiles, parseStudioBundle, studioBundleBytes, utf8Bytes,
  type StudioBundle, type StudioFiles, type StudioShareRef,
} from "../../frontend/lib/studio/spec";
import type { MiniAppTransferDeps } from "./mini-app-transfer";

/**
 * Sharing a Studio app: the whole bundle (every file of the current version) is encrypted on the
 * phone and uploaded through the normal E2EE attachment pipeline as one UTF-8 .txt file; the chat
 * message only carries a small PM1STU: card with the attachment id, key and nonce. The server's
 * file limit is 450 MB and a bundle is at most 8 MB, so no chunking is needed.
 */

export const STUDIO_SHARE_WARN_BYTES = 2_000_000;
export const STUDIO_SHARE_MAX_BYTES = 450_000_000;

export function studioShareFileName(id: string) {
  return ("studio-" + id).replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 60) + ".txt";
}

export function studioBundleText(input: { id: string; name: string; emoji: string; description?: string; version: number; files: StudioFiles }) {
  const bundle: StudioBundle = { v: 1, id: input.id, name: input.name, emoji: input.emoji, ...(input.description ? { description: input.description } : {}), version: input.version, files: input.files };
  return JSON.stringify(bundle);
}

export async function studioSharePlaintext(deps: MiniAppTransferDeps, conversationId: string, app: { id: string; name: string; emoji: string; description?: string; version: number; files: StudioFiles }) {
  const text = studioBundleText(app);
  if (utf8Bytes(text) > STUDIO_SHARE_MAX_BYTES) throw new Error("This app is too large to share.");
  const bytes = new TextEncoder().encode(text);
  const encrypted = await deps.encrypt(bytes, studioShareFileName(app.id));
  const mediaId = await deps.upload(conversationId, encrypted.ciphertext);
  const ref: StudioShareRef = {
    v: 1, id: app.id, name: app.name.slice(0, 60), emoji: app.emoji || "🧩", version: app.version, bytes: studioBundleBytes(app.files),
    ...(app.description ? { description: app.description.slice(0, 200) } : {}),
    ...(isSketch3dFiles(app.files) ? { kind: "sketch3d" as const } : {}),
    file: { id: mediaId, k: encrypted.key, n: encrypted.nonce, bytes: encrypted.ciphertext.byteLength },
  };
  return encodeStudioShare(ref);
}

const cache = new Map<string, Promise<StudioBundle>>();

export function loadStudioShare(deps: MiniAppTransferDeps, conversationId: string, ref: StudioShareRef): Promise<StudioBundle> {
  const key = conversationId + ":" + ref.file.id;
  const cached = cache.get(key);
  if (cached) return cached;
  const task = (async () => {
    const ciphertext = await deps.download(conversationId, ref.file.id, ref.file.bytes, STUDIO_SHARE_MAX_BYTES + 16);
    const plaintext = await deps.decrypt(ciphertext, ref.file.k, ref.file.n);
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plaintext));
    } catch {
      throw new Error("This Studio app could not be read.");
    }
    const result = parseStudioBundle(parsed);
    if (!result.ok) throw new Error(result.error);
    if (result.bundle.id !== ref.id) throw new Error("This Studio app does not match its card.");
    return result.bundle;
  })();
  cache.set(key, task);
  task.catch(() => cache.delete(key));
  return task;
}
