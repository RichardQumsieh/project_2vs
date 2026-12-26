import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { b2Configured, env } from "../env.js";
import { createMediaDownloadUrl, putMediaObject } from "../media-storage.js";
import { meterUsage } from "../usage-meter.js";
import { queueMessagePush } from "../notifications-dispatch.js";

export const ALLOWED_MUSIC_MIMES = [
  "audio/mpeg",
  "audio/mp3",
  "audio/mp4",
  "audio/m4a",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/webm",
] as const;

export const MIN_TRACK_BYTES = 64;
export const MAX_TRACK_BYTES = 12 * 1024 * 1024; // 12 MB
export const STREAM_URL_TTL_SECONDS = 300;
export const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const uuidSchema = z.string().uuid();

const safeHttpUrlSchema = z
  .string()
  .url()
  .max(600)
  .refine(
    (value) => value.startsWith("https://") || value.startsWith("http://"),
    "Artwork URL must use http or https.",
  );

export const uploadTrackSchema = z.object({
  title: z.string().trim().min(1).max(160),
  artist: z.string().trim().min(1).max(120).optional().default("Sophia Studio"),
  durationMs: z.number().int().min(0).max(86_400_000).optional(),
  genre: z.string().trim().max(40).optional(),
  bpm: z.number().int().min(30).max(260).optional(),
  key: z.string().trim().max(24).optional(),
  mimeType: z.enum(ALLOWED_MUSIC_MIMES).default("audio/mpeg"),
  audioBase64: z.string().min(16),
  conversationIds: z.array(uuidSchema).max(25).optional(),
});

export const shareTrackSchema = z.object({
  conversationIds: z.array(uuidSchema).min(1).max(25),
});

export const validateShareSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("youtube"),
    videoId: z.string().regex(YOUTUBE_VIDEO_ID_RE, "Invalid YouTube video ID."),
    title: z.string().trim().min(1).max(160),
    artist: z.string().trim().min(1).max(120).optional(),
    channel: z.string().trim().max(120).optional(),
    artworkUrl: safeHttpUrlSchema.optional(),
    durationMs: z.number().int().min(0).max(86_400_000).optional(),
    conversationIds: z.array(uuidSchema).min(1).max(25),
  }),
  z.object({
    kind: z.literal("generated"),
    trackId: uuidSchema,
    conversationIds: z.array(uuidSchema).min(1).max(25),
  }),
]);

export function signTrackStreamToken(
  trackId: string,
  userId: string,
  expMs: number,
  secret: string,
): string {
  return createHmac("sha256", secret)
    .update(`music-stream:${trackId}:${userId}:${expMs}`)
    .digest("base64url");
}

export function verifyTrackStreamToken(
  trackId: string,
  userId: string,
  token: string,
  expMs: number,
  nowMs: number,
  secret: string,
): boolean {
  if (!Number.isFinite(expMs) || expMs <= nowMs) return false;
  if (!token || !userId || !trackId) return false;
  const expected = signTrackStreamToken(trackId, userId, expMs, secret);
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function parseByteRange(
  rangeHeader: string | undefined,
  totalBytes: number,
): { start: number; end: number } | "invalid" | null {
  if (!rangeHeader) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) return "invalid";
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return "invalid";
  let start: number;
  let end: number;
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isInteger(suffix) || suffix <= 0) return "invalid";
    start = Math.max(0, totalBytes - suffix);
    end = totalBytes - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : totalBytes - 1;
  }
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    start >= totalBytes ||
    end < start
  ) {
    return "invalid";
  }
  return { start, end: Math.min(end, totalBytes - 1) };
}

export type StoredMusicTrack = {
  id: string;
  ownerUserId: string;
  title: string;
  artist: string;
  durationMs: number | null;
  genre: string | null;
  bpm: number | null;
  musicalKey: string | null;
  mimeType: string;
  byteSize: number;
  objectKey: string | null;
  audioData: Uint8Array | null;
  createdAt: Date;
};

export type MusicShareStore = {
  isMemberOfAll(userId: string, conversationIds: string[]): Promise<boolean>;
  createTrack(input: {
    id: string;
    ownerUserId: string;
    title: string;
    artist: string;
    durationMs: number | null;
    genre: string | null;
    bpm: number | null;
    musicalKey: string | null;
    mimeType: string;
    byteSize: number;
    objectKey: string | null;
    audioData: Uint8Array | null;
    conversationIds: string[];
  }): Promise<StoredMusicTrack>;
  findTrack(trackId: string, includeAudio: boolean): Promise<StoredMusicTrack | null>;
  userHasTrackAccess(
    trackId: string,
    userId: string,
    conversationId?: string,
  ): Promise<boolean>;
  grantAccess(
    trackId: string,
    sharedByUserId: string,
    conversationIds: string[],
  ): Promise<void>;
  /** Conversation type plus its current member ids, or null when it does not exist. */
  conversationMembers(
    conversationId: string,
  ): Promise<{ type: "DIRECT" | "GROUP"; memberUserIds: string[] } | null>;
  putObject?(objectKey: string, bytes: Uint8Array, mimeType: string): Promise<void>;
  downloadUrl?(objectKey: string): Promise<string>;
};

