/**
 * One-time upload of songs that were only ever kept on this phone, into "My files" in the cloud.
 * Runs once per signed-in person after sign-in; safe to call on every launch.
 */
import { File } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { libraryApi, readLocalFileBase64 } from "./sophia-library-api";
import { musicImportFlagKey, runLocalMusicImport, type ImportOutcome } from "./sophia-library-model";
import { listSavedSongs, setSongArtifactId } from "./studio-library";

const DONE_IDS_PREFIX = "sophia_my_files_music_import_done_";

function doneIdsKey(userId: string) {
  return DONE_IDS_PREFIX + userId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
}

async function readJsonIds(key: string): Promise<string[]> {
  try {
    const raw = await SecureStore.getItemAsync(key);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function localFileSize(uri: string): number | null {
  try {
    const file = new File(uri);
    if (!file.exists) return null;
    return file.size ?? null;
  } catch {
    return null;
  }
}

const running = new Map<string, Promise<ImportOutcome>>();

/** Upload this phone's local-only songs to My files once for this user. Never throws. */
export function importLocalSongsOnce(cookie: string, userId: string): Promise<ImportOutcome> {
  const existing = running.get(userId);
  if (existing) return existing;
  const flagKey = musicImportFlagKey(userId);
  const idsKey = doneIdsKey(userId);
  const task = runLocalMusicImport({
    flagDone: async () => (await SecureStore.getItemAsync(flagKey).catch(() => null)) === "1",
    setFlagDone: () => SecureStore.setItemAsync(flagKey, "1"),
    readDoneIds: () => readJsonIds(idsKey),
    writeDoneIds: (ids) => SecureStore.setItemAsync(idsKey, JSON.stringify(ids)),
    listSongs: () => listSavedSongs(),
    fileSize: async (uri) => localFileSize(uri),
    readBase64: (uri) => readLocalFileBase64(uri),
    upload: (body) => libraryApi.importSong(cookie, body),
    rememberArtifact: (songId, artifactId) => setSongArtifactId(songId, artifactId),
  }).catch(() => ({ ran: false, uploaded: 0, skipped: 0, failed: 1 })).finally(() => { running.delete(userId); });
  running.set(userId, task);
  return task;
}
