/**
 * "My files" client: every file Sophia generated for the signed-in person, kept in the cloud.
 */
import { cacheDirectory, EncodingType, getInfoAsync, readAsStringAsync, writeAsStringAsync } from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { request, requestBytes } from "./api";

export type LibraryType = "all" | "decks" | "docs" | "pdfs" | "images" | "videos" | "music";
export type LibraryItemType = Exclude<LibraryType, "all" | "pdfs">;

export type LibraryFile = {
  format: string;
  filename: string;
  mimeType: string;
  bytes: number;
  url: string;
  signedUrl: string | null;
};

export type LibraryItem = {
  id: string;
  type: LibraryItemType;
  kind: string;
  title: string;
  bookmarked: boolean;
  createdAt: string;
  bytes: number;
  mimeType: string;
  filename: string;
  formats: string[];
  hasPdf: boolean;
  thumbnailUrl: string | null;
  fileUrl: string;
  sourceId: string | null;
  docId: string | null;
  language: "en" | "ar" | null;
};

export type LibraryDetail = LibraryItem & { files: LibraryFile[]; signedUrl: string | null; prompt: string | null };

export type LibraryList = {
  items: LibraryItem[];
  nextCursor: string | null;
  counts: Record<LibraryType, number>;
};

export const LIBRARY_FILTERS: readonly LibraryType[] = ["all", "decks", "docs", "pdfs", "images", "videos", "music"];

export function libraryQuery(input: { type?: LibraryType; q?: string; cursor?: string | null; bookmarked?: boolean; limit?: number }) {
  const params = new URLSearchParams();
  if (input.type && input.type !== "all") params.set("type", input.type);
  if (input.q && input.q.trim()) params.set("q", input.q.trim());
  if (input.cursor) params.set("cursor", input.cursor);
  if (input.bookmarked) params.set("bookmarked", "1");
  if (input.limit) params.set("limit", String(input.limit));
  const qs = params.toString();
  return "/sophia/library" + (qs ? "?" + qs : "");
}

/** Merge a newly loaded page into the items already on screen, without duplicates. */
export function mergeLibraryPages(current: LibraryItem[], next: LibraryItem[]) {
  const seen = new Set(current.map((item) => item.id));
  return [...current, ...next.filter((item) => !seen.has(item.id))];
}

export function formatLibraryBytes(bytes: number) {
  if (!bytes || bytes < 0) return "";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
  return (Math.round((bytes / (1024 * 1024)) * 10) / 10) + " MB";
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function bytesToBase64(bytes: Uint8Array) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const trip = (a << 16) | (b << 8) | c;
    out += B64[(trip >> 18) & 63] + B64[(trip >> 12) & 63] + (i + 1 < bytes.length ? B64[(trip >> 6) & 63] : "=") + (i + 2 < bytes.length ? B64[trip & 63] : "=");
  }
  return out;
}

function safeFileName(name: string, fallbackExt: string) {
  const cleaned = name.replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/^_+|_+$/g, "");
  if (!cleaned) return "sophia-file." + fallbackExt;
  return /\.[a-z0-9]{2,5}$/i.test(cleaned) ? cleaned : cleaned + "." + fallbackExt;
}

export const libraryApi = {
  list: (cookie: string, input: Parameters<typeof libraryQuery>[0] = {}) => request<LibraryList>(libraryQuery(input), {}, cookie),
  get: (cookie: string, id: string) => request<{ item: LibraryDetail }>(`/sophia/library/${encodeURIComponent(id)}`, {}, cookie),
  bookmark: (cookie: string, id: string, bookmarked: boolean) =>
    request<{ id: string; bookmarked: boolean }>(`/sophia/library/${encodeURIComponent(id)}/bookmark`, { method: "POST", body: JSON.stringify({ bookmarked }) }, cookie),
  remove: (cookie: string, id: string) => request<{ ok: true }>(`/sophia/library/${encodeURIComponent(id)}`, { method: "DELETE" }, cookie),
  importSong: (cookie: string, body: { localId: string; title: string; mimeType: string; audioBase64: string; favorite?: boolean; createdAt?: string }) =>
    request<{ ok: true; id: string; created: boolean }>("/sophia/library/import-music", { method: "POST", body: JSON.stringify(body) }, cookie),

  /** Download an authenticated file to the cache and open the share sheet (which also offers Save / Download). */
  async downloadAndShare(cookie: string, url: string, filename: string, mimeType: string, title: string) {
    const { bytes } = await requestBytes(url, cookie);
    const ext = mimeType.includes("pdf") ? "pdf" : mimeType.split("/")[1] ?? "bin";
    const target = (cacheDirectory ?? "") + safeFileName(filename, ext);
    await writeAsStringAsync(target, bytesToBase64(bytes), { encoding: EncodingType.Base64 });
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(target, { mimeType, dialogTitle: title });
    }
    return target;
  },
};

/** Write an authenticated file into the cache (reusing an earlier copy) and return its local uri. */
export async function cacheLibraryFile(cookie: string, url: string, filename: string, mimeType: string) {
  const ext = mimeType.includes("pdf") ? "pdf" : (mimeType.split("/")[1] ?? "bin").replace(/[^a-z0-9]/gi, "") || "bin";
  const target = (cacheDirectory ?? "") + "myfiles-" + safeFileName(filename, ext);
  const info = await getInfoAsync(target).catch(() => null);
  if (info && info.exists && (info.size ?? 0) > 0) return target;
  const { bytes } = await requestBytes(url, cookie);
  await writeAsStringAsync(target, bytesToBase64(bytes), { encoding: EncodingType.Base64 });
  return target;
}

export async function readLocalFileBase64(uri: string) {
  return readAsStringAsync(uri, { encoding: EncodingType.Base64 });
}