function defaultStore(): MusicShareStore {
  return {
    async isMemberOfAll(userId, conversationIds) {
      const unique = [...new Set(conversationIds)];
      if (unique.length === 0) return true;
      const rows = await prisma.conversationMember.findMany({
        where: { userId, conversationId: { in: unique } },
        select: { conversationId: true },
      });
      return rows.length === unique.length;
    },
    async createTrack(input) {
      const uniqueConvs = [...new Set(input.conversationIds)];
      const created = await prisma.sharedMusicTrack.create({
        data: {
          id: input.id,
          ownerUserId: input.ownerUserId,
          title: input.title,
          artist: input.artist,
          durationMs: input.durationMs,
          genre: input.genre,
          bpm: input.bpm,
          musicalKey: input.musicalKey,
          mimeType: input.mimeType,
          byteSize: input.byteSize,
          objectKey: input.objectKey,
          audioData: input.audioData ? Buffer.from(input.audioData) : null,
          shares:
            uniqueConvs.length > 0
              ? {
                  create: uniqueConvs.map((conversationId) => ({
                    conversationId,
                    sharedByUserId: input.ownerUserId,
                  })),
                }
              : undefined,
        },
      });
      return {
        ...created,
        audioData: created.audioData ? new Uint8Array(created.audioData) : null,
      };
    },
    async findTrack(trackId, includeAudio) {
      const row = await prisma.sharedMusicTrack.findUnique({
        where: { id: trackId },
        select: {
          id: true,
          ownerUserId: true,
          title: true,
          artist: true,
          durationMs: true,
          genre: true,
          bpm: true,
          musicalKey: true,
          mimeType: true,
          byteSize: true,
          objectKey: true,
          audioData: includeAudio,
          createdAt: true,
        },
      });
      if (!row) return null;
      return {
        ...row,
        audioData:
          includeAudio && row.audioData ? new Uint8Array(row.audioData) : null,
      };
    },
    async userHasTrackAccess(trackId, userId, conversationId) {
      const track = await prisma.sharedMusicTrack.findUnique({
        where: { id: trackId },
        select: { ownerUserId: true },
      });
      if (!track) return false;
      if (track.ownerUserId === userId) return true;
      if (conversationId) {
        const [access, member] = await Promise.all([
          prisma.sharedMusicAccess.findUnique({
            where: { trackId_conversationId: { trackId, conversationId } },
            select: { trackId: true },
          }),
          prisma.conversationMember.findUnique({
            where: { conversationId_userId: { conversationId, userId } },
            select: { userId: true },
          }),
        ]);
        return Boolean(access && member);
      }
      const access = await prisma.sharedMusicAccess.findFirst({
        where: {
          trackId,
          conversation: {
            members: { some: { userId } },
          },
        },
        select: { trackId: true },
      });
      return Boolean(access);
    },
    async conversationMembers(conversationId) {
      const row = await prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { type: true, members: { select: { userId: true } } },
      });
      if (!row) return null;
      return {
        type: row.type,
        memberUserIds: row.members.map((member) => member.userId),
      };
    },
    async grantAccess(trackId, sharedByUserId, conversationIds) {
      const unique = [...new Set(conversationIds)];
      await prisma.sharedMusicAccess.createMany({
        data: unique.map((conversationId) => ({
          trackId,
          conversationId,
          sharedByUserId,
        })),
        skipDuplicates: true,
      });
    },
    putObject: b2Configured ? putMediaObject : undefined,
    downloadUrl: b2Configured ? createMediaDownloadUrl : undefined,
  };
}

