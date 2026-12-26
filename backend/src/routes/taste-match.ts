import type { FastifyInstance } from "fastify";
import { Prisma } from "@prisma/client";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { hasBlocked } from "../blocks-store.js";
import { areContacts } from "./profile.js";
import {
  isoWeekKey,
  normalizeVisibility,
  startOfIsoWeekUtc,
  type PlayRecord,
} from "../music-profile.js";
import {
  blendIsStale,
  buildGroupBlend,
  buildPairBlend,
  canMatchMusicProfile,
  computeGroupMatch,
  computeTasteMatch,
  type BlendEntry,
} from "../taste-match.js";

const LOOKBACK_MS = 180 * 86_400_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type TasteMatchRouteOptions = { now?: () => Date };

type PersonCard = { userId: string; username: string; displayName: string | null; avatarUrl: string | null };

async function loadPlays(userIds: string[], now: Date): Promise<Map<string, PlayRecord[]>> {
  const map = new Map<string, PlayRecord[]>();
  for (const id of userIds) map.set(id, []);
  if (userIds.length === 0) return map;
  const rows = await prisma.musicPlayEvent.findMany({
    where: { userId: { in: userIds }, playedAt: { gte: new Date(now.getTime() - LOOKBACK_MS) } },
    orderBy: { playedAt: "desc" },
    take: 4000 * Math.min(userIds.length, 12),
    select: {
      userId: true,
      trackKey: true,
      source: true,
      surface: true,
      videoId: true,
      sharedTrackId: true,
      title: true,
      artist: true,
      artworkUrl: true,
      genre: true,
      mood: true,
      durationMs: true,
      playedMs: true,
      playedAt: true,
    },
  });
  for (const r of rows) {
    const { userId, ...rest } = r;
    map.get(userId)?.push(rest);
  }
  return map;
}

async function blockedEitherWay(a: string, b: string): Promise<boolean> {
  if (a === b) return false;
  const [x, y] = await Promise.all([hasBlocked(a, b), hasBlocked(b, a)]);
  return x || y;
}

async function peopleCards(ids: string[]): Promise<Map<string, PersonCard>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, username: true, displayName: true, avatarUrl: true },
  });
  return new Map(rows.map((u) => [u.id, { userId: u.id, username: u.username, displayName: u.displayName, avatarUrl: u.avatarUrl }]));
}

type PairAccess =
  | { ok: true }
  | { ok: false; status: 404; error: string }
  | { ok: false; status: 200; reason: "private" | "contacts_only" };

async function checkPairAccess(viewerId: string, targetId: string): Promise<PairAccess> {
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
  if (!target) return { ok: false, status: 404, error: "User not found" };
  const [blocked, contact, profile] = await Promise.all([
    blockedEitherWay(viewerId, targetId),
    areContacts(viewerId, targetId),
    prisma.userMusicProfile.findUnique({
      where: { userId: targetId },
      select: { profileVisibility: true, historyPaused: true },
    }),
  ]);
  if (blocked) return { ok: false, status: 404, error: "User not found" };
  const visibility = normalizeVisibility(profile?.profileVisibility);
  const allowed = canMatchMusicProfile({
    visibility,
    relation: contact ? "contact" : "stranger",
    blockedEitherWay: blocked,
    historyPaused: Boolean(profile?.historyPaused),
  });
  if (!allowed) {
    if (profile?.historyPaused && visibility !== "only_me" && (visibility === "everyone" || contact)) {
      return { ok: false, status: 200, reason: "private" };
    }
    return { ok: false, status: 200, reason: visibility === "contacts" && !contact ? "contacts_only" : "private" };
  }
  return { ok: true };
}

/** Marks generated tracks the viewer cannot stream (not owner and never shared into a chat they're in). */
async function annotatePlayable(entries: BlendEntry[], viewerId: string) {
  const generatedIds = [...new Set(entries.filter((e) => e.source === "sophia" && e.sharedTrackId).map((e) => e.sharedTrackId!))];
  const playable = new Set<string>();
  if (generatedIds.length > 0) {
    const tracks = await prisma.sharedMusicTrack.findMany({
      where: { id: { in: generatedIds } },
      select: {
        id: true,
        ownerUserId: true,
        shares: { where: { conversation: { members: { some: { userId: viewerId } } } }, select: { trackId: true }, take: 1 },
      },
    });
    for (const t of tracks) if (t.ownerUserId === viewerId || t.shares.length > 0) playable.add(t.id);
  }
  return entries.map((e) => ({
    ...e,
    playable: e.source === "youtube" ? Boolean(e.videoId) : e.source === "sophia" ? Boolean(e.sharedTrackId && playable.has(e.sharedTrackId)) : false,
  }));
}

type StoredBlend = { entries: BlendEntry[]; contributors: string[] };

