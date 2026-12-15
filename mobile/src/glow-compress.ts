import { Video } from "react-native-compressor";
import { localFileSize } from "./glows-upload";

/** Target for Glow videos: 720p H.264 at ~2.5 Mbps, about 19 MB a minute, so 50 minutes is under 1 GB. */
export const GLOW_VIDEO_MAX_EDGE = 1280;
export const GLOW_VIDEO_BITRATE = 2_500_000;

/**
 * Re-encodes a picked or recorded video on the phone (Android MediaCodec, iOS AVFoundation)
 * before upload, and drops its metadata (location, device). Progress is 0..1.
 */
export async function compressGlowVideo(uri: string, onProgress: (fraction: number) => void): Promise<{ uri: string; size: number }> {
  const output = await Video.compress(uri, {
    compressionMethod: "manual",
    maxSize: GLOW_VIDEO_MAX_EDGE,
    bitrate: GLOW_VIDEO_BITRATE,
    preserveMetadata: false,
    progressDivider: 2,
  }, (progress) => onProgress(Math.min(1, Math.max(0, progress))));
  const out = output.startsWith("file://") || output.startsWith("content://") ? output : "file://" + output;
  const size = localFileSize(out);
  const original = localFileSize(uri);
  // Already-small clips can grow when re-encoded; keep whichever is smaller.
  if (original && size && original < size) return { uri, size: original };
  return { uri: out, size };
}
