/**
 * Lets the Avatar Studio drive the real encrypted chat that is open in its
 * mini window. The mounted NativeThread registers a handle; Sophia's phone
 * tools call through it, so every message goes down the exact same E2EE send
 * path as one typed by hand (direct queue + retry, or MLS group queue).
 */

export type ThreadSendStatus = "sent" | "queued";

export type ThreadHandle = {
  conversationId: string;
  /** True when the vault is locked on this phone (nothing can be encrypted). */
  isLocked: () => boolean;
  /** Encrypt and send a chat plaintext (text or an encoded attachment payload). */
  send: (plaintext: string) => Promise<ThreadSendStatus>;
  /** Put text into the composer without sending. */
  setDraft: (text: string) => void;
};

const handles = new Map<string, ThreadHandle>();
const waiters = new Map<string, Set<(handle: ThreadHandle) => void>>();

export function registerThread(handle: ThreadHandle) {
  handles.set(handle.conversationId, handle);
  const waiting = waiters.get(handle.conversationId);
  if (waiting) {
    waiters.delete(handle.conversationId);
    for (const resolve of waiting) resolve(handle);
  }
  return () => {
    if (handles.get(handle.conversationId) === handle) handles.delete(handle.conversationId);
  };
}

export function threadHandle(conversationId: string) {
  return handles.get(conversationId) ?? null;
}

/** Resolve once the chat's thread has mounted (the mini window just opened it), or null on timeout. */
export function waitForThread(conversationId: string, timeoutMs = 8000): Promise<ThreadHandle | null> {
  const ready = handles.get(conversationId);
  if (ready) return Promise.resolve(ready);
  return new Promise((resolve) => {
    const set = waiters.get(conversationId) ?? new Set();
    const done = (handle: ThreadHandle | null) => {
      clearTimeout(timer);
      set.delete(onReady);
      resolve(handle);
    };
    const onReady = (handle: ThreadHandle) => done(handle);
    const timer = setTimeout(() => done(null), timeoutMs);
    set.add(onReady);
    waiters.set(conversationId, set);
  });
}
