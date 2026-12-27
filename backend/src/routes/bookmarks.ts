import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import {
  bookmarkBodySchema,
  bookmarkSyncSchema,
  listBookmarks,
  setBookmark,
  syncBookmarks,
  type BookmarkRecord,
  type BookmarkStore,
} from "../saved-bookmarks.js";

type Delegate = {
  findMany(args: { where: { userId: string } }): Promise<BookmarkRecord[]>;
  count(args: { where: { userId: string } }): Promise<number>;
  upsert(args: {
    where: { userId_conversationId_messageKey: { userId: string; conversationId: string; messageKey: string } };
    create: { userId: string; conversationId: string; messageKey: string };
    update: Record<string, never>;
  }): Promise<BookmarkRecord>;
  deleteMany(args: { where: { userId: string; conversationId: string; messageKey: string } }): Promise<{ count: number }>;
};

function table(): Delegate {
  return (prisma as unknown as { savedBookmark: Delegate }).savedBookmark;
}

export const prismaBookmarkStore: BookmarkStore = {
  async isMember(conversationId, userId) {
    const member = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
      select: { userId: true },
    });
    return Boolean(member);
  },
  list(userId) {
    return table().findMany({ where: { userId } });
  },
  count(userId) {
    return table().count({ where: { userId } });
  },
  upsert(input) {
    return table().upsert({
      where: { userId_conversationId_messageKey: input },
      create: input,
      update: {},
    });
  },
  async remove(userId, conversationId, messageKey) {
    return (await table().deleteMany({ where: { userId, conversationId, messageKey } })).count;
  },
};

export async function bookmarkRoutes(app: FastifyInstance, opts: { requireUser?: typeof requireUser; store?: BookmarkStore } = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const store = opts.store ?? prismaBookmarkStore;

  app.get("/bookmarks", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    return { bookmarks: await listBookmarks(store, session.sub) };
  });

  app.put("/bookmarks", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = bookmarkBodySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid request." });
    const result = await setBookmark(store, session.sub, parsed.data);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return { starred: result.starred };
  });

  app.post("/bookmarks/sync", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = bookmarkSyncSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid request." });
    return syncBookmarks(store, session.sub, parsed.data.items);
  });
}
