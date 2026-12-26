import type { Conversation } from "./api";

/**
 * Everything an Inbox row draws from its conversation. Two conversations with the same
 * signature render identically, so the previous object can be kept and the row skipped.
 */
function rowSignature(row: Conversation): string {
  const peer = row.peer;
  return JSON.stringify([
    row.id,
    row.type,
    row.title ?? null,
    row.updatedAt,
    row.lastMessageAt,
    row.unreadCount ?? 0,
    peer
      ? [peer.id, peer.username, peer.displayName, peer.avatarUrl, peer.status ?? null]
      : null,
    row.members?.map((member) => [member.userId, member.displayName, member.avatarUrl ?? null, member.status ?? null]) ?? null,
  ]);
}

/**
 * Merge a freshly loaded Inbox into the current one without needless re-renders.
 * Returns `previous` itself when nothing visible changed (so React keeps the same state and
 * skips the re-render and the preview decryption), otherwise a new array that reuses the
 * previous object for every row that did not change.
 */
export function mergeInboxRows(previous: Conversation[], next: Conversation[]): Conversation[] {
  const before = new Map(previous.map((row) => [row.id, row]));
  let identical = previous.length === next.length;
  const merged = next.map((row, index) => {
    const old = before.get(row.id);
    const kept = old && rowSignature(old) === rowSignature(row) ? old : row;
    if (identical && previous[index] !== kept) identical = false;
    return kept;
  });
  return identical ? previous : merged;
}

/** Same idea for the message-requests list: keep the previous array when the ids are unchanged. */
export function mergeRequestRows(previous: Conversation[], next: Conversation[]): Conversation[] {
  if (previous.length === next.length && previous.every((row, index) => rowSignature(row) === rowSignature(next[index]))) {
    return previous;
  }
  return next;
}
