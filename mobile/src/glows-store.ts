import { api } from "./api";
import { encryptOutgoing, isUnlocked, storeSentMessage } from "../../frontend/lib/session";
import { glowsApi, type GlowUploadPlan } from "./glows-api";
import { uploadGlowMedia } from "./glows-upload";
import { glowReplyText, type GlowItem, type GlowPerson } from "./glows-model";
import { t } from "./i18n";

/**
 * Background upload state for the Glow being shared, so a long video keeps uploading after
 * the composer closes. The Glows row shows the progress ring and a retry if it fails.
 */
export type PendingGlow = { glowId: string; uri: string; plan: GlowUploadPlan; progress: number; error: string | null; previewColor: string };

let pending: PendingGlow | null = null;
const listeners = new Set<() => void>();
const changedListeners = new Set<() => void>();
let cancelFlag = { cancelled: false };

function emit() {
  for (const listener of listeners) listener();
}

export function pendingGlow() {
  return pending;
}

export function subscribePendingGlow(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Fires when the feed should reload (a Glow went live or was deleted). */
export function subscribeGlowsChanged(listener: () => void) {
  changedListeners.add(listener);
  return () => { changedListeners.delete(listener); };
}

export function notifyGlowsChanged() {
  for (const listener of changedListeners) listener();
}

export async function startGlowUpload(next: Omit<PendingGlow, "progress" | "error">) {
  cancelFlag = { cancelled: false };
  pending = { ...next, progress: 0, error: null };
  emit();
  await runUpload();
}

async function runUpload() {
  const current = pending;
  if (!current) return;
  const flag = cancelFlag;
  try {
    await uploadGlowMedia(current.glowId, current.plan, current.uri, (progress) => {
      if (pending?.glowId !== current.glowId) return;
      pending = { ...pending, progress };
      emit();
    }, flag);
    if (pending?.glowId === current.glowId) pending = null;
    emit();
    notifyGlowsChanged();
  } catch (error) {
    if (flag.cancelled) return;
    if (pending?.glowId === current.glowId) pending = { ...pending, error: error instanceof Error ? error.message : t("glows.failed") };
    emit();
  }
}

/** Resumes from the parts the bucket already has. */
export function retryGlowUpload() {
  if (!pending) return;
  cancelFlag = { cancelled: false };
  pending = { ...pending, error: null };
  emit();
  void runUpload();
}

export async function cancelGlowUpload() {
  const current = pending;
  cancelFlag.cancelled = true;
  pending = null;
  emit();
  if (current) await glowsApi.remove(current.glowId).catch(() => undefined);
}

/**
 * Replies to a Glow privately: the quote and the reply go into the direct chat with its
 * author through the normal end-to-end encrypted send path.
 */
export async function sendGlowReply(cookie: string, person: GlowPerson, glow: GlowItem, reply: string) {
  if (!reply.trim()) return;
  if (!isUnlocked()) throw new Error(t("glows.replyFailed"));
  const conversation = await api.createDirect(cookie, person.username);
  const plaintext = glowReplyText(glow, reply, { prefix: t("glows.replyPrefix"), photo: t("glows.photoLabel"), video: t("glows.videoLabel"), sketch: t("glows.sketchLabel") });
  const payload = await encryptOutgoing(conversation.id, plaintext);
  const result = await api.sendMessage(conversation.id, payload);
  await storeSentMessage({ id: result.logicalMessageId, conversationId: conversation.id, plaintext, createdAt: result.createdAt });
}
