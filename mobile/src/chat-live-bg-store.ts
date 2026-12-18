import * as SecureStore from "expo-secure-store";
import { liveBgStorageKey, parseLiveBgId, type ChatLiveBgId } from "./chat-live-bg-model";

const cache = new Map<string, ChatLiveBgId | null>();
const listeners = new Map<string, Set<(id: ChatLiveBgId | null) => void>>();

function notify(conversationId: string, value: ChatLiveBgId | null) {
  const set = listeners.get(conversationId);
  if (!set) return;
  for (const fn of set) fn(value);
}

export function getChatLiveBg(conversationId: string): ChatLiveBgId | null {
  return cache.get(conversationId) ?? null;
}

export async function loadChatLiveBg(conversationId: string): Promise<ChatLiveBgId | null> {
  if (cache.has(conversationId)) return cache.get(conversationId) ?? null;
  try {
    const raw = await SecureStore.getItemAsync(liveBgStorageKey(conversationId));
    const parsed = parseLiveBgId(raw);
    cache.set(conversationId, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export async function setChatLiveBg(conversationId: string, id: ChatLiveBgId | null): Promise<void> {
  cache.set(conversationId, id);
  notify(conversationId, id);
  const key = liveBgStorageKey(conversationId);
  try {
    if (id) await SecureStore.setItemAsync(key, id);
    else await SecureStore.deleteItemAsync(key);
  } catch {
    // Keep in-memory selection even if SecureStore is unavailable.
  }
}

export function subscribeChatLiveBg(conversationId: string, fn: (id: ChatLiveBgId | null) => void): () => void {
  let set = listeners.get(conversationId);
  if (!set) {
    set = new Set();
    listeners.set(conversationId, set);
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
    if (set && set.size === 0) listeners.delete(conversationId);
  };
}
