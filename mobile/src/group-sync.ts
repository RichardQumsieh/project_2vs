/**
 * Group (MLS) sync without a chat screen: used by forwarding to send into a group that isn't open.
 * The chat screen uses the same core, so both paths stay identical.
 */
import type { LocalMessage } from "../../frontend/lib/crypto/types";
import { b64ToBytes } from "../../frontend/lib/crypto/bytes";
import { openGroupRecord, sealGroupRecord } from "../../frontend/lib/crypto/group-store";
import { ackGroupDeliveries, mlsHistoryCursor, queueGroupMessage, syncGroup, type GroupWireBlob } from "../../frontend/lib/group-runtime";
import { archiveGroupMessages, currentDeviceId, currentSigningMaterial, currentUserId, currentVaultKey } from "../../frontend/lib/session";
import { loadSealedGroup, saveLocalMessage, saveSealedGroup } from "../../frontend/lib/idb";
import { encodeWaitingPayload, isWaitingPlaintext } from "../../frontend/lib/chat-payload";
import { api, type Conversation } from "./api";

export async function loadGroupBlobs(conversationId: string, deviceId: string, after?: string) {
  const blobs: GroupWireBlob[] = [];
  let cursor = after;
  for (let page = 0; page < 20; page += 1) {
    const result = await api.groupMls(conversationId, deviceId, cursor);
    blobs.push(...result.blobs);
    if (result.blobs.length < 100) break;
    const next = result.blobs[result.blobs.length - 1]?.id;
    if (!next || next === cursor) break;
    cursor = next;
  }
  return blobs;
}

/** Pulls new group traffic, applies it, stores decrypted messages and posts anything queued. */
export async function syncGroupCore(conversation: Conversation) {
    const userId = currentUserId();
    const deviceId = currentDeviceId();
    const signing = currentSigningMaterial();
    const vaultKey = currentVaultKey();
    if (!userId || !signing || !vaultKey) throw new Error("Unlock this device to use group chat.");

    const [devices, sealed] = await Promise.all([
      api.groupDevices(conversation.id),
      loadSealedGroup(userId, conversation.id),
    ]);
    const existing = sealed ? await openGroupRecord(vaultKey, userId, conversation.id, sealed) : null;
    const after = mlsHistoryCursor(existing);
    const blobs = await loadGroupBlobs(conversation.id, deviceId, after);
    const member = conversation.members?.find((item) => item.userId === userId);
    const directory = devices.devices.map((device) => ({
      userId: device.userId,
      deviceId: device.deviceId,
      signingPublicKey: b64ToBytes(device.signingPublicKey),
      role: device.role,
      label: device.displayName?.trim() || device.username,
    }));
    const role = member?.role === "ADMIN" || (!member && directory.some((device) => device.userId === userId && device.role === "admin"))
      ? "admin"
      : "member";

    const result = await syncGroup({
      record: existing,
      userId,
      deviceId,
      role,
      conversationId: conversation.id,
      signingPrivateJwk: signing.privateJwk,
      signingPublicKey: signing.publicKey,
      memberUserIds: conversation.memberUserIds ?? conversation.members?.map((item) => item.userId) ?? [userId],
      directory,
      blobs,
      post: (body) => api.postGroupMls(conversation.id, { ...body, senderDeviceId: deviceId }),
    });

    const newlyDecrypted: LocalMessage[] = result.messages
      .filter((message) => !isWaitingPlaintext(message.plaintext))
      .map((message) => {
      const sender = devices.devices.find((device) => device.deviceId === message.senderDeviceId);
      return {
        id: message.id,
        conversationId: conversation.id,
        senderDeviceId: message.senderDeviceId,
        senderUserId: sender?.userId,
        fromMe: message.senderDeviceId === deviceId,
        plaintext: message.plaintext,
        createdAt: message.createdAt,
      };
    });
    for (const message of newlyDecrypted) await saveLocalMessage(message);
    if (result.pending) {
      const sender = devices.devices.find((device) => device.deviceId === result.pending?.senderDeviceId);
      await saveLocalMessage({
        id: result.pending.id,
        conversationId: conversation.id,
        senderDeviceId: result.pending.senderDeviceId,
        senderUserId: sender?.userId,
        fromMe: result.pending.senderDeviceId === deviceId,
        plaintext: encodeWaitingPayload({ id: result.pending.id }),
        createdAt: result.pending.createdAt,
      });
    }
    await saveSealedGroup(
      userId,
      conversation.id,
      await sealGroupRecord(vaultKey, userId, conversation.id, ackGroupDeliveries(result.record, newlyDecrypted.map((message) => message.id))),
    );
    if (newlyDecrypted.length) await archiveGroupMessages(newlyDecrypted);
    return { result, blobs, newlyDecrypted };
}

const groupLocks = new Map<string, Promise<unknown>>();

/** Sends one message into a group from outside its chat screen (sync, queue, sync to post). */
export async function sendGroupHeadless(conversation: Conversation, plaintext: string) {
  const previous = groupLocks.get(conversation.id) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(async () => {
    await syncGroupCore(conversation);
    const userId = currentUserId();
    const vaultKey = currentVaultKey();
    if (!userId || !vaultKey) throw new Error("Unlock this device to send group messages.");
    const sealed = await loadSealedGroup(userId, conversation.id);
    if (!sealed) throw new Error("This device is waiting for an existing group member to add it.");
    const record = await openGroupRecord(vaultKey, userId, conversation.id, sealed);
    if (!record.session) throw new Error("This device is waiting for an existing group member to add it.");
    const queued = await queueGroupMessage(record, plaintext);
    await saveSealedGroup(userId, conversation.id, await sealGroupRecord(vaultKey, userId, conversation.id, queued));
    await syncGroupCore(conversation);
  });
  groupLocks.set(conversation.id, run);
  try {
    await run;
  } finally {
    if (groupLocks.get(conversation.id) === run) groupLocks.delete(conversation.id);
  }
}
