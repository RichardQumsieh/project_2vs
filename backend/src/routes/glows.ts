import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { requireUser } from "../auth.js";
import { stripImageMetadata } from "../exif-strip.js";
import { getBlockedUserIds } from "../blocks-store.js";
import { prisma } from "../db.js";
import { env } from "../env.js";
import { bucketGlowStorage, type GlowStorage } from "../glow-storage.js";
import { b2Configured } from "../env.js";
import { getMediaObject } from "../media-storage.js";
import {
  GLOW_LIFETIME_MS,
  GLOW_PART_BYTES,
  GLOW_UPLOAD_GRACE_MS,
  MAX_GLOW_INLINE_BYTES,
  MAX_LIVE_GLOWS_PER_USER,
  canViewGlow,
  createGlowSchema,
  glowCloseFriendsSchema,
  glowCompleteSchema,
  glowIdParamSchema,
  glowInlineSchema,
  glowMediaUrlSeconds,
  glowPartCount,
  glowPartsSchema,
  glowReactionSchema,
  glowStreamPath,
  glowUploadSizeOk,
  signGlowMusic,
  verifyGlowMusic,
  isGlowExpired,
  parseByteRange,
  verifyGlowStream,
  type GlowKind,
} from "../glows.js";

export type GlowRecord = {
  id: string;
  authorUserId: string;
  kind: string;
  audience: string;
  design: unknown;
  status: string;
  mediaMime: string | null;
  mediaBytes: number | null;
  mediaDurationSec: number | null;
  mediaWidth: number | null;
  mediaHeight: number | null;
  objectKey: string | null;
  uploadId: string | null;
  createdAt: Date;
  expiresAt: Date;
};

export type GlowPerson = { id: string; username: string; displayName: string | null; avatarUrl: string | null };
export type GlowViewRow = { viewerUserId: string; viewedAt: Date; reaction: string | null };

export type GlowStore = {
  contactIds(userId: string): Promise<string[]>;
  people(ids: string[]): Promise<GlowPerson[]>;
  closeFriendIds(ownerId: string): Promise<string[]>;
  setCloseFriends(ownerId: string, ids: string[]): Promise<void>;
  /** Authors (of the given ids) who list the viewer as a close friend. */
  closeFriendOf(viewerId: string, authorIds: string[]): Promise<Set<string>>;
  countLive(authorId: string, now: Date): Promise<number>;
  create(data: Omit<GlowRecord, "createdAt">, customUserIds: string[]): Promise<GlowRecord>;
  find(id: string): Promise<GlowRecord | null>;
  update(id: string, patch: Partial<Pick<GlowRecord, "status" | "uploadId" | "expiresAt" | "mediaBytes">>): Promise<void>;
  setInline(id: string, bytes: Uint8Array): Promise<void>;
  getInline(id: string): Promise<Uint8Array | null>;
  remove(id: string): Promise<void>;
  live(authorIds: string[], now: Date): Promise<GlowRecord[]>;
  /** Glow ids (of the given ids) the viewer was picked for. */
  customPicksFor(viewerId: string, glowIds: string[]): Promise<Set<string>>;
  recordView(glowId: string, viewerId: string, now: Date): Promise<void>;
  react(glowId: string, viewerId: string, emoji: string | null, now: Date): Promise<void>;
  viewsOf(glowId: string): Promise<GlowViewRow[]>;
  viewsBy(viewerId: string, glowIds: string[]): Promise<Map<string, GlowViewRow>>;
  viewCounts(glowIds: string[]): Promise<Map<string, number>>;
  expired(now: Date, limit: number): Promise<GlowRecord[]>;
};

function toRecord(row: {
  id: string; authorUserId: string; kind: string; audience: string; design: unknown; status: string;
  mediaMime: string | null; mediaBytes: number | null; mediaDurationSec: number | null; mediaWidth: number | null; mediaHeight: number | null;
  objectKey: string | null; uploadId: string | null; createdAt: Date; expiresAt: Date;
}): GlowRecord {
  return { ...row };
}

const glowSelect = {
  id: true, authorUserId: true, kind: true, audience: true, design: true, status: true, mediaMime: true, mediaBytes: true,
  mediaDurationSec: true, mediaWidth: true, mediaHeight: true, objectKey: true, uploadId: true, createdAt: true, expiresAt: true,
} as const;

