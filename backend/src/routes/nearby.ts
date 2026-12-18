import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { getBlockedUserIds } from "../blocks-store.js";
import { prisma } from "../db.js";
import {
  encodeGeohash,
  geohashNeighbors,
  isNearbyActive,
  nearbyExpiryDate,
  normalizeCell,
  normalizeRoomCode,
} from "../nearby.js";
import { directKeyFor, publicUser } from "../util.js";

export type NearbySessionRecord = {
  userId: string;
  cell: string | null;
  roomCode: string | null;
  expiresAt: Date;
};

export type NearbyPerson = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  avatarConfig?: unknown;
  greetingText?: string | null;
  greetingAnimation?: string | null;
  bio?: string | null;
  matchKind: "room" | "area";
  conversationId: string | null;
};

export type NearbyStore = {
  purgeExpired(now: Date): Promise<number>;
  upsert(userId: string, input: { cell: string | null; roomCode: string | null; expiresAt: Date }): Promise<NearbySessionRecord>;
  remove(userId: string): Promise<void>;
  get(userId: string): Promise<NearbySessionRecord | null>;
  findMatches(userId: string, session: NearbySessionRecord, blockedIds: Set<string>, now: Date): Promise<NearbyPerson[]>;
  blockedIds(userId: string): Promise<Set<string>>;
};

export type NearbyRouteOptions = {
  requireUser?: typeof requireUser;
  store?: NearbyStore;
  now?: () => Date;
};

const startSchema = z.object({
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  cell: z.string().max(12).optional(),
  roomCode: z.string().max(8).optional(),
}).strict();

const prismaNearbyStore: NearbyStore = {
  async purgeExpired(now) {
    const result = await prisma.nearbyPresence.deleteMany({
      where: { expiresAt: { lte: now } },
    });
    return result.count;
  },
  async upsert(userId, input) {
    return prisma.nearbyPresence.upsert({
      where: { userId },
      create: { userId, cell: input.cell, roomCode: input.roomCode, expiresAt: input.expiresAt },
      update: { cell: input.cell, roomCode: input.roomCode, expiresAt: input.expiresAt },
    });
  },
  async remove(userId) {
    await prisma.nearbyPresence.deleteMany({ where: { userId } });
  },
  async get(userId) {
    return prisma.nearbyPresence.findUnique({ where: { userId } });
  },
  async blockedIds(userId) {
    return getBlockedUserIds(userId);
  },
  async findMatches(userId, session, blockedIds, now) {
    const orClauses: Array<{ roomCode?: string; cell?: { in: string[] } }> = [];
    if (session.roomCode) orClauses.push({ roomCode: session.roomCode });
    if (session.cell) orClauses.push({ cell: { in: geohashNeighbors(session.cell) } });
    if (!orClauses.length) return [];

    const rows = await prisma.nearbyPresence.findMany({
      where: {
        userId: { not: userId },
        expiresAt: { gt: now },
        OR: orClauses,
      },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
            avatarConfig: true,
            greetingText: true,
            greetingAnimation: true,
            bio: true,
          },
        },
      },
      take: 40,
      orderBy: { createdAt: "desc" },
    });

    const filtered = rows.filter((row) => !blockedIds.has(row.userId));
    if (!filtered.length) return [];

    const directKeys = filtered.map((row) => directKeyFor(userId, row.userId));
    const existing = await prisma.conversation.findMany({
      where: { directKey: { in: directKeys } },
      select: { id: true, directKey: true },
    });
    const convoByKey = new Map(existing.map((row) => [row.directKey, row.id]));

    return filtered.map((row) => ({
      ...row.user,
      matchKind: session.roomCode && row.roomCode === session.roomCode ? "room" : "area",
      conversationId: convoByKey.get(directKeyFor(userId, row.userId)) ?? null,
    }));
  },
};

export async function nearbyRoutes(app: FastifyInstance, opts: NearbyRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const store = opts.store ?? prismaNearbyStore;
  const now = opts.now ?? (() => new Date());

  app.post(
    "/nearby/start",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;

      const parsed = startSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Provide an area or a 4-digit room code." });
      }

      const { lat, lng, cell: rawCell, roomCode: rawRoom } = parsed.data;
      let cell: string | null = null;
      if (lat !== undefined || lng !== undefined) {
        if (lat === undefined || lng === undefined) {
          return reply.code(400).send({ error: "Both latitude and longitude are needed to compute an area cell." });
        }
        // Immediately convert to a coarse ~1 km geohash cell; exact coordinates are never stored.
        cell = encodeGeohash(lat, lng);
      } else if (rawCell !== undefined) {
        cell = normalizeCell(rawCell);
        if (!cell) return reply.code(400).send({ error: "Invalid area cell." });
      }

      let roomCode: string | null = null;
      if (rawRoom !== undefined && rawRoom.trim() !== "") {
        roomCode = normalizeRoomCode(rawRoom);
        if (!roomCode) return reply.code(400).send({ error: "Room code must be 4 digits." });
      }

      if (!cell && !roomCode) {
        return reply.code(400).send({ error: "Turn on area matching or enter a 4-digit room code." });
      }

      const at = now();
      await store.purgeExpired(at).catch(() => 0);
      const saved = await store.upsert(session.sub, {
        cell,
        roomCode,
        expiresAt: nearbyExpiryDate(at),
      });

      reply.header("Cache-Control", "no-store");
      return {
        active: true,
        expiresAt: saved.expiresAt.toISOString(),
        hasArea: Boolean(saved.cell),
        roomCode: saved.roomCode,
      };
    },
  );

  app.post(
    "/nearby/stop",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      await store.remove(session.sub);
      reply.header("Cache-Control", "no-store");
      return { active: false };
    },
  );

  app.get(
    "/nearby",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      const at = now();
      await store.purgeExpired(at).catch(() => 0);
      const current = await store.get(session.sub);
      if (!current || !isNearbyActive(current.expiresAt, at)) {
        if (current) await store.remove(session.sub).catch(() => undefined);
        reply.header("Cache-Control", "no-store");
        return { active: false, expiresAt: null, hasArea: false, roomCode: null, people: [] };
      }

      const blocked = await store.blockedIds(session.sub);
      const matches = await store.findMatches(session.sub, current, blocked, at);
      reply.header("Cache-Control", "no-store");
      return {
        active: true,
        expiresAt: current.expiresAt.toISOString(),
        hasArea: Boolean(current.cell),
        roomCode: current.roomCode,
        people: matches.map((person) => ({
          ...publicUser(person, { relation: person.conversationId ? "contact" : "stranger" }),
          matchKind: person.matchKind,
          conversationId: person.conversationId,
        })),
      };
    },
  );
}

/** Periodically purges expired nearby sessions so no stale area cells remain in Postgres. */
export function startNearbyCleanup(log?: (fields: { purged: number }) => void): () => void {
  const timer = setInterval(() => {
    void prismaNearbyStore.purgeExpired(new Date()).then((purged) => {
      if (purged > 0) log?.({ purged });
    }).catch(() => undefined);
  }, 5 * 60 * 1000);
  timer.unref?.();
  return () => clearInterval(timer);
}
