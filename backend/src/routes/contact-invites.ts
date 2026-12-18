import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { isBlockedBetween } from "../blocks-store.js";
import { directKeyFor, publicUser } from "../util.js";
import {
  contactInviteLinks,
  generateContactInviteCode,
  parseContactInviteCode,
  type ContactInviteStore,
} from "../contact-invite.js";

const prismaStore: ContactInviteStore = {
  async getOrCreate(userId) {
    const existing = await prisma.user.findUnique({ where: { id: userId }, select: { contactInviteCode: true } });
    if (existing?.contactInviteCode) return existing.contactInviteCode;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = generateContactInviteCode();
      try {
        // Only fill an empty code, so two parallel first reads keep the same code.
        const updated = await prisma.user.updateMany({ where: { id: userId, contactInviteCode: null }, data: { contactInviteCode: code } });
        if (updated.count === 1) return code;
        const again = await prisma.user.findUnique({ where: { id: userId }, select: { contactInviteCode: true } });
        if (again?.contactInviteCode) return again.contactInviteCode;
      } catch (error) {
        if ((error as { code?: string }).code !== "P2002") throw error;
      }
    }
    throw new Error("Could not create a contact code");
  },
  async reset(userId) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = generateContactInviteCode();
      try {
        await prisma.user.update({ where: { id: userId }, data: { contactInviteCode: code } });
        return code;
      } catch (error) {
        if ((error as { code?: string }).code !== "P2002") throw error;
      }
    }
    throw new Error("Could not reset the contact code");
  },
  async findOwner(code) {
    return prisma.user.findUnique({
      where: { contactInviteCode: code },
      select: { id: true, username: true, displayName: true, avatarUrl: true, avatarConfig: true, greetingText: true, greetingAnimation: true },
    });
  },
  async findDirectConversationId(a, b) {
    const conversation = await prisma.conversation.findUnique({ where: { directKey: directKeyFor(a, b) }, select: { id: true } });
    return conversation?.id ?? null;
  },
};

function webOrigin() {
  return (process.env.APP_PUBLIC_URL || process.env.FRONTEND_ORIGIN || "").trim();
}

export type ContactInviteRouteOptions = {
  store?: ContactInviteStore;
  authenticate?: (request: FastifyRequest, reply: FastifyReply) => Promise<{ sub: string } | null>;
  webOrigin?: () => string;
  /** Opens or reuses the direct conversation, exactly like POST /conversations/direct. */
  openDirect?: (userId: string, peerId: string) => Promise<unknown>;
};

async function prismaOpenDirect(userId: string, peerId: string) {
  const key = directKeyFor(userId, peerId);
  const conversation = await prisma.conversation.upsert({
    where: { directKey: key },
    create: {
      type: "DIRECT",
      directKey: key,
      initiatedByUserId: userId,
      members: { create: [{ userId }, { userId: peerId }] },
    },
    update: {},
    include: { members: { include: { user: true } } },
  });
  if (!conversation.initiatedByUserId) {
    await prisma.conversation.updateMany({
      where: { id: conversation.id, initiatedByUserId: null, messages: { none: {} } },
      data: { initiatedByUserId: userId },
    });
  }
  // Imported lazily so loading these routes never opens Redis connections (serializeConversation lives in the conversations routes).
  const { serializeConversation } = await import("./conversations.js");
  return serializeConversation(conversation, userId);
}

export async function contactInviteRoutes(app: FastifyInstance, options: ContactInviteRouteOptions = {}) {
  const store = options.store ?? prismaStore;
  const authenticate = options.authenticate ?? requireUser;
  const origin = options.webOrigin ?? webOrigin;
  const openDirect = options.openDirect ?? prismaOpenDirect;

  const mine = (code: string) => ({ code, ...contactInviteLinks(code, origin()) });

  app.get("/me/contact-invite", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    return mine(await store.getOrCreate(session.sub));
  });

  app.post("/me/contact-invite/reset", { config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    return mine(await store.reset(session.sub));
  });

  async function resolve(request: FastifyRequest, reply: FastifyReply, userId: string) {
    const code = parseContactInviteCode((request.params as { code?: string }).code);
    if (!code) {
      reply.code(404).send({ error: "This QR code isn't valid.", reason: "invalid" });
      return null;
    }
    const owner = await store.findOwner(code);
    if (!owner) {
      reply.code(404).send({ error: "This QR code is no longer active. Ask them for their new code.", reason: "inactive" });
      return null;
    }
    return { code, owner, self: owner.id === userId };
  }

  app.get("/contact-invites/:code", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await resolve(request, reply, session.sub);
    if (!found) return;
    reply.header("Cache-Control", "no-store");
    const conversationId = found.self ? null : await store.findDirectConversationId(session.sub, found.owner.id);
    return { user: publicUser(found.owner), self: found.self, conversationId };
  });

  // "Add" = the same flow as picking the person in the new-chat search: open (or reuse) the
  // end-to-end encrypted direct conversation. The app has no separate contact-request step
  // and no blocking, so the rules are exactly those of POST /conversations/direct.
  app.post("/contact-invites/:code/add", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await resolve(request, reply, session.sub);
    if (!found) return;
    if (found.self) return reply.code(400).send({ error: "That's your own QR code.", reason: "self" });

    if (!options.store && await isBlockedBetween(session.sub, found.owner.id)) {
      return reply.code(403).send({ error: "You cannot add this person." });
    }
    const conversation = await openDirect(session.sub, found.owner.id);
    reply.header("Cache-Control", "no-store");
    return { conversation, user: publicUser(found.owner) };
  });
}