export type MusicShareRouteOptions = {
  auth?: (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => Promise<{ sub: string } | null>;
  store?: MusicShareStore;
  signingSecret?: string;
  now?: () => number;
};

export async function musicShareRoutes(
  app: FastifyInstance,
  options: MusicShareRouteOptions = {},
) {
  const auth = options.auth ?? requireUser;
  const store = options.store ?? defaultStore();
  const signingSecret = options.signingSecret ?? env.JWT_SECRET;
  const now = options.now ?? (() => Date.now());

  // 1. Upload a generated audio track for chat sharing
  app.post(
    "/music/tracks",
    {
      bodyLimit: 18 * 1024 * 1024,
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;

      const parsed = uploadTrackSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid music track payload." });
      }

      const cleanBase64 = parsed.data.audioBase64.replace(
        /^data:audio\/[a-z0-9.+-]+;base64,/i,
        "",
      );
      let bytes: Buffer;
      try {
        bytes = Buffer.from(cleanBase64, "base64");
      } catch {
        return reply.code(400).send({ error: "Invalid base64 audio data." });
      }
      if (bytes.byteLength < MIN_TRACK_BYTES || bytes.byteLength > MAX_TRACK_BYTES) {
        return reply.code(400).send({
          error: "Audio track must be between 64 bytes and 12 MB.",
        });
      }

      const conversationIds = [...new Set(parsed.data.conversationIds ?? [])];
      if (conversationIds.length > 0) {
        const allowed = await store.isMemberOfAll(session.sub, conversationIds);
        if (!allowed) {
          return reply
            .code(404)
            .send({ error: "One or more target conversations were not found." });
        }
      }

      const trackId = randomUUID();
      let objectKey: string | null = null;
      let audioData: Uint8Array | null = null;

      if (store.putObject) {
        objectKey = `music-tracks/${trackId}`;
        await store.putObject(objectKey, new Uint8Array(bytes), parsed.data.mimeType);
      } else {
        audioData = new Uint8Array(bytes);
      }

      const created = await store.createTrack({
        id: trackId,
        ownerUserId: session.sub,
        title: parsed.data.title,
        artist: parsed.data.artist,
        durationMs: parsed.data.durationMs ?? null,
        genre: parsed.data.genre ?? null,
        bpm: parsed.data.bpm ?? null,
        musicalKey: parsed.data.key ?? null,
        mimeType: parsed.data.mimeType,
        byteSize: bytes.byteLength,
        objectKey,
        audioData,
        conversationIds,
      });

      meterUsage({
        feature: "upload:music-track",
        kind: "upload",
        bytes: bytes.byteLength,
        userId: session.sub,
      });

      return {
        track: {
          id: created.id,
          title: created.title,
          artist: created.artist,
          durationMs: created.durationMs,
          genre: created.genre,
          bpm: created.bpm,
          key: created.musicalKey,
          mimeType: created.mimeType,
          byteSize: created.byteSize,
          createdAt: created.createdAt.toISOString(),
        },
      };
    },
  );

  // 2. Grant additional conversations access to an existing generated track
  app.post(
    "/music/tracks/:trackId/share",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;

      const { trackId } = request.params as { trackId: string };
      if (!uuidSchema.safeParse(trackId).success) {
        return reply.code(400).send({ error: "Invalid track ID." });
      }

      const parsed = shareTrackSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Choose at least one valid conversation." });
      }

      const hasAccess = await store.userHasTrackAccess(trackId, session.sub);
      if (!hasAccess) {
        return reply.code(404).send({ error: "Track not found." });
      }

      const conversationIds = [...new Set(parsed.data.conversationIds)];
      const memberOfAll = await store.isMemberOfAll(session.sub, conversationIds);
      if (!memberOfAll) {
        return reply
          .code(404)
          .send({ error: "One or more target conversations were not found." });
      }

      await store.grantAccess(trackId, session.sub, conversationIds);
      return { ok: true, trackId, conversationIds };
    },
  );

  // 3. Validate a YouTube or generated music share before sending
  app.post(
    "/music/validate-share",
    { config: { rateLimit: { max: 40, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;

      const parsed = validateShareSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: parsed.error.issues[0]?.message || "Invalid music share payload.",
        });
      }

      const conversationIds = [...new Set(parsed.data.conversationIds)];
      const memberOfAll = await store.isMemberOfAll(session.sub, conversationIds);
      if (!memberOfAll) {
        return reply
          .code(404)
          .send({ error: "One or more target conversations were not found." });
      }

      if (parsed.data.kind === "generated") {
        const hasAccess = await store.userHasTrackAccess(
          parsed.data.trackId,
          session.sub,
        );
        if (!hasAccess) {
          return reply.code(404).send({ error: "Track not found." });
        }
        await store.grantAccess(parsed.data.trackId, session.sub, conversationIds);
        return {
          ok: true,
          kind: "generated" as const,
          trackId: parsed.data.trackId,
          conversationIds,
        };
      }

      return {
        ok: true,
        kind: "youtube" as const,
        videoId: parsed.data.videoId,
        title: parsed.data.title,
        artist: parsed.data.artist ?? parsed.data.channel ?? "YouTube",
        channel: parsed.data.channel ?? parsed.data.artist ?? "YouTube",
        artworkUrl:
          parsed.data.artworkUrl ??
          `https://i.ytimg.com/vi/${parsed.data.videoId}/hqdefault.jpg`,
        durationMs: parsed.data.durationMs,
        conversationIds,
      };
    },
  );

  // 4. Issue an authorized, time-limited streaming URL for a shared generated track
  app.get(
    "/music/tracks/:trackId/stream-url",
    { config: { rateLimit: { max: 90, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;

      const { trackId } = request.params as { trackId: string };
      if (!uuidSchema.safeParse(trackId).success) {
        return reply.code(400).send({ error: "Invalid track ID." });
      }

      const rawConvId = (request.query as { conversationId?: string }).conversationId;
      let conversationId: string | undefined;
      if (rawConvId !== undefined && rawConvId !== "") {
        if (!uuidSchema.safeParse(rawConvId).success) {
          return reply.code(400).send({ error: "Invalid conversation ID." });
        }
        conversationId = rawConvId;
      }

      const hasAccess = await store.userHasTrackAccess(
        trackId,
        session.sub,
        conversationId,
      );
      if (!hasAccess) {
        return reply.code(404).send({ error: "Track not found." });
      }

      const track = await store.findTrack(trackId, false);
      if (!track) {
        return reply.code(404).send({ error: "Track not found." });
      }

      let url: string;
      if (track.objectKey && store.downloadUrl) {
        url = await store.downloadUrl(track.objectKey);
      } else {
        const expMs = now() + STREAM_URL_TTL_SECONDS * 1000;
        const token = signTrackStreamToken(
          track.id,
          session.sub,
          expMs,
          signingSecret,
        );
        const query = new URLSearchParams({
          uid: session.sub,
          exp: String(expMs),
          token,
        });
        url = `/music/tracks/${encodeURIComponent(track.id)}/stream?${query.toString()}`;
      }

      return {
        url,
        expiresInSeconds: STREAM_URL_TTL_SECONDS,
        mimeType: track.mimeType,
        title: track.title,
        artist: track.artist,
        durationMs: track.durationMs,
      };
    },
  );

  // 5. Stream DB-stored track bytes via HMAC-signed URL or Bearer session (with HTTP Range support)
  app.get(
    "/music/tracks/:trackId/stream",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const { trackId } = request.params as { trackId: string };
      if (!uuidSchema.safeParse(trackId).success) {
        return reply.code(400).send({ error: "Invalid track ID." });
      }

      const query = request.query as {
        uid?: string;
        exp?: string;
        token?: string;
      };
      let authorized = false;

      if (query.token && query.uid && query.exp) {
        const expMs = Number(query.exp);
        authorized =
          verifyTrackStreamToken(
            trackId,
            query.uid,
            query.token,
            expMs,
            now(),
            signingSecret,
          ) && (await store.userHasTrackAccess(trackId, query.uid));
      } else {
        const session = await auth(request, reply);
        if (!session) return;
        authorized = await store.userHasTrackAccess(trackId, session.sub);
      }

      if (!authorized) {
        return reply.code(403).send({ error: "Stream link expired or unauthorized." });
      }

      const track = await store.findTrack(trackId, true);
      if (!track || !track.audioData) {
        return reply.code(404).send({ error: "Track audio not found." });
      }

      const total = track.audioData.byteLength;
      const range = parseByteRange(request.headers.range, total);
      if (range === "invalid") {
        return reply
          .code(416)
          .header("Content-Range", `bytes */${total}`)
          .send();
      }

      reply.header("Content-Type", track.mimeType);
      reply.header("Accept-Ranges", "bytes");
      reply.header("Cache-Control", `private, max-age=${STREAM_URL_TTL_SECONDS}`);

      if (range) {
        const chunk = Buffer.from(
          track.audioData.subarray(range.start, range.end + 1),
        );
        return reply
          .code(206)
          .header("Content-Range", `bytes ${range.start}-${range.end}/${total}`)
          .header("Content-Length", String(chunk.byteLength))
          .send(chunk);
      }

      const body = Buffer.from(track.audioData);
      return reply
        .code(200)
        .header("Content-Length", String(body.byteLength))
        .send(body);
    },
  );

  // 6. Group music share push. Group (MLS) messages carry no push hint, so after a music card is
  // posted into a group the sender asks the server to notify the other current members.
  // The visible text is a fixed template; names never leave the phones.
  app.post(
    "/music/notify-share",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;
      const parsed = z
        .object({ conversationId: uuidSchema })
        .strict()
        .safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid conversation ID." });
      }
      const conversation = await store.conversationMembers(parsed.data.conversationId);
      if (!conversation || !conversation.memberUserIds.includes(session.sub)) {
        return reply.code(404).send({ error: "Conversation not found." });
      }
      if (conversation.type !== "GROUP") {
        return reply.code(409).send({ error: "Direct chats use the message push hint." });
      }
      const recipients = conversation.memberUserIds.filter((id) => id !== session.sub);
      await queueMessagePush({
        conversationId: parsed.data.conversationId,
        senderUserId: session.sub,
        recipientUserIds: recipients,
        pushHint: "group-music",
      });
      return { ok: true, notified: recipients.length };
    },
  );
}
