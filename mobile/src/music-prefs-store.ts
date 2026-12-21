import * as SecureStore from "expo-secure-store";
import { presenceApi } from "./presence-api";
import { compactPrefsForSync, DEFAULT_MUSIC_PREFS, parseMusicPreferences, type MusicPreferences } from "./music-prefs";

const KEY = "sophia_music_prefs_v1";

let cache: MusicPreferences = { ...DEFAULT_MUSIC_PREFS, vocal: { ...DEFAULT_MUSIC_PREFS.vocal }, ambienceVolume: 0 };
let hydrated = false;
const listeners = new Set<(prefs: MusicPreferences) => void>();

function emit() {
  for (const listener of listeners) listener(cache);
}

export function currentMusicPrefs() {
  return cache;
}

export function musicPrefsHydrated() {
  return hydrated;
}

export function onMusicPrefs(listener: (prefs: MusicPreferences) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function loadMusicPrefs(): Promise<MusicPreferences> {
  let localLoaded = false;
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    if (raw) {
      cache = parseMusicPreferences(JSON.parse(raw));
      localLoaded = true;
    }
  } catch { /* keep defaults */ }
  try {
    const remote = await presenceApi.musicPreferences();
    if (remote?.preferences) {
      const remotePrefs = parseMusicPreferences({ ...remote.preferences, lastArrangement: cache.lastArrangement });
      cache = parseMusicPreferences({
        ...cache,
        ...remote.preferences,
        lastArrangement: cache.lastArrangement,
        // Local OFF wins so a stale backend ON cannot restart room audio after the user silenced it.
        audioEnabled: localLoaded ? cache.audioEnabled : remotePrefs.audioEnabled,
        roomAmbienceEnabled: localLoaded ? cache.roomAmbienceEnabled : remotePrefs.roomAmbienceEnabled,
        ambienceVolume: localLoaded ? cache.ambienceVolume : remotePrefs.ambienceVolume,
      });
    }
  } catch { /* offline is fine */ }
  if (!cache.roomAmbienceEnabled) cache = { ...cache, ambienceVolume: cache.ambienceVolume };
  hydrated = true;
  emit();
  return cache;
}

export async function saveMusicPrefs(patch: Partial<MusicPreferences>): Promise<MusicPreferences> {
  cache = parseMusicPreferences({ ...cache, ...patch, vocal: patch.vocal ?? cache.vocal });
  if (patch.roomAmbienceEnabled === false) cache = { ...cache, roomAmbienceEnabled: false };
  try { await SecureStore.setItemAsync(KEY, JSON.stringify(cache)); } catch { /* local cache still holds */ }
  try {
    const saved = await presenceApi.saveMusicPreferences(compactPrefsForSync(cache));
    if (saved?.preferences && typeof saved.preferences.roomAmbienceEnabled === "boolean") {
      cache = parseMusicPreferences({
        ...cache,
        ...saved.preferences,
        lastArrangement: cache.lastArrangement,
        roomAmbienceEnabled: cache.roomAmbienceEnabled,
        audioEnabled: cache.audioEnabled,
      });
    }
  } catch { /* durable sync is best-effort */ }
  hydrated = true;
  emit();
  return cache;
}
