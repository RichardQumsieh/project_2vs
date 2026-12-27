/**
 * Background long-video job pipeline:
 * - Estimates cost and reserves credits up front so a started job always finishes.
 * - Plans scenes via long-video-planner.
 * - Generates clips with bounded concurrency and per-clip retries.
 * - Persists every clip transition in Prisma so restarts resume from the last finished clip.
 * - Stitches with ffmpeg (+faststart) and uploads to the S3-compatible MediaVault (or disk fallback).
 * - Settles real credit usage on completion and refunds any unused reserve.
 */

import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { prisma } from "./db.js";
import { env } from "./env.js";
import { stitchClipsWithFfmpeg, type StitchResult } from "./long-video-ffmpeg.js";
import { LONG_VIDEO_LIMITS, planLongVideo } from "./long-video-planner.js";
import { userVideoObjectKey, type MediaVault } from "./media-vault.js";
import { recordLongVideoInLibrary } from "./sophia-library.js";
import { decryptMemoryText, encryptMemoryText } from "./sophia-memory.js";
import { MEDIA_ERROR_COPY, MediaError, type AspectRatio, type MediaProvider } from "./sophia-media.js";
import {
  estimateVideoCost,
  normalizeResolution,
  type UsageLedgerStore,
  type VideoResolution,
} from "./usage-ledger.js";

type Db = typeof prisma;

export type LongVideoStatus =
  | "queued"
  | "planning"
  | "rendering"
  | "stitching"
  | "uploading"
  | "ready"
  | "failed"
  | "canceled";

export type LongVideoView = {
  id: string;
  kind: "video";
  longVideo: true;
  status: LongVideoStatus;
  stage: string;
  progress: number;
  prompt: string;
  requestedSeconds: number;
  actualSeconds: number | null;
  aspectRatio: string;
  resolution: VideoResolution;
  clipCount: number;
  completedClips: number;
  estimatedCredits: number;
  settledCredits: number | null;
  mime: string | null;
  bytes: number | null;
  storageBackend: string | null;
  streamUrl: string | null;
  saved: boolean;
  error: string | null;
  expiresAt: string;
  createdAt: string;
  completedAt: string | null;
};

export type LongVideoDeps = {
  db: Db;
  provider: MediaProvider | null;
  vault: MediaVault;
  ledger: UsageLedgerStore;
  key: string;
  workDir?: string;
  concurrency?: number;
  maxClipAttempts?: number;
  pollIntervalMs?: number;
  stitch?: typeof stitchClipsWithFfmpeg;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
};

const HOUR = 60 * 60 * 1000;
const DEFAULT_TTL_HOURS = 24 * 7; // 7 days for long videos
const SAVED_TTL_HOURS = 24 * 365; // 1 year when bookmarked/saved
const ACTIVE_STATUSES: readonly LongVideoStatus[] = ["queued", "planning", "rendering", "stitching", "uploading"];

const runningJobs = new Map<string, Promise<void>>();
const canceledJobs = new Set<string>();

function defaultSleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function defaultWorkDir() {
  return path.join(env.SOPHIA_MEDIA_DIR || path.join(tmpdir(), "sophia-media"), "long-video-work");
}

function clipFilePath(workDir: string, jobId: string, index: number) {
  return path.join(workDir, jobId, `clip-${String(index).padStart(4, "0")}.mp4`);
}

function stitchedFilePath(workDir: string, jobId: string) {
  return path.join(workDir, jobId, "stitched.mp4");
}

async function fileExistsNonEmpty(filePath: string | null | undefined): Promise<boolean> {
  if (!filePath) return false;
  try {
    const info = await stat(filePath);
    return info.size > 0;
  } catch {
    return false;
  }
}

