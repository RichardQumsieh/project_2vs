import {
  EncodingType, deleteAsync, documentDirectory, getFreeDiskStorageAsync, getInfoAsync, makeDirectoryAsync, readAsStringAsync,
  readDirectoryAsync, writeAsStringAsync,
} from "expo-file-system/legacy";
import { StudioStore, type StudioFs } from "./studio-store";

/** Studio files live in the app's private document directory (not the cache, so the OS never clears them). */
function root() {
  if (!documentDirectory) throw new Error("This phone has no private storage for Studio apps.");
  return documentDirectory + "studio/";
}

function uri(path: string) {
  if (path.split("/").some((part) => part === ".." || part === "")) throw new Error("Invalid Studio path.");
  return root() + path;
}

async function ensureParent(path: string) {
  const at = path.lastIndexOf("/");
  const dir = at > 0 ? root() + path.slice(0, at) : root();
  const info = await getInfoAsync(dir);
  if (!info.exists) await makeDirectoryAsync(dir, { intermediates: true });
}

async function exists(path: string) {
  try { return (await getInfoAsync(uri(path))).exists; } catch { return false; }
}

async function sizeOf(target: string): Promise<number> {
  const info = await getInfoAsync(target);
  if (!info.exists) return 0;
  if (!info.isDirectory) return info.size ?? 0;
  let total = 0;
  for (const name of await readDirectoryAsync(target)) total += await sizeOf(target.replace(/\/?$/, "/") + name);
  return total;
}

export const nativeStudioFs: StudioFs = {
  async readText(path) {
    if (!(await exists(path))) return null;
    return readAsStringAsync(uri(path));
  },
  async writeText(path, text) {
    await ensureParent(path);
    await writeAsStringAsync(uri(path), text);
  },
  async readBase64(path) {
    if (!(await exists(path))) return null;
    return readAsStringAsync(uri(path), { encoding: EncodingType.Base64 });
  },
  async writeBase64(path, base64) {
    await ensureParent(path);
    await writeAsStringAsync(uri(path), base64, { encoding: EncodingType.Base64 });
  },
  async remove(path) {
    await deleteAsync(uri(path), { idempotent: true });
  },
  async list(dir) {
    const target = uri(dir);
    const info = await getInfoAsync(target);
    if (!info.exists || !info.isDirectory) return [];
    const out = [];
    for (const name of await readDirectoryAsync(target)) {
      const entry = await getInfoAsync(target + "/" + name);
      if (entry.exists && !entry.isDirectory) out.push({ name, bytes: entry.size ?? 0, modified: Math.round((entry.modificationTime ?? 0) * 1000) });
    }
    return out;
  },
  async size(path) {
    return sizeOf(uri(path));
  },
  async freeBytes() {
    try { return await getFreeDiskStorageAsync(); } catch { return null; }
  },
};

export const studioStore = new StudioStore(nativeStudioFs);
