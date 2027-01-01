import type { FastifyInstance, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { hasBlocked } from "../blocks-store.js";
import { b2Configured, env } from "../env.js";
import { createMediaDownloadUrl, deleteMediaObject, getMediaObject, putMediaObject } from "../media-storage.js";
import {
  checkProfileImage,
  normalizePrivacy,
  PROFILE_IMAGE_KINDS,
  profileImageUrl,
  resolveStatusExpiry,
  setStatusSchema,
  updateAboutSchema,
  uploadProfileImageSchema,
  type ProfileImageKind,
  type ProfileRelation,
} from "../profile.js";
import { meterUsage } from "../usage-meter.js";
import { publicUser } from "../util.js";

const profileSelect = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
  avatarModelUrl: true,
  avatarConfig: true,
  greetingText: true,
  greetingAnimation: true,
  coverUrl: true,
  bio: true,
  statusText: true,
  statusEmoji: true,
  statusExpiresAt: true,
  statusPrivacy: true,
} as const;

type ProfileRow = NonNullable<Awaited<ReturnType<typeof loadProfile>>>;

function loadProfile(userId: string) {
  return prisma.user.findUnique({ where: { id: userId }, select: profileSelect });
}

/** The owner's own view: everything, plus the privacy setting. */
export function selfProfile(user: ProfileRow, now = new Date()) {
  return { ...publicUser(user, { relation: "self", now }), statusPrivacy: normalizePrivacy(user.statusPrivacy) };
}

/** True when the two people share at least one conversation. */
export async function areContacts(viewerId: string, otherId: string) {
  if (viewerId === otherId) return true;
  const shared = await prisma.conversationMember.findFirst({
    where: { userId: otherId, conversation: { members: { some: { userId: viewerId } } } },
    select: { conversationId: true },
  });
  return Boolean(shared);
}

/** Of the given user ids, those who share a conversation with the viewer. */
export async function contactIdsAmong(viewerId: string, userIds: string[]) {
  if (userIds.length === 0) return new Set<string>();
  const rows = await prisma.conversationMember.findMany({
    where: { userId: { in: userIds }, conversation: { members: { some: { userId: viewerId } } } },
    select: { userId: true },
  });
  return new Set(rows.map((row) => row.userId));
}

function publicOrigin(request: FastifyRequest) {
  if (env.API_PUBLIC_ORIGIN) return env.API_PUBLIC_ORIGIN;
  return request.protocol + "://" + request.host;
}

async function dropImages(userId: string, kind: ProfileImageKind, keepId?: string) {
  const old = await prisma.profileImage.findMany({
    where: { userId, kind, ...(keepId ? { id: { not: keepId } } : {}) },
    select: { id: true, objectKey: true },
  });
  if (old.length === 0) return;
  await prisma.profileImage.deleteMany({ where: { id: { in: old.map((row) => row.id) } } });
  for (const row of old) {
    if (row.objectKey && b2Configured) await deleteMediaObject(row.objectKey).catch(() => undefined);
  }
}

