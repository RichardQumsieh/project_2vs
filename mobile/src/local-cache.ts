/**
 * Lightweight persistent JSON file cache backed by expo-file-system.
 * Falls back safely to an in-memory map in Node/vitest environments where
 * documentDirectory is unavailable.
 */
import * as FileSystem from "expo-file-system/legacy";

const memoryStore = new Map<string, string>();
let dirReady = false;

function safeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
}

function cacheDir(): string | null {
  const base = FileSystem.documentDirectory;
  if (!base) return null;
  return `${base}sophia-cache/`;
}

async function ensureDir(dir: string): Promise<void> {
  if (dirReady) return;
  try {
    const info = await FileSystem.getInfoAsync(dir);
    if (!info.exists) {
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    }
    dirReady = true;
  } catch {
    // Fall back to memory store if filesystem is unavailable.
  }
}

export async function readJsonCache<T>(key: string): Promise<T | null> {
  const k = safeKey(key);
  const dir = cacheDir();
  if (dir) {
    try {
      const path = `${dir}${k}.json`;
      const info = await FileSystem.getInfoAsync(path);
      if (info.exists) {
        const raw = await FileSystem.readAsStringAsync(path);
        memoryStore.set(k, raw);
        return JSON.parse(raw) as T;
      }
    } catch {
      // Fall through to memory store.
    }
  }
  const mem = memoryStore.get(k);
  if (!mem) return null;
  try {
    return JSON.parse(mem) as T;
  } catch {
    return null;
  }
}

export async function writeJsonCache<T>(key: string, value: T): Promise<void> {
  const k = safeKey(key);
  const raw = JSON.stringify(value);
  memoryStore.set(k, raw);
  const dir = cacheDir();
  if (!dir) return;
  try {
    await ensureDir(dir);
    await FileSystem.writeAsStringAsync(`${dir}${k}.json`, raw);
  } catch {
    // Memory copy is already updated.
  }
}

export async function deleteJsonCache(key: string): Promise<void> {
  const k = safeKey(key);
  memoryStore.delete(k);
  const dir = cacheDir();
  if (!dir) return;
  try {
    await FileSystem.deleteAsync(`${dir}${k}.json`, { idempotent: true });
  } catch {
    // Ignore missing file.
  }
}

export function clearMemoryCacheForTests(): void {
  memoryStore.clear();
  dirReady = false;
}
