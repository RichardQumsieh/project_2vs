import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { env } from "../env.js";
import type { ModelClientConfig } from "../model-provider.js";
import { consumeRateLimit, pruneRateLimits, type RateBucket } from "../rate-limit.js";
import { GALLERY_PAGE_MAX, THEMES_PER_USER_MAX, screenThemeText, themeJsonTooLarge } from "../theme-content.js";
import { createMediaDownloadUrl } from "../media-storage.js";
import type { MediaProvider } from "../sophia-media.js";
import { designThemeWithAi, verifyThemeAssetToken, type ThemeAssetStorage } from "../theme-ai-designer.js";
import { generateThemeForUser } from "../theme-generate.js";
import { acceptTheme } from "../theme-tokens.js";

const THEME_STORAGE_ERROR = "Theme storage is not set up on the server yet. From the backend folder, run npx prisma db push. That creates the theme tables. The same statements are in backend/prisma/sql/20261128_themes_notifications.sql if you apply SQL yourself.";

export function themeStorageMessage(error: unknown): string | null {
  const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "";
  const text = error instanceof Error ? error.message : "";
  if (
    code === "P2021"
    || code === "P2022"
    || /does not exist in the current database|The table .* does not exist|column .* does not exist/i.test(text)
  ) {
    return THEME_STORAGE_ERROR;
  }
  return null;
}

export type ThemeRouteOptions = {
  requireUser?: typeof requireUser;
  db?: typeof prisma;
  modelConfig?: ModelClientConfig;
  mediaProvider?: MediaProvider | null;
  assetStorage?: ThemeAssetStorage | null;
  signingSecret?: string;
};

const writeBuckets = new Map<string, RateBucket>();
const generateBuckets = new Map<string, RateBucket>();
const REPORT_FLAG_THRESHOLD = 3;
const WRITE_LIMIT = 30;
const WRITE_WINDOW_MS = 60 * 60 * 1000;

const generateSchema = z.object({
  prompt: z.string(),
  tweak: z.string().optional(),
  previous: z.unknown().optional(),
}).strict();

const saveSchema = z.object({
  prompt: z.string(),
  theme: z.unknown(),
}).strict();

const publishSchema = z.object({
  published: z.boolean(),
}).strict();

const reportSchema = z.object({
  reason: z.enum(["spam", "offensive", "copyright", "other"]),
}).strict();

const applySchema = z.object({
  themeId: z.string().uuid(),
  scope: z.enum(["app", "chat"]),
  conversationId: z.string().uuid().optional(),
  wallpaperOnly: z.boolean().optional(),
}).strict();

const clearSchema = z.object({
  scope: z.enum(["app", "chat"]),
  conversationId: z.string().uuid().optional(),
}).strict();

type ThemeRow = {
  id: string;
  ownerUserId: string;
  name: string;
  emoji: string;
  prompt: string;
  tokens: unknown;
  published: boolean;
  flagged: boolean;
  likeCount: number;
  createdAt: Date;
};

function publicTheme(row: ThemeRow, viewerId: string, liked: boolean) {
  const mine = row.ownerUserId === viewerId;
  return {
    id: row.id,
    name: row.name,
    emoji: row.emoji,
    tokens: row.tokens,
    published: row.published,
    flagged: row.flagged,
    likeCount: row.likeCount,
    liked,
    mine,
    createdAt: row.createdAt.toISOString(),
    ...(mine ? { prompt: row.prompt } : {}),
  };
}

function takeWrite(userId: string, now: number) {
  pruneRateLimits(writeBuckets, WRITE_WINDOW_MS, now);
  return consumeRateLimit(writeBuckets, `theme-write:${userId}`, WRITE_LIMIT, WRITE_WINDOW_MS, now);
}

async function ownedTheme(db: typeof prisma, userId: string, themeId: string) {
  return db.themeRecord.findFirst({
    where: { id: themeId, ownerUserId: userId },
  });
}

