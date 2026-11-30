/**
 * Picking and probing local media before it is encrypted and uploaded:
 * videos from the camera roll (or camera) and documents from the file system.
 */

import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { createVideoPlayer } from "expo-video";
import {
  documentMimeByExtension,
  maxDocumentBytes,
  maxMediaBytes,
  maxVideoDurationSeconds,
  type FileMime,
  type VideoMime,
} from "./payload";
import { readLocalBytes } from "./media-bytes";

export type PickedVideo = {
  uri: string;
  mime: VideoMime;
  duration: number;
  bytes: Uint8Array;
};

export type PickedDocument = {
  uri: string;
  name: string;
  mime: FileMime;
  size: number;
};

const durationProbeTimeoutMs = 15_000;

function mediaMime(mimeType: string | undefined, uri: string): VideoMime {
  if (mimeType === "video/webm" || /\.webm$/i.test(uri)) return "video/webm";
  return "video/mp4";
}

/** Reads a clip's duration with a throwaway player, releasing it afterwards. */
export function probeVideoDuration(uri: string): Promise<number> {
  const player = createVideoPlayer({ uri });
  return new Promise<number>((resolve, reject) => {
    let settled = false;
    const finish = (error: Error | null, seconds: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      subscription.remove();
      try {
        player.release();
      } catch {
        // The player may already be released by the module.
      }
      if (error) reject(error);
      else resolve(seconds);
    };
    const timer = setTimeout(
      () => finish(new Error("Could not read this video. Try a shorter clip."), 0),
      durationProbeTimeoutMs,
    );
    const subscription = player.addListener("statusChange", ({ status }) => {
      if (status === "readyToPlay") finish(null, player.duration);
      else if (status === "error") finish(new Error("This video format is not supported."), 0);
    });
    if (player.status === "readyToPlay") finish(null, player.duration);
  });
}

async function ensureLibraryAccess() {
  const current = await ImagePicker.getMediaLibraryPermissionsAsync();
  if (current.granted) return;
  const requested = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!requested.granted) {
    throw new Error("Allow photo library access to send videos.");
  }
}

async function ensureCameraAccess() {
  const current = await ImagePicker.getCameraPermissionsAsync();
  if (current.granted) return;
  const requested = await ImagePicker.requestCameraPermissionsAsync();
  if (!requested.granted) {
    throw new Error("Allow camera access to record a video.");
  }
}

export async function pickVideo(
  source: "library" | "camera" = "library",
): Promise<PickedVideo | null> {
  if (source === "camera") await ensureCameraAccess();
  else await ensureLibraryAccess();

  const result = source === "camera"
    ? await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Videos,
        videoMaxDuration: maxVideoDurationSeconds,
        quality: 1,
      })
    : await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Videos,
        allowsMultipleSelection: false,
        quality: 1,
      });

  if (result.canceled || !result.assets[0]) return null;
  const asset = result.assets[0];
  const bytes = await readLocalBytes(asset.uri);
  if (bytes.byteLength > maxMediaBytes) {
    throw new Error("Videos must be 6 MB or smaller. Trim the clip and try again.");
  }

  const reportedSeconds = (asset.duration ?? 0) / 1000;
  const duration = reportedSeconds > 0
    ? reportedSeconds
    : await probeVideoDuration(asset.uri);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error("Could not read this video's length. Try another clip.");
  }
  if (duration > maxVideoDurationSeconds) {
    throw new Error("Videos must be 75 seconds or shorter.");
  }

  return {
    uri: asset.uri,
    mime: mediaMime(asset.mimeType, asset.uri),
    duration,
    bytes,
  };
}

function baseName(value: string): string {
  const parts = value.split(/[\\/]/);
  return parts[parts.length - 1] ?? value;
}

export function documentMimeFor(name: string): FileMime | null {
  const extension = name.split(".").pop()?.toLowerCase();
  if (!extension) return null;
  return documentMimeByExtension[extension] ?? null;
}

export function sanitizeDocumentName(name: string): string {
  const cleaned = baseName(name)
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} ._()-]/gu, "_")
    .replace(/^[ .]+|[ .]+$/g, "")
    .slice(0, 255);
  if (!cleaned || cleaned.startsWith(".") || !documentMimeFor(cleaned)) {
    throw new Error("Allowed documents: PDF, DOCX, PPTX, XLSX, TXT, and CSV.");
  }
  return cleaned;
}

export async function pickDocument(): Promise<PickedDocument | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: [
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "text/plain",
      "text/csv",
    ],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled || !result.assets[0]) return null;
  const asset = result.assets[0];
  const name = sanitizeDocumentName(asset.name);
  const mime = documentMimeFor(name);
  if (!mime) throw new Error("Allowed documents: PDF, DOCX, PPTX, XLSX, TXT, and CSV.");
  if (typeof asset.size === "number") {
    if (asset.size === 0) throw new Error("That document is empty.");
    if (asset.size > maxDocumentBytes) throw new Error("Documents must be 100 MB or smaller.");
  }
  return { uri: asset.uri, name, mime, size: asset.size ?? 0 };
}
