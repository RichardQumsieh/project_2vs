/**
 * Keeps starred messages in step with the server, so stars survive reinstalls and show on the Saved screen.
 * Only ids travel: the chat id and the message key. Message text stays on the phone.
 */
import * as SecureStore from "expo-secure-store";
import { api, getApiCookie, request } from "./api";
import { parseStarred, starredStorageKey } from "./chat-extras-model";
import {
  chatsWithStars,
  groupBookmarks,
  mergeChatStars,
  parseIdList,
  parsePending,
  queuePending,
  type BookmarkRef,
  type PendingStar,
  type SavedStar,
} from "./saved-bookmarks-model";

const PENDING_KEY = "sophia_star_sync_pending";
const CHATS_KEY = "sophia_star_sync_chats";
const UPLOADED_KEY = "sophia_star_sync_uploaded";
const KEY_OK = /^[A-Za-z0-9._:-]{1,120}$/;

async function read(key: string) {
  try { return await SecureStore.getItemAsync(key); } catch { return null; }
}
async function write(key: string, value: string) {
  try { await SecureStore.setItemAsync(key, value); } catch { /* best effort */ }
}

function statusOf(error: unknown) {
  return (error as { status?: number } | null)?.status ?? 0;
}

/** A client error that retrying won't fix (not signed out, timeout or rate limit). */
function permanent(error: unknown) {
  const status = statusOf(error);
  return status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
}

export const bookmarksApi = {
  list: (cookie: string) => request<{ bookmarks: SavedStar[] }>("/bookmarks", {}, cookie),
  set: (cookie: string, conversationId: string, messageKey: string, starred: boolean) =>
    request<{ starred: boolean }>("/bookmarks", { method: "PUT", body: JSON.stringify({ conversationId, messageKey, starred }) }, cookie),
  sync: (cookie: string, items: BookmarkRef[]) =>
    request<{ added: number; bookmarks: SavedStar[] }>("/bookmarks/sync", { method: "POST", body: JSON.stringify({ items }) }, cookie),
};

async function localStars(conversationId: string) {
  return parseStarred(await read(starredStorageKey(conversationId)));
}

/** Remember that a chat has (or had) stars, so the first upload can find older device stars. */
export async function noteStarredChat(conversationId: string) {
  const known = parseIdList(await read(CHATS_KEY));
  if (!known.includes(conversationId)) await write(CHATS_KEY, JSON.stringify([...known, conversationId]));
}

/** Called after a local star toggle: send it, or keep it queued until the network is back. */
export async function pushStarChange(conversationId: string, messageKey: string, starred: boolean) {
  await noteStarredChat(conversationId);
  if (!KEY_OK.test(messageKey)) return;
  const pending = parsePending(await read(PENDING_KEY));
  const cookie = await getApiCookie().catch(() => null);
  if (cookie) {
    try {
      await bookmarksApi.set(cookie, conversationId, messageKey, starred);
      const rest = pending.filter((item) => !(item.conversationId === conversationId && item.messageKey === messageKey));
      if (rest.length !== pending.length) await write(PENDING_KEY, JSON.stringify(rest));
      return;
    } catch (error) {
      if (permanent(error)) return;
    }
  }
  await write(PENDING_KEY, JSON.stringify(queuePending(pending, { conversationId, messageKey, starred })));
}

async function flushPending(cookie: string, pending: PendingStar[]) {
  const left: PendingStar[] = [];
  for (const op of pending) {
    try {
      await bookmarksApi.set(cookie, op.conversationId, op.messageKey, op.starred);
    } catch (error) {
      if (!permanent(error)) left.push(op);
    }
  }
  await write(PENDING_KEY, JSON.stringify(left));
  return left;
}

/**
 * Pull the server's bookmarks, upload stars made before sync existed (once), send queued changes,
 * and update each chat's local star list through "apply". Returns the merged bookmarks, newest first.
 */
export async function syncStarredMessages(
  cookie: string,
  apply: (conversationId: string, ids: string[]) => Promise<void>,
): Promise<SavedStar[]> {
  let pending = parsePending(await read(PENDING_KEY));
  if (pending.length) pending = await flushPending(cookie, pending);
  let bookmarks = (await bookmarksApi.list(cookie)).bookmarks;

  if ((await read(UPLOADED_KEY)) !== "1") {
    const known = parseIdList(await read(CHATS_KEY));
    let conversationIds = known;
    try {
      const all = (await api.conversations(cookie)).conversations.map((conversation) => conversation.id);
      conversationIds = [...new Set([...known, ...all])];
    } catch { /* use the chats we know */ }
    const onServer = new Set(bookmarks.map((item) => item.conversationId + "|" + item.messageKey));
    const removed = new Set(pending.filter((op) => !op.starred).map((op) => op.conversationId + "|" + op.messageKey));
    const upload: BookmarkRef[] = [];
    for (const conversationId of conversationIds) {
      for (const messageKey of await localStars(conversationId)) {
        const id = conversationId + "|" + messageKey;
        if (!onServer.has(id) && !removed.has(id) && KEY_OK.test(messageKey)) upload.push({ conversationId, messageKey });
      }
    }
    for (let offset = 0; offset < upload.length; offset += 500) {
      bookmarks = (await bookmarksApi.sync(cookie, upload.slice(offset, offset + 500))).bookmarks;
    }
    await write(UPLOADED_KEY, "1");
  }

  const grouped = groupBookmarks(bookmarks);
  const known = parseIdList(await read(CHATS_KEY));
  const chats = chatsWithStars(grouped, pending, known);
  const merged: SavedStar[] = [];
  const stamp = new Map(bookmarks.map((item) => [item.conversationId + "|" + item.messageKey, item.createdAt]));
  const now = new Date().toISOString();
  for (const conversationId of chats) {
    const ids = mergeChatStars(grouped.get(conversationId) ?? [], pending, conversationId);
    await apply(conversationId, ids);
    for (const messageKey of ids) {
      merged.push({ conversationId, messageKey, createdAt: stamp.get(conversationId + "|" + messageKey) ?? now });
    }
  }
  await write(CHATS_KEY, JSON.stringify(chats.filter((id) => (grouped.get(id)?.length ?? 0) > 0 || pending.some((op) => op.conversationId === id))));
  return merged.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
