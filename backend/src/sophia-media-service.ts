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
import { SAVED_FOREVER, b2SavedArchive, savedObjectKey, type SavedArchive } from "./saved-media-archive.js";
import { recordMediaInLibrary } from "./sophia-library.js";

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
  savedObjectKey?: string | null;
  savedData?: Uint8Array | null;
  savedAt?: Date | null;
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
  /** When the item was saved; null for items that aren't saved. */
  savedAt: string | null;
  /** True when a saved item has a durable copy (B2 or the database). */
  durable: boolean;
};

export type MediaDeps = {
  db: Db;
  store: MediaStore;
  provider: MediaProvider | null;
  key: string;
  buckets: Map<string, RateBucket>;
  now?: () => number;
  /** Durable storage for saved items. Defaults to Backblaze B2 when configured, else the database. */
  archive?: SavedArchive;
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
    savedAt: row.saved && row.savedAt ? row.savedAt.toISOString() : null,
    durable: Boolean(row.saved && (row.savedObjectKey || row.savedAt)),
  };
}

function archiveOf(deps: MediaDeps): SavedArchive {
  return deps.archive ?? b2SavedArchive;
}

function hasDurableCopy(row: MediaRow) {
  return Boolean(row.savedObjectKey || row.savedData);
}

/**
 * Copy a saved item's bytes to durable storage. Returns the columns to store.
 * B2 first when configured; the database if B2 is off or the upload fails.
 */
async function makeDurable(deps: MediaDeps, row: MediaRow, bytes: Uint8Array) {
  const archive = archiveOf(deps);
  if (archive.remote) {
    const key = savedObjectKey(row.userId, row.id);
    try {
      await archive.put(key, bytes, row.mime ?? "application/octet-stream");
      return { savedObjectKey: key, savedData: null };
    } catch {
      // Fall back to the database so the saved item is still kept.
    }
  }
  return { savedObjectKey: null, savedData: Buffer.from(bytes) };
}

async function dropDurable(deps: MediaDeps, row: MediaRow) {
  if (row.savedObjectKey) await archiveOf(deps).delete(row.savedObjectKey).catch(() => undefined);
}

/** Bytes of a media item: temporary disk first, then the durable saved copy. */
export async function readMediaBytes(deps: MediaDeps, row: MediaRow): Promise<Uint8Array | null> {
  const disk = await deps.store.get(row.id).catch(() => null);
  if (disk) return disk;
  if (row.savedObjectKey) {
    const remote = await archiveOf(deps).get(row.savedObjectKey).catch(() => null);
    if (remote) return remote;
  }
  if (row.savedData && row.savedData.byteLength > 0) return new Uint8Array(row.savedData);
  return null;
}

/**
 * Saved items from before durable copies existed: copy them now if the file is still on disk,
 * and make sure they never expire.
 */
async function ensureDurable(deps: MediaDeps, row: MediaRow): Promise<MediaRow> {
  if (!row.saved) return row;
  const data: Record<string, unknown> = {};
  if (!hasDurableCopy(row)) {
    const bytes = await deps.store.get(row.id).catch(() => null);
    if (bytes) Object.assign(data, await makeDurable(deps, row, bytes), { savedAt: row.savedAt ?? row.updatedAt });
  }
  if (row.expiresAt.getTime() !== SAVED_FOREVER.getTime()) data.expiresAt = SAVED_FOREVER;
  if (Object.keys(data).length === 0) return row;
  return await deps.db.sophiaMedia.update({ where: { id: row.id }, data }) as MediaRow;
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
  let finalRow = row as MediaRow;
  const archive = archiveOf(deps);
  if (archive.remote) {
    const autoArchiveKey = savedObjectKey(userId, row.id);
    try {
      await archive.put(autoArchiveKey, result.bytes, result.mime);
      finalRow = await deps.db.sophiaMedia.update({
        where: { id: row.id },
        data: { savedObjectKey: autoArchiveKey },
      }) as MediaRow;
    } catch {
      // Graceful fallback: local MediaStore copy remains available
    }
  }
  await recordMediaInLibrary(finalRow, { db: deps.db, memoryKey: deps.key });
  return mediaView(finalRow, deps.key);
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
    const mime = file.mime.startsWith("video/") ? file.mime : "video/mp4";
    let autoArchiveKey: string | undefined;
    const archive = archiveOf(deps);
    if (archive.remote) {
      const candidateKey = savedObjectKey(row.userId, row.id);
      try {
        await archive.put(candidateKey, file.bytes, mime);
        autoArchiveKey = candidateKey;
      } catch {
        // Graceful fallback: local MediaStore copy remains available
      }
    }
    lastPoll.delete(row.id);
    const ready = await deps.db.sophiaMedia.update({
      where: { id: row.id },
      data: {
        status: "ready",
        progress: 100,
        mime,
        bytes: file.bytes.byteLength,
        durationSeconds: poll.durationSeconds ?? row.durationSeconds,
        ...(autoArchiveKey ? { savedObjectKey: autoArchiveKey } : {}),
      },
    }) as MediaRow;
    await recordMediaInLibrary(ready, { db: deps.db, memoryKey: deps.key });
    return ready;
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
  // Only drop expired items that have no lasting copy. Items with a cloud (B2) or database copy
  // stay, so they remain reachable from "My files" after the temporary window ends.
  const expired = await deps.db.sophiaMedia.findMany({
    where: { userId, saved: false, expiresAt: { lt: now }, savedObjectKey: null, savedData: null },
    select: { id: true },
  });
  if (expired.length > 0) {
    for (const item of expired) await deps.store.delete(item.id).catch(() => undefined);
    await deps.db.sophiaMedia.deleteMany({ where: { id: { in: expired.map((item) => item.id) } } });
  }
  const rows = await deps.db.sophiaMedia.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take }) as MediaRow[];
  return rows.map((row) => mediaView(row, deps.key));
}

