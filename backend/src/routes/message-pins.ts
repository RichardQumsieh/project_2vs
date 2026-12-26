import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import {
  listPins,
  pinBodySchema,
  pinMessage,
  pinMessageKeySchema,
  serializePin,
  type MessagePinRecord,
  type MessagePinStore,
} from "../message-pins.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// The generated Prisma client may predate the MessagePin model until `prisma generate`
// runs after deploy, so the delegate is reached through a narrow typed view.
type PinRow = MessagePinRecord;
type PinDelegate = {
  findMany(args: { where: { conversationId: string } }): Promise<PinRow[]>;
  upsert(args: {
    where: { conversationId_messageKey: { conversationId: string; messageKey: string } };
    create: { conversationId: string; messageKey: string; pinnedByUserId: string; createdAt: Date; expiresAt: Date | null };
    update: { pinnedByUserId: string; createdAt: Date; expiresAt: Date | null };
  }): Promise<PinRow>;
  deleteMany(args: { where: { id?: { in: string[] }; conversationId?: string; messageKey?: string } }): Promise<{ count: number }>;
};

function pinTable(): PinDelegate {
  return (prisma as unknown as { messagePin: PinDelegate }).messagePin;
}

export const prismaMessagePinStore: MessagePinStore = {
  async isMember(conversationId, userId) {
    const member = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
      select: { userId: true },
    });
    return Boolean(member);
  },
  async isDeleted(conversationId, messageKey) {
    const deletion = await prisma.messageDeletion.findUnique({
      where: { conversationId_logicalMessageId: { conversationId, logicalMessageId: messageKey } },
      select: { logicalMessageId: true },
    });
    return Boolean(deletion);
  },
  listAll(conversationId) {
    return pinTable().findMany({ where: { conversationId } });
  },
  upsert(input) {
    return pinTable().upsert({
      where: { conversationId_messageKey: { conversationId: input.conversationId, messageKey: input.messageKey } },
      create: input,
      update: { pinnedByUserId: input.pinnedByUserId, createdAt: input.createdAt, expiresAt: input.expiresAt },
    });
  },
  async deleteByIds(ids) {
    if (!ids.length) return;
    await pinTable().deleteMany({ where: { id: { in: [...ids] } } });
  },
  async deleteByKey(conversationId, messageKey) {
    const result = await pinTable().deleteMany({ where: { conversationId, messageKey } });
    return result.count;
  },
  async memberIds(conversationId) {
    const members = await prisma.conversationMember.findMany({ where: { conversationId }, select: { userId: true } });
    return members.map((m) => m.userId);
  },
};

export type MessagePinRouteOptions = {
  store?: MessagePinStore;
  now?: () => Date;
  authenticate?: (request: Parameters<typeof requireUser>[0], reply: Parameters<typeof requireUser>[1]) => Promise<{ sub: string } | null>;
  publish?: (userId: string, frame: string) => Promise<unknown>;
};

export async function messagePinRoutes(app: FastifyInstance, options: MessagePinRouteOptions = {}) {
  const store = options.store ?? prismaMessagePinStore;
  const now = options.now ?? (() => new Date());
  const authenticate = options.authenticate ?? requireUser;
  const publish = options.publish ?? ((userId: string, frame: string) => import("../redis.js").then(({ redis }) => redis.publish(`user:${userId}`, frame)));

  async function broadcast(conversationId: string, actorUserId: string, reason: "pinned" | "unpinned", pins: MessagePinRecord[]) {
    const members = await store.memberIds(conversationId);
    const frame = JSON.stringify({
      type: "pins:updated",
      conversationId,
      actorUserId,
      reason,
      pins: pins.map(serializePin),
    });
    await Promise.all(members.map((userId) => Promise.resolve(publish(userId, frame)).catch(() => undefined)));
  }

  async function memberOrFail(
    request: Parameters<typeof requireUser>[0],
    reply: Parameters<typeof requireUser>[1],
  ): Promise<{ userId: string; conversationId: string } | null> {
    const session = await authenticate(request, reply);
    if (!session) return null;
    const { conversationId } = request.params as { conversationId: string };
    if (!UUID_RE.test(conversationId)) {
      reply.code(400).send({ error: "Invalid conversation id." });
      return null;
    }
    if (!(await store.isMember(conversationId, session.sub))) {
      reply.code(403).send({ error: "Not a member of this conversation." });
      return null;
    }
    return { userId: session.sub, conversationId };
  }

  app.get("/conversations/:conversationId/pins", async (request, reply) => {
    const ctx = await memberOrFail(request, reply);
    if (!ctx) return;
    const pins = await listPins(store, ctx.conversationId, now());
    return { pins: pins.map(serializePin), serverNow: now().toISOString() };
  });

  app.post("/conversations/:conversationId/pins", async (request, reply) => {
    const ctx = await memberOrFail(request, reply);
    if (!ctx) return;
    const parsed = pinBodySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid pin." });
    if (await store.isDeleted(ctx.conversationId, parsed.data.messageKey)) {
      return reply.code(410).send({ error: "This message was deleted." });
    }
    const result = await pinMessage(store, {
      conversationId: ctx.conversationId,
      messageKey: parsed.data.messageKey,
      userId: ctx.userId,
      duration: parsed.data.duration,
      now: now(),
    });
    await broadcast(ctx.conversationId, ctx.userId, "pinned", result.pins);
    return reply.code(201).send({ pins: result.pins.map(serializePin), dropped: result.dropped });
  });

  app.delete("/conversations/:conversationId/pins/:messageKey", async (request, reply) => {
    const ctx = await memberOrFail(request, reply);
    if (!ctx) return;
    const { messageKey } = request.params as { messageKey: string };
    if (!pinMessageKeySchema.safeParse(messageKey).success) return reply.code(400).send({ error: "Invalid message key." });
    await store.deleteByKey(ctx.conversationId, messageKey);
    const pins = await listPins(store, ctx.conversationId, now());
    await broadcast(ctx.conversationId, ctx.userId, "unpinned", pins);
    return { pins: pins.map(serializePin) };
  });
}
