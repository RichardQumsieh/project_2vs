/**
 * Sophia media jobs: create, poll, store and list generated images and videos.
 * The prompt is encrypted at rest; files live in a MediaStore until they expire.
 */

import type { prisma } from "./db.js";
import { consumeRateLimit, pruneRateLimits, type RateBucket } from "./rate-limit.js";
import { decryptMemoryText, encryptMemoryText } from "./sophia-memory.js";
import {
  MEDIA_ERROR_COPY,
  MEDIA_LIMITS,
  MediaError,
  type AspectRatio,
  type MediaKind,
  type MediaProvider,
  type MediaStore,
} from "./sophia-media.js";

type Db = typeof prisma;

export type MediaRow = {
  id: string;
  userId: string;
  kind: string;
  status: string;
  progress: number;
  promptCiphertext: string;
  provider: string;
  model: string;
  providerRequestId: string | null;
  mime: string | null;
  bytes: number | null;
  durationSeconds: number | null;
  error: string | null;
  saved: boolean;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

export type MediaView = {
  id: string;
  kind: MediaKind;
  status: "pending" | "ready" | "failed";
  progress: number;
  prompt: string;
  mime: string | null;
  bytes: number | null;
  durationSeconds: number | null;
  error: string | null;
  saved: boolean;
  /** False when the file is bigger than the encrypted chat attachment limit. */
  sendable: boolean;
  fileUrl: string | null;
  expiresAt: string;
  createdAt: string;
};

export type MediaDeps = {
  db: Db;
  store: MediaStore;
  provider: MediaProvider | null;
  key: string;
  buckets: Map<string, RateBucket>;
  now?: () => number;
};

const HOUR = 60 * 60 * 1000;

export function mediaView(row: MediaRow, key: string): MediaView {
  let prompt = "";
  try {
    prompt = decryptMemoryText(row.promptCiphertext, key);
  } catch {
    prompt = "";
  }
  const kind: MediaKind = row.kind === "video" ? "video" : "image";
  const status = row.status === "ready" || row.status === "failed" ? row.status : "pending";
  const limit = kind === "video" ? MEDIA_LIMITS.maxVideoBytes : MEDIA_LIMITS.maxImageBytes;
  return {
    id: row.id,
    kind,
    status,
    progress: status === "ready" ? 100 : row.progress,
    prompt,
    mime: row.mime,
    bytes: row.bytes,
    durationSeconds: row.durationSeconds,
    error: row.error,
    saved: row.saved,
    sendable: status === "ready" && (row.bytes ?? 0) > 0 && (row.bytes ?? 0) <= limit,
    fileUrl: status === "ready" ? `/sophia/media/${row.id}/file` : null,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

function requireProvider(deps: MediaDeps, kind: MediaKind): MediaProvider {
  if (!deps.provider) throw new MediaError("media_unconfigured", MEDIA_ERROR_COPY.media_unconfigured);
  if (!deps.provider.supports(kind)) throw new MediaError("media_unsupported", MEDIA_ERROR_COPY.media_unsupported);
  return deps.provider;
}

function takeQuota(deps: MediaDeps, userId: string, kind: MediaKind) {
  const now = deps.now?.() ?? Date.now();
  pruneRateLimits(deps.buckets, HOUR, now);
  const limit = kind === "video" ? MEDIA_LIMITS.videosPerHour : MEDIA_LIMITS.imagesPerHour;
  const result = consumeRateLimit(deps.buckets, `sophia-media:${kind}:${userId}`, limit, HOUR, now);
  if (!result.ok) throw new MediaError("media_rate_limited", `You can make up to ${limit} ${kind}s an hour. Try again later.`);
}

function expiry(deps: MediaDeps, saved = false) {
  return new Date((deps.now?.() ?? Date.now()) + (saved ? MEDIA_LIMITS.savedTtlHours : MEDIA_LIMITS.ttlHours) * HOUR);
}

export async function generateImageMedia(deps: MediaDeps, userId: string, input: { prompt: string; aspectRatio?: AspectRatio }): Promise<MediaView> {
  const provider = requireProvider(deps, "image");
  takeQuota(deps, userId, "image");
  const result = await provider.generateImage({ prompt: input.prompt, aspectRatio: input.aspectRatio, user: userId });
  if (result.bytes.byteLength > MEDIA_LIMITS.maxDownloadBytes) throw new MediaError("media_too_large", MEDIA_ERROR_COPY.media_too_large);
  const row = await deps.db.sophiaMedia.create({
    data: {
      userId,
      kind: "image",
      status: "ready",
      progress: 100,
      promptCiphertext: encryptMemoryText(input.prompt, deps.key),
      provider: provider.id,
      model: result.model,
      mime: result.mime,
      bytes: result.bytes.byteLength,
      expiresAt: expiry(deps),
    },
  });
  await deps.store.put(row.id, result.bytes);
  return mediaView(row as MediaRow, deps.key);
}

export async function startVideoMedia(
  deps: MediaDeps,
  userId: string,
  input: { prompt: string; durationSeconds?: number; aspectRatio?: AspectRatio; fromMediaId?: string },
): Promise<MediaView> {
  const provider = requireProvider(deps, "video");
  const duration = Math.max(MEDIA_LIMITS.minVideoSeconds, Math.min(MEDIA_LIMITS.maxVideoSeconds, Math.round(input.durationSeconds ?? MEDIA_LIMITS.defaultVideoSeconds)));
  let image: { bytes: Uint8Array; mime: string } | undefined;
  if (input.fromMediaId) {
    const source = await deps.db.sophiaMedia.findFirst({ where: { id: input.fromMediaId, userId, kind: "image", status: "ready" } });
    const bytes = source ? await deps.store.get(source.id) : null;
    if (!source || !bytes) throw new MediaError("media_failed", "That source image is gone or not ready; generate a new one first.");
    image = { bytes, mime: source.mime ?? "image/jpeg" };
  }
  takeQuota(deps, userId, "video");
  const started = await provider.startVideo({ prompt: input.prompt, durationSeconds: duration, aspectRatio: input.aspectRatio, image, user: userId });
  const row = await deps.db.sophiaMedia.create({
    data: {
      userId,
      kind: "video",
      status: "pending",
      progress: 0,
      promptCiphertext: encryptMemoryText(input.prompt, deps.key),
      provider: provider.id,
      model: started.model,
      providerRequestId: started.requestId,
      durationSeconds: duration,
      expiresAt: expiry(deps),
    },
  });
  return mediaView(row as MediaRow, deps.key);
}

const lastPoll = new Map<string, number>();

/** Bring a pending video up to date with the provider (at most every 2.5 s per item). */
export async function refreshMedia(deps: MediaDeps, row: MediaRow): Promise<MediaRow> {
  if (row.status !== "pending" || row.kind !== "video" || !row.providerRequestId) return row;
  const now = deps.now?.() ?? Date.now();
  if (now - (lastPoll.get(row.id) ?? 0) < 2500) return row;
  lastPoll.set(row.id, now);
  if (!deps.provider) return row;
  let poll;
  try {
    poll = await deps.provider.pollVideo(row.providerRequestId);
  } catch (error) {
    if (error instanceof MediaError && error.code !== "media_failed") {
      return await deps.db.sophiaMedia.update({ where: { id: row.id }, data: { status: "failed", error: error.message } }) as MediaRow;
    }
    return row; // transient: try again next poll
  }
  if (poll.status === "pending") {
    if (poll.progress === row.progress) return row;
    return await deps.db.sophiaMedia.update({ where: { id: row.id }, data: { progress: poll.progress } }) as MediaRow;
  }
  if (poll.status === "failed") {
    lastPoll.delete(row.id);
    return await deps.db.sophiaMedia.update({ where: { id: row.id }, data: { status: "failed", error: poll.message } }) as MediaRow;
  }
  try {
    const file = await deps.provider.download(poll.url);
    await deps.store.put(row.id, file.bytes);
    lastPoll.delete(row.id);
    return await deps.db.sophiaMedia.update({
      where: { id: row.id },
      data: {
        status: "ready",
        progress: 100,
        mime: file.mime.startsWith("video/") ? file.mime : "video/mp4",
        bytes: file.bytes.byteLength,
        durationSeconds: poll.durationSeconds ?? row.durationSeconds,
      },
    }) as MediaRow;
  } catch (error) {
    return await deps.db.sophiaMedia.update({
      where: { id: row.id },
      data: { status: "failed", error: error instanceof Error ? error.message : "The finished video could not be downloaded." },
    }) as MediaRow;
  }
}

export async function getMedia(deps: MediaDeps, userId: string, id: string): Promise<MediaRow | null> {
  const row = await deps.db.sophiaMedia.findFirst({ where: { id, userId } }) as MediaRow | null;
  if (!row) return null;
  return refreshMedia(deps, row);
}

export async function listMedia(deps: MediaDeps, userId: string, take = 30): Promise<MediaView[]> {
  const now = new Date(deps.now?.() ?? Date.now());
  const expired = await deps.db.sophiaMedia.findMany({ where: { userId, expiresAt: { lt: now } }, select: { id: true } });
  if (expired.length > 0) {
    for (const item of expired) await deps.store.delete(item.id).catch(() => undefined);
    await deps.db.sophiaMedia.deleteMany({ where: { id: { in: expired.map((item) => item.id) } } });
  }
  const rows = await deps.db.sophiaMedia.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take }) as MediaRow[];
  return rows.map((row) => mediaView(row, deps.key));
}

export async function saveMedia(deps: MediaDeps, userId: string, id: string, saved: boolean) {
  const row = await deps.db.sophiaMedia.findFirst({ where: { id, userId } });
  if (!row) return null;
  const updated = await deps.db.sophiaMedia.update({ where: { id }, data: { saved, expiresAt: expiry(deps, saved) } });
  return mediaView(updated as MediaRow, deps.key);
}

export async function deleteMedia(deps: MediaDeps, userId: string, id: string) {
  const deleted = await deps.db.sophiaMedia.deleteMany({ where: { id, userId } });
  if (deleted.count > 0) await deps.store.delete(id).catch(() => undefined);
  return deleted.count > 0;
}

/** A compact, model-facing description of a media item. */
export function mediaToolData(view: MediaView) {
  return {
    media_id: view.id,
    kind: view.kind,
    status: view.status,
    progress: view.progress,
    sendable: view.sendable,
    ...(view.bytes ? { size_mb: Math.round((view.bytes / 1_000_000) * 10) / 10 } : {}),
    ...(view.durationSeconds ? { duration_seconds: view.durationSeconds } : {}),
    ...(view.error ? { error: view.error } : {}),
  };
}
