/**
 * Persisted FIFO outbox for Sophia messages sent while offline or cut off mid-reply.
 * Survives app restarts, supports user cancellation, and carries a stable
 * clientMessageId so server-side dedupe prevents duplicates on reconnect.
 */
import { readJsonCache, writeJsonCache } from "./local-cache";

export type QueuedSophiaMessage = {
  /** Local UI line id (matches Line.id in AvatarRoom). */
  id: string;
  /** Idempotency key sent to POST /sophia/chat/turn. */
  clientMessageId: string;
  /** Target conversation id, or null for a new conversation. */
  conversationId: string | null;
  text: string;
  character: "sophia" | "oscar";
  createdAt: number;
  /** Remaining automatic retries after a mid-reply disconnect (1 for cut-off replies, 1 for queued sends). */
  retriesRemaining: number;
};

const STORAGE_KEY = "sophia_offline_outbox_v1";
const MAX_QUEUED = 30;

export function makeClientMessageId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `cm_${Date.now().toString(36)}_${rand}`;
}

export class OfflineOutbox {
  private items: QueuedSophiaMessage[] = [];
  private loaded = false;
  private listeners = new Set<(items: readonly QueuedSophiaMessage[]) => void>();
  private storageKey: string;

  constructor(storageKey = STORAGE_KEY) {
    this.storageKey = storageKey;
  }

  async hydrate(): Promise<readonly QueuedSophiaMessage[]> {
    if (this.loaded) return this.items;
    const saved = await readJsonCache<QueuedSophiaMessage[]>(this.storageKey);
    if (Array.isArray(saved)) {
      this.items = saved.filter(
        (item): item is QueuedSophiaMessage =>
          Boolean(item && typeof item.id === "string" && typeof item.clientMessageId === "string" && typeof item.text === "string" && item.text.trim().length > 0),
      ).slice(-MAX_QUEUED);
    }
    this.loaded = true;
    this.emit();
    return this.items;
  }

  list(): readonly QueuedSophiaMessage[] {
    return this.items;
  }

  subscribe(listener: (items: readonly QueuedSophiaMessage[]) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  async enqueue(item: QueuedSophiaMessage, options?: { front?: boolean }): Promise<void> {
    await this.hydrate();
    // Deduplicate by clientMessageId so the same message is never queued twice.
    if (this.items.some((existing) => existing.clientMessageId === item.clientMessageId)) return;
    this.items = options?.front
      ? [item, ...this.items].slice(0, MAX_QUEUED)
      : [...this.items, item].slice(-MAX_QUEUED);
    await this.persist();
    this.emit();
  }

  async cancel(id: string): Promise<boolean> {
    await this.hydrate();
    const before = this.items.length;
    this.items = this.items.filter((item) => item.id !== id && item.clientMessageId !== id);
    if (this.items.length === before) return false;
    await this.persist();
    this.emit();
    return true;
  }

  async remove(clientMessageId: string): Promise<void> {
    await this.hydrate();
    const next = this.items.filter((item) => item.clientMessageId !== clientMessageId);
    if (next.length === this.items.length) return;
    this.items = next;
    await this.persist();
    this.emit();
  }

  async updateConversationId(fromNullToId: string): Promise<void> {
    await this.hydrate();
    let changed = false;
    this.items = this.items.map((item) => {
      if (item.conversationId === null) {
        changed = true;
        return { ...item, conversationId: fromNullToId };
      }
      return item;
    });
    if (changed) {
      await this.persist();
      this.emit();
    }
  }

  peek(): QueuedSophiaMessage | undefined {
    return this.items[0];
  }

  private async persist(): Promise<void> {
    await writeJsonCache(this.storageKey, this.items);
  }

  private emit(): void {
    const snapshot = [...this.items];
    for (const listener of this.listeners) {
      try { listener(snapshot); } catch { /* isolate listener errors */ }
    }
  }
}

export const offlineOutbox = new OfflineOutbox();
