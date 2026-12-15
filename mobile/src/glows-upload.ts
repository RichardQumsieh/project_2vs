import { File, FileMode, Paths } from "expo-file-system";
import { EncodingType, FileSystemUploadType, readAsStringAsync, uploadAsync } from "expo-file-system/legacy";
import { glowsApi, type GlowUploadPlan } from "./glows-api";
import { planParts, remainingParts, type GlowPart } from "./glows-model";

const PARALLEL = 2;
const RETRIES = 4;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function fileSize(uri: string) {
  try {
    return new File(uri).size ?? 0;
  } catch {
    return 0;
  }
}

export function localFileSize(uri: string) {
  return fileSize(uri);
}

/**
 * Sends one part from disk: read just that byte range, stage it as a temp file and PUT it
 * straight to the signed bucket URL. Only one 16 MiB slice is ever in memory, so a 50 minute
 * video uploads without loading the whole file.
 */
async function sendPart(sourceUri: string, part: GlowPart, url: string): Promise<string> {
  const source = new File(sourceUri);
  const handle = source.open(FileMode.ReadOnly);
  const temp = new File(Paths.cache, "glow-part-" + Date.now() + "-" + part.partNumber + ".bin");
  try {
    handle.offset = part.start;
    const bytes = await handle.readBytes(part.end - part.start);
    temp.create({ overwrite: true, intermediates: true });
    temp.write(bytes);
  } finally {
    handle.close();
  }
  try {
    const result = await uploadAsync(url, temp.uri, { httpMethod: "PUT", uploadType: FileSystemUploadType.BINARY_CONTENT, headers: {} });
    if (result.status < 200 || result.status >= 300) throw new Error("Upload part " + part.partNumber + " failed (" + result.status + ")");
    const etag = result.headers.ETag ?? result.headers.etag ?? result.headers.Etag;
    if (!etag) throw new Error("The storage server did not confirm part " + part.partNumber);
    return etag;
  } finally {
    if (temp.exists) temp.delete();
  }
}

/**
 * Chunked, resumable upload. Asks the server which parts already landed (after a dropped
 * connection or an app restart), sends the rest two at a time with retries, then completes.
 */
export async function uploadGlowMedia(glowId: string, plan: GlowUploadPlan, uri: string, onProgress: (fraction: number) => void, signal?: { cancelled: boolean }) {
  if (!plan) return;
  if (plan.mode === "inline") {
    const base64 = await readAsStringAsync(uri, { encoding: EncodingType.Base64 });
    onProgress(0.5);
    await glowsApi.uploadInline(glowId, base64);
    onProgress(1);
    return;
  }
  const size = fileSize(uri);
  if (!size) throw new Error("This file can't be read.");
  const parts = planParts(size, plan.partBytes);
  const etags = new Map<number, string>();
  let doneBytes = 0;
  try {
    for (const part of (await glowsApi.uploadedParts(glowId)).parts) {
      const planned = parts.find((p) => p.partNumber === part.partNumber);
      if (planned && part.size === planned.end - planned.start) {
        etags.set(part.partNumber, part.etag);
        doneBytes += part.size;
      }
    }
  } catch {
    // A fresh upload has nothing to resume.
  }
  onProgress(doneBytes / size);
  const queue = remainingParts(parts, etags.keys());
  const urls = new Map<number, string>();
  async function urlFor(part: GlowPart) {
    if (!urls.has(part.partNumber)) {
      const batch = queue.filter((p) => !urls.has(p.partNumber) && !etags.has(p.partNumber)).slice(0, 12).map((p) => p.partNumber);
      if (!batch.includes(part.partNumber)) batch.unshift(part.partNumber);
      for (const item of (await glowsApi.partUrls(glowId, batch.slice(0, 24))).parts) urls.set(item.partNumber, item.url);
    }
    return urls.get(part.partNumber)!;
  }
  let cursor = 0;
  async function worker() {
    while (cursor < queue.length) {
      if (signal?.cancelled) throw new Error("cancelled");
      const part = queue[cursor++]!;
      for (let attempt = 0; ; attempt += 1) {
        try {
          etags.set(part.partNumber, await sendPart(uri, part, await urlFor(part)));
          doneBytes += part.end - part.start;
          onProgress(Math.min(0.99, doneBytes / size));
          break;
        } catch (error) {
          if (signal?.cancelled || attempt >= RETRIES) throw error;
          urls.delete(part.partNumber);
          await sleep(800 * 2 ** attempt);
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker));
  await glowsApi.complete(glowId, parts.map((part) => ({ partNumber: part.partNumber, etag: etags.get(part.partNumber)! })));
  onProgress(1);
}
