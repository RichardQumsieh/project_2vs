import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { stitchClipsWithFfmpeg } from "../src/long-video-ffmpeg.js";
import { partitionClipDurations, planLongVideo } from "../src/long-video-planner.js";
import type { LongVideoDeps } from "../src/long-video-service.js";
import type { MediaProvider } from "../src/sophia-media.js";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "0123456789abcdef0123456789abcdef";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

const { processLongVideoJob, startLongVideoJob } = await import("../src/long-video-service.js");
const { DiskMediaVault, MemoryMediaVault, S3MediaVault, userVideoObjectKey } = await import("../src/media-vault.js");
const { actualChatTurnCredits, estimateChatTurnCost, estimateVideoCost, MemoryUsageLedgerStore } = await import("../src/usage-ledger.js");

const execFileAsync = promisify(execFile);
const TEST_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

async function hasFfmpeg(): Promise<boolean> {
  try {
    await execFileAsync("ffmpeg", ["-version"], { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

async function makeDummyClip(outPath: string, seconds: number, color: string): Promise<Uint8Array> {
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-f", "lavfi", "-i", `color=c=${color}:s=160x120:d=${seconds}:r=15`,
      "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`,
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-shortest",
      outPath,
    ],
    { timeout: 20_000 },
  );
  return new Uint8Array(await readFile(outPath));
}

// ------------------------------------------------------------------ Planner --

test("partitionClipDurations splits durations cleanly without 1s stubs", () => {
  assert.deepEqual(partitionClipDurations(50), [10, 10, 10, 10, 10]);
  assert.deepEqual(partitionClipDurations(25), [10, 10, 5]);
  assert.deepEqual(partitionClipDurations(11), [6, 5]);
  assert.deepEqual(partitionClipDurations(21), [10, 6, 5]);
  assert.deepEqual(partitionClipDurations(6), [6]);
  const hour = partitionClipDurations(3600);
  assert.equal(hour.length, 360);
  assert.equal(hour.reduce((a, b) => a + b, 0), 3600);
});

test("planLongVideo builds cohesive multi-scene prompts with style continuity", () => {
  const plan = planLongVideo({ prompt: "Golden sunrise walk through Petra, Jordan", requestedSeconds: 50, aspectRatio: "16:9" });
  assert.equal(plan.clipCount, 5);
  assert.equal(plan.totalSeconds, 50);
  assert.match(plan.styleGuide, /16:9/);
  assert.match(plan.clips[0].prompt, /Scene 1 of 5/);
  assert.match(plan.clips[4].prompt, /Scene 5 of 5/);
  assert.match(plan.clips[2].prompt, /Continue seamlessly/);
});

// ------------------------------------------------------- Reserve/Settle Ledger --

test("usage ledger enforces free duration cap, reserves paid budget, settles and refunds unused credits", async () => {
  const ledger = new MemoryUsageLedgerStore();
  const now = new Date("2026-12-27T01:00:00.000Z");

  // Free user blocked from video (paid-only)
  ledger.seedAccount("user_free", { tier: "free", balanceCredits: 200 });
  const denied = await ledger.reserve({
    userId: "user_free",
    kind: "video",
    referenceId: "vid_1",
    estimatedCredits: 900,
    requestedVideoSeconds: 50,
    now,
  });
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.equal(denied.code, "video_paid_only");

  // Pro user allowed up to 60s (480p = 18 cr/s -> 50s = 900 credits)
  ledger.seedAccount("user_pro", { tier: "pro", balanceCredits: 1200 });
  const cost = estimateVideoCost({ durationSeconds: 50, resolution: "480p" });
  assert.equal(cost.clipCount, 5);
  assert.equal(cost.estimatedCredits, 900);

  const reserved = await ledger.reserve({
    userId: "user_pro",
    kind: "video",
    referenceId: "vid_2",
    estimatedCredits: cost.estimatedCredits,
    requestedVideoSeconds: 50,
    now,
  });
  assert.equal(reserved.ok, true);
  if (!reserved.ok) return;
  assert.equal(reserved.balanceAfter, 300);
  assert.equal(ledger.accounts.get("user_pro")?.reservedCredits, 900);

  // Settle lower actual usage (756 credits for 42s) -> refunds 144 credits
  const settled = await ledger.settle({
    reservationId: reserved.reservation.id,
    actualCredits: 756,
    status: "settled",
    summary: "Long video 42s",
    now,
  });
  assert.equal(settled.settledCredits, 756);
  assert.equal(settled.refundedCredits, 144);
  assert.equal(settled.balanceAfter, 444);
  assert.equal(ledger.accounts.get("user_pro")?.reservedCredits, 0);

  // Idempotent on second settle call
  const settledAgain = await ledger.settle({
    reservationId: reserved.reservation.id,
    actualCredits: 756,
    status: "settled",
    summary: "Duplicate settle",
    now,
  });
  assert.equal(settledAgain.alreadySettled, true);
  assert.equal(settledAgain.balanceAfter, 444);
});

test("usage ledger rejects insufficient credits up front and applies reserve-then-settle to chat turns", async () => {
  const ledger = new MemoryUsageLedgerStore();
  const now = new Date("2026-12-27T01:00:00.000Z");
  ledger.seedAccount("user_chat", { tier: "pro", balanceCredits: 50 });

  // Rejects 500-credit video up front
  const denied = await ledger.reserve({
    userId: "user_chat",
    kind: "video",
    referenceId: "vid_big",
    estimatedCredits: 500,
    requestedVideoSeconds: 50,
    now,
  });
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.equal(denied.code, "insufficient_credits");

  // Chat turn reserves for full continuations, then settles actual tokens and refunds difference
  const est = estimateChatTurnCost({ estimatedInputTokens: 1200, maxOutputTokens: 4000, maxContinuations: 2 });
  assert.equal(est.maxTotalOutputTokens, 12000);
  assert.ok(est.estimatedCredits >= 36);

  const chatRes = await ledger.reserve({
    userId: "user_chat",
    kind: "chat",
    referenceId: "conv_1",
    estimatedCredits: est.estimatedCredits,
    now,
  });
  assert.equal(chatRes.ok, true);
  if (!chatRes.ok) return;

  const actual = actualChatTurnCredits({ inputTokens: 1200, outputTokens: 800 });
  const settled = await ledger.settle({
    reservationId: chatRes.reservation.id,
    actualCredits: actual,
    status: "settled",
    summary: "Chat turn",
    now,
  });
  assert.equal(settled.settledCredits, actual);
  assert.equal(settled.refundedCredits, est.estimatedCredits - actual);
  assert.equal(settled.balanceAfter, 50 - actual);
});

// ------------------------------------------------------ Vault & S3 Multipart --

test("MediaVault per-user keys, DiskMediaVault, and S3MediaVault multipart upload", async () => {
  const key = userVideoObjectKey("user-123/../../etc", "job-abc");
  assert.equal(key, "users/user-123etc/videos/job-abc.mp4");

  // Disk fallback test
  const dir = await mkdtemp(path.join(tmpdir(), "sophia-vault-test-"));
  try {
    const disk = new DiskMediaVault(dir);
    const payload = new Uint8Array([1, 2, 3, 4, 5]);
    const up = await disk.uploadBuffer(key, payload);
    assert.equal(up.backend, "disk");
    assert.equal((await disk.statLocal(key))?.size, 5);
    assert.deepEqual(await disk.readBuffer(key), payload);
    assert.equal(await disk.getStreamUrl(key, { fallbackPath: "/sophia/videos/1/stream" }), "/sophia/videos/1/stream");
    await disk.deleteObject(key);
    assert.equal(await disk.statLocal(key), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  // S3MediaVault multipart upload test (> 8 MiB file)
  const sentCommands: string[] = [];
  const fakeS3 = {
    send: async (cmd: { constructor: { name: string } }) => {
      const name = cmd.constructor.name;
      sentCommands.push(name);
      if (name === "CreateMultipartUploadCommand") return { UploadId: "mp-upload-1" };
      if (name === "UploadPartCommand") return { ETag: `"etag-${sentCommands.length}"` };
      return {};
    },
  };
  const s3Vault = new S3MediaVault(
    {
      endpoint: "https://s3.us-west-004.backblazeb2.com",
      region: "us-west-004",
      bucket: "sophia-media",
      keyId: "test-key",
      secret: "test-secret",
      publicBase: "https://cdn.example.com",
    },
    fakeS3 as never,
  );
  const bigDir = await mkdtemp(path.join(tmpdir(), "sophia-mp-test-"));
  try {
    const bigFile = path.join(bigDir, "big.mp4");
    await writeFile(bigFile, Buffer.alloc(9 * 1024 * 1024, 0x42));
    const res = await s3Vault.uploadFile(key, bigFile, "video/mp4");
    assert.equal(res.backend, "s3");
    assert.equal(res.bytes, 9 * 1024 * 1024);
    assert.equal(sentCommands[0], "CreateMultipartUploadCommand");
    assert.equal(sentCommands.filter((c) => c === "UploadPartCommand").length, 2);
    assert.equal(sentCommands[sentCommands.length - 1], "CompleteMultipartUploadCommand");
    assert.equal(await s3Vault.getStreamUrl(key), `https://cdn.example.com/${key}`);
  } finally {
    await rm(bigDir, { recursive: true, force: true });
  }
});

// ------------------------------------------------ FFmpeg Stitch & Job Resume --

test("stitchClipsWithFfmpeg joins dummy clips into a valid streamable MP4", async (t) => {
  if (!(await hasFfmpeg())) {
    t.skip("ffmpeg not installed");
    return;
  }
  const dir = await mkdtemp(path.join(tmpdir(), "sophia-ffmpeg-test-"));
  try {
    const c1 = path.join(dir, "c1.mp4");
    const c2 = path.join(dir, "c2.mp4");
    await makeDummyClip(c1, 2, "blue");
    await makeDummyClip(c2, 2, "red");
    const out = path.join(dir, "stitched.mp4");
    const res = await stitchClipsWithFfmpeg({ clipPaths: [c1, c2], outputPath: out });
    assert.ok(res.bytes > 1000);
    const info = await stat(out);
    assert.equal(info.size, res.bytes);
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", out,
    ]);
    const dur = parseFloat(stdout.trim());
    assert.ok(dur >= 3.5 && dur <= 4.5, `expected ~4s stitched video, got ${dur}s`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("processLongVideoJob resumes from already-completed clips, stitches, uploads, and settles credits", async (t) => {
  if (!(await hasFfmpeg())) {
    t.skip("ffmpeg not installed");
    return;
  }
  const workDir = await mkdtemp(path.join(tmpdir(), "sophia-resume-test-"));
  try {
    const clipBytes0 = await makeDummyClip(path.join(workDir, "fixture0.mp4"), 2, "green");
    const clipBytes1 = await makeDummyClip(path.join(workDir, "fixture1.mp4"), 2, "purple");

    // Minimal in-memory Prisma mock for LongVideoJob + LongVideoClip
    type JobRec = Record<string, unknown> & { id: string; clips: ClipRec[] };
    type ClipRec = Record<string, unknown> & { id: string; jobId: string; index: number };
    const jobs = new Map<string, JobRec>();
    const clips = new Map<string, ClipRec>();
    let clipSeq = 0;

    const mockDb = {
      longVideoJob: {
        create: async ({ data }: { data: Record<string, unknown> & { clips?: { create: Record<string, unknown>[] } } }) => {
          const { clips: clipInput, ...rest } = data;
          const job: JobRec = {
            id: String(rest.id),
            completedClips: 0,
            progress: 0,
            actualSeconds: null,
            settledCredits: null,
            storageKey: null,
            storageBackend: null,
            mime: null,
            bytes: null,
            error: null,
            saved: false,
            completedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...rest,
            clips: [],
          };
          for (const c of clipInput?.create ?? []) {
            const clip: ClipRec = {
              id: `clip_${++clipSeq}`,
              jobId: job.id,
              index: Number(c.index),
              providerRequestId: null,
              attempts: 0,
              localPath: null,
              bytes: null,
              error: null,
              ...c,
            };
            clips.set(clip.id, clip);
            job.clips.push(clip);
          }
          jobs.set(job.id, job);
          return job;
        },
        findUnique: async ({ where }: { where: { id: string } }) => {
          const j = jobs.get(where.id);
          if (!j) return null;
          return { ...j, clips: [...j.clips].sort((a, b) => a.index - b.index) };
        },
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const j = jobs.get(where.id)!;
          Object.assign(j, data, { updatedAt: new Date() });
          return j;
        },
      },
      longVideoClip: {
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const c = clips.get(where.id)!;
          Object.assign(c, data);
          return c;
        },
        findMany: async ({ where }: { where: { jobId: string } }) => {
          return [...clips.values()].filter((c) => c.jobId === where.jobId).sort((a, b) => a.index - b.index);
        },
      },
    };

    const startedPrompts: string[] = [];
    const fakeProvider: MediaProvider = {
      id: "fake",
      imageModel: "fake-img",
      videoModel: "fake-vid",
      supports: (kind) => kind === "video",
      generateImage: async () => { throw new Error("unused"); },
      startVideo: async ({ prompt }) => {
        startedPrompts.push(prompt);
        return { requestId: `req_${startedPrompts.length}`, model: "fake-vid" };
      },
      pollVideo: async () => ({ status: "done", url: "https://provider.test/clip.mp4", durationSeconds: 10, model: "fake-vid" }),
      download: async () => ({ bytes: clipBytes1, mime: "video/mp4" }),
    };

    const vault = new MemoryMediaVault();
    const ledger = new MemoryUsageLedgerStore();
    ledger.seedAccount("user_resume", { tier: "pro", balanceCredits: 1000 });

    const deps: LongVideoDeps = {
      db: mockDb as never,
      provider: fakeProvider,
      vault,
      ledger,
      key: TEST_KEY,
      workDir,
      concurrency: 1,
      pollIntervalMs: 1,
      sleep: async () => {},
    };

    // Start a 20s video (2 clips of 10s each), without auto-running yet
    const created = await startLongVideoJob(deps, "user_resume", {
      prompt: "Petra at sunset",
      durationSeconds: 20,
      autoRun: false,
    });
    assert.equal(created.clipCount, 2);
    assert.equal(created.estimatedCredits, 360);
    assert.equal(ledger.accounts.get("user_resume")?.balanceCredits, 640);
    assert.equal(ledger.accounts.get("user_resume")?.reservedCredits, 360);

    // Simulate crash/restart after clip 0 already finished on disk
    const jobRec = jobs.get(created.id)!;
    const prebuiltPath = path.join(workDir, "fixture0.mp4");
    jobRec.clips[0].status = "ready";
    jobRec.clips[0].localPath = prebuiltPath;
    jobRec.clips[0].bytes = clipBytes0.byteLength;

    // Resume processing
    await processLongVideoJob(deps, created.id);

    // Clip 0 was skipped; ONLY clip 1 was submitted to the provider
    assert.equal(startedPrompts.length, 1);
    assert.match(startedPrompts[0], /Scene 2 of 2/);

    const finalJob = jobs.get(created.id)!;
    assert.equal(finalJob.status, "ready");
    assert.equal(finalJob.progress, 100);
    assert.equal(finalJob.completedClips, 2);
    assert.equal(finalJob.settledCredits, 360);
    assert.ok(typeof finalJob.storageKey === "string" && finalJob.storageKey.startsWith("users/user_resume/videos/"));
    assert.ok(vault.objects.has(finalJob.storageKey as string));
    assert.equal(ledger.accounts.get("user_resume")?.reservedCredits, 0);
    assert.equal(ledger.accounts.get("user_resume")?.balanceCredits, 640);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});
