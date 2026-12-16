/**
 * Chat drafts on this phone, in the encrypted (SQLCipher) chat database, per signed-in account.
 * Never uploaded. The Inbox subscribes so a chat you leave shows "Draft" straight away.
 */
import { useEffect, useState } from "react";
import { currentUserId } from "../../frontend/lib/session";
import { parseDrafts, withDraft, type DraftMap } from "./draft-model";
import { nativeLivingKv } from "./living-kv";

let cache: { userId: string; drafts: DraftMap } | null = null;
let loading: Promise<DraftMap> | null = null;
const listeners = new Set<(drafts: DraftMap) => void>();

function keyFor(userId: string) {
  return "chat-drafts:" + userId;
}

function userId() {
  try { return currentUserId() || ""; } catch { return ""; }
}

export async function loadDrafts(): Promise<DraftMap> {
  const id = userId();
  if (!id) return {};
  if (cache?.userId === id) return cache.drafts;
  loading ??= nativeLivingKv.get(keyFor(id)).then((raw) => {
    cache = { userId: id, drafts: parseDrafts(raw) };
    return cache.drafts;
  }).catch(() => ({})).finally(() => { loading = null; });
  return loading;
}

export async function getDraft(conversationId: string): Promise<string> {
  return (await loadDrafts())[conversationId]?.text ?? "";
}

export async function saveDraft(conversationId: string, text: string) {
  const id = userId();
  if (!id) return;
  const current = await loadDrafts();
  if ((current[conversationId]?.text ?? "") === (text.trim() ? text : "")) return;
  const next = withDraft(current, conversationId, text, new Date());
  cache = { userId: id, drafts: next };
  for (const listener of listeners) listener(next);
  await nativeLivingKv.set(keyFor(id), JSON.stringify(next)).catch(() => undefined);
}

export function clearDraft(conversationId: string) {
  return saveDraft(conversationId, "");
}

/** Drafts for the Inbox, kept current as chats are left or messages sent. */
export function useDrafts(): DraftMap {
  const [drafts, setDrafts] = useState<DraftMap>(() => (cache?.userId === userId() ? cache.drafts : {}));
  useEffect(() => {
    let live = true;
    void loadDrafts().then((value) => { if (live) setDrafts(value); });
    listeners.add(setDrafts);
    return () => { live = false; listeners.delete(setDrafts); };
  }, []);
  return drafts;
}