export async function longVideoView(
  row: {
    id: string;
    status: string;
    stage: string;
    progress: number;
    promptCiphertext: string;
    requestedSeconds: number;
    actualSeconds: number | null;
    aspectRatio: string;
    resolution: string;
    clipCount: number;
    completedClips: number;
    estimatedCredits: number;
    settledCredits: number | null;
    storageKey: string | null;
    storageBackend: string | null;
    mime: string | null;
    bytes: bigint | number | null;
    error: string | null;
    saved: boolean;
    expiresAt: Date;
    createdAt: Date;
    completedAt: Date | null;
  },
  deps: Pick<LongVideoDeps, "key" | "vault">,
): Promise<LongVideoView> {
  let prompt = "";
  try {
    prompt = decryptMemoryText(row.promptCiphertext, deps.key);
  } catch {
    prompt = "";
  }
  const status = (row.status as LongVideoStatus) || "queued";
  const streamUrl =
    status === "ready" && row.storageKey
      ? await deps.vault.getStreamUrl(row.storageKey, {
          expiresSeconds: 15 * 60,
          fallbackPath: `/sophia/videos/${row.id}/stream`,
        })
      : null;

  return {
    id: row.id,
    kind: "video",
    longVideo: true,
    status,
    stage: row.stage,
    progress: status === "ready" ? 100 : row.progress,
    prompt,
    requestedSeconds: row.requestedSeconds,
    actualSeconds: row.actualSeconds,
    aspectRatio: row.aspectRatio,
    resolution: normalizeResolution(row.resolution),
    clipCount: row.clipCount,
    completedClips: row.completedClips,
    estimatedCredits: row.estimatedCredits,
    settledCredits: row.settledCredits,
    mime: row.mime,
    bytes: row.bytes !== null ? Number(row.bytes) : null,
    storageBackend: row.storageBackend,
    streamUrl,
    saved: row.saved,
    error: row.error,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

export async function startLongVideoJob(
  deps: LongVideoDeps,
  userId: string,
  input: {
    prompt: string;
    durationSeconds: number;
    aspectRatio?: AspectRatio;
    resolution?: VideoResolution;
    conversationId?: string;
    /** Set false in tests that call processLongVideoJob explicitly. */
    autoRun?: boolean;
  },
): Promise<LongVideoView> {
  if (!deps.provider) throw new MediaError("media_unconfigured", MEDIA_ERROR_COPY.media_unconfigured);
  if (!deps.provider.supports("video")) throw new MediaError("media_unsupported", MEDIA_ERROR_COPY.media_unsupported);

  const now = deps.now?.() ?? new Date();
  const requestedSeconds = Math.max(
    LONG_VIDEO_LIMITS.minSeconds,
    Math.min(LONG_VIDEO_LIMITS.maxSeconds, Math.round(input.durationSeconds)),
  );
  const resolution = normalizeResolution(input.resolution ?? env.SOPHIA_VIDEO_RESOLUTION);
  const aspectRatio: AspectRatio = input.aspectRatio ?? "16:9";

  const plan = planLongVideo({ prompt: input.prompt, requestedSeconds, aspectRatio });
  const cost = estimateVideoCost({ durationSeconds: plan.totalSeconds, resolution });

  const jobId = crypto.randomUUID();
  const reserved = await deps.ledger.reserve({
    userId,
    kind: "video",
    referenceId: jobId,
    estimatedCredits: cost.estimatedCredits,
    requestedVideoSeconds: plan.totalSeconds,
    meta: { durationSeconds: plan.totalSeconds, clipCount: plan.clipCount, resolution },
    now,
  });

  if (!reserved.ok) {
    throw new MediaError("media_credits", reserved.message);
  }

  const expiresAt = new Date(now.getTime() + DEFAULT_TTL_HOURS * HOUR);
  const job = await deps.db.longVideoJob.create({
    data: {
      id: jobId,
      userId,
      conversationId: input.conversationId ?? null,
      status: "queued",
      stage: "planning",
      promptCiphertext: encryptMemoryText(input.prompt, deps.key),
      styleGuide: plan.styleGuide,
      requestedSeconds: plan.totalSeconds,
      aspectRatio,
      resolution,
      clipCount: plan.clipCount,
      completedClips: 0,
      progress: 2,
      reservationId: reserved.reservation.id,
      estimatedCredits: cost.estimatedCredits,
      expiresAt,
      clips: {
        create: plan.clips.map((clip) => ({
          index: clip.index,
          durationSeconds: clip.durationSeconds,
          promptCiphertext: encryptMemoryText(clip.prompt, deps.key),
          status: "pending",
        })),
      },
    },
  });

  if (input.autoRun !== false) {
    scheduleLongVideoJob(deps, job.id);
  }

  return longVideoView(job, deps);
}

export function scheduleLongVideoJob(deps: LongVideoDeps, jobId: string): Promise<void> {
  const existing = runningJobs.get(jobId);
  if (existing) return existing;
  const promise = processLongVideoJob(deps, jobId).finally(() => {
    runningJobs.delete(jobId);
    canceledJobs.delete(jobId);
  });
  runningJobs.set(jobId, promise);
  return promise;
}

/**
 * Executes (or resumes) a LongVideoJob from its persisted Prisma clip states.
 * Skips already-ready clips whose files exist on disk, resumes submitted clips,
 * renders remaining clips with bounded concurrency & retries, stitches, uploads,
 * and settles the credit reservation.
 */
export async function processLongVideoJob(deps: LongVideoDeps, jobId: string): Promise<void> {
  const now = () => deps.now?.() ?? new Date();
  const sleep = deps.sleep ?? defaultSleep;
  const workDir = deps.workDir ?? defaultWorkDir();
  const concurrency = Math.max(1, Math.min(4, deps.concurrency ?? 2));
  const maxAttempts = Math.max(1, Math.min(5, deps.maxClipAttempts ?? 3));
  const pollIntervalMs = deps.pollIntervalMs ?? 3_000;
  const stitcher = deps.stitch ?? stitchClipsWithFfmpeg;

  const job = await deps.db.longVideoJob.findUnique({
    where: { id: jobId },
    include: { clips: { orderBy: { index: "asc" } } },
  });
  if (!job || job.status === "ready" || job.status === "canceled") return;
  if (!deps.provider) {
    await failJob(deps, job, MEDIA_ERROR_COPY.media_unconfigured, 0, now());
    return;
  }
  const provider = deps.provider;
  const jobDir = path.join(workDir, job.id);
  await mkdir(jobDir, { recursive: true, mode: 0o700 });

  await deps.db.longVideoJob.update({
    where: { id: job.id },
    data: { status: "rendering", stage: "rendering_clips" },
  });

  // Determine which clips are already finished on disk (resume support)
  let completedCount = 0;
  const pendingClips: typeof job.clips = [];
  for (const clip of job.clips) {
    if (clip.status === "ready" && (await fileExistsNonEmpty(clip.localPath))) {
      completedCount += 1;
    } else {
      pendingClips.push(clip);
    }
  }

  const updateProgress = async () => {
    const pct = Math.min(84, Math.max(4, Math.round((completedCount / Math.max(1, job.clipCount)) * 84)));
    await deps.db.longVideoJob.update({
      where: { id: job.id },
      data: { completedClips: completedCount, progress: pct, stage: `rendering_clip_${Math.min(job.clipCount, completedCount + 1)}_of_${job.clipCount}` },
    });
  };
  await updateProgress();

  let fatalError: string | null = null;
  let nextIdx = 0;

  const worker = async () => {
    while (!fatalError && !canceledJobs.has(job.id)) {
      const clip = pendingClips[nextIdx++];
      if (!clip) return;

      const targetPath = clipFilePath(workDir, job.id, clip.index);
      let prompt = "";
      try {
        prompt = decryptMemoryText(clip.promptCiphertext, deps.key);
      } catch {
        prompt = "Cinematic scene";
      }

      let attempt = clip.attempts;
      let requestId = clip.status === "submitted" ? clip.providerRequestId : null;
      let finished = false;

      while (!finished && attempt < maxAttempts && !fatalError && !canceledJobs.has(job.id)) {
        try {
          if (!requestId) {
            attempt += 1;
            const started = await provider.startVideo({
              prompt,
              durationSeconds: clip.durationSeconds,
              aspectRatio: job.aspectRatio as AspectRatio,
              user: job.userId,
            });
            requestId = started.requestId;
            await deps.db.longVideoClip.update({
              where: { id: clip.id },
              data: { status: "submitted", providerRequestId: requestId, attempts: attempt, error: null },
            });
          }

          // Poll until done or failed
          for (let polls = 0; polls < 240; polls += 1) {
            if (canceledJobs.has(job.id)) return;
            const polled = await provider.pollVideo(requestId);
            if (polled.status === "pending") {
              await sleep(pollIntervalMs);
              continue;
            }
            if (polled.status === "failed") {
              if (polled.code === "media_refused" || polled.code === "media_auth") {
                throw new MediaError(polled.code, polled.message);
              }
              // Transient provider failure: clear requestId and retry if attempts remain
              requestId = null;
              throw new Error(polled.message || "Clip render failed");
            }
            const downloaded = await provider.download(polled.url);
            await writeFile(targetPath, downloaded.bytes, { mode: 0o600 });
            await deps.db.longVideoClip.update({
              where: { id: clip.id },
              data: {
                status: "ready",
                localPath: targetPath,
                bytes: downloaded.bytes.byteLength,
                error: null,
              },
            });
            completedCount += 1;
            await updateProgress();
            finished = true;
            break;
          }
          if (!finished && !canceledJobs.has(job.id)) {
            requestId = null;
            throw new Error("Clip render timed out");
          }
        } catch (error) {
          const msg = error instanceof Error ? error.message : "Clip render failed";
          await deps.db.longVideoClip.update({
            where: { id: clip.id },
            data: { status: attempt >= maxAttempts ? "failed" : "pending", providerRequestId: requestId, error: msg },
          });
          if (error instanceof MediaError && (error.code === "media_refused" || error.code === "media_auth")) {
            fatalError = msg;
            return;
          }
          if (attempt >= maxAttempts) {
            fatalError = `Scene ${clip.index + 1} failed after ${maxAttempts} attempts: ${msg}`;
            return;
          }
          requestId = null;
          await sleep(Math.min(8_000, 1_000 * attempt));
        }
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, pendingClips.length)) }, () => worker()));

  if (canceledJobs.has(job.id)) {
    const spentSeconds = completedCount * Math.round(job.requestedSeconds / Math.max(1, job.clipCount));
    const actualCredits = completedCount === 0 ? 0 : estimateVideoCost({ durationSeconds: spentSeconds, resolution: job.resolution }).estimatedCredits;
    if (job.reservationId) {
      await deps.ledger.settle({
        reservationId: job.reservationId,
        actualCredits,
        status: completedCount === 0 ? "refunded" : "settled",
        summary: `Canceled long video (${completedCount}/${job.clipCount} clips)`,
        now: now(),
      });
    }
    await deps.db.longVideoJob.update({
      where: { id: job.id },
      data: { status: "canceled", stage: "canceled", settledCredits: actualCredits },
    });
    await rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
    return;
  }

  if (fatalError) {
    await failJob(deps, job, fatalError, completedCount, now());
    await rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
    return;
  }

  // Reload clips in strict index order for stitching
  const freshClips = await deps.db.longVideoClip.findMany({
    where: { jobId: job.id },
    orderBy: { index: "asc" },
  });
  const clipPaths = freshClips.map((c) => c.localPath).filter((p): p is string => Boolean(p));
  if (clipPaths.length !== job.clipCount) {
    await failJob(deps, job, "One or more rendered scenes are missing before stitching.", completedCount, now());
    return;
  }

  try {
    // Stage: Stitching
    await deps.db.longVideoJob.update({
      where: { id: job.id },
      data: { status: "stitching", stage: "stitching", progress: 88 },
    });

    const outPath = stitchedFilePath(workDir, job.id);
    const stitched: StitchResult =
      clipPaths.length === 1
        ? { outputPath: clipPaths[0], bytes: (await stat(clipPaths[0])).size, reencoded: false }
        : await stitcher({ clipPaths, outputPath: outPath });

    // Stage: Uploading to vault
    await deps.db.longVideoJob.update({
      where: { id: job.id },
      data: { status: "uploading", stage: "uploading", progress: 94 },
    });

    const objectKey = userVideoObjectKey(job.userId, job.id);
    const uploaded = await deps.vault.uploadFile(objectKey, stitched.outputPath, "video/mp4");

    // Settle real usage (exact total duration rendered)
    const actualSeconds = freshClips.reduce((sum, c) => sum + c.durationSeconds, 0);
    const actualCost = estimateVideoCost({ durationSeconds: actualSeconds, resolution: job.resolution });
    let settledCredits = actualCost.estimatedCredits;
    if (job.reservationId) {
      const settled = await deps.ledger.settle({
        reservationId: job.reservationId,
        actualCredits: actualCost.estimatedCredits,
        status: "settled",
        summary: `Long video ${actualSeconds}s (${job.clipCount} clips)`,
        meta: { actualSeconds, bytes: uploaded.bytes, storageBackend: uploaded.backend },
        now: now(),
      });
      settledCredits = settled.settledCredits;
    }

    await deps.db.longVideoJob.update({
      where: { id: job.id },
      data: {
        status: "ready",
        stage: "ready",
        progress: 100,
        actualSeconds,
        settledCredits,
        storageKey: uploaded.key,
        storageBackend: uploaded.backend,
        mime: "video/mp4",
        bytes: BigInt(uploaded.bytes),
        completedAt: now(),
      },
    });
    // Mirror the finished video into "My files". Never fails the job.
    try {
      const finished = await deps.db.longVideoJob.findFirst({ where: { id: job.id } });
      if (finished) await recordLongVideoInLibrary(finished, { db: deps.db as never, memoryKey: deps.key });
    } catch {
      // The library also mirrors older long videos lazily when it is listed.
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to stitch or upload video.";
    await failJob(deps, job, msg, completedCount, now());
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function failJob(
  deps: LongVideoDeps,
  job: { id: string; reservationId: string | null; clipCount: number },
  message: string,
  completedCount: number,
  now: Date,
) {
  // Refund full reserve on failed jobs so users are never charged for an unfinished video.
  if (job.reservationId) {
    await deps.ledger
      .settle({
        reservationId: job.reservationId,
        actualCredits: 0,
        status: "refunded",
        summary: `Refunded failed long video (${completedCount}/${job.clipCount} clips)`,
        now,
      })
      .catch(() => undefined);
  }
  await deps.db.longVideoJob.update({
    where: { id: job.id },
    data: { status: "failed", stage: "failed", error: message.slice(0, 500), settledCredits: 0 },
  });
}

/** Resume any jobs left in progress when the server restarts. */
export async function resumePendingLongVideos(deps: LongVideoDeps): Promise<string[]> {
  const rows = await deps.db.longVideoJob.findMany({
    where: { status: { in: [...ACTIVE_STATUSES] } },
    orderBy: { createdAt: "asc" },
    select: { id: true },
    take: 50,
  });
  for (const row of rows) {
    void scheduleLongVideoJob(deps, row.id);
  }
  return rows.map((r) => r.id);
}

export async function getLongVideoJob(deps: LongVideoDeps, userId: string, id: string): Promise<LongVideoView | null> {
  const row = await deps.db.longVideoJob.findFirst({ where: { id, userId } });
  if (!row) return null;
  return longVideoView(row, deps);
}

export async function listLongVideoJobs(deps: LongVideoDeps, userId: string, take = 30): Promise<LongVideoView[]> {
  const rows = await deps.db.longVideoJob.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take,
  });
  return Promise.all(rows.map((row) => longVideoView(row, deps)));
}

export async function cancelLongVideoJob(deps: LongVideoDeps, userId: string, id: string): Promise<LongVideoView | null> {
  const row = await deps.db.longVideoJob.findFirst({ where: { id, userId } });
  if (!row) return null;
  if (ACTIVE_STATUSES.includes(row.status as LongVideoStatus)) {
    canceledJobs.add(row.id);
    if (!runningJobs.has(row.id)) {
      if (row.reservationId) {
        await deps.ledger.settle({
          reservationId: row.reservationId,
          actualCredits: 0,
          status: "refunded",
          summary: "Canceled queued long video",
          now: deps.now?.() ?? new Date(),
        });
      }
      const updated = await deps.db.longVideoJob.update({
        where: { id: row.id },
        data: { status: "canceled", stage: "canceled", settledCredits: 0 },
      });
      return longVideoView(updated, deps);
    }
  }
  return longVideoView(row, deps);
}

export async function saveLongVideoJob(deps: LongVideoDeps, userId: string, id: string, saved: boolean): Promise<LongVideoView | null> {
  const row = await deps.db.longVideoJob.findFirst({ where: { id, userId } });
  if (!row) return null;
  const now = deps.now?.() ?? new Date();
  const expiresAt = new Date(now.getTime() + (saved ? SAVED_TTL_HOURS : DEFAULT_TTL_HOURS) * HOUR);
  const updated = await deps.db.longVideoJob.update({
    where: { id: row.id },
    data: { saved, expiresAt },
  });
  return longVideoView(updated, deps);
}

export async function deleteLongVideoJob(deps: LongVideoDeps, userId: string, id: string): Promise<boolean> {
  const row = await deps.db.longVideoJob.findFirst({ where: { id, userId } });
  if (!row) return false;
  canceledJobs.add(row.id);
  if (row.storageKey) {
    await deps.vault.deleteObject(row.storageKey).catch(() => undefined);
  }
  await deps.db.longVideoJob.delete({ where: { id: row.id } });
  return true;
}
