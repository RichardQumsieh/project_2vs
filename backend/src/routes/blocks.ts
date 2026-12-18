import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth.js";
import { blockUser, hasBlocked, listMyBlockedUsers, unblockUser } from "../blocks-store.js";
import { prisma } from "../db.js";
import { publicUser } from "../util.js";

export type BlockStore = {
  userExists(userId: string): Promise<boolean>;
  block(blockerUserId: string, blockedUserId: string): Promise<void>;
  unblock(blockerUserId: string, blockedUserId: string): Promise<void>;
  hasBlocked(blockerUserId: string, blockedUserId: string): Promise<boolean>;
  listMine(blockerUserId: string): Promise<Array<{ user: { id: string; username: string; displayName: string | null; avatarUrl: string | null; avatarConfig?: unknown; greetingText?: string | null; greetingAnimation?: string | null }; blockedAt: string }>>;
};

export type BlockRouteOptions = {
  requireUser?: typeof requireUser;
  store?: BlockStore;
};

const prismaBlockStore: BlockStore = {
  async userExists(userId) {
    const row = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    return Boolean(row);
  },
  block: blockUser,
  unblock: unblockUser,
  hasBlocked,
  listMine: listMyBlockedUsers,
};

export async function blockRoutes(app: FastifyInstance, opts: BlockRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const store = opts.store ?? prismaBlockStore;

  app.get(
    "/blocks",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      const rows = await store.listMine(session.sub);
      reply.header("Cache-Control", "no-store");
      return {
        blocks: rows.map((row) => ({
          user: publicUser(row.user, { relation: "stranger" }),
          blockedAt: row.blockedAt,
        })),
      };
    },
  );

  app.get(
    "/blocks/:userId/status",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      const { userId } = request.params as { userId: string };
      if (!userId || userId === session.sub) return { blockedByMe: false };
      const blockedByMe = await store.hasBlocked(session.sub, userId);
      reply.header("Cache-Control", "no-store");
      return { blockedByMe };
    },
  );

  app.post(
    "/blocks/:userId",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      const { userId } = request.params as { userId: string };
      if (!userId || userId === session.sub) {
        return reply.code(400).send({ error: "You cannot block yourself." });
      }
      if (!(await store.userExists(userId))) {
        return reply.code(404).send({ error: "User not found." });
      }
      await store.block(session.sub, userId);
      reply.header("Cache-Control", "no-store");
      return { blocked: true, userId };
    },
  );

  app.delete(
    "/blocks/:userId",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      const { userId } = request.params as { userId: string };
      if (!userId || userId === session.sub) {
        return reply.code(400).send({ error: "Invalid user." });
      }
      await store.unblock(session.sub, userId);
      reply.header("Cache-Control", "no-store");
      return { blocked: false, userId };
    },
  );
}
