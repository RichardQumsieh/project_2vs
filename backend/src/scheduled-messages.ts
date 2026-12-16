/**
 * Scheduled messages (one-to-one chats).
 *
 * End-to-end encryption is kept: the sender's phone encrypts the message when it is scheduled
 * (exactly the body it would POST to /conversations/:id/messages) and the server stores only
 * that ciphertext until it is due. A scheduler then delivers it through the same path as a live
 * send (deliverDirectMessage), which also sends the normal push notification. The pairwise
 * ratchet accepts messages out of order (up to 64 skipped keys), so messages sent in between are
 * fine. If the recipient's devices changed in the meantime the delivery is refused (409) and the
 * item is marked failed so the sender can send it again (re-encrypted) or cancel it.
 *
 * Groups are not offered: MLS application messages are bound to the group epoch they were
 * encrypted in, and any membership or key update before the due time would make a stored
 * ciphertext undecryptable. Holding plaintext on the server instead would break E2EE.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { sendMessageSchema } from "./schemas.js";

export const SCHEDULE_MIN_LEAD_MS = 55_000;
export const SCHEDULE_MAX_LEAD_MS = 366 * 24 * 60 * 60 * 1000;
export const SCHEDULE_MAX_PENDING = 50;
export const SCHEDULE_MAX_ATTEMPTS = 5;
export const SCHEDULE_BATCH = 25;

export type ScheduledStatus = "pending" | "sending" | "sent" | "failed" | "cancelled";
export type ScheduledRecord = {
  id: string;
  senderUserId: string;
  conversationId: string;
  logicalMessageId: string;
  payload: unknown;
  sendAt: Date;
  status: ScheduledStatus;
  attempts: number;
  error: string | null;
  sentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};
export type DeliverResult = { status: number; body: unknown };

export const createScheduledSchema = z.object({
  conversationId: z.string().uuid(),
  sendAt: z.string().datetime({ offset: true }),
  message: z.unknown(),
}).strict();

export const updateScheduledSchema = z.object({
  sendAt: z.string().datetime({ offset: true }).optional(),
  message: z.unknown().optional(),
}).strict().refine((value) => value.sendAt !== undefined || value.message !== undefined, "Nothing to change.");

export function checkSendAt(sendAt: Date, now: Date): string | null {
  const lead = sendAt.getTime() - now.getTime();
  if (!Number.isFinite(lead)) return "Pick a valid time.";
  if (lead < SCHEDULE_MIN_LEAD_MS) return "Pick a time at least a minute from now.";
  if (lead > SCHEDULE_MAX_LEAD_MS) return "Pick a time within the next year.";
  return null;
}

/** The encrypted body, as for a live send, with a logical id so retries stay idempotent. */
export function parsePayload(input: unknown): { ok: true; logicalMessageId: string; payload: unknown } | { ok: false } {
  const parsed = sendMessageSchema.safeParse(input);
  if (!parsed.success || !("envelopes" in parsed.data) || !parsed.data.logicalMessageId) return { ok: false };
  return { ok: true, logicalMessageId: parsed.data.logicalMessageId, payload: parsed.data };
}

