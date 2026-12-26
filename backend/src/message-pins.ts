import { z } from "zod";

/** Shared pinned messages: at most this many active pins per chat; the oldest is dropped. */
export const MAX_ACTIVE_PINS = 3;

export const PIN_DURATIONS = ["24h", "7d", "30d", "forever"] as const;
export type PinDuration = (typeof PIN_DURATIONS)[number];

const HOUR = 3_600_000;
export const PIN_DURATION_MS: Record<Exclude<PinDuration, "forever">, number> = {
  "24h": 24 * HOUR,
  "7d": 7 * 24 * HOUR,
  "30d": 30 * 24 * HOUR,
};

export const pinBodySchema = z.object({
  messageKey: z.string().uuid(),
  duration: z.enum(PIN_DURATIONS),
});

export const pinMessageKeySchema = z.string().uuid();

export function pinExpiresAt(duration: PinDuration, now: Date): Date | null {
  if (duration === "forever") return null;
  return new Date(now.getTime() + PIN_DURATION_MS[duration]);
}

export type MessagePinRecord = {
  id: string;
  conversationId: string;
  messageKey: string;
  pinnedByUserId: string;
  createdAt: Date;
  expiresAt: Date | null;
};

export type SerializedPin = {
  id: string;
  conversationId: string;
  messageKey: string;
  pinnedByUserId: string;
  createdAt: string;
  expiresAt: string | null;
};

export function isPinActive(pin: Pick<MessagePinRecord, "expiresAt">, now: Date): boolean {
  return pin.expiresAt === null || pin.expiresAt.getTime() > now.getTime();
}

/** Active pins, newest first, capped at the maximum. */
export function activePins(pins: readonly MessagePinRecord[], now: Date): MessagePinRecord[] {
  return pins
    .filter((pin) => isPinActive(pin, now))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
    .slice(0, MAX_ACTIVE_PINS);
}

export function serializePin(pin: MessagePinRecord): SerializedPin {
  return {
    id: pin.id,
    conversationId: pin.conversationId,
    messageKey: pin.messageKey,
    pinnedByUserId: pin.pinnedByUserId,
    createdAt: pin.createdAt.toISOString(),
    expiresAt: pin.expiresAt ? pin.expiresAt.toISOString() : null,
  };
}

export interface MessagePinStore {
  isMember(conversationId: string, userId: string): Promise<boolean>;
  /** True when the message was deleted for everyone in this chat. */
  isDeleted(conversationId: string, messageKey: string): Promise<boolean>;
  listAll(conversationId: string): Promise<MessagePinRecord[]>;
  upsert(input: { conversationId: string; messageKey: string; pinnedByUserId: string; createdAt: Date; expiresAt: Date | null }): Promise<MessagePinRecord>;
  deleteByIds(ids: readonly string[]): Promise<void>;
  deleteByKey(conversationId: string, messageKey: string): Promise<number>;
  memberIds(conversationId: string): Promise<string[]>;
}

/**
 * Pins a message (or changes its duration when it is already pinned). Expired rows are
 * removed, then the oldest active pins beyond the limit are dropped.
 */
export async function pinMessage(
  store: MessagePinStore,
  input: { conversationId: string; messageKey: string; userId: string; duration: PinDuration; now: Date },
): Promise<{ pins: MessagePinRecord[]; dropped: string[] }> {
  const all = await store.listAll(input.conversationId);
  const stale = all.filter((pin) => !isPinActive(pin, input.now)).map((pin) => pin.id);
  if (stale.length) await store.deleteByIds(stale);
  await store.upsert({
    conversationId: input.conversationId,
    messageKey: input.messageKey,
    pinnedByUserId: input.userId,
    createdAt: input.now,
    expiresAt: pinExpiresAt(input.duration, input.now),
  });
  const after = (await store.listAll(input.conversationId))
    .filter((pin) => isPinActive(pin, input.now))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
  const overflow = after.slice(MAX_ACTIVE_PINS);
  if (overflow.length) await store.deleteByIds(overflow.map((pin) => pin.id));
  return { pins: after.slice(0, MAX_ACTIVE_PINS), dropped: overflow.map((pin) => pin.messageKey) };
}

/** Lists active pins and clears expired rows. */
export async function listPins(store: MessagePinStore, conversationId: string, now: Date): Promise<MessagePinRecord[]> {
  const all = await store.listAll(conversationId);
  const stale = all.filter((pin) => !isPinActive(pin, now)).map((pin) => pin.id);
  if (stale.length) await store.deleteByIds(stale);
  return activePins(all, now);
}