export const prismaGlowStore: GlowStore = {
  async contactIds(userId) {
    const [rows, blocked] = await Promise.all([
      prisma.conversationMember.findMany({
        where: { userId: { not: userId }, conversation: { type: "DIRECT", requestStatus: "accepted", members: { some: { userId } } } },
        select: { userId: true },
      }),
      getBlockedUserIds(userId),
    ]);
    return [...new Set(rows.map((row) => row.userId))].filter((id) => !blocked.has(id));
  },
  async people(ids) {
    if (!ids.length) return [];
    return prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, displayName: true, avatarUrl: true } });
  },
  async closeFriendIds(ownerId) {
    const rows = await prisma.glowCloseFriend.findMany({ where: { ownerUserId: ownerId }, select: { friendUserId: true } });
    return rows.map((row) => row.friendUserId);
  },
  async setCloseFriends(ownerId, ids) {
    await prisma.$transaction([
      prisma.glowCloseFriend.deleteMany({ where: { ownerUserId: ownerId } }),
      prisma.glowCloseFriend.createMany({ data: ids.map((friendUserId) => ({ ownerUserId: ownerId, friendUserId })), skipDuplicates: true }),
    ]);
  },
  async closeFriendOf(viewerId, authorIds) {
    if (!authorIds.length) return new Set();
    const rows = await prisma.glowCloseFriend.findMany({ where: { friendUserId: viewerId, ownerUserId: { in: authorIds } }, select: { ownerUserId: true } });
    return new Set(rows.map((row) => row.ownerUserId));
  },
  async countLive(authorId, now) {
    return prisma.glow.count({ where: { authorUserId: authorId, expiresAt: { gt: now } } });
  },
  async create(data, customUserIds) {
    const row = await prisma.glow.create({
      data: {
        ...data,
        design: data.design as object,
        audienceMembers: customUserIds.length ? { create: customUserIds.map((userId) => ({ userId })) } : undefined,
      },
      select: glowSelect,
    });
    return toRecord(row);
  },
  async find(id) {
    const row = await prisma.glow.findUnique({ where: { id }, select: glowSelect });
    return row ? toRecord(row) : null;
  },
  async update(id, patch) {
    await prisma.glow.update({ where: { id }, data: patch });
  },
  async setInline(id, bytes) {
    await prisma.glow.update({ where: { id }, data: { inlineBytes: Buffer.from(bytes) } });
  },
  async getInline(id) {
    const row = await prisma.glow.findUnique({ where: { id }, select: { inlineBytes: true } });
    return row?.inlineBytes ? new Uint8Array(row.inlineBytes) : null;
  },
  async remove(id) {
    await prisma.glow.deleteMany({ where: { id } });
  },
  async live(authorIds, now) {
    if (!authorIds.length) return [];
    const rows = await prisma.glow.findMany({
      where: { authorUserId: { in: authorIds }, status: "live", expiresAt: { gt: now } },
      orderBy: { createdAt: "asc" },
      select: glowSelect,
      take: 2000,
    });
    return rows.map(toRecord);
  },
  async customPicksFor(viewerId, glowIds) {
    if (!glowIds.length) return new Set();
    const rows = await prisma.glowAudienceMember.findMany({ where: { userId: viewerId, glowId: { in: glowIds } }, select: { glowId: true } });
    return new Set(rows.map((row) => row.glowId));
  },
  async recordView(glowId, viewerId, now) {
    await prisma.glowView.upsert({
      where: { glowId_viewerUserId: { glowId, viewerUserId: viewerId } },
      create: { glowId, viewerUserId: viewerId, viewedAt: now },
      update: {},
    });
  },
  async react(glowId, viewerId, emoji, now) {
    await prisma.glowView.upsert({
      where: { glowId_viewerUserId: { glowId, viewerUserId: viewerId } },
      create: { glowId, viewerUserId: viewerId, viewedAt: now, reaction: emoji, reactedAt: emoji ? now : null },
      update: { reaction: emoji, reactedAt: emoji ? now : null },
    });
  },
  async viewsOf(glowId) {
    return prisma.glowView.findMany({ where: { glowId }, orderBy: { viewedAt: "desc" }, select: { viewerUserId: true, viewedAt: true, reaction: true }, take: 1000 });
  },
  async viewsBy(viewerId, glowIds) {
    if (!glowIds.length) return new Map();
    const rows = await prisma.glowView.findMany({ where: { viewerUserId: viewerId, glowId: { in: glowIds } }, select: { glowId: true, viewerUserId: true, viewedAt: true, reaction: true } });
    return new Map(rows.map((row) => [row.glowId, row]));
  },
  async viewCounts(glowIds) {
    if (!glowIds.length) return new Map();
    const rows = await prisma.glowView.groupBy({ by: ["glowId"], where: { glowId: { in: glowIds } }, _count: { _all: true } });
    return new Map(rows.map((row) => [row.glowId, row._count._all]));
  },
  async expired(now, limit) {
    const rows = await prisma.glow.findMany({ where: { expiresAt: { lte: now } }, select: glowSelect, take: limit });
    return rows.map(toRecord);
  },
};

