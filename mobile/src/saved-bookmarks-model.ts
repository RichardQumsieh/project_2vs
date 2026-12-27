/**
 * Pure helpers for starred-message bookmarks synced with the server (ids only).
 * No React Native imports, so they run under vitest.
 */

export type BookmarkRef = { conversationId: string; messageKey: string };
/** A star or unstar made on this phone that the server hasn't confirmed yet. */
export type PendingStar = BookmarkRef & { starred: boolean };

const ID = /^[A-Za-z0-9._:-]{1,120}$/;

export function parsePending(raw: string | null): PendingStar[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is PendingStar =>
      Boolean(item) && typeof item === "object"
      && typeof (item as PendingStar).conversationId === "string"
      && typeof (item as PendingStar).messageKey === "string"
      && typeof (item as PendingStar).starred === "boolean");
  } catch {
    return [];
  }
}

/** Queue an operation; a newer operation on the same message replaces the older one. */
export function queuePending(pending: readonly PendingStar[], op: PendingStar): PendingStar[] {
  const rest = pending.filter((item) => !(item.conversationId === op.conversationId && item.messageKey === op.messageKey));
  return [...rest, op].slice(-2000);
}

export function parseIdList(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function addId(list: readonly string[], id: string): string[] {
  return list.includes(id) ? [...list] : [...list, id];
}

/** Group server bookmarks by chat. */
export function groupBookmarks(bookmarks: readonly BookmarkRef[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const item of bookmarks) {
    if (!ID.test(item.messageKey)) continue;
    const list = map.get(item.conversationId) ?? [];
    if (!list.includes(item.messageKey)) list.push(item.messageKey);
    map.set(item.conversationId, list);
  }
  return map;
}

/**
 * The stars a chat should show after a server sync: the server list with this phone's
 * unconfirmed changes applied on top.
 */
export function mergeChatStars(serverIds: readonly string[], pending: readonly PendingStar[], conversationId: string): string[] {
  let ids = [...serverIds];
  for (const op of pending) {
    if (op.conversationId !== conversationId) continue;
    if (op.starred) ids = [op.messageKey, ...ids.filter((id) => id !== op.messageKey)];
    else ids = ids.filter((id) => id !== op.messageKey);
  }
  return ids;
}

/** Every chat that has stars on the server or unconfirmed changes on this phone, plus chats starred before. */
export function chatsWithStars(server: ReadonlyMap<string, string[]>, pending: readonly PendingStar[], known: readonly string[]): string[] {
  const set = new Set<string>(known);
  for (const id of server.keys()) set.add(id);
  for (const op of pending) set.add(op.conversationId);
  return [...set];
}

export type SavedStar = BookmarkRef & { createdAt: string };

/** Newest first. */
export function sortStars(stars: readonly SavedStar[]): SavedStar[] {
  return [...stars].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
