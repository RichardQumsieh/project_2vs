/**
 * Pure helpers for the "My files" library screen: filters, bookmark updates, dates and the
 * one-time upload of songs that only exist on this phone. No React Native imports, so they are unit-tested.
 */
import type { LibraryItem, LibraryType } from "./sophia-library-api";

export const LIBRARY_PAGE_SIZE = 30;
export const SEARCH_DEBOUNCE_MS = 320;

export type LibraryQueryState = { type: LibraryType; bookmarked: boolean; q: string };

export function libraryListInput(state: LibraryQueryState, cursor?: string | null) {
  return {
    type: state.type,
    bookmarked: state.bookmarked,
    q: state.q.trim(),
    cursor: cursor ?? null,
    limit: LIBRARY_PAGE_SIZE,
  };
}

/** True when the list is narrowed by a search, a type chip or the bookmark toggle. */
export function isFiltered(state: LibraryQueryState) {
  return state.type !== "all" || state.bookmarked || state.q.trim().length > 0;
}

/** Optimistic bookmark: flip the star now; drop the item when the Bookmarked filter is on and it was unstarred. */
export function applyBookmark(items: LibraryItem[], id: string, bookmarked: boolean, bookmarkedOnly: boolean) {
  const next = items.map((item) => (item.id === id ? { ...item, bookmarked } : item));
  return bookmarkedOnly && !bookmarked ? next.filter((item) => item.id !== id) : next;
}

/** Undo an optimistic bookmark after the server refused it. */
export function revertBookmark(items: LibraryItem[], previous: LibraryItem | undefined, index: number) {
  if (!previous) return items;
  if (items.some((item) => item.id === previous.id)) {
    return items.map((item) => (item.id === previous.id ? previous : item));
  }
  const copy = [...items];
  copy.splice(Math.max(0, Math.min(index, copy.length)), 0, previous);
  return copy;
}

export function removeLibraryItem(items: LibraryItem[], id: string) {
  return items.filter((item) => item.id !== id);
}

export type LibraryOpenTarget = "doc" | "image" | "video" | "music";

export function openTargetFor(item: Pick<LibraryItem, "type" | "docId">): LibraryOpenTarget {
  if (item.docId || item.type === "decks" || item.type === "docs") return "doc";
  if (item.type === "videos") return "video";
  if (item.type === "music") return "music";
  return "image";
}

export function typeBadge(item: Pick<LibraryItem, "type" | "formats" | "hasPdf" | "docId">, pdfFilter: boolean) {
  if (item.docId || item.type === "decks" || item.type === "docs") {
    const formats = pdfFilter && item.hasPdf ? ["pdf"] : item.formats;
    return formats.map((f) => f.toUpperCase()).join(" · ");
  }
  const ext = item.formats[0];
  return ext ? ext.toUpperCase() : item.type.toUpperCase();
}

export function formatLibraryDate(iso: string, locale: "en" | "ar", now: Date = new Date()) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const sameYear = date.getFullYear() === now.getFullYear();
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en-GB", {
      day: "numeric",
      month: "short",
      ...(sameYear ? {} : { year: "numeric" }),
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

// ---- One-time upload of songs kept only on this phone -------------------------------------

export const MUSIC_IMPORT_FLAG_PREFIX = "sophia_my_files_music_import_v1_";
/** Server limit for import-music. */
export const MUSIC_IMPORT_MAX_BYTES = 30 * 1024 * 1024;

export function musicImportFlagKey(userId: string) {
  return MUSIC_IMPORT_FLAG_PREFIX + userId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
}

export type LocalSongLike = {
  id: string;
  title: string;
  updatedAt: string;
  neuralUri?: string | null;
  favorite?: boolean;
  audioArtifactId?: string | null;
};

export function isValidImportLocalId(id: string) {
  return /^[a-zA-Z0-9_-]{1,64}$/.test(id);
}

/**
 * Songs to upload: ones with rendered audio that the server hasn't stored yet (no audioArtifactId).
 * Songs already uploaded in an earlier partial run are skipped through doneIds.
 */
export function songsNeedingImport<T extends LocalSongLike>(songs: T[], doneIds: readonly string[] = []) {
  const done = new Set(doneIds);
  return songs.filter((song) =>
    Boolean(song.neuralUri)
    && !song.audioArtifactId
    && isValidImportLocalId(song.id)
    && !done.has(song.id));
}

export function audioMimeForUri(uri: string) {
  const lower = uri.toLowerCase().split("?")[0] ?? "";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".m4a") || lower.endsWith(".mp4")) return "audio/mp4";
  if (lower.endsWith(".aac")) return "audio/aac";
  if (lower.endsWith(".ogg")) return "audio/ogg";
  return "audio/mpeg";
}

export type ImportDeps<T extends LocalSongLike> = {
  flagDone: () => Promise<boolean>;
  setFlagDone: () => Promise<void>;
  readDoneIds: () => Promise<string[]>;
  writeDoneIds: (ids: string[]) => Promise<void>;
  listSongs: () => Promise<T[]>;
  fileSize: (uri: string) => Promise<number | null>;
  readBase64: (uri: string) => Promise<string>;
  upload: (body: { localId: string; title: string; mimeType: string; audioBase64: string; favorite?: boolean; createdAt?: string }) => Promise<{ id: string }>;
  rememberArtifact: (songId: string, artifactId: string) => Promise<void>;
};

export type ImportOutcome = { ran: boolean; uploaded: number; skipped: number; failed: number };

/**
 * Upload local-only songs once. Safe to call on every launch: it returns at once when the flag is set,
 * the server dedupes by local song id, and each uploaded song is remembered so a retry never re-sends it.
 * The flag is only set when nothing failed, so a dropped connection is retried next launch.
 */
export async function runLocalMusicImport<T extends LocalSongLike>(deps: ImportDeps<T>): Promise<ImportOutcome> {
  if (await deps.flagDone()) return { ran: false, uploaded: 0, skipped: 0, failed: 0 };
  const songs = await deps.listSongs();
  const doneIds = await deps.readDoneIds();
  const pending = songsNeedingImport(songs, doneIds);
  let uploaded = 0;
  let skipped = 0;
  let failed = 0;
  const done = new Set(doneIds);
  for (const song of pending) {
    const uri = song.neuralUri!;
    try {
      const size = await deps.fileSize(uri);
      if (size === null || size <= 0 || size > MUSIC_IMPORT_MAX_BYTES) {
        // Missing or too large to upload: nothing to retry.
        skipped += 1;
        done.add(song.id);
        continue;
      }
      const audioBase64 = await deps.readBase64(uri);
      const result = await deps.upload({
        localId: song.id,
        title: song.title,
        mimeType: audioMimeForUri(uri),
        audioBase64,
        favorite: Boolean(song.favorite),
        createdAt: song.updatedAt,
      });
      if (result?.id) await deps.rememberArtifact(song.id, result.id);
      done.add(song.id);
      uploaded += 1;
    } catch {
      failed += 1;
    }
  }
  await deps.writeDoneIds([...done]);
  if (failed === 0) await deps.setFlagDone();
  return { ran: true, uploaded, skipped, failed };
}
