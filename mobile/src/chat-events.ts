/** App-wide chat signals between the open chat and the Inbox (no data, just "refresh" nudges). */
type Listener = (conversationId: string) => void;
const readListeners = new Set<Listener>();
const changeListeners = new Set<() => void>();

/** The open chat marked its messages read: the Inbox clears that row's badge right away. */
export function noteChatRead(conversationId: string) {
  for (const listener of readListeners) listener(conversationId);
}
export function subscribeChatRead(listener: Listener) {
  readListeners.add(listener);
  return () => { readListeners.delete(listener); };
}

/** Something changed (a chat closed, messages were forwarded): the Inbox reloads its list. */
export function requestInboxRefresh() {
  for (const listener of changeListeners) listener();
}
export function subscribeInboxRefresh(listener: () => void) {
  changeListeners.add(listener);
  return () => { changeListeners.delete(listener); };
}