/** Everything the person saved, newest save first. Saved items never expire. */
export async function listSavedMedia(deps: MediaDeps, userId: string, take = 200): Promise<MediaView[]> {
  const rows = await deps.db.sophiaMedia.findMany({ where: { userId, saved: true }, orderBy: { createdAt: "desc" }, take }) as MediaRow[];
  const out: MediaRow[] = [];
  for (const row of rows) out.push(await ensureDurable(deps, row));
  out.sort((a, b) => (b.savedAt ?? b.createdAt).getTime() - (a.savedAt ?? a.createdAt).getTime());
  return out.map((row) => mediaView(row, deps.key));
}

/** The row for the file route, promoting older saved items to durable storage on the way. */
export async function mediaForFile(deps: MediaDeps, userId: string, id: string): Promise<MediaRow | null> {
  const row = await deps.db.sophiaMedia.findFirst({ where: { id, userId } }) as MediaRow | null;
  if (!row) return null;
  return ensureDurable(deps, row);
}

export async function saveMedia(deps: MediaDeps, userId: string, id: string, saved: boolean) {
  const row = await deps.db.sophiaMedia.findFirst({ where: { id, userId } }) as MediaRow | null;
  if (!row) return null;
  if (saved) {
    if (row.saved && hasDurableCopy(row)) {
      const kept = await ensureDurable(deps, row);
      return mediaView(kept, deps.key);
    }
    const bytes = await readMediaBytes(deps, row);
    if (!bytes) throw new MediaError("media_not_found", "That file is no longer on the server, so it can't be saved.");
    const durable = await makeDurable(deps, row, bytes);
    const updated = await deps.db.sophiaMedia.update({
      where: { id },
      data: { saved: true, expiresAt: SAVED_FOREVER, savedAt: new Date(deps.now?.() ?? Date.now()), ...durable },
    });
    return mediaView(updated as MediaRow, deps.key);
  }
  // Unsave: restore normal expiry. Put the bytes back on disk if a redeploy or sweep removed them.
  if (row.saved) {
    const onDisk = await deps.store.get(id).catch(() => null);
    if (!onDisk) {
      const bytes = await readMediaBytes(deps, row);
      if (bytes) await deps.store.put(id, bytes).catch(() => undefined);
    }
    await dropDurable(deps, row);
  }
  const updated = await deps.db.sophiaMedia.update({
    where: { id },
    data: { saved: false, expiresAt: expiry(deps, false), savedObjectKey: null, savedData: null, savedAt: null },
  });
  return mediaView(updated as MediaRow, deps.key);
}

export async function deleteMedia(deps: MediaDeps, userId: string, id: string) {
  const row = await deps.db.sophiaMedia.findFirst({ where: { id, userId } }) as MediaRow | null;
  if (!row) return false;
  await deps.db.sophiaMedia.deleteMany({ where: { id, userId } });
  await deps.store.delete(id).catch(() => undefined);
  await dropDurable(deps, row);
  return true;
}

/**
 * Hourly cleanup. Temporary files older than the saved window are removed, except files that
 * belong to saved items (those also have a durable copy). Older saved rows are promoted to
 * durable storage while their files still exist.
 */
export async function sweepMedia(deps: MediaDeps, olderThanMs: number): Promise<number> {
  const saved = await deps.db.sophiaMedia.findMany({ where: { saved: true } }) as MediaRow[];
  for (const row of saved) await ensureDurable(deps, row).catch(() => undefined);
  return deps.store.sweep(olderThanMs, new Set(saved.map((row) => row.id)));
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