export async function themeRoutes(app: FastifyInstance, opts: ThemeRouteOptions = {}) {
  const db = opts.db ?? prisma;
  const authenticate = opts.requireUser ?? requireUser;
  const modelConfig = opts.modelConfig ?? {
    apiKey: env.SOPHIA_MODEL_API_KEY,
    baseUrl: env.SOPHIA_MODEL_BASE_URL,
    model: env.SOPHIA_MODEL_NAME,
    reasoningEffort: env.SOPHIA_MODEL_REASONING_EFFORT,
  } as ModelClientConfig;

  app.setErrorHandler((error, request, reply) => {
    const storage = themeStorageMessage(error);
    const reason = error instanceof Error ? error.message.replace(/\s+/g, " ").slice(0, 300) : "theme route failed";
    if (storage) {
      request.log.error({ reason, code: "theme_storage" }, "theme storage is missing");
      return reply.code(503).send({ error: storage, code: "theme_storage" });
    }
    request.log.error({ reason }, "theme route failed");
    const status = typeof error === "object" && error && "statusCode" in error && typeof error.statusCode === "number"
      ? error.statusCode
      : 500;
    const message = status < 500 && error instanceof Error ? error.message : "Sophia could not finish that theme change.";
    return reply.code(status).send({ error: message });
  });

  app.post("/themes/generate", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = generateSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Describe the theme in a few words." });
    const result = await generateThemeForUser({
      userId: session.sub,
      prompt: parsed.data.prompt,
      tweak: parsed.data.tweak,
      previous: parsed.data.previous,
      now: Date.now(),
      buckets: generateBuckets,
      config: modelConfig,
      log: request.log,
    });
    request.log.info({
      userId: session.sub,
      outcome: result.ok ? "ok" : "rejected",
      status: result.status,
      source: result.ok ? result.source : undefined,
      reason: result.ok ? result.fallbackReason ?? null : result.error,
    }, "theme generate");
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return {
      theme: result.theme,
      adjustments: result.adjustments,
      source: result.source,
      notice: result.notice,
    };
  });

  app.post("/themes", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = saveSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid theme." });
    const prompt = screenThemeText(parsed.data.prompt, 180);
    if (!prompt.ok) return reply.code(400).send({ error: prompt.error });
    const accepted = acceptTheme(parsed.data.theme);
    if (!accepted.ok) return reply.code(400).send({ error: accepted.error });
    if (themeJsonTooLarge(accepted.theme)) return reply.code(400).send({ error: "That theme is too large." });
    const nameScreen = screenThemeText(accepted.theme.name, 32);
    if (!nameScreen.ok) return reply.code(400).send({ error: nameScreen.error });
    const rate = takeWrite(session.sub, Date.now());
    if (!rate.ok) return reply.code(429).send({ error: "Too many theme saves. Try again later." });
    const count = await db.themeRecord.count({ where: { ownerUserId: session.sub } });
    if (count >= THEMES_PER_USER_MAX) {
      return reply.code(400).send({ error: `You can save up to ${THEMES_PER_USER_MAX} themes.` });
    }
    const saved = await db.themeRecord.create({
      data: {
        ownerUserId: session.sub,
        name: accepted.theme.name,
        emoji: accepted.theme.emoji,
        prompt: prompt.text,
        tokens: accepted.theme as Prisma.InputJsonValue,
      },
    });
    return publicTheme(saved as ThemeRow, session.sub, false);
  });

  app.get("/themes", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const rows = await db.themeRecord.findMany({
      where: { ownerUserId: session.sub },
      orderBy: { updatedAt: "desc" },
      take: THEMES_PER_USER_MAX,
    });
    return { themes: rows.map((row) => publicTheme(row as ThemeRow, session.sub, false)) };
  });

  app.delete("/themes/:id", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const existing = await ownedTheme(db, session.sub, id);
    if (!existing) return reply.code(404).send({ error: "Theme not found." });
    await db.themeRecord.delete({ where: { id } });
    return { ok: true };
  });

  app.patch("/themes/:id", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const parsed = publishSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid theme update." });
    const existing = await ownedTheme(db, session.sub, id);
    if (!existing) return reply.code(404).send({ error: "Theme not found." });
    if (parsed.data.published) {
      if (existing.flagged) return reply.code(403).send({ error: "This theme was flagged and cannot be published." });
      const nameScreen = screenThemeText(existing.name, 32);
      if (!nameScreen.ok) return reply.code(400).send({ error: nameScreen.error });
      const promptScreen = screenThemeText(existing.prompt, 180);
      if (!promptScreen.ok) return reply.code(400).send({ error: promptScreen.error });
    }
    const updated = await db.themeRecord.update({
      where: { id },
      data: { published: parsed.data.published },
    });
    return publicTheme(updated as ThemeRow, session.sub, false);
  });

  app.get("/themes/gallery", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const query = z.object({
      q: z.string().trim().max(40).optional(),
      cursor: z.string().max(80).optional(),
    }).safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "Invalid gallery query." });
    const q = query.data.q?.trim();
    if (q) {
      const screened = screenThemeText(q, 40);
      if (!screened.ok) return reply.code(400).send({ error: screened.error });
    }
    let cursor: { likeCount: number; id: string } | null = null;
    if (query.data.cursor) {
      const decoded = Buffer.from(query.data.cursor, "base64url").toString("utf8");
      const splitAt = decoded.indexOf(":");
      const like = Number(decoded.slice(0, splitAt));
      const id = decoded.slice(splitAt + 1);
      if (splitAt <= 0 || !Number.isInteger(like) || !z.string().uuid().safeParse(id).success) {
        return reply.code(400).send({ error: "Invalid gallery query." });
      }
      cursor = { likeCount: like, id };
    }
    const rows = await db.themeRecord.findMany({
      where: {
        published: true,
        flagged: false,
        ...(q ? { name: { contains: q, mode: "insensitive" as const } } : {}),
        ...(cursor
          ? {
              OR: [
                { likeCount: { lt: cursor.likeCount } },
                { likeCount: cursor.likeCount, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ likeCount: "desc" }, { id: "desc" }],
      take: GALLERY_PAGE_MAX,
    });
    const likes = rows.length === 0
      ? []
      : await db.themeLike.findMany({
          where: { userId: session.sub, themeId: { in: rows.map((row) => row.id) } },
          select: { themeId: true },
        });
    const likedIds = new Set(likes.map((like) => like.themeId));
    const last = rows.at(-1);
    const nextCursor = rows.length === GALLERY_PAGE_MAX && last
      ? Buffer.from(`${last.likeCount}:${last.id}`).toString("base64url")
      : null;
    return {
      themes: rows.map((row) => publicTheme(row as ThemeRow, session.sub, likedIds.has(row.id))),
      nextCursor,
    };
  });

  app.post("/themes/:id/like", async (request, reply) => {
    return setLike(db, authenticate, request, reply, true);
  });

  app.delete("/themes/:id/like", async (request, reply) => {
    return setLike(db, authenticate, request, reply, false);
  });

  app.post("/themes/:id/report", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const parsed = reportSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid report." });
    const theme = await db.themeRecord.findFirst({
      where: { id, published: true },
    });
    if (!theme || theme.ownerUserId === session.sub) {
      return reply.code(404).send({ error: "Theme not found." });
    }
    await db.themeReport.upsert({
      where: { themeId_userId: { themeId: id, userId: session.sub } },
      create: { themeId: id, userId: session.sub, reason: parsed.data.reason },
      update: { reason: parsed.data.reason },
    });
    const reports = await db.themeReport.count({ where: { themeId: id } });
    if (reports >= REPORT_FLAG_THRESHOLD) {
      await db.themeRecord.update({ where: { id }, data: { flagged: true } });
    }
    return { ok: true, flagged: reports >= REPORT_FLAG_THRESHOLD };
  });

  app.post("/themes/:id/install", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const theme = await db.themeRecord.findFirst({
      where: { id, published: true, flagged: false },
    });
    if (!theme) return reply.code(404).send({ error: "Theme not found." });
    if (theme.ownerUserId === session.sub) return publicTheme(theme as ThemeRow, session.sub, false);
    const accepted = acceptTheme(theme.tokens);
    if (!accepted.ok) return reply.code(400).send({ error: "That theme can no longer be installed." });
    const rate = takeWrite(session.sub, Date.now());
    if (!rate.ok) return reply.code(429).send({ error: "Too many theme saves. Try again later." });
    const count = await db.themeRecord.count({ where: { ownerUserId: session.sub } });
    if (count >= THEMES_PER_USER_MAX) {
      return reply.code(400).send({ error: `You can save up to ${THEMES_PER_USER_MAX} themes.` });
    }
    const saved = await db.themeRecord.create({
      data: {
        ownerUserId: session.sub,
        name: accepted.theme.name,
        emoji: accepted.theme.emoji,
        prompt: "Installed from the gallery",
        tokens: accepted.theme as Prisma.InputJsonValue,
        sourceThemeId: theme.id,
      },
    });
    return publicTheme(saved as ThemeRow, session.sub, false);
  });


  const aiDesignBuckets = new Map<string, RateBucket>();
  const aiDesignSchema = z.object({
    prompt: z.string().trim().min(2).max(220),
    kind: z.enum(["full", "live-wallpaper", "static-wallpaper", "icon", "colors"]).default("full"),
    refine: z.string().trim().max(120).optional(),
    previous: z.unknown().optional(),
  }).strict();

  app.post("/themes/ai-design", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = aiDesignSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Describe the theme, wallpaper, icon, or colours you want." });
    const promptScreen = screenThemeText(parsed.data.prompt, 220);
    if (!promptScreen.ok) return reply.code(400).send({ error: promptScreen.error });
    if (parsed.data.refine) {
      const refineScreen = screenThemeText(parsed.data.refine, 120);
      if (!refineScreen.ok) return reply.code(400).send({ error: refineScreen.error });
    }
    const now = Date.now();
    pruneRateLimits(aiDesignBuckets, now, 60 * 60 * 1000);
    const rate = consumeRateLimit(aiDesignBuckets, `theme-ai:${session.sub}`, 15, 60 * 60 * 1000, now);
    if (!rate.ok) {
      return reply.code(429).send({ error: "Too many AI theme designs right now. Try again in a little while." });
    }
    return designThemeWithAi(
      {
        userId: session.sub,
        prompt: parsed.data.prompt,
        kind: parsed.data.kind,
        refine: parsed.data.refine,
        previous: parsed.data.previous,
      },
      {
        modelConfig: opts.modelConfig,
        mediaProvider: opts.mediaProvider,
        storage: opts.assetStorage,
        signingSecret: opts.signingSecret,
      },
    );
  });

  app.get("/themes/assets", async (request, reply) => {
    const { token } = request.query as { token?: string };
    const secret = opts.signingSecret ?? env.JWT_SECRET;
    const objectKey = typeof token === "string" ? verifyThemeAssetToken(token, secret) : null;
    if (!objectKey) return reply.code(404).send({ error: "Theme asset not found." });
    const url = opts.assetStorage
      ? await opts.assetStorage.signedDownloadUrl(objectKey)
      : await createMediaDownloadUrl(objectKey);
    reply.header("Cache-Control", "private, max-age=240");
    return reply.redirect(url, 302);
  });

  app.get("/themes/applied", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const rows = await db.themeApplication.findMany({
      where: { userId: session.sub },
      include: { theme: true },
    });
    const appTheme = rows.find((row) => row.scope === "app");
    const chats = rows.filter((row) => row.scope === "chat" && row.conversationId);
    return {
      app: appTheme ? { wallpaperOnly: appTheme.wallpaperOnly, theme: publicTheme(appTheme.theme as ThemeRow, session.sub, false) } : null,
      chats: chats.map((row) => ({
        conversationId: row.conversationId,
        wallpaperOnly: row.wallpaperOnly,
        theme: publicTheme(row.theme as ThemeRow, session.sub, false),
      })),
    };
  });

  app.put("/themes/applied", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = applySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid theme application." });
    if (parsed.data.scope === "chat" && !parsed.data.conversationId) {
      return reply.code(400).send({ error: "Choose a conversation for a chat wallpaper." });
    }
    const theme = await ownedTheme(db, session.sub, parsed.data.themeId);
    if (!theme) return reply.code(404).send({ error: "Theme not found." });
    const conversationId = parsed.data.scope === "chat" ? parsed.data.conversationId! : "";
    if (conversationId) {
      const member = await db.conversationMember.findUnique({
        where: { conversationId_userId: { conversationId, userId: session.sub } },
        select: { userId: true },
      });
      if (!member) return reply.code(404).send({ error: "Conversation not found." });
    }
    await db.themeApplication.upsert({
      where: {
        userId_scope_conversationId: {
          userId: session.sub,
          scope: parsed.data.scope,
          conversationId,
        },
      },
      create: {
        userId: session.sub,
        scope: parsed.data.scope,
        conversationId,
        themeId: theme.id,
        wallpaperOnly: parsed.data.wallpaperOnly ?? parsed.data.scope === "chat",
      },
      update: {
        themeId: theme.id,
        wallpaperOnly: parsed.data.wallpaperOnly ?? parsed.data.scope === "chat",
      },
    });
    return { ok: true };
  });

  app.delete("/themes/applied", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = clearSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid theme application." });
    const conversationId = parsed.data.scope === "chat" ? parsed.data.conversationId ?? "" : "";
    await db.themeApplication.deleteMany({
      where: { userId: session.sub, scope: parsed.data.scope, conversationId },
    });
    return { ok: true };
  });
}

async function setLike(
  db: typeof prisma,
  authenticate: typeof requireUser,
  request: FastifyRequest,
  reply: FastifyReply,
  like: boolean,
) {
  const session = await authenticate(request, reply);
  if (!session) return;
  const { id } = request.params as { id: string };
  const theme = await db.themeRecord.findFirst({
    where: { id, published: true, flagged: false },
  });
  if (!theme) return reply.code(404).send({ error: "Theme not found." });
  const existing = await db.themeLike.findUnique({
    where: { themeId_userId: { themeId: id, userId: session.sub } },
  });
  if (like && !existing) {
    await db.$transaction([
      db.themeLike.create({ data: { themeId: id, userId: session.sub } }),
      db.themeRecord.update({ where: { id }, data: { likeCount: { increment: 1 } } }),
    ]);
  } else if (!like && existing) {
    await db.$transaction([
      db.themeLike.delete({ where: { themeId_userId: { themeId: id, userId: session.sub } } }),
      db.themeRecord.update({ where: { id }, data: { likeCount: { decrement: 1 } } }),
    ]);
  }
  const updated = await db.themeRecord.findUnique({ where: { id } });
  return { liked: like, likeCount: Math.max(0, updated?.likeCount ?? 0) };
}