export async function profileRoutes(app: FastifyInstance) {
  app.get("/me/profile", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const user = await loadProfile(session.sub);
    if (!user) return reply.code(401).send({ error: "Unauthorized" });
    reply.header("Cache-Control", "no-store");
    return { profile: selfProfile(user) };
  });

  // Someone's profile card. The status line follows its owner's privacy choice.
  app.get("/users/:userId/profile", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { userId } = request.params as { userId: string };
    if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) return reply.code(404).send({ error: "User not found" });
    const user = await loadProfile(userId);
    if (!user) return reply.code(404).send({ error: "User not found" });
    reply.header("Cache-Control", "no-store");
    if (user.id === session.sub) return { profile: selfProfile(user) };
    const [blockedByMe, blockedByPeer] = await Promise.all([
      hasBlocked(session.sub, user.id),
      hasBlocked(user.id, session.sub),
    ]);
    if (blockedByPeer) return reply.code(404).send({ error: "User not found" });
    const relation: ProfileRelation = !blockedByMe && (await areContacts(session.sub, user.id)) ? "contact" : "stranger";
    return { profile: publicUser(user, { relation }), relation, blockedByMe };
  });

  app.put("/me/status", { bodyLimit: 2 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const parsed = setStatusSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message || "Invalid status" });
    const now = new Date();
    const expiry = resolveStatusExpiry(parsed.data.expiresAt, now);
    if (expiry && !(expiry instanceof Date)) return reply.code(400).send({ error: expiry.error });
    const user = await prisma.user.update({
      where: { id: session.sub },
      data: {
        statusText: parsed.data.text || null,
        statusEmoji: parsed.data.emoji || null,
        statusExpiresAt: expiry,
        ...(parsed.data.privacy ? { statusPrivacy: parsed.data.privacy } : {}),
      },
      select: profileSelect,
    });
    reply.header("Cache-Control", "no-store");
    return { profile: selfProfile(user, now) };
  });

  app.delete("/me/status", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const user = await prisma.user.update({
      where: { id: session.sub },
      data: { statusText: null, statusEmoji: null, statusExpiresAt: null },
      select: profileSelect,
    });
    reply.header("Cache-Control", "no-store");
    return { profile: selfProfile(user) };
  });

  app.patch("/me/about", { bodyLimit: 2 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const parsed = updateAboutSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message || "Invalid profile" });
    const data = parsed.data;
    const user = await prisma.user.update({
      where: { id: session.sub },
      data: {
        ...(data.displayName !== undefined ? { displayName: data.displayName } : {}),
        ...(data.bio !== undefined ? { bio: data.bio || null } : {}),
        ...(data.statusPrivacy !== undefined ? { statusPrivacy: data.statusPrivacy } : {}),
      },
      select: profileSelect,
    });
    reply.header("Cache-Control", "no-store");
    return { profile: selfProfile(user) };
  });

  // Upload an already cropped and compressed profile or cover photo (base64 JSON).
  app.post("/me/profile-images", { bodyLimit: 3 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const parsed = uploadProfileImageSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Use a JPEG, PNG or WebP image" });
    const { kind, mime, data } = parsed.data;
    const bytes = new Uint8Array(Buffer.from(data, "base64"));
    const checked = checkProfileImage(kind, mime, bytes);
    if ("error" in checked) return reply.code(400).send({ error: checked.error });

    const id = randomUUID();
    let objectKey: string | null = null;
    if (b2Configured) {
      objectKey = "profile/" + randomUUID();
      try {
        await putMediaObject(objectKey, bytes, checked.mime);
      } catch (error) {
        // The bucket is down or misconfigured: keep the photo in the database instead.
        request.log.warn({ detail: error instanceof Error ? error.message : String(error) }, "profile image upload to B2 failed; storing inline");
        objectKey = null;
      }
    }
    await prisma.profileImage.create({
      data: {
        id,
        userId: session.sub,
        kind,
        mime: checked.mime,
        byteSize: bytes.length,
        width: checked.width,
        height: checked.height,
        bytes: objectKey ? null : Buffer.from(bytes),
        objectKey,
      },
    });
    const url = profileImageUrl(publicOrigin(request), id);
    const user = await prisma.user.update({
      where: { id: session.sub },
      data: kind === "avatar" ? { avatarUrl: url } : { coverUrl: url },
      select: profileSelect,
    });
    await dropImages(session.sub, kind, id).catch(() => undefined);
    meterUsage({ feature: "upload:profile-" + kind, kind: "upload", bytes: bytes.length, userId: session.sub });
    reply.header("Cache-Control", "no-store");
    return { profile: selfProfile(user), url };
  });

  app.delete("/me/profile-images/:kind", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { kind } = request.params as { kind: string };
    if (!PROFILE_IMAGE_KINDS.includes(kind as ProfileImageKind)) return reply.code(400).send({ error: "Unknown image" });
    const user = await prisma.user.update({
      where: { id: session.sub },
      data: kind === "avatar" ? { avatarUrl: null } : { coverUrl: null },
      select: profileSelect,
    });
    await dropImages(session.sub, kind as ProfileImageKind).catch(() => undefined);
    reply.header("Cache-Control", "no-store");
    return { profile: selfProfile(user) };
  });

  // Public, unguessable, immutable: each new upload gets a new id, so caches never go stale.
  app.get("/profile-images/:id", { config: { rateLimit: { max: 600, timeWindow: "1 minute" } } }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return reply.code(404).send({ error: "Not found" });
    const image = await prisma.profileImage.findUnique({ where: { id }, select: { mime: true, bytes: true, objectKey: true } });
    if (!image) return reply.code(404).send({ error: "Not found" });
    if (image.objectKey) {
      if (!b2Configured) return reply.code(404).send({ error: "Not found" });
      const query = request.query as { inline?: string } | undefined;
      if (query?.inline === "1") {
        // The web page only loads images from the API origin, so serve the bytes directly.
        const bytes = await getMediaObject(image.objectKey);
        if (!bytes) return reply.code(404).send({ error: "Not found" });
        reply.header("Content-Type", image.mime);
        reply.header("Cache-Control", "private, max-age=240");
        reply.header("Cross-Origin-Resource-Policy", "cross-origin");
        reply.header("Content-Disposition", "inline");
        return reply.send(Buffer.from(bytes));
      }
      reply.header("Cache-Control", "private, max-age=240");
      return reply.redirect(await createMediaDownloadUrl(image.objectKey), 302);
    }
    if (!image.bytes) return reply.code(404).send({ error: "Not found" });
    reply.header("Content-Type", image.mime);
    reply.header("Cache-Control", "public, max-age=31536000, immutable");
    reply.header("Cross-Origin-Resource-Policy", "cross-origin");
    reply.header("Content-Disposition", "inline");
    return reply.send(Buffer.from(image.bytes));
  });
}
