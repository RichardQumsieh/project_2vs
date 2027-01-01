/**
 * Device actions for Sophia generated media and collage images:
 * - Download authenticated/proxied media into the app cache directory
 * - Save to the device photo gallery (using the Play-compliant write-only permission helper)
 * - Share via the native system share sheet
 */

import * as FileSystem from "expo-file-system/legacy";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import * as Sharing from "expo-sharing";
import { API_URL, authHeaders } from "./api";
import { withExternalActivity } from "./app-lock";
import { checkGallerySavePermission } from "./gallery-permissions";

export type MediaActionResult =
  | { ok: true }
  | { ok: false; reason: "permission" | "unavailable" | "download" | "error" };

export function extensionForMime(mime: string | null | undefined, kind: "image" | "video" = "image"): string {
  const clean = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  if (clean === "image/png") return "png";
  if (clean === "image/webp") return "webp";
  if (clean === "image/gif") return "gif";
  if (clean === "image/jpeg" || clean === "image/jpg") return "jpg";
  if (clean === "video/mp4") return "mp4";
  if (clean === "video/webm") return "webm";
  if (clean === "video/quicktime") return "mov";
  return kind === "video" ? "mp4" : "jpg";
}

export function resolveMediaUrl(urlOrPath: string): string {
  if (/^https?:\/\//i.test(urlOrPath)) return urlOrPath;
  return `${API_URL}${urlOrPath.startsWith("/") ? "" : "/"}${urlOrPath}`;
}

export type MediaActionDeps = {
  downloadFile?: (url: string, targetUri: string, headers: Record<string, string>) => Promise<{ uri: string; status: number; mime?: string }>;
  cacheDir?: string | null;
  requestGalleryPermission?: () => Promise<{ granted: boolean }>;
  createAsset?: (uri: string) => Promise<unknown>;
  isSharingAvailable?: () => Promise<boolean>;
  shareFile?: (uri: string, options: { mimeType: string; dialogTitle?: string }) => Promise<void>;
};

async function defaultDownload(url: string, targetUri: string, headers: Record<string, string>) {
  const res = await FileSystem.downloadAsync(url, targetUri, { headers });
  const mime = res.headers?.["content-type"] ?? res.headers?.["Content-Type"];
  return { uri: res.uri, status: res.status, mime };
}

export async function downloadMediaToCache(
  input: {
    urlOrPath: string;
    cookie: string;
    id: string;
    mime?: string | null;
    kind?: "image" | "video";
  },
  deps: MediaActionDeps = {},
): Promise<{ uri: string; mime: string } | null> {
  const dir = deps.cacheDir !== undefined ? deps.cacheDir : FileSystem.cacheDirectory;
  if (!dir) return null;
  const url = resolveMediaUrl(input.urlOrPath);
  const ext = extensionForMime(input.mime, input.kind ?? "image");
  const safeId = input.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || String(Date.now());
  const targetUri = `${dir}sophia-${safeId}-${Date.now()}.${ext}`;
  const download = deps.downloadFile ?? defaultDownload;
  try {
    const res = await download(url, targetUri, authHeaders(input.cookie));
    if (res.status < 200 || res.status >= 300) return null;
    const finalMime = (res.mime || input.mime || (input.kind === "video" ? "video/mp4" : "image/jpeg")).split(";")[0]!.trim();
    return { uri: res.uri, mime: finalMime };
  } catch {
    return null;
  }
}

export async function saveRemoteMediaToGallery(
  input: {
    urlOrPath: string;
    cookie: string;
    id: string;
    mime?: string | null;
    kind?: "image" | "video";
  },
  deps: MediaActionDeps = {},
): Promise<MediaActionResult> {
  try {
    const permission = deps.requestGalleryPermission
      ? await deps.requestGalleryPermission()
      : await checkGallerySavePermission(() => withExternalActivity(() => requestPermissionsAsync(true)));
    if (!permission.granted) return { ok: false, reason: "permission" };
    const downloaded = await downloadMediaToCache(input, deps);
    if (!downloaded) return { ok: false, reason: "download" };
    if (deps.createAsset) {
      await deps.createAsset(downloaded.uri);
    } else {
      await Asset.create(downloaded.uri);
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "error" };
  }
}

export async function shareRemoteMedia(
  input: {
    urlOrPath: string;
    cookie: string;
    id: string;
    mime?: string | null;
    kind?: "image" | "video";
    dialogTitle?: string;
  },
  deps: MediaActionDeps = {},
): Promise<MediaActionResult> {
  try {
    const available = deps.isSharingAvailable ? await deps.isSharingAvailable() : await Sharing.isAvailableAsync();
    if (!available) return { ok: false, reason: "unavailable" };
    const downloaded = await downloadMediaToCache(input, deps);
    if (!downloaded) return { ok: false, reason: "download" };
    if (deps.shareFile) {
      await deps.shareFile(downloaded.uri, { mimeType: downloaded.mime, dialogTitle: input.dialogTitle });
    } else {
      await withExternalActivity(() => Sharing.shareAsync(downloaded.uri, { mimeType: downloaded.mime, dialogTitle: input.dialogTitle }));
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "error" };
  }
}
