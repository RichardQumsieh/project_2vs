export type DeletableMessage = {
  id: string;
  logicalMessageId: string | null;
  senderUserId: string;
};

export function canDeleteMessages(
  messages: DeletableMessage[],
  userId: string,
) {
  return messages.length > 0 &&
    messages.every((message) => message.senderUserId === userId);
}

/**
 * End-to-end encrypted group messages are MLS application blobs (GroupMlsBlob), not Message
 * rows, and the app identifies them by the blob id. Only application blobs can be deleted, and
 * only by their sender. The blob itself stays (MLS members still need it to keep their key
 * schedule in step); the tombstone makes every member's app drop the message.
 */
export function deletableGroupBlob(
  blob: { id: string; kind: string; senderDevice: { userId: string } | null } | null,
): DeletableMessage[] {
  if (!blob || blob.kind !== "application") return [];
  return [{ id: blob.id, logicalMessageId: blob.id, senderUserId: blob.senderDevice?.userId ?? "" }];
}

export function messageDeletionRecordIds(
  logicalMessageId: string,
  messages: Pick<DeletableMessage, "id">[],
) {
  return [...new Set([logicalMessageId, ...messages.map((message) => message.id)])];
}
