/** Persist queue, history, likes, and resume position in the app document folder. */

import { Directory, File, Paths } from "expo-file-system";
import { emptySnapshot, parseSnapshot, serializeSnapshot } from "./queue-store";
import type { PlayerSnapshot } from "./types";

function folder() {
  const directory = new Directory(Paths.document, "sophia-player");
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  return directory;
}

function stateFile() {
  return new File(folder(), "state.json");
}

export async function loadPlayerSnapshot(): Promise<PlayerSnapshot> {
  try {
    const file = stateFile();
    if (!file.exists) return emptySnapshot();
    return parseSnapshot(JSON.parse(await file.text()));
  } catch {
    return emptySnapshot();
  }
}

export async function savePlayerSnapshot(snapshot: PlayerSnapshot): Promise<void> {
  try {
    const file = stateFile();
    if (!file.exists) file.create({ overwrite: true, intermediates: true });
    await file.write(serializeSnapshot(snapshot));
  } catch {
    /* persistence is best-effort */
  }
}
