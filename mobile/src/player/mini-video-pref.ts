/** Remember whether the floating mini YouTube card is hidden (audio keeps playing). */

import { Directory, File, Paths } from "expo-file-system";

function prefFile() {
  const directory = new Directory(Paths.document, "sophia-player");
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  return new File(directory, "mini-video.json");
}

export async function loadMiniVideoHidden(): Promise<boolean> {
  try {
    const file = prefFile();
    if (!file.exists) return false;
    const parsed = JSON.parse(await file.text()) as { hidden?: boolean };
    return parsed.hidden === true;
  } catch {
    return false;
  }
}

export async function saveMiniVideoHidden(hidden: boolean): Promise<void> {
  try {
    const file = prefFile();
    if (!file.exists) file.create({ overwrite: true, intermediates: true });
    await file.write(JSON.stringify({ hidden }));
  } catch { /* best effort */ }
}
