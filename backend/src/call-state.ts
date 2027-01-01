
import type { DirectCallState } from "./call-invite.js";
import type { GroupCallRecord } from "./group-call.js";
import { z } from "zod";

export type CallState = DirectCallState | GroupCallRecord;

const uuidSchema = z.string().uuid();

export function parseCallState(value: unknown): CallState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;

  if (
    typeof record.conversationId !== "string" ||
    !uuidSchema.safeParse(record.conversationId).success ||
    typeof record.callerId !== "string" ||
    !uuidSchema.safeParse(record.callerId).success ||
    (record.status !== "ringing" && record.status !== "active")
  ) {
    return null;
  }

  if (record.kind === "group") {
    if (
      (record.mode !== "audio" && record.mode !== "video") ||
      !Array.isArray(record.participantIds) ||
      !Array.isArray(record.joinedIds) ||
      record.participantIds.length < 2 ||
      record.participantIds.length > 8 ||
      record.joinedIds.length < 1 ||
      record.participantIds.some(
        (id) => typeof id !== "string" || !uuidSchema.safeParse(id).success,
      ) ||
      record.joinedIds.some(
        (id) => typeof id !== "string" || !uuidSchema.safeParse(id).success,
      )
    ) {
      return null;
    }

    const participantIds = record.participantIds as string[];
    const joinedIds = record.joinedIds as string[];

    if (
      new Set(participantIds).size !== participantIds.length ||
      new Set(joinedIds).size !== joinedIds.length ||
      !participantIds.includes(record.callerId) ||
      joinedIds.some((id) => !participantIds.includes(id))
    ) {
      return null;
    }

    if (
      record.declinedIds !== undefined &&
      (!Array.isArray(record.declinedIds) ||
        record.declinedIds.some((id) => typeof id !== "string" || !participantIds.includes(id)))
    ) {
      return null;
    }
    if (record.started !== undefined && typeof record.started !== "boolean") return null;
    if (record.startedAt !== undefined && typeof record.startedAt !== "number") return null;

    return record as unknown as GroupCallRecord;
  }

  if (
    record.kind !== undefined ||
    Object.keys(record).some(
      (key) =>
        !["conversationId", "callerId", "calleeId", "status"].includes(key),
    ) ||
    typeof record.calleeId !== "string" ||
    !uuidSchema.safeParse(record.calleeId).success ||
    record.callerId === record.calleeId
  ) {
    return null;
  }

  return record as unknown as DirectCallState;
}

/**
 * How the signaling server should respond when a non-invite signal references
 * a call that is no longer in Redis (ended, expired, or never created).
 *
 * - "error": the user is actively trying to answer or join an ended call.
 * - "ignore": teardown (end/reject/leave), background heartbeat, or in-flight
 *   WebRTC negotiation/ICE/media signals — idempotent no-op so racing or
 *   delayed signals never surface spurious "ended or expired" errors.
 */
export function missingCallSignalAction(signalType: string): "error" | "ignore" {
  if (signalType === "call:answer" || signalType === "call:group-join") {
    return "error";
  }
  return "ignore";
}
