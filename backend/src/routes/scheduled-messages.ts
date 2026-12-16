/**
 * Scheduled messages (one-to-one chats; see scheduled-messages.ts for the E2EE design).
 *
 *   POST   /scheduled-messages                 { conversationId, sendAt, message }  message = encrypted send body
 *   GET    /scheduled-messages?conversationId= your scheduled messages (no ciphertext returned)
 *   PUT    /scheduled-messages/:id             { sendAt?, message? }   edit (re-encrypted) or move
 *   DELETE /scheduled-messages/:id             cancel (the ciphertext is dropped)
 *   POST   /scheduled-messages/:id/send-now    { message? } deliver now
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireUser } from "../auth.js";
import {
  SCHEDULE_MAX_PENDING, checkSendAt, createScheduledSchema, deliverScheduled, liveScheduledStore, newScheduledId, parsePayload, publicScheduled, runScheduledTick, updateScheduledSchema,
  type DeliverResult, type ScheduledRecord, type ScheduledStore,
} from "../scheduled-messages.js";

export type ScheduledRouteOptions = {
  store?: ScheduledStore;
  now?: () => Date;
  deliver?: (row: ScheduledRecord) => Promise<DeliverResult>;
  /** "ok" for a direct chat the user is in; tests replace the database check. */
  canSchedule?: (userId: string, conversationId: string) => Promise<"ok" | "not_found" | "group">;
  authenticate?: (request: FastifyRequest, reply: FastifyReply) => Promise<{ sub: string } | null>;
};

async function defaultCanSchedule(userId: string, conversationId: string): Promise<"ok" | "not_found" | "group"> {
  const { prisma } = await import("../db.js");
  const member = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId } } });
  if (!member) return "not_found";
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { type: true } });
  if (!conversation) return "not_found";
  return conversation.type === "GROUP" ? "group" : "ok";
}

export async function defaultDeliver(row: ScheduledRecord): Promise<DeliverResult> {
  const { deliverDirectMessage } = await import("./conversations.js");
  return deliverDirectMessage(row.senderUserId, row.conversationId, row.payload);
}