/** What the sender's app sees (never the ciphertext). */
export function publicScheduled(row: ScheduledRecord) {
  return {
    id: row.id,
    conversationId: row.conversationId,
    logicalMessageId: row.logicalMessageId,
    sendAt: row.sendAt.toISOString(),
    status: row.status === "sending" ? "pending" : row.status,
    error: row.error,
    sentAt: row.sentAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface ScheduledStore {
  create(row: Omit<ScheduledRecord, "createdAt" | "updatedAt">): Promise<ScheduledRecord>;
  get(id: string): Promise<ScheduledRecord | null>;
  listFor(userId: string, conversationId?: string): Promise<ScheduledRecord[]>;
  countPending(userId: string): Promise<number>;
  /** Updates only when the row is in one of the expected states; null otherwise. */
  update(id: string, patch: Partial<Omit<ScheduledRecord, "id" | "createdAt">>, expect: ScheduledStatus[]): Promise<ScheduledRecord | null>;
  due(now: Date, limit: number): Promise<ScheduledRecord[]>;
}

export function memoryScheduledStore(): ScheduledStore & { rows: Map<string, ScheduledRecord> } {
  const rows = new Map<string, ScheduledRecord>();
  const copy = (row: ScheduledRecord) => ({ ...row });
  return {
    rows,
    async create(row) {
      const now = new Date();
      const full: ScheduledRecord = { ...row, createdAt: now, updatedAt: now };
      rows.set(row.id, full);
      return copy(full);
    },
    async get(id) { const row = rows.get(id); return row ? copy(row) : null; },
    async listFor(userId, conversationId) {
      return [...rows.values()].filter((row) => row.senderUserId === userId && (!conversationId || row.conversationId === conversationId) && row.status !== "cancelled")
        .sort((a, b) => a.sendAt.getTime() - b.sendAt.getTime()).map(copy);
    },
    async countPending(userId) { return [...rows.values()].filter((row) => row.senderUserId === userId && (row.status === "pending" || row.status === "sending")).length; },
    async update(id, patch, expect) {
      const row = rows.get(id);
      if (!row || !expect.includes(row.status)) return null;
      const next = { ...row, ...patch, updatedAt: new Date() };
      rows.set(id, next);
      return copy(next);
    },
    async due(now, limit) {
      return [...rows.values()].filter((row) => row.status === "pending" && row.sendAt.getTime() <= now.getTime())
        .sort((a, b) => a.sendAt.getTime() - b.sendAt.getTime()).slice(0, limit).map(copy);
    },
  };
}

type PrismaRow = Omit<ScheduledRecord, "status"> & { status: string };
const STATUSES: ScheduledStatus[] = ["pending", "sending", "sent", "failed", "cancelled"];
const toRecord = (row: PrismaRow): ScheduledRecord => ({ ...row, status: STATUSES.includes(row.status as ScheduledStatus) ? row.status as ScheduledStatus : "failed" });

export function prismaScheduledStore(): ScheduledStore {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const client = async () => (await import("./db.js")).prisma as any;
  return {
    async create(row) { return toRecord(await (await client()).scheduledMessage.create({ data: { ...row, payload: row.payload as object } })); },
    async get(id) { const row = await (await client()).scheduledMessage.findUnique({ where: { id } }); return row ? toRecord(row) : null; },
    async listFor(userId, conversationId) {
      const rows = await (await client()).scheduledMessage.findMany({ where: { senderUserId: userId, ...(conversationId ? { conversationId } : {}), status: { not: "cancelled" } }, orderBy: { sendAt: "asc" }, take: 200 });
      return rows.map(toRecord);
    },
    async countPending(userId) { return (await client()).scheduledMessage.count({ where: { senderUserId: userId, status: { in: ["pending", "sending"] } } }); },
    async update(id, patch, expect) {
      const db = await client();
      const result = await db.scheduledMessage.updateMany({ where: { id, status: { in: expect } }, data: { ...patch } });
      if (result.count !== 1) return null;
      const row = await db.scheduledMessage.findUnique({ where: { id } });
      return row ? toRecord(row) : null;
    },
    async due(now, limit) {
      const rows = await (await client()).scheduledMessage.findMany({ where: { status: "pending", sendAt: { lte: now } }, orderBy: { sendAt: "asc" }, take: limit });
      return rows.map(toRecord);
    },
  };
}

let shared: ScheduledStore | null = null;
export function liveScheduledStore() {
  shared ??= prismaScheduledStore();
  return shared;
}

/** Delivers one claimed row and records the outcome. */
export async function deliverScheduled(store: ScheduledStore, row: ScheduledRecord, deliver: (row: ScheduledRecord) => Promise<DeliverResult>, now: Date) {
  let result: DeliverResult;
  try {
    result = await deliver(row);
  } catch {
    result = { status: 503, body: { error: "Delivery failed" } };
  }
  if (result.status === 200) {
    return store.update(row.id, { status: "sent", sentAt: now, payload: {}, error: null, attempts: row.attempts + 1 }, ["sending"]);
  }
  const attempts = row.attempts + 1;
  const raw = (result.body as { error?: unknown } | null)?.error;
  const message = typeof raw === "string" ? raw.slice(0, 200) : "Delivery failed";
  // Client errors won't fix themselves (devices or keys changed, chat gone): ask the sender.
  if (result.status < 500 || attempts >= SCHEDULE_MAX_ATTEMPTS) {
    return store.update(row.id, { status: "failed", error: message, attempts }, ["sending"]);
  }
  return store.update(row.id, { status: "pending", error: message, attempts, sendAt: new Date(now.getTime() + attempts * 60_000) }, ["sending"]);
}

/** One scheduler pass: claims due rows (so two servers never send one twice) and delivers them. */
export async function runScheduledTick(deps: { store: ScheduledStore; deliver: (row: ScheduledRecord) => Promise<DeliverResult>; now?: () => Date }) {
  const now = deps.now?.() ?? new Date();
  const due = await deps.store.due(now, SCHEDULE_BATCH);
  let sent = 0, failed = 0;
  for (const row of due) {
    const claimed = await deps.store.update(row.id, { status: "sending" }, ["pending"]);
    if (!claimed) continue;
    const done = await deliverScheduled(deps.store, claimed, deps.deliver, now);
    if (done?.status === "sent") sent += 1;
    else if (done?.status === "failed") failed += 1;
  }
  return { due: due.length, sent, failed };
}

export function newScheduledId() {
  return randomUUID();
}
