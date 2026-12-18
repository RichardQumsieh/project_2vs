import * as SecureStore from "expo-secure-store";
import {
  GLOBAL_WALLPAPER_STORAGE_KEY,
  SAVED_WALLPAPERS_STORAGE_KEY,
  liveBgStorageKey,
  parseWallpaperChoice,
  serializeWallpaperChoice,
  type ChatLiveBgId,
  type ChatWallpaperChoice,
} from "./chat-live-bg-model";

const overrideCache = new Map<string, ChatWallpaperChoice | null>();
const overrideLoaded = new Set<string>();
let globalCache: ChatWallpaperChoice | null = null;
let globalLoaded = false;

const chatListeners = new Map<string, Set<(resolved: ChatWallpaperChoice | null) => void>>();
const globalListeners = new Set<(value: ChatWallpaperChoice | null) => void>();

function resolveValue(conversationId: string): ChatWallpaperChoice | null {
  const override = overrideCache.get(conversationId) ?? null;
  if (override) {
    return override.kind === "none" ? null : override;
  }
  if (globalCache && globalCache.kind !== "none") {
    return globalCache;
  }
  return null;
}

function notifyChat(conversationId: string) {
  const set = chatListeners.get(conversationId);
  if (!set) return;
  const resolved = resolveValue(conversationId);
  for (const fn of set) fn(resolved);
}

function notifyAllChats() {
  for (const conversationId of chatListeners.keys()) {
    notifyChat(conversationId);
  }
}

function notifyGlobal() {
  const val = globalCache && globalCache.kind !== "none" ? globalCache : null;
  for (const fn of globalListeners) fn(val);
  notifyAllChats();
}

export function getGlobalChatWallpaper(): ChatWallpaperChoice | null {
  return globalCache && globalCache.kind !== "none" ? globalCache : null;
}

export async function loadGlobalChatWallpaper(): Promise<ChatWallpaperChoice | null> {
  if (globalLoaded) return getGlobalChatWallpaper();
  try {
    const raw = await SecureStore.getItemAsync(GLOBAL_WALLPAPER_STORAGE_KEY);
    globalCache = parseWallpaperChoice(raw);
    globalLoaded = true;
    notifyGlobal();
    return getGlobalChatWallpaper();
  } catch {
    globalLoaded = true;
    return getGlobalChatWallpaper();
  }
}

export async function setGlobalChatWallpaper(choice: ChatWallpaperChoice | null): Promise<void> {
  globalCache = choice && choice.kind !== "none" ? choice : null;
  globalLoaded = true;
  notifyGlobal();
  try {
    if (globalCache) await SecureStore.setItemAsync(GLOBAL_WALLPAPER_STORAGE_KEY, serializeWallpaperChoice(globalCache));
    else await SecureStore.deleteItemAsync(GLOBAL_WALLPAPER_STORAGE_KEY);
  } catch {
    // Keep in-memory selection even if SecureStore is unavailable.
  }
}

export function subscribeGlobalChatWallpaper(fn: (value: ChatWallpaperChoice | null) => void): () => void {
  globalListeners.add(fn);
  return () => {
    globalListeners.delete(fn);
  };
}

export function getChatWallpaperOverride(conversationId: string): ChatWallpaperChoice | null {
  return overrideCache.get(conversationId) ?? null;
}

export function getResolvedChatWallpaper(conversationId: string): ChatWallpaperChoice | null {
  return resolveValue(conversationId);
}

export async function loadResolvedChatWallpaper(conversationId: string): Promise<ChatWallpaperChoice | null> {
  if (!globalLoaded) {
    await loadGlobalChatWallpaper();
  }
  if (!overrideLoaded.has(conversationId)) {
    try {
      const raw = await SecureStore.getItemAsync(liveBgStorageKey(conversationId));
      overrideCache.set(conversationId, parseWallpaperChoice(raw));
    } catch {
      overrideCache.set(conversationId, null);
    }
    overrideLoaded.add(conversationId);
  }
  return resolveValue(conversationId);
}

export async function setChatWallpaperOverride(conversationId: string, choice: ChatWallpaperChoice | null): Promise<void> {
  overrideCache.set(conversationId, choice);
  overrideLoaded.add(conversationId);
  notifyChat(conversationId);
  const key = liveBgStorageKey(conversationId);
  try {
    if (choice) await SecureStore.setItemAsync(key, serializeWallpaperChoice(choice));
    else await SecureStore.deleteItemAsync(key);
  } catch {
    // Keep in-memory selection even if SecureStore is unavailable.
  }
}

export function subscribeResolvedChatWallpaper(
  conversationId: string,
  fn: (resolved: ChatWallpaperChoice | null) => void,
): () => void {
  let set = chatListeners.get(conversationId);
  if (!set) {
    set = new Set();
    chatListeners.set(conversationId, set);
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
    if (set && set.size === 0) chatListeners.delete(conversationId);
  };
}

// Saved custom wallpapers (AI-generated live specs & static images)
export async function loadSavedWallpapers(): Promise<ChatWallpaperChoice[]> {
  try {
    const raw = await SecureStore.getItemAsync(SAVED_WALLPAPERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: ChatWallpaperChoice[] = [];
    for (const item of parsed) {
      const choice = parseWallpaperChoice(typeof item === "string" ? item : JSON.stringify(item));
      if (choice && choice.kind !== "none") out.push(choice);
    }
    return out;
  } catch {
    return [];
  }
}

export async function saveCustomWallpaper(choice: ChatWallpaperChoice): Promise<ChatWallpaperChoice[]> {
  const existing = await loadSavedWallpapers();
  const next = [choice, ...existing.filter((item) => serializeWallpaperChoice(item) !== serializeWallpaperChoice(choice))].slice(0, 20);
  try {
    await SecureStore.setItemAsync(SAVED_WALLPAPERS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export async function removeSavedWallpaper(index: number): Promise<ChatWallpaperChoice[]> {
  const existing = await loadSavedWallpapers();
  const next = existing.filter((_, idx) => idx !== index);
  try {
    await SecureStore.setItemAsync(SAVED_WALLPAPERS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

// Backward-compatible helpers
export function getChatLiveBg(conversationId: string): ChatLiveBgId | null {
  const resolved = resolveValue(conversationId);
  return resolved?.kind === "live" ? resolved.templateId : null;
}

export async function loadChatLiveBg(conversationId: string): Promise<ChatLiveBgId | null> {
  const resolved = await loadResolvedChatWallpaper(conversationId);
  return resolved?.kind === "live" ? resolved.templateId : null;
}

export async function setChatLiveBg(conversationId: string, id: ChatLiveBgId | null): Promise<void> {
  await setChatWallpaperOverride(conversationId, id ? { kind: "live", templateId: id } : null);
}

export function subscribeChatLiveBg(conversationId: string, fn: (id: ChatLiveBgId | null) => void): () => void {
  return subscribeResolvedChatWallpaper(conversationId, (resolved) => {
    fn(resolved?.kind === "live" ? resolved.templateId : null);
  });
}
