import { Directory, File, Paths } from "expo-file-system";
import type { MusicArrangement, SavedSong } from "./music-model";
import { isMusicArrangement } from "./music-model";

const INDEX = "library.json";

function folder() {
  const directory = new Directory(Paths.document, "sophia-songs");
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  return directory;
}

function indexFile() {
  return new File(folder(), INDEX);
}

async function readIndex(): Promise<SavedSong[]> {
  const file = indexFile();
  if (!file.exists) return [];
  try {
    const raw = JSON.parse(await file.text()) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((row): row is SavedSong => Boolean(row && typeof row === "object" && typeof (row as SavedSong).id === "string" && isMusicArrangement((row as SavedSong).arrangement)));
  } catch {
    return [];
  }
}

async function writeIndex(rows: SavedSong[]) {
  const file = indexFile();
  if (!file.exists) file.create({ overwrite: true, intermediates: true });
  await file.write(JSON.stringify(rows));
}

export async function listSavedSongs(): Promise<SavedSong[]> {
  const rows = await readIndex();
  return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveSong(input: { id?: string; title: string; arrangement: MusicArrangement; vocalUri: string | null; neuralUri?: string | null; engine?: "studio" | "neural"; modelId?: string | null; favorite?: boolean; audioArtifactId?: string | null }): Promise<SavedSong> {
  const rows = await readIndex();
  const id = input.id ?? `song-${Date.now().toString(36)}`;
  const previous = rows.find((row) => row.id === id);
  const next: SavedSong = {
    id,
    title: input.title.trim().slice(0, 80) || input.arrangement.title,
    updatedAt: new Date().toISOString(),
    arrangement: { ...input.arrangement, title: input.title.trim().slice(0, 80) || input.arrangement.title },
    vocalUri: input.vocalUri,
    neuralUri: input.neuralUri ?? null,
    engine: input.neuralUri ? "neural" : (input.engine ?? "neural"),
    modelId: input.modelId ?? null,
    favorite: input.favorite ?? previous?.favorite ?? false,
    audioArtifactId: input.audioArtifactId ?? previous?.audioArtifactId ?? null,
  };
  const without = rows.filter((row) => row.id !== id);
  without.unshift(next);
  await writeIndex(without.slice(0, 40));
  return next;
}

export async function renameSong(id: string, title: string): Promise<SavedSong | null> {
  const rows = await readIndex();
  const found = rows.find((row) => row.id === id);
  if (!found) return null;
  return saveSong({ id, title, arrangement: found.arrangement, vocalUri: found.vocalUri, neuralUri: found.neuralUri, engine: found.engine, modelId: found.modelId, favorite: found.favorite, audioArtifactId: found.audioArtifactId });
}

export async function deleteSong(id: string) {
  const rows = await readIndex();
  await writeIndex(rows.filter((row) => row.id !== id));
}

export async function syncSongsToBackend(save: (songs: Array<Pick<SavedSong, "id" | "title" | "updatedAt" | "arrangement">>) => Promise<unknown>, rows?: SavedSong[]) {
  const songs = rows ?? await readIndex();
  await save(songs.map((song) => ({ id: song.id, title: song.title, updatedAt: song.updatedAt, arrangement: song.arrangement })));
}

/** Remember which My files artifact holds a saved song, so it is never uploaded twice. */
export async function setSongArtifactId(id: string, audioArtifactId: string) {
  const rows = await readIndex();
  let changed = false;
  const next = rows.map((row) => {
    if (row.id !== id) return row;
    changed = true;
    return { ...row, audioArtifactId };
  });
  if (changed) await writeIndex(next);
}