export type GlowRouteOptions = {
  store?: GlowStore;
  storage?: GlowStorage;
  authenticate?: (request: FastifyRequest, reply: FastifyReply) => Promise<{ sub: string } | null>;
  now?: () => Date;
  /** HMAC secret for signed video stream links (defaults to JWT_SECRET). */
  streamSecret?: string;
  /** Music Glows: may this user use this generated track (owner or shared with them)? */
  musicTrackAccess?: (trackId: string, userId: string) => Promise<boolean>;
  /** Music Glows: the generated track's audio bytes. */
  musicTrackAudio?: (trackId: string) => Promise<{ bytes: Uint8Array; mimeType: string } | null>;
};

/** The current profile photo, as a URL the app can load directly. */
export function glowAvatarUrl(value: string | null | undefined, origin: string, canonicalOrigin?: string): string | null {
  const url = typeof value === "string" ? value.trim() : "";
  if (!url) return null;
  if (url.startsWith("/") && !url.startsWith("//")) return origin.replace(/\/$/, "") + url;
  if (canonicalOrigin) {
    try {
      const parsed = new URL(url);
      // Uploaded photos keep the origin they were uploaded through; use the current public one.
      if (/^\/profile-images\/[0-9a-f-]{36}\/?$/i.test(parsed.pathname) && !parsed.username && !parsed.password) {
        return canonicalOrigin.replace(/\/$/, "") + "/profile-images/" + parsed.pathname.split("/")[2];
      }
    } catch {
      // Leave other values to the client, which only loads safe image URLs.
    }
  }
  return url;
}

/** Glow photos are shown only to the person themself and their current, unblocked contacts. */
function glowPeople(people: GlowPerson[], viewerId: string, contacts: Iterable<string>, request: FastifyRequest): GlowPerson[] {
  const allowed = new Set(contacts);
  allowed.add(viewerId);
  const origin = env.API_PUBLIC_ORIGIN || (request.protocol + "://" + request.host);
  return people.map((person) => ({
    id: person.id,
    username: person.username,
    displayName: person.displayName,
    avatarUrl: allowed.has(person.id) ? glowAvatarUrl(person.avatarUrl, origin, env.API_PUBLIC_ORIGIN) : null,
  }));
}

function mediaSummary(glow: GlowRecord) {
  if (!glow.mediaMime) return null;
  return { mime: glow.mediaMime, durationSec: glow.mediaDurationSec, width: glow.mediaWidth, height: glow.mediaHeight, bytes: glow.mediaBytes };
}

function glowDto(glow: GlowRecord) {
  return {
    id: glow.id,
    authorUserId: glow.authorUserId,
    kind: glow.kind,
    audience: glow.audience,
    design: glow.design,
    status: glow.status,
    media: mediaSummary(glow),
    createdAt: glow.createdAt.toISOString(),
    expiresAt: glow.expiresAt.toISOString(),
  };
}

/** Deletes expired Glows and their media, and aborts uploads that were never finished. */
export async function runGlowCleanup(deps: { store: GlowStore; storage: GlowStorage; now?: Date; limit?: number }) {
  const now = deps.now ?? new Date();
  const due = await deps.store.expired(now, deps.limit ?? 200);
  let removed = 0;
  let mediaDeleted = 0;
  let failed = 0;
  for (const glow of due) {
    try {
      if (glow.objectKey && deps.storage.configured()) {
        if (glow.status === "uploading" && glow.uploadId) await deps.storage.abort(glow.objectKey, glow.uploadId).catch(() => undefined);
        await deps.storage.remove(glow.objectKey);
        mediaDeleted += 1;
      }
      await deps.store.remove(glow.id);
      removed += 1;
    } catch {
      failed += 1;
    }
  }
  return { removed, mediaDeleted, failed };
}

