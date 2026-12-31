/**
 * Lets the chat header and Inbox search (which live outside the thread) ask the mounted thread
 * to open its info screen, toggle in-chat search, open a chat brief, or jump to a specific message.
 */
export type InfoTabRequest = "board" | "members" | "media";
export type ChatThreadCommand =
  | { kind: "info"; tab: InfoTabRequest }
  | { kind: "search" }
  | { kind: "brief" }
  | { kind: "jump"; messageId: string };

type InfoListener = (tab: InfoTabRequest) => void;
type CommandListener = (command: ChatThreadCommand) => void;

const infoListeners = new Map<string, Set<InfoListener>>();
const commandListeners = new Map<string, Set<CommandListener>>();
const pendingJumps = new Map<string, string>();

export function onChatInfoRequest(conversationId: string, listener: InfoListener) {
  const set = infoListeners.get(conversationId) ?? new Set<InfoListener>();
  set.add(listener);
  infoListeners.set(conversationId, set);
  return () => {
    set.delete(listener);
    if (set.size === 0 && infoListeners.get(conversationId) === set) infoListeners.delete(conversationId);
  };
}

export function onChatCommand(conversationId: string, listener: CommandListener) {
  const set = commandListeners.get(conversationId) ?? new Set<CommandListener>();
  set.add(listener);
  commandListeners.set(conversationId, set);
  const queued = pendingJumps.get(conversationId);
  if (queued) {
    pendingJumps.delete(conversationId);
    queueMicrotask(() => listener({ kind: "jump", messageId: queued }));
  }
  return () => {
    set.delete(listener);
    if (set.size === 0 && commandListeners.get(conversationId) === set) commandListeners.delete(conversationId);
  };
}

export function requestChatInfo(conversationId: string, tab: InfoTabRequest = "board") {
  const infoSet = infoListeners.get(conversationId);
  const cmdSet = commandListeners.get(conversationId);
  let handled = false;
  if (infoSet && infoSet.size > 0) {
    for (const listener of [...infoSet]) listener(tab);
    handled = true;
  }
  if (cmdSet && cmdSet.size > 0) {
    for (const listener of [...cmdSet]) listener({ kind: "info", tab });
    handled = true;
  }
  return handled;
}

export function requestChatSearch(conversationId: string) {
  const set = commandListeners.get(conversationId);
  if (!set || set.size === 0) return false;
  for (const listener of [...set]) listener({ kind: "search" });
  return true;
}

export function requestChatBrief(conversationId: string) {
  const set = commandListeners.get(conversationId);
  if (!set || set.size === 0) return false;
  for (const listener of [...set]) listener({ kind: "brief" });
  return true;
}

export function requestChatJump(conversationId: string, messageId: string) {
  const set = commandListeners.get(conversationId);
  if (set && set.size > 0) {
    for (const listener of [...set]) listener({ kind: "jump", messageId });
    return true;
  }
  pendingJumps.set(conversationId, messageId);
  return false;
}
