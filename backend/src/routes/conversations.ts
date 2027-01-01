import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { prisma } from "../db.js";
import { requireUser } from "../auth.js";
import { readCursorsFor, unreadCountsFor } from "../group-read.js";
import { memberState, receiptView, unreadSince, type ReceiptView } from "../direct-receipts.js";
import { directUnreadCounts, markDelivered } from "../direct-receipts-store.js";
import { queueMessagePush } from "../notifications-dispatch.js";
import {
  createDirectSchema,
  deleteMessageSchema,
  listAccountArchiveMessagesQuery,
  listMessageDeletionsQuery,
  listMessagesQuery,
  recipientDevicesQuery,
  saveAccountArchiveMessagesSchema,
  sendMessageSchema,
} from "../schemas.js";
import { b64ToBytes, bytesToB64, directKeyFor, publicUser } from "../util.js";
import type { StatusFields } from "../profile.js";
import { redis } from "../redis.js";
import { canListConversation, isIncomingMessageRequest } from "../conversation-visibility.js";
import { getBlockedUserIds, isBlockedBetween } from "../blocks-store.js";
import {
  canDeleteMessages,
  deletableGroupBlob,
  messageDeletionRecordIds,
  type DeletableMessage,
} from "../message-deletion.js";

export async function conversationRoutes(app: FastifyInstance) {
  app.post("/conversations/direct", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;

    const parsed = createDirectSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input" });
    }

    const peer = await prisma.user.findUnique({
      where: { username: parsed.data.username.toLowerCase() },
    });
    if (!peer) return reply.code(404).send({ error: "User not found" });
    if (peer.id === session.sub) {
      return reply.code(400).send({ error: "You cannot message yourself" });
    }

    if (await isBlockedBetween(session.sub, peer.id)) {
      return reply.code(403).send({ error: "You cannot message this person." });
    }

    const key = directKeyFor(session.sub, peer.id);
    let conversation = await prisma.conversation.upsert({
      where: { directKey: key },
      create: {
        type: "DIRECT",
        directKey: key,
        initiatedByUserId: session.sub,
        requestStatus: "pending",
        members: {
          create: [{ userId: session.sub }, { userId: peer.id }],
        },
      },
      update: {},
      include: {
        members: { include: { user: true } },
      },
    });

    if (conversation.requestStatus === "declined") {
      if (conversation.initiatedByUserId === session.sub) {
        return reply.code(403).send({ error: "This message request was declined." });
      }
      conversation = await prisma.conversation.update({
        where: { id: conversation.id },
        data: { requestStatus: "accepted" },
        include: { members: { include: { user: true } } },
      });
    }

    if (!conversation.initiatedByUserId) {
      await prisma.conversation.updateMany({
        where: {
          id: conversation.id,
          initiatedByUserId: null,
          messages: { none: {} },
        },
        data: { initiatedByUserId: session.sub },
      });
    }

    return serializeConversation(conversation, session.sub);
  });

  app.get("/conversations", { config: { rateLimit: { max: 240, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;

    const conversations = await prisma.conversation.findMany({
      where: { members: { some: { userId: session.sub } } },
      include: {
        members: { include: { user: true } },
        messages: { orderBy: { createdAt: "desc" }, take: 1 },
      },
      orderBy: { updatedAt: "desc" },
    });

    const myBlocks = new Set((await prisma.userBlock.findMany({
      where: { blockerUserId: session.sub },
      select: { blockedUserId: true },
    })).map((row) => row.blockedUserId));
    const visible = conversations.filter((conversation: any) =>
      canListConversation({
        type: conversation.type,
        initiatedByUserId: conversation.initiatedByUserId,
        hasMessages: conversation.messages.length > 0,
        userId: session.sub,
        requestStatus: conversation.requestStatus,
      }),
    );
    const groupIds = visible
      .filter((conversation: { type: string }) => conversation.type === "GROUP")
      .map((conversation: { id: string }) => conversation.id);
    const unread = await unreadCountsFor(session.sub, groupIds);
    const readCursors = await readCursorsFor(groupIds);
    // One-to-one chats: unread counts from receipt cursors, and "delivered" moves forward because
    // this app has now seen that those messages exist.
    const directs = visible.filter((conversation: any) => conversation.type === "DIRECT");
    const directViewer = new Map<string, any>(directs.map((conversation: any) => [conversation.id, conversation.members.find((member: any) => member.userId === session.sub)]));
    const directUnread = await directUnreadCounts(
      session.sub,
      directs.flatMap((conversation: any) => {
        const viewer = directViewer.get(conversation.id);
        return viewer ? [{ conversationId: conversation.id, since: unreadSince(memberState(viewer)) }] : [];
      }),
    ).catch(() => new Map<string, { count: number; latest: Date }>());
    await Promise.all([...directUnread].map(([conversationId, entry]) => {
      const delivered = directViewer.get(conversationId)?.directDeliveredAt as Date | null | undefined;
      return delivered && delivered >= entry.latest ? undefined : markDelivered(conversationId, session.sub, entry.latest).catch(() => undefined);
    }));
    return {
      conversations: visible.map((conversation: any) => {
        if (conversation.type !== "DIRECT") {
          return serializeConversation(conversation, session.sub, unread.get(conversation.id) ?? 0, readCursors.get(conversation.id));
        }
        const viewer = directViewer.get(conversation.id);
        const peer = conversation.members.find((member: any) => member.userId !== session.sub);
        return serializeConversation(
          conversation,
          session.sub,
          directUnread.get(conversation.id)?.count ?? 0,
          undefined,
          viewer ? receiptView(memberState(viewer), peer ? memberState(peer) : undefined) : undefined,
          peer ? myBlocks.has(peer.userId) : false,
        );
      }),
    };
  });

  app.get("/conversations/requests", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;

    const [conversations, blockedIds] = await Promise.all([
      prisma.conversation.findMany({
        where: {
          type: "DIRECT",
          requestStatus: "pending",
          members: { some: { userId: session.sub } },
        },
        include: {
          members: { include: { user: true } },
          messages: { orderBy: { createdAt: "desc" }, take: 1 },
        },
        orderBy: { updatedAt: "desc" },
      }),
      getBlockedUserIds(session.sub),
    ]);

    const requests = conversations.filter((conversation: any) => {
      if (!isIncomingMessageRequest({
        type: conversation.type,
        requestStatus: conversation.requestStatus,
        initiatedByUserId: conversation.initiatedByUserId,
        hasMessages: conversation.messages.length > 0,
        userId: session.sub,
      })) return false;
      const peer = conversation.members.find((member: any) => member.userId !== session.sub);
      return peer ? !blockedIds.has(peer.userId) : false;
    });

    reply.header("Cache-Control", "no-store");
    return {
      requests: requests.map((conversation: any) =>
        serializeConversation(conversation, session.sub, conversation.messages.length > 0 ? 1 : 0),
      ),
    };
  });

  app.post("/conversations/:id/accept", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const conversation = await prisma.conversation.findFirst({
      where: { id, type: "DIRECT", members: { some: { userId: session.sub } } },
      include: { members: { include: { user: true } }, messages: { orderBy: { createdAt: "desc" }, take: 1 } },
    });
    if (!conversation) return reply.code(404).send({ error: "Conversation not found" });
    if (conversation.initiatedByUserId === session.sub && conversation.requestStatus === "pending") {
      return reply.code(403).send({ error: "Only the recipient can accept a message request." });
    }
    const peer = conversation.members.find((member: any) => member.userId !== session.sub);
    if (peer && await isBlockedBetween(session.sub, peer.userId)) {
      return reply.code(403).send({ error: "Unblock this person before accepting." });
    }
    const updated = await prisma.conversation.update({
      where: { id },
      data: { requestStatus: "accepted" },
      include: { members: { include: { user: true } }, messages: { orderBy: { createdAt: "desc" }, take: 1 } },
    });
    return { conversation: serializeConversation(updated, session.sub) };
  });

  app.post("/conversations/:id/decline", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const conversation = await prisma.conversation.findFirst({
      where: { id, type: "DIRECT", members: { some: { userId: session.sub } } },
      select: { id: true, initiatedByUserId: true },
    });
    if (!conversation) return reply.code(404).send({ error: "Conversation not found" });
    if (conversation.initiatedByUserId === session.sub) {
      return reply.code(403).send({ error: "Only the recipient can decline a message request." });
    }
    await prisma.conversation.update({
      where: { id },
      data: { requestStatus: "declined" },
    });
    return { declined: true, id };
  });

  app.get("/conversations/:id/messages", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;

    const { id } = request.params as { id: string };
    const parsed = listMessagesQuery.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid query" });

    // Independent lookups run together (this endpoint is hit on every chat sync).
    const [member, listed, device, after] = await Promise.all([
      prisma.conversationMember.findUnique({
        where: { conversationId_userId: { conversationId: id, userId: session.sub } },
      }),
      prisma.conversation.findUnique({
        where: { id },
        select: { type: true },
      }),
      parsed.data.deviceId
        ? prisma.device.findFirst({
            where: {
              id: parsed.data.deviceId,
              userId: session.sub,
              revokedAt: null,
            },
            select: { id: true },
          })
        : Promise.resolve(null),
      parsed.data.after
        ? prisma.message.findUnique({ where: { id: parsed.data.after } })
        : Promise.resolve(null),
    ]);
    if (!member) return reply.code(404).send({ error: "Conversation not found" });

    if (listed?.type === "GROUP") {
      return reply.code(409).send({
        error: "Group conversations accept MLS blobs, not pairwise envelopes.",
      });
    }

    if (parsed.data.deviceId && !device) {
      return reply.code(403).send({ error: "Unknown recipient device" });
    }

    if (after && after.conversationId !== id) {
      return reply.code(400).send({ error: "Invalid message cursor" });
    }

    const messages = await prisma.message.findMany({
      where: {
        conversationId: id,
        ...(after
          ? {
              OR: [
                { createdAt: { gt: after.createdAt } },
                {
                  createdAt: after.createdAt,
                  id: { gt: after.id },
                },
              ],
            }
          : {}),
        ...(parsed.data.before
          ? {
              OR: [
                { createdAt: { lt: new Date(parsed.data.before) } },
                {
                  createdAt: new Date(parsed.data.before),
                  id: { lt: parsed.data.beforeId! },
                },
              ],
            }
          : {}),
        ...(parsed.data.deviceId
          ? {
              AND: [{
                OR: [
                  { recipientDeviceId: parsed.data.deviceId },
                  {
                    recipientDeviceId: null,
                    senderDevice: { userId: { not: session.sub } },
                  },
                ],
              }],
            }
          : {}),
      },
      include: { senderDevice: true },
      orderBy: after
        ? [{ createdAt: "asc" }, { id: "asc" }]
        : parsed.data.fromStart
          ? [{ createdAt: "asc" }, { id: "asc" }]
          : [{ createdAt: "desc" }, { id: "desc" }],
      take: parsed.data.limit,
    });

    const ordered = after || parsed.data.fromStart ? messages : messages.reverse();
    if (listed?.type === "DIRECT" && parsed.data.deviceId) {
      let newest: Date | null = null;
      for (const message of messages as any[]) {
        if (message.senderDevice?.userId === session.sub) continue;
        if (!newest || message.createdAt > newest) newest = message.createdAt;
      }
      if (newest && (!member.directDeliveredAt || member.directDeliveredAt < newest)) {
        await markDelivered(id, session.sub, newest).catch(() => undefined);
      }
    }
    return { messages: ordered.map(serializeMessage) };
  });

  app.get("/conversations/:id/message-deletions", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");

    const { id } = request.params as { id: string };
    const parsed = listMessageDeletionsQuery.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid deletion cursor." });
    const member = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId: id, userId: session.sub } },
      select: { conversationId: true },
    });
    if (!member) return reply.code(404).send({ error: "Conversation not found." });

    const cursor = parsed.data.after
      ? await prisma.messageDeletion.findUnique({
          where: {
            conversationId_logicalMessageId: {
              conversationId: id,
              logicalMessageId: parsed.data.after,
            },
          },
        })
      : null;
    if (parsed.data.after && !cursor) {
      return reply.code(400).send({ error: "Invalid deletion cursor." });
    }

    const deletions = await prisma.messageDeletion.findMany({
      where: {
        conversationId: id,
        ...(cursor
          ? {
              OR: [
                { deletedAt: { gt: cursor.deletedAt } },
                {
                  deletedAt: cursor.deletedAt,
                  logicalMessageId: { gt: cursor.logicalMessageId },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ deletedAt: "asc" }, { logicalMessageId: "asc" }],
      take: parsed.data.limit,
      select: { logicalMessageId: true, messageRecordIds: true, deletedAt: true },
    });
    return {
      deletions: deletions.map((deletion: {
        logicalMessageId: string;
        messageRecordIds: string[];
        deletedAt: Date;
      }) => ({
        logicalMessageId: deletion.logicalMessageId,
        messageRecordIds: deletion.messageRecordIds,
        deletedAt: deletion.deletedAt.toISOString(),
      })),
    };
  });

  app.delete("/conversations/:id/messages/:logicalMessageId", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;

    const { id, logicalMessageId } = request.params as {
      id: string;
      logicalMessageId: string;
    };
    const parsed = deleteMessageSchema.safeParse({ logicalMessageId });
    if (!parsed.success) return reply.code(400).send({ error: "Invalid message ID." });

    const member = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId: id, userId: session.sub } },
      select: { conversationId: true },
    });
    if (!member) return reply.code(404).send({ error: "Conversation not found." });

    const existingDeletion = await prisma.messageDeletion.findUnique({
      where: {
        conversationId_logicalMessageId: {
          conversationId: id,
          logicalMessageId: parsed.data.logicalMessageId,
        },
      },
    });
    if (existingDeletion) {
      if (existingDeletion.deletedByUserId !== session.sub) {
        return reply.code(404).send({ error: "Message not found." });
      }
      return { ok: true, logicalMessageId: parsed.data.logicalMessageId };
    }

    const messages = await prisma.message.findMany({
      where: {
        conversationId: id,
        OR: [
          { logicalMessageId: parsed.data.logicalMessageId },
          { id: parsed.data.logicalMessageId },
        ],
      },
      select: {
        id: true,
        logicalMessageId: true,
        senderDevice: { select: { userId: true } },
      },
    });
    let deletableMessages: DeletableMessage[] = messages.map((message: {
      id: string;
      logicalMessageId: string | null;
      senderDevice: { userId: string } | null;
      senderUserId?: string | null;
    }) => ({
      id: message.id,
      logicalMessageId: message.logicalMessageId,
      senderUserId: message.senderDevice?.userId ?? message.senderUserId ?? "",
    }));
    // Group chats send end-to-end encrypted messages as MLS blobs, so a group message has no
    // Message rows: look it up by its blob id (this was the "Message not found" in groups).
    let groupBlob = false;
    if (!deletableMessages.length) {
      deletableMessages = deletableGroupBlob(await prisma.groupMlsBlob.findFirst({
        where: { conversationId: id, OR: [{ id: parsed.data.logicalMessageId }, { clientId: parsed.data.logicalMessageId }] },
        select: { id: true, kind: true, senderDevice: { select: { userId: true } } },
      }));
      groupBlob = deletableMessages.length > 0;
    }
    if (!canDeleteMessages(deletableMessages, session.sub)) {
      return reply.code(404).send({ error: "Message not found." });
    }

    const messageRecordIds = messageDeletionRecordIds(
      parsed.data.logicalMessageId,
      deletableMessages,
    );
    const members = await prisma.conversationMember.findMany({
      where: { conversationId: id },
      select: { userId: true },
    });
    const deletion = await prisma.$transaction(async (tx: any) => {
      const tombstone = await tx.messageDeletion.upsert({
        where: {
          conversationId_logicalMessageId: {
            conversationId: id,
            logicalMessageId: parsed.data.logicalMessageId,
          },
        },
        create: {
          conversationId: id,
          logicalMessageId: parsed.data.logicalMessageId,
          deletedByUserId: session.sub,
          messageRecordIds,
        },
        update: {},
      });
      if (!groupBlob) {
        await tx.message.deleteMany({
          where: { conversationId: id, id: { in: deletableMessages.map((message) => message.id) } },
        });
      }
      await tx.accountArchiveMessage.deleteMany({
        where: {
          conversationId: id,
          logicalMessageId: parsed.data.logicalMessageId,
        },
      });
      await tx.deviceBackup.deleteMany({
        where: { kind: "message", recordId: { in: messageRecordIds } },
      });
      return tombstone;
    });

    await Promise.all(members.map((conversationMember: { userId: string }) =>
      redis.publish(
        `user:${conversationMember.userId}`,
        JSON.stringify({
          type: "message_deleted",
          conversationId: id,
          logicalMessageId: parsed.data.logicalMessageId,
          messageRecordIds,
          deletedAt: deletion.deletedAt.toISOString(),
        }),
      ),
    ));
    return { ok: true, logicalMessageId: parsed.data.logicalMessageId };
  });

  app.get("/conversations/:id/recipient-devices", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;

    const { id } = request.params as { id: string };
    const parsed = recipientDevicesQuery.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid sender device" });
    }

    const senderDevice = await prisma.device.findFirst({
      where: {
        id: parsed.data.senderDeviceId,
        userId: session.sub,
        revokedAt: null,
      },
      select: { id: true },
    });

    if (!senderDevice) {
      return reply.code(403).send({ error: "Unknown sender device" });
    }

    const members = await prisma.conversationMember.findMany({
      where: {
        conversationId: id,
        userId: session.sub,
      },
      select: { conversationId: true },
    });
    if (members.length === 0) {
      return reply.code(404).send({ error: "Conversation not found" });
    }

    const devices = await prisma.device.findMany({
      where: {
        revokedAt: null,
        user: {
          memberships: {
            some: { conversationId: id },
          },
        },
        id: { not: senderDevice.id },
      },
      select: {
        id: true,
        user: { select: { username: true } },
      },
      orderBy: { createdAt: "asc" },
      take: 200,
    });

    return {
      devices: devices.map((device: { id: string; user: { username: string } }) => ({
        deviceId: device.id,
        username: device.user.username,
      })),
    };
  });

  app.get("/conversations/:id/archive-keys", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");

    const { id } = request.params as { id: string };
    const members = await prisma.conversationMember.findMany({
      where: { conversationId: id },
      select: { userId: true },
    });
    if (!members.some((member: { userId: string }) => member.userId === session.sub)) {
      return reply.code(404).send({ error: "Conversation not found." });
    }

    const keys = await prisma.accountArchiveKey.findMany({
      where: { userId: { in: members.map((member: { userId: string }) => member.userId) } },
      select: { userId: true, publicKey: true },
    });
    if (keys.length !== members.length) {
      return reply.code(409).send({
        error: "Every conversation member must sign in once to enable encrypted cross-device history.",
      });
    }
    return {
      keys: keys.map((key: { userId: string; publicKey: Uint8Array }) => ({
        userId: key.userId,
        publicKey: bytesToB64(key.publicKey),
      })),
    };
  });

  app.get("/conversations/:id/archive-messages", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");

    const { id } = request.params as { id: string };
    const parsed = listAccountArchiveMessagesQuery.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid archive query." });
    const member = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId: id, userId: session.sub } },
      select: { userId: true },
    });
    if (!member) return reply.code(404).send({ error: "Conversation not found." });

    const after = parsed.data.after
      ? await prisma.accountArchiveMessage.findUnique({
          where: {
            ownerUserId_logicalMessageId: {
              ownerUserId: session.sub,
              logicalMessageId: parsed.data.after,
            },
          },
        })
      : null;
    if (after && after.conversationId !== id) {
      return reply.code(400).send({ error: "Invalid archive cursor." });
    }

    const records = await prisma.accountArchiveMessage.findMany({
      where: {
        ownerUserId: session.sub,
        conversationId: id,
        ...(after
          ? {
              OR: [
                { createdAt: { gt: after.createdAt } },
                {
                  createdAt: after.createdAt,
                  logicalMessageId: { gt: after.logicalMessageId },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "asc" }, { logicalMessageId: "asc" }],
      take: parsed.data.limit,
    });
    return {
      records: records.map((record: any) => ({
        logicalMessageId: record.logicalMessageId,
        conversationId: record.conversationId,
        senderUserId: record.senderUserId,
        senderDeviceId: record.senderDeviceId,
        ephemeralPublicKey: bytesToB64(record.ephemeralPublicKey),
        nonce: bytesToB64(record.nonce),
        ciphertext: bytesToB64(record.ciphertext),
        createdAt: record.createdAt.toISOString(),
      })),
    };
  });

  app.post("/conversations/:id/messages", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const result = await deliverDirectMessage(session.sub, id, request.body);
    if (result.status !== 200) return reply.code(result.status).send(result.body);
    return result.body;
  });
}