let cleanupStarted = false;
export function startGlowCleanup(log: (fields: object) => void, everyMs = 10 * 60 * 1000) {
  if (cleanupStarted) return;
  cleanupStarted = true;
  const tick = () => {
    void runGlowCleanup({ store: prismaGlowStore, storage: bucketGlowStorage }).then(
      (counts) => { if (counts.removed || counts.failed) log({ glowCleanup: true, ...counts }); },
      () => log({ glowCleanup: true, outcome: "error" }),
    );
  };
  setTimeout(tick, 30_000).unref?.();
  setInterval(tick, everyMs).unref?.();
}

export async function glowRoutes(app: FastifyInstance, options: GlowRouteOptions = {}) {
  const store = options.store ?? prismaGlowStore;
  const storage = options.storage ?? bucketGlowStorage;
  const authenticate = options.authenticate ?? requireUser;
  const now = options.now ?? (() => new Date());
  const streamSecret = () => options.streamSecret ?? env.JWT_SECRET;

  const musicTrackAccess = options.musicTrackAccess ?? (async (trackId: string, userId: string) => {
    const track = await prisma.sharedMusicTrack.findUnique({ where: { id: trackId }, select: { ownerUserId: true } });
    if (!track) return false;
    if (track.ownerUserId === userId) return true;
    const access = await prisma.sharedMusicAccess.findFirst({
      where: { trackId, conversation: { members: { some: { userId } } } },
      select: { trackId: true },
    });
    return Boolean(access);
  });
  const musicTrackAudio = options.musicTrackAudio ?? (async (trackId: string) => {
    const track = await prisma.sharedMusicTrack.findUnique({ where: { id: trackId }, select: { audioData: true, objectKey: true, mimeType: true } });
    if (!track) return null;
    if (track.audioData) return { bytes: new Uint8Array(track.audioData), mimeType: track.mimeType };
    if (track.objectKey && b2Configured) {
      const bytes = await getMediaObject(track.objectKey);
      return bytes ? { bytes, mimeType: track.mimeType } : null;
    }
    return null;
  });

  function glowMusic(glow: GlowRecord) {
    const design = glow.design as { music?: { source?: string; trackId?: string } | null } | null;
    return design && typeof design === "object" ? design.music ?? null : null;
  }

  /** Loads a Glow the session may see, or replies 404 (never revealing that it exists). */
  async function visibleGlow(id: string, viewerId: string, reply: FastifyReply) {
    const glow = await store.find(id);
    if (!glow || isGlowExpired(glow.expiresAt, now()) || (glow.status !== "live" && glow.authorUserId !== viewerId)) {
      reply.code(404).send({ error: "Glow not found" });
      return null;
    }
    if (glow.authorUserId === viewerId) return glow;
    const contacts = await store.contactIds(viewerId);
    const allowed = canViewGlow({
      viewerId,
      authorId: glow.authorUserId,
      audience: glow.audience,
      isContact: contacts.includes(glow.authorUserId),
      isCloseFriend: glow.audience === "close" ? (await store.closeFriendOf(viewerId, [glow.authorUserId])).has(glow.authorUserId) : false,
      isCustomPick: glow.audience === "custom" ? (await store.customPicksFor(viewerId, [glow.id])).has(glow.id) : false,
    });
    if (!allowed) {
      reply.code(404).send({ error: "Glow not found" });
      return null;
    }
    return glow;
  }

  async function ownGlow(id: string, userId: string, reply: FastifyReply) {
    const glow = await store.find(id);
    if (!glow || glow.authorUserId !== userId) {
      reply.code(404).send({ error: "Glow not found" });
      return null;
    }
    return glow;
  }

  function parseId(request: FastifyRequest, reply: FastifyReply) {
    const parsed = glowIdParamSchema.safeParse(request.params);
    if (!parsed.success) {
      reply.code(400).send({ error: "Invalid Glow" });
      return null;
    }
    return parsed.data.id;
  }

  app.get("/glows", { config: { rateLimit: { max: 90, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const at = now();
    const contacts = await store.contactIds(session.sub);
    const [mine, theirs, closeOf] = await Promise.all([
      store.live([session.sub], at),
      store.live(contacts, at),
      store.closeFriendOf(session.sub, contacts),
    ]);
    const customIds = theirs.filter((glow) => glow.audience === "custom").map((glow) => glow.id);
    const picks = await store.customPicksFor(session.sub, customIds);
    const visible = theirs.filter((glow) => canViewGlow({
      viewerId: session.sub,
      authorId: glow.authorUserId,
      audience: glow.audience,
      isContact: true,
      isCloseFriend: closeOf.has(glow.authorUserId),
      isCustomPick: picks.has(glow.id),
    }));
    const [views, counts, people] = await Promise.all([
      store.viewsBy(session.sub, visible.map((glow) => glow.id)),
      store.viewCounts(mine.map((glow) => glow.id)),
      store.people([...new Set([session.sub, ...visible.map((glow) => glow.authorUserId)])]),
    ]);
    const visiblePeople = glowPeople(people, session.sub, contacts, request);
    const me = visiblePeople.find((person) => person.id === session.sub) ?? null;
    const grouped = new Map<string, (ReturnType<typeof glowDto> & { seen: boolean; myReaction: string | null })[]>();
    for (const glow of visible) {
      const view = views.get(glow.id);
      const list = grouped.get(glow.authorUserId) ?? [];
      list.push({ ...glowDto(glow), seen: !!view, myReaction: view?.reaction ?? null });
      grouped.set(glow.authorUserId, list);
    }
    const rows = visiblePeople.filter((person) => person.id !== session.sub).map((person) => {
      const glows = grouped.get(person.id) ?? [];
      return {
        person,
        glows,
        allSeen: glows.every((glow) => glow.seen),
        latestAt: glows.length ? glows[glows.length - 1]!.createdAt : null,
      };
    }).filter((row) => row.glows.length)
      .sort((a, b) => Number(a.allSeen) - Number(b.allSeen) || (b.latestAt ?? "").localeCompare(a.latestAt ?? ""));
    reply.header("Cache-Control", "no-store");
    return {
      ...(me ? { me } : {}),
      mine: mine.map((glow) => ({ ...glowDto(glow), viewCount: counts.get(glow.id) ?? 0 })),
      people: rows,
    };
  });

  app.get("/glows/audience", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const contacts = await store.contactIds(session.sub);
    const [people, close] = await Promise.all([store.people(contacts), store.closeFriendIds(session.sub)]);
    const allowed = new Set(contacts);
    reply.header("Cache-Control", "no-store");
    return { contacts: glowPeople(people.filter((person) => allowed.has(person.id)), session.sub, contacts, request), closeFriendIds: close.filter((id) => allowed.has(id)) };
  });

  app.put("/glows/close-friends", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = glowCloseFriendsSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid close friends" });
    const contacts = new Set(await store.contactIds(session.sub));
    const ids = [...new Set(parsed.data.userIds)].filter((id) => contacts.has(id));
    await store.setCloseFriends(session.sub, ids);
    return { closeFriendIds: ids };
  });

  app.post("/glows", { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = createGlowSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message || "Invalid Glow" });
    const input = parsed.data;
    const at = now();
    if (await store.countLive(session.sub, at) >= MAX_LIVE_GLOWS_PER_USER) {
      return reply.code(429).send({ error: "You have shared a lot of Glows today. Try again later." });
    }
    const contacts = new Set(await store.contactIds(session.sub));
    const customUserIds = input.audience === "custom" ? [...new Set(input.customUserIds)].filter((id) => contacts.has(id)) : [];
    if (input.audience === "custom" && !customUserIds.length) return reply.code(400).send({ error: "Pick at least one of your contacts" });
    if (input.design.music?.source === "generated" && input.design.music.trackId) {
      if (!(await musicTrackAccess(input.design.music.trackId, session.sub))) {
        return reply.code(404).send({ error: "This song isn't available to share." });
      }
    }
    const design = {
      ...input.design,
      mentionUserId: input.design.mentionUserId && contacts.has(input.design.mentionUserId) ? input.design.mentionUserId : null,
      // Inline @mentions only keep people who are actually your contacts.
      mentions: input.design.mentions.filter((mention, index, list) => contacts.has(mention.userId) && list.findIndex((other) => other.userId === mention.userId) === index),
    };

    let upload: { mode: "multipart"; partBytes: number; partCount: number } | { mode: "inline" } | null = null;
    let objectKey: string | null = null;
    let uploadId: string | null = null;
    if (input.media) {
      const isVideo = input.kind === "video";
      if (storage.configured()) {
        objectKey = "glows/" + session.sub + "/" + randomUUID();
        uploadId = await storage.start(objectKey, input.media.mime);
        upload = { mode: "multipart", partBytes: GLOW_PART_BYTES, partCount: glowPartCount(input.media.byteSize) };
      } else if (!isVideo && input.media.byteSize <= MAX_GLOW_INLINE_BYTES) {
        upload = { mode: "inline" };
      } else {
        return reply.code(503).send({ error: "Video Glows need media storage on this server." });
      }
    }
    const glow = await store.create({
      id: randomUUID(),
      authorUserId: session.sub,
      kind: input.kind,
      audience: input.audience,
      design,
      status: input.media ? "uploading" : "live",
      mediaMime: input.media?.mime ?? null,
      mediaBytes: input.media?.byteSize ?? null,
      mediaDurationSec: input.media?.durationSec ?? null,
      mediaWidth: input.media?.width ?? null,
      mediaHeight: input.media?.height ?? null,
      objectKey,
      uploadId,
      expiresAt: new Date(at.getTime() + (input.media ? GLOW_UPLOAD_GRACE_MS : GLOW_LIFETIME_MS)),
    }, customUserIds);
    return reply.code(201).send({ glow: glowDto(glow), upload });
  });

  app.post("/glows/:id/upload/parts", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const id = parseId(request, reply);
    if (!id) return;
    const parsed = glowPartsSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid parts" });
    const glow = await ownGlow(id, session.sub, reply);
    if (!glow) return;
    if (glow.status !== "uploading" || !glow.objectKey || !glow.uploadId) return reply.code(409).send({ error: "This Glow is not uploading" });
    const count = glowPartCount(glow.mediaBytes ?? 0);
    if (parsed.data.partNumbers.some((part) => part > count)) return reply.code(400).send({ error: "Too many parts" });
    return { parts: await storage.partUrls(glow.objectKey, glow.uploadId, [...new Set(parsed.data.partNumbers)]) };
  });

  app.get("/glows/:id/upload", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const id = parseId(request, reply);
    if (!id) return;
    const glow = await ownGlow(id, session.sub, reply);
    if (!glow) return;
    if (glow.status !== "uploading" || !glow.objectKey || !glow.uploadId) return { status: glow.status, parts: [] };
    return { status: glow.status, parts: await storage.listParts(glow.objectKey, glow.uploadId) };
  });

  app.post("/glows/:id/upload/complete", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const id = parseId(request, reply);
    if (!id) return;
    const parsed = glowCompleteSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid upload" });
    const glow = await ownGlow(id, session.sub, reply);
    if (!glow) return;
    if (glow.status === "live") return { glow: glowDto(glow) };
    if (glow.status !== "uploading" || !glow.objectKey || !glow.uploadId) return reply.code(409).send({ error: "This Glow is not uploading" });
    await storage.complete(glow.objectKey, glow.uploadId, parsed.data.parts);
    const size = await storage.size(glow.objectKey);
    if (size === null || !glowUploadSizeOk(glow.kind as GlowKind, glow.mediaBytes ?? 0, size)) {
      await storage.remove(glow.objectKey).catch(() => undefined);
      await store.remove(glow.id);
      return reply.code(413).send({ error: "This upload is larger than allowed" });
    }
    const expiresAt = new Date(now().getTime() + GLOW_LIFETIME_MS);
    await store.update(glow.id, { status: "live", uploadId: null, expiresAt, mediaBytes: size });
    return { glow: glowDto({ ...glow, status: "live", uploadId: null, expiresAt, mediaBytes: size }) };
  });

  app.put("/glows/:id/upload/inline", { bodyLimit: 12 * 1024 * 1024, config: { rateLimit: { max: 12, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const id = parseId(request, reply);
    if (!id) return;
    const parsed = glowInlineSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid upload" });
    const glow = await ownGlow(id, session.sub, reply);
    if (!glow) return;
    if (glow.status !== "uploading" || glow.objectKey) return reply.code(409).send({ error: "This Glow is not uploading" });
    const rawBytes = new Uint8Array(Buffer.from(parsed.data.base64, "base64"));
    const bytes = glow.mediaMime?.startsWith("image/") ? stripImageMetadata(rawBytes, glow.mediaMime) : rawBytes;
    if (!bytes.byteLength || bytes.byteLength > MAX_GLOW_INLINE_BYTES || bytes.byteLength > (glow.mediaBytes ?? 0)) {
      return reply.code(413).send({ error: "This upload is larger than allowed" });
    }
    await store.setInline(glow.id, bytes);
    const expiresAt = new Date(now().getTime() + GLOW_LIFETIME_MS);
    await store.update(glow.id, { status: "live", expiresAt, mediaBytes: bytes.byteLength });
    return { glow: glowDto({ ...glow, status: "live", expiresAt, mediaBytes: bytes.byteLength }) };
  });

  app.post("/glows/:id/media", { config: { rateLimit: { max: 180, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const id = parseId(request, reply);
    if (!id) return;
    const glow = await visibleGlow(id, session.sub, reply);
    if (!glow) return;
    if (!glow.mediaMime || glow.status !== "live") return reply.code(404).send({ error: "This Glow has no media" });
    const seconds = Math.min(glowMediaUrlSeconds(glow.mediaMime, glow.mediaDurationSec), Math.max(60, Math.floor((glow.expiresAt.getTime() - now().getTime()) / 1000)));
    const expiresAt = new Date(now().getTime() + seconds * 1000).toISOString();
    if (glow.objectKey && glow.mediaMime.startsWith("video/")) {
      // A path on this API; the app resolves it against its API base URL.
      const expiresAtSec = Math.floor(new Date(expiresAt).getTime() / 1000);
      return { url: glowStreamPath(glow.id, expiresAtSec, streamSecret()), mime: glow.mediaMime, expiresAt };
    }
    if (glow.objectKey) {
      return { url: await storage.downloadUrl(glow.objectKey, seconds, glow.mediaMime), mime: glow.mediaMime, expiresAt };
    }
    const bytes = await store.getInline(glow.id);
    if (!bytes) return reply.code(404).send({ error: "This Glow has no media" });
    return { url: "data:" + glow.mediaMime + ";base64," + Buffer.from(bytes).toString("base64"), mime: glow.mediaMime, expiresAt };
  });

  /**
   * Video playback for a signed link from POST /glows/:id/media: the real Content-Type, byte
   * ranges (206 with Content-Range) and Accept-Ranges, streamed from the bucket.
   */
  app.get("/glows/:id/stream", { config: { rateLimit: { max: 600, timeWindow: "1 minute" } } }, async (request, reply) => {
    const id = parseId(request, reply);
    if (!id) return;
    const query = request.query as { e?: string; s?: string };
    const expiresAtSec = Number(query.e);
    if (typeof query.s !== "string" || !verifyGlowStream(id, expiresAtSec, query.s, streamSecret(), now().getTime())) {
      return reply.code(403).send({ error: "This link has expired" });
    }
    const glow = await store.find(id);
    if (!glow || glow.status !== "live" || !glow.objectKey || !glow.mediaMime?.startsWith("video/") || isGlowExpired(glow.expiresAt, now())) {
      return reply.code(404).send({ error: "This Glow has no video" });
    }
    const size = glow.mediaBytes && glow.mediaBytes > 0 ? glow.mediaBytes : await storage.size(glow.objectKey);
    if (!size) return reply.code(404).send({ error: "This Glow has no video" });
    const range = parseByteRange(request.headers.range, size);
    reply.header("Content-Type", glow.mediaMime);
    reply.header("Accept-Ranges", "bytes");
    reply.header("Cache-Control", "private, max-age=3600");
    reply.header("X-Content-Type-Options", "nosniff");
    if (range === "invalid") {
      reply.header("Content-Range", "bytes */" + size);
      return reply.code(416).send();
    }
    const start = range?.start ?? 0;
    const end = range?.end ?? size - 1;
    reply.header("Content-Length", String(end - start + 1));
    if (range) {
      reply.code(206);
      reply.header("Content-Range", "bytes " + start + "-" + end + "/" + size);
    }
    if (request.method === "HEAD") return reply.send();
    return reply.send(await storage.read(glow.objectKey, range ?? undefined));
  });

  app.post("/glows/:id/view", { config: { rateLimit: { max: 240, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const id = parseId(request, reply);
    if (!id) return;
    const glow = await visibleGlow(id, session.sub, reply);
    if (!glow) return;
    if (glow.authorUserId !== session.sub) await store.recordView(glow.id, session.sub, now());
    return { ok: true };
  });

  app.post("/glows/:id/react", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const id = parseId(request, reply);
    if (!id) return;
    const parsed = glowReactionSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid reaction" });
    const glow = await visibleGlow(id, session.sub, reply);
    if (!glow) return;
    if (glow.authorUserId === session.sub) return reply.code(400).send({ error: "You can't react to your own Glow" });
    await store.react(glow.id, session.sub, parsed.data.emoji, now());
    return { ok: true, reaction: parsed.data.emoji };
  });

  app.get("/glows/:id/viewers", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const id = parseId(request, reply);
    if (!id) return;
    const glow = await ownGlow(id, session.sub, reply);
    if (!glow) return;
    const views = await store.viewsOf(glow.id);
    const [peopleRows, contacts] = await Promise.all([
      store.people(views.map((view) => view.viewerUserId)),
      store.contactIds(session.sub),
    ]);
    const people = new Map(glowPeople(peopleRows, session.sub, contacts, request).map((person) => [person.id, person]));
    reply.header("Cache-Control", "no-store");
    return {
      viewers: views.flatMap((view) => {
        const person = people.get(view.viewerUserId);
        return person ? [{ person, viewedAt: view.viewedAt.toISOString(), reaction: view.reaction }] : [];
      }),
    };
  });

  /**
   * Music Glow audio: a signed link for a generated track, issued only to people who may see the
   * Glow, and never valid past the Glow's own expiry.
   */
  app.post("/glows/:id/music", { config: { rateLimit: { max: 180, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const id = parseId(request, reply);
    if (!id) return;
    const glow = await visibleGlow(id, session.sub, reply);
    if (!glow) return;
    const music = glowMusic(glow);
    if (!music || music.source !== "generated" || !music.trackId || glow.status !== "live") {
      return reply.code(404).send({ error: "This Glow has no song" });
    }
    const expiresAtSec = Math.floor(Math.min(now().getTime() + 10 * 60 * 1000, glow.expiresAt.getTime()) / 1000);
    const sig = signGlowMusic(glow.id, session.sub, expiresAtSec, streamSecret());
    const query = new URLSearchParams({ u: session.sub, e: String(expiresAtSec), s: sig });
    return { url: "/glows/" + glow.id + "/music/stream?" + query.toString(), expiresAt: new Date(expiresAtSec * 1000).toISOString() };
  });

  app.get("/glows/:id/music/stream", { config: { rateLimit: { max: 600, timeWindow: "1 minute" } } }, async (request, reply) => {
    const id = parseId(request, reply);
    if (!id) return;
    const query = request.query as { u?: string; e?: string; s?: string };
    const expiresAtSec = Number(query.e);
    if (typeof query.u !== "string" || typeof query.s !== "string" || !verifyGlowMusic(id, query.u, expiresAtSec, query.s, streamSecret(), now().getTime())) {
      return reply.code(403).send({ error: "This link has expired" });
    }
    // Re-check on every request: the Glow may have expired or been deleted, or the viewer may
    // no longer be allowed to see it (unfriended, blocked, removed from close friends).
    const glow = await store.find(id);
    if (!glow || glow.status !== "live" || isGlowExpired(glow.expiresAt, now())) return reply.code(404).send({ error: "Glow not found" });
    if (glow.authorUserId !== query.u) {
      const contacts = await store.contactIds(query.u);
      const allowed = canViewGlow({
        viewerId: query.u,
        authorId: glow.authorUserId,
        audience: glow.audience,
        isContact: contacts.includes(glow.authorUserId),
        isCloseFriend: glow.audience === "close" ? (await store.closeFriendOf(query.u, [glow.authorUserId])).has(glow.authorUserId) : false,
        isCustomPick: glow.audience === "custom" ? (await store.customPicksFor(query.u, [glow.id])).has(glow.id) : false,
      });
      if (!allowed) return reply.code(404).send({ error: "Glow not found" });
    }
    const music = glowMusic(glow);
    if (!music || music.source !== "generated" || !music.trackId) return reply.code(404).send({ error: "This Glow has no song" });
    const audio = await musicTrackAudio(music.trackId);
    if (!audio) return reply.code(404).send({ error: "This song isn't available" });
    const total = audio.bytes.byteLength;
    const range = parseByteRange(request.headers.range, total);
    reply.header("Content-Type", audio.mimeType);
    reply.header("Accept-Ranges", "bytes");
    reply.header("Cache-Control", "private, no-store");
    reply.header("X-Content-Type-Options", "nosniff");
    if (range === "invalid") return reply.code(416).header("Content-Range", "bytes */" + total).send();
    if (range) {
      const chunk = Buffer.from(audio.bytes.subarray(range.start, range.end + 1));
      return reply.code(206).header("Content-Range", "bytes " + range.start + "-" + range.end + "/" + total).header("Content-Length", String(chunk.byteLength)).send(chunk);
    }
    return reply.code(200).header("Content-Length", String(total)).send(Buffer.from(audio.bytes));
  });

  app.delete("/glows/:id", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const id = parseId(request, reply);
    if (!id) return;
    const glow = await ownGlow(id, session.sub, reply);
    if (!glow) return;
    if (glow.objectKey && storage.configured()) {
      if (glow.status === "uploading" && glow.uploadId) await storage.abort(glow.objectKey, glow.uploadId).catch(() => undefined);
      await storage.remove(glow.objectKey).catch(() => undefined);
    }
    await store.remove(glow.id);
    return { ok: true };
  });
}
