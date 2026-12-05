import type { FastifyInstance } from "fastify";
import { tryRecordAccountActivity } from "../account-activity-store.js";
import { requireUser } from "../auth.js";
import { consentIsActive } from "../cloud-sophia-policy.js";
import { prisma } from "../db.js";
import { env } from "../env.js";
import { completeAvatarTurn, screenAvatarRequest } from "../sophia-avatar.js";
import { decryptMemoryText, encryptMemoryText, type MemoryKind, type MemoryNote } from "../sophia-memory.js";

const MEMORY_CAP = 80;

export async function sophiaAvatarRoutes(app: FastifyInstance) {
  app.get("/sophia/memory", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    return { memories: await listMemory(session.sub) };
  });

  app.delete("/sophia/memory", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const deleted = await prisma.sophiaMemory.deleteMany({ where: { userId: session.sub } });
    await rememberActivity(session, "Deleted what Sophia remembers");
    return { deleted: deleted.count };
  });

  app.delete("/sophia/memory/:id", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const id = (request.params as { id?: unknown }).id;
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
      return reply.code(400).send({ error: "That memory note was not found." });
    }
    const deleted = await prisma.sophiaMemory.deleteMany({ where: { id, userId: session.sub } });
    if (deleted.count === 0) return reply.code(404).send({ error: "That memory note was not found." });
    await rememberActivity(session, "Deleted one Sophia memory note");
    return { deleted: deleted.count };
  });

  app.post(
    "/sophia/avatar/turn",
    { bodyLimit: 8 * 1024, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const screened = screenAvatarRequest(request.body);
      if (!screened.ok) return reply.code(400).send({ error: screened.error });
      const memory = await listMemory(session.sub);
      const consentRow = await prisma.cloudSophiaConsent.findFirst({
        where: { userId: session.sub },
        orderBy: { grantedAt: "desc" },
      });
      const turn = await completeAvatarTurn({
        userText: screened.text,
        memory: memory.map((item) => ({ kind: item.kind, text: item.text })),
        consent: consentIsActive(consentRow, session.sub),
        config: {
          apiKey: env.SOPHIA_MODEL_API_KEY,
          baseUrl: env.SOPHIA_MODEL_BASE_URL,
          model: env.SOPHIA_MODEL_NAME,
        },
      });
      if (turn.learned.length > 0) {
        await prisma.sophiaMemory.createMany({
          data: turn.learned.map((note) => ({
            userId: session.sub,
            kind: note.kind,
            ciphertext: encryptMemoryText(note.text, env.TOTP_ENCRYPTION_KEY),
          })),
        });
        const overflow = await prisma.sophiaMemory.findMany({
          where: { userId: session.sub },
          orderBy: { createdAt: "desc" },
          skip: MEMORY_CAP,
          select: { id: true },
        });
        if (overflow.length > 0) {
          await prisma.sophiaMemory.deleteMany({ where: { id: { in: overflow.map((row) => row.id) } } });
        }
        await rememberActivity(session, "Updated what Sophia remembers");
      }
      request.log.info({ userId: session.sub, mode: turn.mode, reason: turn.reason, tools: turn.tools.map((tool) => tool.name) }, "sophia avatar turn");
      return {
        reply: turn.reply,
        actions: turn.actions,
        tools: turn.tools,
        performance: turn.performance,
        mode: turn.mode,
        reason: turn.reason,
        learned: turn.learned.length,
      };
    },
  );
}

async function listMemory(userId: string) {
  const rows = await prisma.sophiaMemory.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: MEMORY_CAP,
  });
  const memories: Array<{ id: string; kind: MemoryKind; text: string; createdAt: string }> = [];
  for (const row of rows) {
    const kind = row.kind;
    if (!isKind(kind)) continue;
    try {
      memories.push({
        id: row.id,
        kind,
        text: decryptMemoryText(row.ciphertext, env.TOTP_ENCRYPTION_KEY),
        createdAt: row.createdAt.toISOString(),
      });
    } catch {
      // A row that cannot be decrypted is skipped rather than failing the whole list.
    }
  }
  return memories;
}

function isKind(value: string): value is MemoryKind {
  return value === "fact" || value === "preference" || value === "tone" || value === "interest";
}

async function rememberActivity(session: { sub: string; username: string }, summary: string) {
  await tryRecordAccountActivity({
    ownerUserId: session.sub,
    actorUserId: session.sub,
    actorLabel: session.username,
    action: "SETTING_CHANGED",
    summary,
    subjectKind: "sophia-memory",
    subjectId: "sophia-memory",
  });
}

export type { MemoryNote };