async function getOrRefreshBlend(
  kind: "pair" | "group",
  scopeKey: string,
  stamp: string,
  now: Date,
  build: () => StoredBlend,
): Promise<{ blend: StoredBlend; weekKey: string; generatedAt: Date; refreshed: boolean }> {
  const existing = await prisma.tasteBlend.findUnique({ where: { kind_scopeKey: { kind, scopeKey } } });
  if (
    existing &&
    !blendIsStale({ weekKey: existing.weekKey, generatedAt: existing.generatedAt, stamp: existing.stamp }, now, stamp)
  ) {
    return {
      blend: existing.payload as unknown as StoredBlend,
      weekKey: existing.weekKey,
      generatedAt: existing.generatedAt,
      refreshed: false,
    };
  }
  const blend = build();
  const weekKey = isoWeekKey(now);
  await prisma.tasteBlend.upsert({
    where: { kind_scopeKey: { kind, scopeKey } },
    create: { kind, scopeKey, weekKey, stamp, payload: blend as unknown as Prisma.InputJsonValue, generatedAt: now },
    update: { weekKey, stamp, payload: blend as unknown as Prisma.InputJsonValue, generatedAt: now },
  });
  return { blend, weekKey, generatedAt: now, refreshed: true };
}

function nextRefreshIso(now: Date): string {
  return new Date(startOfIsoWeekUtc(now).getTime() + 7 * 86_400_000).toISOString();
}

function stampFor(ids: string[], plays: Map<string, PlayRecord[]>): string {
  return [...ids].sort().map((id) => `${id}:${plays.get(id)?.length ?? 0}`).join("|").slice(0, 512);
}

