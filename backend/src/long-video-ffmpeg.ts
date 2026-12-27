/**
 * FFmpeg stitcher for long video clips.
 * Concatenates ordered MP4 clips into a single streamable (+faststart) MP4,
 * attempting lossless stream copy first and falling back to H.264/AAC re-encode
 * if clip stream parameters differ.
 */

import { execFile } from "node:child_process";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type StitchResult = {
  outputPath: string;
  bytes: number;
  reencoded: boolean;
};

function escapeConcatPath(filePath: string): string {
  return filePath.replace(/'/g, "'\\''");
}

export async function stitchClipsWithFfmpeg(input: {
  clipPaths: string[];
  outputPath: string;
  ffmpegBin?: string;
  timeoutMs?: number;
}): Promise<StitchResult> {
  if (input.clipPaths.length === 0) {
    throw new Error("Cannot stitch an empty clip list.");
  }
  const ffmpeg = input.ffmpegBin || "ffmpeg";
  const timeout = input.timeoutMs ?? 15 * 60_000;
  const dir = path.dirname(input.outputPath);
  await mkdir(dir, { recursive: true, mode: 0o700 });

  const listPath = path.join(dir, `concat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
  const listBody = input.clipPaths.map((p) => `file '${escapeConcatPath(path.resolve(p))}'`).join("\n") + "\n";
  await writeFile(listPath, listBody, { mode: 0o600 });

  try {
    // 1. Fast path: stream copy with faststart moov atom for immediate streaming.
    try {
      await execFileAsync(
        ffmpeg,
        ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", "-movflags", "+faststart", input.outputPath],
        { timeout, maxBuffer: 4 * 1024 * 1024 },
      );
      const info = await stat(input.outputPath);
      if (info.size > 0) {
        return { outputPath: input.outputPath, bytes: info.size, reencoded: false };
      }
    } catch {
      // Fall through to normalized re-encode if clip codecs/timebases differ.
    }

    // 2. Fallback: normalize to widely streamable H.264 + AAC + faststart.
    await execFileAsync(
      ffmpeg,
      [
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        listPath,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        input.outputPath,
      ],
      { timeout, maxBuffer: 4 * 1024 * 1024 },
    );
    const info = await stat(input.outputPath);
    if (info.size <= 0) throw new Error("FFmpeg produced an empty output file.");
    return { outputPath: input.outputPath, bytes: info.size, reencoded: true };
  } finally {
    await rm(listPath, { force: true }).catch(() => undefined);
  }
}
