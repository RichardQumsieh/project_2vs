import type { LocalMessage } from "../../frontend/lib/crypto/types";

/**
 * Chat speed helpers for the native thread. Pure, so they're unit tested without React Native.
 */

/** True when two message lists would render the same rows, so a refresh can skip setState. */
export function sameMessageList(left: readonly LocalMessage[], right: readonly LocalMessage[]) {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (
      a.id !== b.id ||
      a.plaintext !== b.plaintext ||
      a.createdAt !== b.createdAt ||
      a.senderUserId !== b.senderUserId ||
      a.fromMe !== b.fromMe ||
      a.logicalMessageId !== b.logicalMessageId
    ) return false;
  }
  return true;
}

/**
 * Last rendered messages per conversation, in memory only, so reopening a chat paints instantly
 * instead of a blank list while SQLCipher is read. Never persisted; dropped when the vault locks.
 */
const MAX_THREADS = 12;
const threads = new Map<string, LocalMessage[]>();

export function rememberThread(conversationId: string, messages: LocalMessage[]) {
  threads.delete(conversationId);
  threads.set(conversationId, messages.slice(-100));
  while (threads.size > MAX_THREADS) {
    const oldest = threads.keys().next().value;
    if (oldest === undefined) break;
    threads.delete(oldest);
  }
}

export function cachedThread(conversationId: string, unlocked: boolean): LocalMessage[] {
  if (!unlocked) {
    threads.clear();
    return [];
  }
  return threads.get(conversationId) ?? [];
}

export function forgetThreads() {
  threads.clear();
}

/** A pushed wire envelope this device can decrypt (its own copy, or a legacy shared one from someone else). */
export function isWireForDevice(
  message: { recipientDeviceId?: string | null; senderDeviceId?: string },
  deviceId: string,
) {
  if (message.recipientDeviceId) return message.recipientDeviceId === deviceId;
  return message.senderDeviceId !== deviceId;
}

export const POLL_TICK_MS = 5_000;
/** With a live socket, polling is only a safety net for a dropped frame. */
export const SOCKET_SAFETY_POLL_MS = 30_000;

export function shouldPoll(socketOpen: boolean, lastSyncAt: number, now: number) {
  if (!socketOpen) return true;
  return now - lastSyncAt >= SOCKET_SAFETY_POLL_MS;
}

/** Backoff for socket reconnects: 1 s, 2 s, 4 s … capped at 15 s. */
export function reconnectDelay(attempt: number) {
  return Math.min(15_000, 1_000 * 2 ** Math.max(0, attempt));
}

/** Runs async jobs one at a time, in order, without dropping the ones queued behind a busy job. */
export function createSerialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  let size = 0;
  return {
    run<T>(job: () => Promise<T>): Promise<T> {
      size += 1;
      const result = tail.then(job, job);
      tail = result.then(() => undefined, () => undefined).finally(() => { size -= 1; });
      return result;
    },
    get size() {
      return size;
    },
  };
}

export type OptimisticSend = {
  id: string;
  conversationId: string;
  plaintext: string;
  createdAt: string;
};

export function optimisticMessage(send: OptimisticSend, senderUserId: string | undefined): LocalMessage {
  return {
    id: send.id,
    logicalMessageId: send.id,
    conversationId: send.conversationId,
    senderDeviceId: "pending",
    senderUserId,
    fromMe: true,
    plaintext: send.plaintext,
    createdAt: send.createdAt,
  };
}