export async function scheduledMessageRoutes(app: FastifyInstance, opts: ScheduledRouteOptions = {}) {
  const store = () => opts.store ?? liveScheduledStore();
  const now = () => opts.now?.() ?? new Date();
  const deliver = opts.deliver ?? defaultDeliver;
  const canSchedule = opts.canSchedule ?? defaultCanSchedule;
  const authenticate = opts.authenticate ?? requireUser;
  const LIMIT = { rateLimit: { max: 60, timeWindow: "1 minute" } };

  async function own(request: FastifyRequest, reply: FastifyReply) {
    const session = await authenticate(request, reply);
    if (!session) return null;
    const { id } = request.params as { id: string };
    const row = await store().get(id);
    if (!row || row.senderUserId !== session.sub || row.status === "cancelled") { await reply.code(404).send({ error: "Scheduled message not found." }); return null; }
    return row;
  }

  app.post("/scheduled-messages", { bodyLimit: 2 * 1024 * 1024, config: LIMIT }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = createScheduledSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid scheduled message." });
    const sendAt = new Date(parsed.data.sendAt);
    const timeError = checkSendAt(sendAt, now());
    if (timeError) return reply.code(400).send({ error: timeError, code: "bad_time" });
    const payload = parsePayload(parsed.data.message);
    if (!payload.ok) return reply.code(400).send({ error: "Invalid encrypted message." });
    const access = await canSchedule(session.sub, parsed.data.conversationId);
    if (access === "not_found") return reply.code(404).send({ error: "Conversation not found" });
    if (access === "group") return reply.code(409).send({ error: "Scheduling is available in one-to-one chats.", code: "group_not_supported" });
    if ((await store().countPending(session.sub)) >= SCHEDULE_MAX_PENDING) return reply.code(429).send({ error: "You have too many scheduled messages." });
    const row = await store().create({
      id: newScheduledId(), senderUserId: session.sub, conversationId: parsed.data.conversationId, logicalMessageId: payload.logicalMessageId,
      payload: payload.payload, sendAt, status: "pending", attempts: 0, error: null, sentAt: null,
    });
    return reply.code(201).send({ scheduled: publicScheduled(row) });
  });

  app.get("/scheduled-messages", { config: LIMIT }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const conversationId = (request.query as { conversationId?: unknown }).conversationId;
    const rows = await store().listFor(session.sub, typeof conversationId === "string" && /^[0-9a-f-]{36}$/i.test(conversationId) ? conversationId : undefined);
    reply.header("Cache-Control", "no-store");
    return { scheduled: rows.map(publicScheduled) };
  });

  app.put("/scheduled-messages/:id", { bodyLimit: 2 * 1024 * 1024, config: LIMIT }, async (request, reply) => {
    const row = await own(request, reply);
    if (!row) return;
    const parsed = updateScheduledSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid change." });
    const patch: Partial<ScheduledRecord> = { status: "pending", error: null, attempts: 0 };
    if (parsed.data.sendAt) {
      const sendAt = new Date(parsed.data.sendAt);
      const timeError = checkSendAt(sendAt, now());
      if (timeError) return reply.code(400).send({ error: timeError, code: "bad_time" });
      patch.sendAt = sendAt;
    } else if (row.status === "failed") {
      return reply.code(400).send({ error: "Pick a new time.", code: "bad_time" });
    }
    if (parsed.data.message !== undefined) {
      const payload = parsePayload(parsed.data.message);
      if (!payload.ok) return reply.code(400).send({ error: "Invalid encrypted message." });
      patch.payload = payload.payload;
      patch.logicalMessageId = payload.logicalMessageId;
    } else if (row.status === "failed") {
      return reply.code(400).send({ error: "Send the message again so it is encrypted for the current devices.", code: "needs_reencrypt" });
    }
    const updated = await store().update(row.id, patch, ["pending", "failed"]);
    if (!updated) return reply.code(409).send({ error: "This message is already being sent." });
    return { scheduled: publicScheduled(updated) };
  });

  app.delete("/scheduled-messages/:id", { config: LIMIT }, async (request, reply) => {
    const row = await own(request, reply);
    if (!row) return;
    const updated = await store().update(row.id, { status: "cancelled", payload: {} }, ["pending", "failed"]);
    if (!updated) return reply.code(409).send({ error: "This message was already sent." });
    return { ok: true };
  });

  app.post("/scheduled-messages/:id/send-now", { bodyLimit: 2 * 1024 * 1024, config: LIMIT }, async (request, reply) => {
    const row = await own(request, reply);
    if (!row) return;
    const body = (request.body ?? {}) as { message?: unknown };
    if (body.message !== undefined) {
      const payload = parsePayload(body.message);
      if (!payload.ok) return reply.code(400).send({ error: "Invalid encrypted message." });
      const replaced = await store().update(row.id, { payload: payload.payload, logicalMessageId: payload.logicalMessageId }, ["pending", "failed"]);
      if (!replaced) return reply.code(409).send({ error: "This message is already being sent." });
    }
    const claimed = await store().update(row.id, { status: "sending" }, ["pending", "failed"]);
    if (!claimed) return reply.code(409).send({ error: "This message is already being sent." });
    const done = await deliverScheduled(store(), claimed, deliver, now());
    if (!done || done.status !== "sent") return reply.code(409).send({ error: done?.error ?? "Couldn't send it.", scheduled: done ? publicScheduled(done) : null });
    return { scheduled: publicScheduled(done) };
  });
}

let started = false;
/** Delivers due scheduled messages every 15 s. A short Redis lock keeps two servers from overlapping. */
export function startScheduledMessageSender(log: (fields: object) => void) {
  if (started) return;
  started = true;
  const run = async () => {
    try {
      const { redis } = await import("../redis.js");
      const locked = await redis.set("sophia:scheduled:tick", String(process.pid), "EX", 60, "NX").catch(() => "OK");
      if (locked !== "OK") return;
      try {
        const result = await runScheduledTick({ store: liveScheduledStore(), deliver: defaultDeliver });
        if (result.sent || result.failed) log({ scheduledMessages: result });
      } finally {
        await redis.del("sophia:scheduled:tick").catch(() => undefined);
      }
    } catch {
      log({ scheduledMessages: "tick failed" });
    }
  };
  setInterval(() => void run(), 15_000).unref?.();
  log({ scheduledMessages: "on" });
}