export type DeliverResult = { status: number; body: any };
const fail = (status: number, body: unknown): DeliverResult => ({ status, body });
const ok = (body: unknown): DeliverResult => ({ status: 200, body });

/**
 * Stores and fans out a pairwise end-to-end encrypted message from one of the sender's devices.
 * Used by POST /conversations/:id/messages and by the scheduled-message sender, which delivers
 * ciphertext the sender's phone encrypted ahead of time (the server never sees plaintext).
 */
export async function deliverDirectMessage(senderUserId: string, id: string, input: unknown): Promise<DeliverResult> {
    const session = { sub: senderUserId };
    const parsed = sendMessageSchema.safeParse(input);
    if (!parsed.success) return fail(400, { error: "Invalid message" });
    const archiveEnvelopes =
      "archiveEnvelopes" in parsed.data ? parsed.data.archiveEnvelopes ?? null : null;

    const member = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId: id, userId: session.sub } },
    });
    if (!member) return fail(404, { error: "Conversation not found" });

    const target = await prisma.conversation.findUnique({
      where: { id },
      select: { type: true, requestStatus: true, initiatedByUserId: true, members: { select: { userId: true } } },
    });
    if (target?.type === "GROUP") {
      return fail(409, {
        error: "Group conversations accept MLS blobs, not pairwise envelopes.",
      });
    }
    if (target?.type === "DIRECT") {
      const peerMember = target.members.find((m) => m.userId !== session.sub);
      if (peerMember && await isBlockedBetween(session.sub, peerMember.userId)) {
        return fail(403, { error: "You cannot message this person." });
      }
      if (target.requestStatus === "declined") {
        return fail(403, { error: "This message request was declined." });
      }
      if (target.requestStatus === "pending" && target.initiatedByUserId && target.initiatedByUserId !== session.sub) {
        await prisma.conversation.update({ where: { id }, data: { requestStatus: "accepted" } });
      }
    }

    const device = await prisma.device.findFirst({
      where: {
        id: parsed.data.senderDeviceId,
        userId: session.sub,
        revokedAt: null,
      },
    });
    if (!device) return fail(403, { error: "Unknown sender device" });

    // A mobile sender keeps the exact encrypted payload in its local outbox until
    // the server acknowledges it. If the response is lost, retrying the same
    // logical ID returns the first write instead of creating duplicate messages.
    const logicalMessageId =
      "logicalMessageId" in parsed.data
        ? parsed.data.logicalMessageId ?? randomUUID()
        : randomUUID();
    const existing = await prisma.message.findMany({
      where: { conversationId: id, logicalMessageId },
      include: {
        senderDevice: true,
        recipientDevice: { select: { userId: true } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    if (existing.length > 0) {
      if (existing.some((message: any) => message.senderDeviceId !== device.id)) {
        return fail(409, { error: "Message ID is already in use." });
      }
      const wasDeleted = await prisma.messageDeletion.findUnique({
        where: { conversationId_logicalMessageId: { conversationId: id, logicalMessageId } },
        select: { logicalMessageId: true },
      });
      if (wasDeleted) return fail(409, { error: "This message has already been deleted." });
      return ok({
        logicalMessageId,
        createdAt: existing[0]!.createdAt.toISOString(),
        message: serializeMessage(existing[0]!),
        messages: existing.map(serializeMessage),
      });
    }

    let envelopes: {
      recipientDeviceId?: string;
      ciphertext: string;
      nonce: string;
      ratchetHeader: unknown;
    }[];
    if ("envelopes" in parsed.data) {
      envelopes = parsed.data.envelopes;
    } else {
      envelopes = [parsed.data];
    }

    if (archiveEnvelopes) {
      const members = await prisma.conversationMember.findMany({
        where: { conversationId: id },
        select: { userId: true },
      });
      const archiveKeys = await prisma.accountArchiveKey.findMany({
        where: { userId: { in: members.map((item: { userId: string }) => item.userId) } },
        select: { userId: true, publicKey: true },
      });
      const archiveKeyByUser = new Map(
        archiveKeys.map((key: { userId: string; publicKey: Uint8Array }) => [
          key.userId,
          bytesToB64(key.publicKey),
        ]),
      );
      const providedArchiveUsers = new Set(
        archiveEnvelopes.map((envelope) => envelope.ownerUserId),
      );
      if (
        archiveKeyByUser.size !== members.length ||
        providedArchiveUsers.size !== members.length ||
        members.some((item: { userId: string }) =>
          !providedArchiveUsers.has(item.userId) ||
          archiveKeyByUser.get(item.userId) !==
            archiveEnvelopes.find((envelope) => envelope.ownerUserId === item.userId)
              ?.recipientPublicKey,
        )
      ) {
        return fail(409, {
          error: "Account archive keys changed or are unavailable. Refresh and retry sending.",
        });
      }
    }

    if ("envelopes" in parsed.data) {
      const expectedDevices = await prisma.device.findMany({
        where: {
          revokedAt: null,
          user: {
            memberships: {
              some: { conversationId: id },
            },
          },
          id: { not: device.id },
        },
        select: {
          id: true,
          userId: true,
        },
      });
      const peerMembers = await prisma.conversationMember.findMany({
        where: {
          conversationId: id,
          userId: { not: session.sub },
        },
        select: { userId: true },
      });
      const activePeerUsers = new Set(
        expectedDevices
          .filter((target: { userId: string }) => target.userId !== session.sub)
          .map((target: { userId: string }) => target.userId),
      );
      if (peerMembers.some((peer: { userId: string }) => !activePeerUsers.has(peer.userId))) {
        return fail(409, {
          error: "Every other conversation member needs an active messaging device.",
        });
      }

      const expectedIds = new Set(
        expectedDevices.map((target: { id: string }) => target.id),
      );
      const providedIds = new Set(
        envelopes.map((envelope) => envelope.recipientDeviceId),
      );
      if (
        expectedIds.size !== providedIds.size ||
        [...expectedIds].some((targetId) => !providedIds.has(targetId))
      ) {
        return fail(409, {
          error: "The active device list changed. Refresh and retry sending.",
        });
      }

      for (const envelope of envelopes) {
        if (
          headerRecipientDeviceId(envelope.ratchetHeader) !==
          envelope.recipientDeviceId
        ) {
          return fail(400, {
            error: "Envelope recipient does not match its encrypted header",
          });
        }
      }
    }

    const createdAt = new Date();
    const messages = await prisma.$transaction(async (tx: any) => {
      const deletedMessage = await tx.messageDeletion.findUnique({
        where: {
          conversationId_logicalMessageId: {
            conversationId: id,
            logicalMessageId,
          },
        },
        select: { logicalMessageId: true },
      });
      if (deletedMessage) return null;

      const created = await Promise.all(
        envelopes.map((envelope) =>
          tx.message.create({
              data: {
                logicalMessageId,
                conversationId: id,
                senderDeviceId: parsed.data.senderDeviceId,
                recipientDeviceId: envelope.recipientDeviceId,
                ciphertext: b64ToBytes(envelope.ciphertext),
                nonce: b64ToBytes(envelope.nonce),
                ratchetHeader: envelope.ratchetHeader,
                quiet: "quiet" in parsed.data && parsed.data.quiet === true,
                createdAt,
              },
              include: {
                senderDevice: true,
                recipientDevice: { select: { userId: true } },
              },
            }),
        ),
      );
      if (archiveEnvelopes) {
        await tx.accountArchiveMessage.createMany({
          data: archiveEnvelopes.map((envelope) => ({
            ownerUserId: envelope.ownerUserId,
            logicalMessageId,
            conversationId: id,
            senderUserId: session.sub,
            senderDeviceId: device.id,
            ephemeralPublicKey: b64ToBytes(envelope.ephemeralPublicKey),
            nonce: b64ToBytes(envelope.nonce),
            ciphertext: b64ToBytes(envelope.ciphertext),
            createdAt,
          })),
        });
      }
      await tx.conversation.update({
        where: { id },
        data: { updatedAt: createdAt },
      });
      await tx.device.update({
        where: { id: device.id },
        data: { lastSeenAt: createdAt },
      });
      return created;
    });
    if (!messages) {
      return fail(409, { error: "This message has already been deleted." });
    }

    const legacyMembers = messages.some(
      (message: any) => message.recipientDeviceId === null,
    )
      ? await prisma.conversationMember.findMany({
          where: { conversationId: id },
          select: { userId: true },
        })
      : [];
    const publications = messages.flatMap((message: any) => {
      const payload = JSON.stringify({
        type: "message",
        conversationId: id,
        message: serializeMessage(message),
      });
      const userIds = message.recipientDevice
        ? new Set([
            message.senderDevice.userId,
            message.recipientDevice.userId,
          ])
        : new Set(legacyMembers.map((item: { userId: string }) => item.userId));
      return [...userIds].map((userId) =>
        redis.publish(`user:${userId}`, payload),
      );
    });
    await Promise.all(publications);

    const recipientIds = new Set<string>();

    for (const message of messages) {
      const recipientId = message.recipientDevice?.userId;
      if (recipientId && recipientId !== session.sub) {
        recipientIds.add(recipientId);
      }
    }

    if (recipientIds.size === 0) {
      const members = legacyMembers.length > 0
        ? legacyMembers
        : await prisma.conversationMember.findMany({
            where: { conversationId: id },
            select: { userId: true },
          });

      for (const member of members) {
        if (member.userId !== session.sub) {
          recipientIds.add(member.userId);
        }
      }
    }

    const pushHint = "pushHint" in parsed.data ? parsed.data.pushHint : undefined;
    void queueMessagePush({
      conversationId: id,
      senderUserId: session.sub,
      recipientUserIds: [...recipientIds],
      pushHint,
    });

    return ok({
      logicalMessageId,
      createdAt: createdAt.toISOString(),
      message: serializeMessage(messages[0]!),
      messages: messages.map(serializeMessage),
    });
}

function headerRecipientDeviceId(header: unknown): string | undefined {
  if (
    typeof header !== "object" ||
    header === null ||
    !("recipientDeviceId" in header)
  ) {
    return undefined;
  }
  const recipientDeviceId = (header as { recipientDeviceId?: unknown }).recipientDeviceId;
  return typeof recipientDeviceId === "string" ? recipientDeviceId : undefined;
}

/**
 * Stable placeholder device id for envelopes whose sending device was deleted with its account.
 * Clients key sessions by sender device id; the placeholder is derived from the sender's user id so
 * every envelope from that deleted sender maps to the same (already established) session key.
 */
function deletedSenderDeviceId(message: { id: string; senderUserId?: string | null }) {
  return `deleted:${message.senderUserId ?? message.id}`;
}

function serializeMessage(message: {
  id: string;
  logicalMessageId: string | null;
  conversationId: string;
  senderDeviceId: string | null;
  recipientDeviceId: string | null;
  ciphertext: Uint8Array;
  nonce: Uint8Array;
  ratchetHeader: unknown;
  createdAt: Date;
  senderDevice: { identityPublicKey: Uint8Array; userId: string } | null;
  /** Copied from the sending device before its account was deleted (senderDevice is then null). */
  senderUserId?: string | null;
  senderIdentityPublicKey?: Uint8Array | null;
}) {
  return {
    id: message.id,
    logicalMessageId: message.logicalMessageId ?? message.id,
    conversationId: message.conversationId,
    // A deleted sender's device is gone (senderDeviceId null). The snapshot keeps the sender's
    // user id and public identity key so an envelope the recipient has not fetched yet still opens.
    senderDeviceId: message.senderDeviceId ?? deletedSenderDeviceId(message),
    senderUserId: message.senderDevice?.userId ?? message.senderUserId ?? "",
    recipientDeviceId: message.recipientDeviceId ?? undefined,
    senderIdentityPublicKey: bytesToB64(
      message.senderDevice?.identityPublicKey ?? message.senderIdentityPublicKey ?? new Uint8Array(),
    ),
    ciphertext: bytesToB64(message.ciphertext),
    nonce: bytesToB64(message.nonce),
    ratchetHeader: message.ratchetHeader,
    createdAt: message.createdAt.toISOString(),
  };
}

export function serializeConversation(
  conversation: {
    id: string;
    type: "DIRECT" | "GROUP";
    title?: string | null;
    description?: string | null;
    photoUrl?: string | null;
    initiatedByUserId?: string | null;
    requestStatus?: string | null;
    createdAt?: Date;
    updatedAt: Date;
    members: {
      userId: string;
      role?: "ADMIN" | "MEMBER";
      user: {
        id: string;
        username: string;
        displayName: string | null;
        avatarUrl: string | null;
        avatarConfig?: unknown;
        greetingText?: string | null;
        greetingAnimation?: string | null;
        coverUrl?: string | null;
        bio?: string | null;
      } & StatusFields;
    }[];
    messages?: { createdAt: Date }[];
  },
  userId: string,
  unreadCount = 0,
  readCursors?: ReadonlyMap<string, { blobId: string; createdAt: string }>,
  receipts?: ReceiptView,
  blockedByMe?: boolean,
) {
  const now = new Date();
  const peer = conversation.members.find(
    (member) => member.userId !== userId,
  )?.user;

  return {
    id: conversation.id,
    type: conversation.type,
    title: conversation.title ?? null,
    ...(conversation.type === "GROUP" ? { description: conversation.description ?? null, photoUrl: conversation.photoUrl ?? null } : {}),
    memberUserIds: conversation.members.map((member) => member.userId).sort(),
    members: conversation.members
      .map((member) => {
        // Everyone in a shared conversation is a contact for status privacy.
        const profile = publicUser(member.user, { relation: member.userId === userId ? "self" : "contact", now });
        return {
        userId: member.userId,
        username: profile.username,
        displayName: profile.displayName,
        avatarUrl: profile.avatarUrl,
        avatarConfig: profile.avatarConfig,
        greetingText: profile.greetingText,
        greetingAnimation: profile.greetingAnimation,
        status: profile.status,
        role: member.role ?? "MEMBER",
        ...(conversation.type === "GROUP"
          ? { readCursor: readCursors?.get(member.userId) ?? null }
          : {}),
        };
      })
      .sort((left, right) => left.username.localeCompare(right.username)),
    updatedAt: conversation.updatedAt.toISOString(),
    peer: peer ? publicUser(peer, { relation: "contact", now }) : null,
    lastMessageAt: conversation.messages?.[0]?.createdAt.toISOString() ?? null,
    unreadCount,
    ...(conversation.type === "DIRECT" && receipts ? { receipts } : {}),
    ...(conversation.type === "DIRECT" ? { requestStatus: conversation.requestStatus ?? "accepted", initiatedByUserId: conversation.initiatedByUserId ?? null, ...(blockedByMe !== undefined ? { blockedByMe } : {}) } : {}),
    ...(conversation.createdAt ? { createdAt: conversation.createdAt.toISOString() } : {}),
  };
}