export async function tasteMatchRoutes(app: FastifyInstance, options: TasteMatchRouteOptions = {}) {
  const getNow = options.now ?? (() => new Date());

  // Taste Match between the viewer and another user.
  app.get("/users/:userId/taste-match", async (request, reply) => {
    const viewer = await requireUser(request, reply);
    if (!viewer) return;
    const { userId } = request.params as { userId: string };
    if (!UUID_RE.test(userId)) return reply.code(400).send({ error: "Invalid user id" });
    if (userId === viewer.sub) return reply.code(400).send({ error: "Pick another person to match with." });

    const access = await checkPairAccess(viewer.sub, userId);
    if (!access.ok) {
      if (access.status === 404) return reply.code(404).send({ error: access.error });
      return reply.send({ available: false, reason: access.reason });
    }
    const now = getNow();
    const plays = await loadPlays([viewer.sub, userId], now);
    const match = computeTasteMatch(plays.get(viewer.sub) ?? [], plays.get(userId) ?? [], now);
    const people = await peopleCards([viewer.sub, userId]);
    return reply.send({
      available: true,
      match,
      you: people.get(viewer.sub) ?? null,
      them: people.get(userId) ?? null,
    });
  });

  // Weekly Blend for the viewer and another user.
  app.get("/users/:userId/taste-blend", async (request, reply) => {
    const viewer = await requireUser(request, reply);
    if (!viewer) return;
    const { userId } = request.params as { userId: string };
    if (!UUID_RE.test(userId)) return reply.code(400).send({ error: "Invalid user id" });
    if (userId === viewer.sub) return reply.code(400).send({ error: "Pick another person to blend with." });

    const access = await checkPairAccess(viewer.sub, userId);
    if (!access.ok) {
      if (access.status === 404) return reply.code(404).send({ error: access.error });
      return reply.send({ available: false, reason: access.reason });
    }
    const now = getNow();
    const plays = await loadPlays([viewer.sub, userId], now);
    const mine = plays.get(viewer.sub) ?? [];
    const theirs = plays.get(userId) ?? [];
    if (mine.length === 0 || theirs.length === 0) {
      return reply.send({ available: true, blend: null, reason: "insufficient", weekKey: isoWeekKey(now) });
    }
    const [lo, hi] = [viewer.sub, userId].sort();
    const scopeKey = `pair:${lo}:${hi}`;
    const stamp = stampFor([viewer.sub, userId], plays);
    const result = await getOrRefreshBlend("pair", scopeKey, stamp, now, () => ({
      entries: buildPairBlend({ id: lo!, plays: plays.get(lo!) ?? [] }, { id: hi!, plays: plays.get(hi!) ?? [] }, now),
      contributors: [lo!, hi!],
    }));
    const entries = await annotatePlayable(result.blend.entries, viewer.sub);
    // Translate stored sides (lo/hi ids) into "you"/"them" for the viewer.
    const sideOf = (e: BlendEntry) =>
      e.bucket === "shared" ? "shared" : e.lovedBy[0] === viewer.sub ? "you" : "them";
    return reply.send({
      available: true,
      weekKey: result.weekKey,
      generatedAt: result.generatedAt.toISOString(),
      refreshesAt: nextRefreshIso(now),
      blend: {
        tracks: entries.map((e) => ({ ...e, side: sideOf(e) })),
      },
    });
  });

  // Group Blend + group match summary.
  app.get("/conversations/:id/taste-blend", async (request, reply) => {
    const viewer = await requireUser(request, reply);
    if (!viewer) return;
    const { id } = request.params as { id: string };
    if (!UUID_RE.test(id)) return reply.code(400).send({ error: "Invalid conversation id" });

    const conversation = await prisma.conversation.findUnique({
      where: { id },
      select: { id: true, type: true, members: { select: { userId: true } } },
    });
    if (!conversation) return reply.code(404).send({ error: "Conversation not found" });
    const memberIds = conversation.members.map((m) => m.userId);
    if (!memberIds.includes(viewer.sub)) return reply.code(404).send({ error: "Conversation not found" });

    const now = getNow();
    const others = memberIds.filter((m) => m !== viewer.sub);
    const [profiles, blocksOut, blocksIn, contacts] = await Promise.all([
      prisma.userMusicProfile.findMany({
        where: { userId: { in: memberIds } },
        select: { userId: true, profileVisibility: true, historyPaused: true },
      }),
      prisma.userBlock.findMany({ where: { blockerUserId: viewer.sub, blockedUserId: { in: others } }, select: { blockedUserId: true } }),
      prisma.userBlock.findMany({ where: { blockedUserId: viewer.sub, blockerUserId: { in: others } }, select: { blockerUserId: true } }),
      prisma.conversationMember.findMany({
        where: { userId: { in: others }, conversation: { members: { some: { userId: viewer.sub } } } },
        select: { userId: true },
      }),
    ]);
    const profileBy = new Map(profiles.map((p) => [p.userId, p]));
    const blockedSet = new Set([...blocksOut.map((b) => b.blockedUserId), ...blocksIn.map((b) => b.blockerUserId)]);
    const contactSet = new Set(contacts.map((c) => c.userId));

    const included: string[] = [];
    for (const m of memberIds) {
      if (m === viewer.sub) {
        // The viewer always sees their own taste, even if paused.
        included.push(m);
        continue;
      }
      const p = profileBy.get(m);
      const ok = canMatchMusicProfile({
        visibility: normalizeVisibility(p?.profileVisibility),
        relation: contactSet.has(m) ? "contact" : "stranger",
        blockedEitherWay: blockedSet.has(m),
        historyPaused: Boolean(p?.historyPaused),
      });
      if (ok) included.push(m);
    }

    const plays = await loadPlays(included, now);
    const libraries = included
      .map((mid) => ({ id: mid, plays: plays.get(mid) ?? [] }))
      .filter((lib) => lib.plays.length > 0);
    const match = computeGroupMatch(libraries, now);
    const people = await peopleCards(included);

    const base = {
      conversationId: id,
      conversationType: conversation.type,
      memberCount: memberIds.length,
      includedCount: included.length,
      includedWithHistory: libraries.length,
      included: included.map((mid) => people.get(mid)).filter(Boolean),
      match:
        match.status === "ready"
          ? {
              ...match,
              closestPair: match.closestPair
                ? { a: people.get(match.closestPair.a) ?? null, b: people.get(match.closestPair.b) ?? null, score: match.closestPair.score }
                : null,
            }
          : match,
      weekKey: isoWeekKey(now),
    };

    if (libraries.length < 2) {
      return reply.send({ ...base, blend: null, reason: "insufficient" });
    }

    const scopeKey = `group:${id}`;
    // Stamp includes the included set, so a privacy change or membership change refreshes the blend.
    const stamp = stampFor(libraries.map((l) => l.id), plays);
    const result = await getOrRefreshBlend("group", scopeKey, stamp, now, () => {
      const built = buildGroupBlend(libraries, now);
      return { entries: built.entries, contributors: libraries.map((l) => l.id) };
    });
    // Safety net: never serve tracks contributed by someone no longer included/visible.
    const includedSet = new Set(included);
    const safeEntries = result.blend.entries.filter((e) => e.lovedBy.every((uid) => includedSet.has(uid)) || includedSet.has(e.from));
    const entries = await annotatePlayable(
      safeEntries.filter((e) => includedSet.has(e.from) || e.lovedBy.some((u) => includedSet.has(u))),
      viewer.sub,
    );
    return reply.send({
      ...base,
      generatedAt: result.generatedAt.toISOString(),
      refreshesAt: nextRefreshIso(now),
      blend: {
        tracks: entries.map((e) => ({
          ...e,
          contributor: people.get(e.from) ?? null,
        })),
      },
    });
  });
}
