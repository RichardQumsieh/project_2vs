import { api } from "./api";
import { encryptOutgoing, isUnlocked, storeSentMessage } from "../../frontend/lib/session";
import { compressGlowVideo } from "./glow-compress";
import { glowsApi, type GlowMediaInfo, type GlowUploadPlan } from "./glows-api";
import { uploadGlowMedia } from "./glows-upload";
import { glowReplyText, videoProblem, type GlowAudience, type GlowDesign, type GlowItem, type GlowKind, type GlowPerson } from "./glows-model";
import { t, type CopyKey } from "./i18n";

/**
 * Background state for the Glow being shared, so compressing and uploading a long video keeps
 * going after the composer closes. The Glows row shows the phase, progress and a retry.
 */
export type GlowCreateBody = { kind: GlowKind; audience: GlowAudience; customUserIds: string[]; design: GlowDesign; media: GlowMediaInfo };
export type PendingGlow = {
  phase: "compressing" | "uploading";
  glowId: string | null;
  uri: string;
  plan: GlowUploadPlan;
  progress: number;
  error: string | null;
  previewColor: string;
  /** Videos are compressed first, then the Glow is created with the final size. */
  create?: GlowCreateBody;
  sourceUri?: string;
};

let pending: PendingGlow | null = null;
const listeners = new Set<() => void>();
const changedListeners = new Set<() => void>();
let cancelFlag = { cancelled: false };

function emit() {
  for (const listener of listeners) listener();
}

function update(next: Partial<PendingGlow>, token: { cancelled: boolean }) {
  if (!pending || token.cancelled) return;
  pending = { ...pending, ...next };
  emit();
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

/** Photo or sketch already created on the server: upload it in the background. */
export async function startGlowUpload(next: { glowId: string; uri: string; plan: GlowUploadPlan; previewColor: string }) {
  cancelFlag = { cancelled: false };
  pending = { ...next, phase: "uploading", progress: 0, error: null };
  emit();
  await run();
}

/** Video: compress on the phone to 720p H.264, create the Glow with the real size, then upload. */
export async function startGlowVideoShare(next: { sourceUri: string; create: GlowCreateBody; previewColor: string }) {
  cancelFlag = { cancelled: false };
  pending = { phase: "compressing", glowId: null, uri: next.sourceUri, sourceUri: next.sourceUri, create: next.create, plan: null, progress: 0, error: null, previewColor: next.previewColor };
  emit();
  await run();
}

async function run() {
  const token = cancelFlag;
  try {
    if (pending && !pending.glowId && pending.create && pending.sourceUri) {
      update({ phase: "compressing", progress: 0 }, token);
      let file = { uri: pending.sourceUri, size: pending.create.media.byteSize };
      try {
        file = await compressGlowVideo(pending.sourceUri, (progress) => update({ progress }, token));
      } catch {
        // Fall back to the original file; the size check below still applies.
      }
      if (token.cancelled || !pending) return;
      const problem = videoProblem(pending.create.media.durationSec, file.size);
      if (problem) throw new Error(t(("glows." + problem) as CopyKey));
      const created = await glowsApi.create({ ...pending.create, media: { ...pending.create.media, byteSize: file.size } });
      if (token.cancelled) { await glowsApi.remove(created.glow.id).catch(() => undefined); return; }
      update({ glowId: created.glow.id, plan: created.upload, uri: file.uri, phase: "uploading", progress: 0 }, token);
    }
    const current = pending;
    if (!current?.glowId) return;
    await uploadGlowMedia(current.glowId, current.plan, current.uri, (progress) => update({ progress }, token), token);
    if (token.cancelled) return;
    pending = null;
    emit();
    notifyGlowsChanged();
  } catch (error) {
    if (token.cancelled) return;
    update({ error: error instanceof Error ? error.message : t("glows.failed") }, token);
  }
}

/** Resumes: compression restarts if it hadn't finished; uploads continue from the parts already stored. */
export function retryGlowUpload() {
  if (!pending) return;
  cancelFlag = { cancelled: false };
  pending = { ...pending, error: null };
  emit();
  void run();
}

export async function cancelGlowUpload() {
  const current = pending;
  cancelFlag.cancelled = true;
  pending = null;
  emit();
  if (current?.glowId) await glowsApi.remove(current.glowId).catch(() => undefined);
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
