/** Starred messages per chat, saved in the device's secure store (ids only, never message text). */
import * as SecureStore from "expo-secure-store";
import { useEffect, useState } from "react";
import { parseStarred, starredStorageKey, toggleStar } from "./chat-extras-model";

const cache = new Map<string, string[]>();
const listeners = new Map<string, Set<(ids: string[]) => void>>();

function emit(conversationId: string, ids: string[]) {
  cache.set(conversationId, ids);
  listeners.get(conversationId)?.forEach((listener) => listener(ids));
}

async function load(conversationId: string) {
  if (cache.has(conversationId)) return cache.get(conversationId)!;
  let raw: string | null = null;
  try {
    raw = await SecureStore.getItemAsync(starredStorageKey(conversationId));
  } catch {
    raw = null;
  }
  const ids = parseStarred(raw);
  emit(conversationId, ids);
  return ids;
}

export async function toggleStarred(conversationId: string, key: string) {
  const next = toggleStar(await load(conversationId), key);
  emit(conversationId, next);
  try {
    await SecureStore.setItemAsync(starredStorageKey(conversationId), JSON.stringify(next));
  } catch {
    // Stars still work for this session if the store is unavailable.
  }
  return next.includes(key);
}

export function useStarred(conversationId: string): string[] {
  const [ids, setIds] = useState<string[]>(() => cache.get(conversationId) ?? []);
  useEffect(() => {
    let alive = true;
    const set = listeners.get(conversationId) ?? new Set();
    const listener = (next: string[]) => { if (alive) setIds(next); };
    set.add(listener);
    listeners.set(conversationId, set);
    void load(conversationId).then((loaded) => { if (alive) setIds(loaded); });
    return () => {
      alive = false;
      set.delete(listener);
    };
  }, [conversationId]);
  return ids;
}
