/**
 * Lets the chat header (which lives outside the thread) ask the mounted thread to open its info
 * screen. Same idea as thread-bridge: the thread registers, the header requests.
 */
export type InfoTabRequest = "board" | "members" | "media";
type Listener = (tab: InfoTabRequest) => void;

const listeners = new Map<string, Set<Listener>>();

export function onChatInfoRequest(conversationId: string, listener: Listener) {
  const set = listeners.get(conversationId) ?? new Set<Listener>();
  set.add(listener);
  listeners.set(conversationId, set);
  return () => {
    set.delete(listener);
    if (set.size === 0 && listeners.get(conversationId) === set) listeners.delete(conversationId);
  };
}

/** Returns false when no thread for that chat is mounted (so the caller can fall back). */
export function requestChatInfo(conversationId: string, tab: InfoTabRequest = "board") {
  const set = listeners.get(conversationId);
  if (!set || set.size === 0) return false;
  for (const listener of [...set]) listener(tab);
  return true;
}
