/**
 * Scheduled messages on the phone: the server keeps only the ciphertext (encrypted here when you
 * schedule); the readable text stays on this phone (encrypted SQLCipher database) so you can see,
 * edit and re-send what you scheduled. When the server reports an item sent, it is added to the
 * chat history on this phone like any sent message.
 */
import { encryptOutgoing, isUnlocked, storeSentMessage, currentUserId } from "../../frontend/lib/session";
import { request } from "./api";
import { nativeLivingKv } from "./living-kv";

export type ScheduledItem = {
  id: string; conversationId: string; logicalMessageId: string; sendAt: string;
  status: "pending" | "sent" | "failed" | "cancelled"; error: string | null; sentAt: string | null; createdAt: string;
};
type LocalCopy = Record<string, { conversationId: string; plaintext: string }>;

function key() {
  return "scheduled-copies:" + (currentUserId() || "");
}
async function copies(): Promise<LocalCopy> {
  try { return JSON.parse((await nativeLivingKv.get(key())) ?? "{}") as LocalCopy; } catch { return {}; }
}
async function saveCopies(value: LocalCopy) {
  await nativeLivingKv.set(key(), JSON.stringify(value)).catch(() => undefined);
}

async function encrypt(conversationId: string, plaintext: string) {
  if (!isUnlocked()) throw new Error("locked");
  return encryptOutgoing(conversationId, plaintext);
}

export async function scheduleMessage(conversationId: string, plaintext: string, sendAt: Date): Promise<ScheduledItem> {
  const message = await encrypt(conversationId, plaintext);
  const reply = await request<{ scheduled: ScheduledItem }>("/scheduled-messages", { method: "POST", body: JSON.stringify({ conversationId, sendAt: sendAt.toISOString(), message }) });
  const local = await copies();
  local[reply.scheduled.id] = { conversationId, plaintext };
  await saveCopies(local);
  return reply.scheduled;
}

/** Changes the text (re-encrypted on this phone) and/or the time. */
export async function updateScheduled(item: ScheduledItem, plaintext: string, sendAt: Date): Promise<ScheduledItem> {
  const local = await copies();
  const changedText = local[item.id]?.plaintext !== plaintext || item.status === "failed";
  const message = changedText ? await encrypt(item.conversationId, plaintext) : undefined;
  const reply = await request<{ scheduled: ScheduledItem }>("/scheduled-messages/" + encodeURIComponent(item.id), { method: "PUT", body: JSON.stringify({ sendAt: sendAt.toISOString(), ...(message ? { message } : {}) }) });
  local[item.id] = { conversationId: item.conversationId, plaintext };
  await saveCopies(local);
  return reply.scheduled;
}

export async function cancelScheduled(item: ScheduledItem) {
  await request<{ ok: true }>("/scheduled-messages/" + encodeURIComponent(item.id), { method: "DELETE" });
  const local = await copies();
  delete local[item.id];
  await saveCopies(local);
}

/** Sends now, re-encrypted for the chat's current devices. */
export async function sendScheduledNow(item: ScheduledItem) {
  const local = await copies();
  const text = local[item.id]?.plaintext;
  const message = text ? await encrypt(item.conversationId, text) : undefined;
  const reply = await request<{ scheduled: ScheduledItem }>("/scheduled-messages/" + encodeURIComponent(item.id) + "/send-now", { method: "POST", body: JSON.stringify(message ? { message } : {}) });
  await settleSent([reply.scheduled]);
  return reply.scheduled;
}

async function settleSent(items: ScheduledItem[]) {
  const local = await copies();
  let changed = false;
  for (const item of items) {
    const copy = local[item.id];
    if (item.status !== "sent" || !copy) continue;
    await storeSentMessage({ id: item.logicalMessageId, conversationId: item.conversationId, plaintext: copy.plaintext, createdAt: item.sentAt ?? new Date().toISOString() }).catch(() => undefined);
    delete local[item.id];
    changed = true;
  }
  if (changed) await saveCopies(local);
}

/** Pending and failed items for a chat, with their text from this phone. Sent ones are filed into the chat. */
export async function listScheduled(conversationId: string): Promise<(ScheduledItem & { plaintext: string | null })[]> {
  const reply = await request<{ scheduled: ScheduledItem[] }>("/scheduled-messages?conversationId=" + encodeURIComponent(conversationId));
  await settleSent(reply.scheduled);
  const local = await copies();
  return reply.scheduled.filter((item) => item.status === "pending" || item.status === "failed").map((item) => ({ ...item, plaintext: local[item.id]?.plaintext ?? null }));
}
