import * as SecureStore from "expo-secure-store";
import { presenceApi } from "./presence-api";
import { compactPrefsForSync, DEFAULT_MUSIC_PREFS, parseMusicPreferences, type MusicPreferences } from "./music-prefs";

const KEY = "sophia_music_prefs_v1";

let cache: MusicPreferences = { ...DEFAULT_MUSIC_PREFS, vocal: { ...DEFAULT_MUSIC_PREFS.vocal } };
const listeners = new Set<(prefs: MusicPreferences) => void>();

function emit() {
  for (const listener of listeners) listener(cache);
}

export function currentMusicPrefs() {
  return cache;
}

export function onMusicPrefs(listener: (prefs: MusicPreferences) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function loadMusicPrefs(): Promise<MusicPreferences> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    if (raw) cache = parseMusicPreferences(JSON.parse(raw));
  } catch { /* keep defaults */ }
  try {
    const remote = await presenceApi.musicPreferences();
    if (remote?.preferences) cache = parseMusicPreferences({ ...cache, ...remote.preferences, lastArrangement: cache.lastArrangement });
  } catch { /* offline is fine */ }
  emit();
  return cache;
}

export async function saveMusicPrefs(patch: Partial<MusicPreferences>): Promise<MusicPreferences> {
  cache = parseMusicPreferences({ ...cache, ...patch, vocal: patch.vocal ?? cache.vocal });
  try { await SecureStore.setItemAsync(KEY, JSON.stringify(cache)); } catch { /* local cache still holds */ }
  try { await presenceApi.saveMusicPreferences(compactPrefsForSync(cache)); } catch { /* durable sync is best-effort */ }
  emit();
  return cache;
}
