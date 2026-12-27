/** Starred messages per chat, saved in the device's secure store (ids only, never message text), and synced to the account. */
import * as SecureStore from "expo-secure-store";
import { useEffect, useState } from "react";
import { parseStarred, starredStorageKey, toggleStar } from "./chat-extras-model";
import { noteStarredChat, pushStarChange, syncStarredMessages } from "./saved-bookmarks-sync";
import { getApiCookie } from "./api";
import { showSavedFeedback } from "./saved-feedback";
import { t } from "./i18n";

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

let synced: Promise<void> | null = null;

/** Pull the account's stars once per app session, so stars made on another device show in this chat. */
function syncOnce() {
  if (!synced) {
    synced = getApiCookie()
      .then((cookie) => (cookie ? syncStarredMessages(cookie, replaceStarred) : undefined))
      .then(() => undefined)
      .catch(() => { synced = null; });
  }
  return synced;
}

async function persist(conversationId: string, ids: string[]) {
  try {
    await SecureStore.setItemAsync(starredStorageKey(conversationId), JSON.stringify(ids));
  } catch {
    // Stars still work for this session if the store is unavailable.
  }
}

export async function toggleStarred(conversationId: string, key: string) {
  const next = toggleStar(await load(conversationId), key);
  emit(conversationId, next);
  await persist(conversationId, next);
  const starred = next.includes(key);
  void pushStarChange(conversationId, key, starred).catch(() => undefined);
  showSavedFeedback(starred ? t("saved.messageStarred") : t("saved.messageUnstarred"));
  return starred;
}

/** Replace a chat's stars with the list agreed with the server (used by the bookmark sync). */
export async function replaceStarred(conversationId: string, ids: string[]) {
  const current = await load(conversationId);
  if (current.length === ids.length && current.every((id) => ids.includes(id))) return;
  emit(conversationId, ids);
  await persist(conversationId, ids);
}

/** Local stars of one chat (used by the Saved screen when the server can't be reached). */
export async function starredIds(conversationId: string) {
  return load(conversationId);
}

export async function rememberStarredChat(conversationId: string) {
  await noteStarredChat(conversationId);
}

export function useStarred(conversationId: string): string[] {
  const [ids, setIds] = useState<string[]>(() => cache.get(conversationId) ?? []);
  useEffect(() => {
    let alive = true;
    const set = listeners.get(conversationId) ?? new Set();
    const listener = (next: string[]) => { if (alive) setIds(next); };
    set.add(listener);
    listeners.set(conversationId, set);
    void load(conversationId).then((loaded) => {
      if (alive) setIds(loaded);
      if (loaded.length) void noteStarredChat(conversationId).catch(() => undefined);
      void syncOnce();
    });
    return () => {
      alive = false;
      set.delete(listener);
    };
  }, [conversationId]);
  return ids;
}
