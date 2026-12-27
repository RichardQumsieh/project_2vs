/**
 * Starred chat messages, synced across a person's devices as bookmarks.
 * Only ids are stored: the chat id and the logical message key. Never message text.
 */

import { z } from "zod";

export const MAX_BOOKMARKS_PER_USER = 5000;
export const MAX_BOOKMARK_SYNC_BATCH = 500;

const uuid = z.string().uuid();
export const bookmarkKeySchema = z.string().trim().min(1).max(120).regex(/^[A-Za-z0-9._:-]+$/, "Invalid message key.");

export const bookmarkBodySchema = z.object({
  conversationId: uuid,
  messageKey: bookmarkKeySchema,
  starred: z.boolean(),
}).strict();

export const bookmarkSyncSchema = z.object({
  items: z.array(z.object({ conversationId: uuid, messageKey: bookmarkKeySchema }).strict()).max(MAX_BOOKMARK_SYNC_BATCH),
}).strict();

export type BookmarkRecord = {
  id: string;
  userId: string;
  conversationId: string;
  messageKey: string;
  createdAt: Date;
};

export type BookmarkStore = {
  isMember(conversationId: string, userId: string): Promise<boolean>;
  list(userId: string): Promise<BookmarkRecord[]>;
  count(userId: string): Promise<number>;
  upsert(input: { userId: string; conversationId: string; messageKey: string }): Promise<BookmarkRecord>;
  remove(userId: string, conversationId: string, messageKey: string): Promise<number>;
};

export function serializeBookmark(row: BookmarkRecord) {
  return { conversationId: row.conversationId, messageKey: row.messageKey, createdAt: row.createdAt.toISOString() };
}

export async function listBookmarks(store: BookmarkStore, userId: string) {
  const rows = await store.list(userId);
  return rows
    .slice()
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map(serializeBookmark);
}

export type BookmarkResult = { ok: true; starred: boolean } | { ok: false; status: 403 | 409; error: string };

export async function setBookmark(
  store: BookmarkStore,
  userId: string,
  input: { conversationId: string; messageKey: string; starred: boolean },
): Promise<BookmarkResult> {
  if (!input.starred) {
    await store.remove(userId, input.conversationId, input.messageKey);
    return { ok: true, starred: false };
  }
  if (!(await store.isMember(input.conversationId, userId))) {
    return { ok: false, status: 403, error: "You are not in that chat." };
  }
  if ((await store.count(userId)) >= MAX_BOOKMARKS_PER_USER) {
    return { ok: false, status: 409, error: "You've reached the limit of saved messages." };
  }
  await store.upsert({ userId, conversationId: input.conversationId, messageKey: input.messageKey });
  return { ok: true, starred: true };
}

/** Upload stars made on this device before sync existed. Items from chats the person isn't in are skipped. */
export async function syncBookmarks(
  store: BookmarkStore,
  userId: string,
  items: readonly { conversationId: string; messageKey: string }[],
) {
  let added = 0;
  const membership = new Map<string, boolean>();
  let count = await store.count(userId);
  for (const item of items) {
    if (count >= MAX_BOOKMARKS_PER_USER) break;
    let member = membership.get(item.conversationId);
    if (member === undefined) {
      member = await store.isMember(item.conversationId, userId);
      membership.set(item.conversationId, member);
    }
    if (!member) continue;
    await store.upsert({ userId, conversationId: item.conversationId, messageKey: item.messageKey });
    added += 1;
    count += 1;
  }
  return { added, bookmarks: await listBookmarks(store, userId) };
}
