/**
 * Receipts for one-to-one chats.
 *
 *   GET  /conversations/:id/receipts      the other person's delivered/read cursors (read only if both share)
 *   POST /conversations/:id/direct-read   { through?: ISO time } marks messages up to then as read
 *   GET  /me/read-receipts                { enabled }
 *   PUT  /me/read-receipts                { enabled } turning it off stops sharing and seeing read status
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { laterOf, memberState, nextReadAt, receiptView } from "../direct-receipts.js";
import { publishReceipt } from "../direct-receipts-store.js";

const readBody = z.object({ through: z.string().datetime({ offset: true }).max(64).optional() }).strict();
const settingBody = z.object({ enabled: z.boolean() }).strict();

async function loadDirect(conversationId: string) {
  return prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { id: true, type: true, members: { include: { user: { select: { readReceipts: true } } } } },
  });
}

export async function directReceiptRoutes(app: FastifyInstance) {
  app.get("/conversations/:id/receipts", { config: { rateLimit: { max: 240, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const conversation = await loadDirect(id);
    const viewer = conversation?.members.find((member: { userId: string }) => member.userId === session.sub);
    if (!conversation || !viewer) return reply.code(404).send({ error: "Conversation not found" });
    if (conversation.type !== "DIRECT") return reply.code(409).send({ error: "Receipts are for one-to-one chats." });
    const peer = conversation.members.find((member: { userId: string }) => member.userId !== session.sub);
    return { receipts: receiptView(memberState(viewer), peer ? memberState(peer) : undefined) };
  });

  app.post("/conversations/:id/direct-read", { bodyLimit: 1024, config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const parsed = readBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid input" });
    const conversation = await loadDirect(id);
    const viewer = conversation?.members.find((member: { userId: string }) => member.userId === session.sub);
    if (!conversation || !viewer) return reply.code(404).send({ error: "Conversation not found" });
    if (conversation.type !== "DIRECT") return reply.code(409).send({ error: "Receipts are for one-to-one chats." });
    const now = new Date();
    const readAt = nextReadAt(viewer.directReadAt ?? null, parsed.data.through ? new Date(parsed.data.through) : undefined, now);
    const changed = readAt.getTime() !== viewer.directReadAt?.getTime();
    const deliveredAt = laterOf(viewer.directDeliveredAt, readAt)!;
    if (changed) {
      await prisma.conversationMember.update({
        where: { conversationId_userId: { conversationId: id, userId: session.sub } },
        data: { directReadAt: readAt, directDeliveredAt: deliveredAt },
      });
      const others = conversation.members.filter((member: { userId: string }) => member.userId !== session.sub).map((member: { userId: string }) => member.userId);
      await publishReceipt(id, others);
    }
    const peer = conversation.members.find((member: { userId: string }) => member.userId !== session.sub);
    const me = memberState({ ...viewer, directReadAt: readAt, directDeliveredAt: deliveredAt });
    return { ok: true, receipts: receiptView(me, peer ? memberState(peer) : undefined) };
  });

  app.get("/me/read-receipts", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const user = await prisma.user.findUnique({ where: { id: session.sub }, select: { readReceipts: true } });
    return { enabled: user?.readReceipts !== false };
  });

  app.put("/me/read-receipts", { bodyLimit: 512, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const parsed = settingBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid input" });
    await prisma.user.update({ where: { id: session.sub }, data: { readReceipts: parsed.data.enabled } });
    return { enabled: parsed.data.enabled };
  });
}
