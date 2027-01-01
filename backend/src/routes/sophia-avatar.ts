import type { FastifyInstance } from "fastify";
import { tryRecordAccountActivity } from "../account-activity-store.js";
import { requireUser } from "../auth.js";
import { consentIsActive } from "../cloud-sophia-policy.js";
import { prisma } from "../db.js";
import { isMemoryEnabled, setMemoryEnabled } from "../sophia-memory-preference.js";
import { env } from "../env.js";
import type { ModelClientConfig } from "../model-provider.js";
import { describeError, isSchemaMissing, sophiaErrorBody } from "../sophia-errors.js";
import { completeAvatarTurn, screenAvatarRequest } from "../sophia-avatar.js";
import { assessCrisis } from "../crisis-detection.js";
import { buildCrisisCard, crisisFallbackReply, crisisSafetyPrompt, detectReplyLang, modelCrisisClassifier } from "../crisis-support.js";
import { callSophiaModel } from "../sophia-model.js";
import { isSophiaModelConfigured } from "../model-provider.js";
import { profilePromptBlock } from "../sophia-interview.js";
import { profileForPrompt } from "../sophia-profile-store.js";
import { decryptMemoryText, encryptMemoryText, type MemoryKind, type MemoryNote } from "../sophia-memory.js";

const MEMORY_CAP = 80;

export type SophiaAvatarRouteOptions = {
  requireUser?: typeof requireUser;
  db?: typeof prisma;
  modelConfig?: ModelClientConfig & { reasoningEffort?: string };
};

export function liveModelConfig(): ModelClientConfig & { reasoningEffort?: string } {
  return {
    apiKey: env.SOPHIA_MODEL_API_KEY,
    baseUrl: env.SOPHIA_MODEL_BASE_URL,
    model: env.SOPHIA_MODEL_NAME,
    reasoningEffort: env.SOPHIA_MODEL_REASONING_EFFORT,
  };
}

export async function sophiaAvatarRoutes(app: FastifyInstance, opts: SophiaAvatarRouteOptions = {}) {
  const db = opts.db ?? prisma;
  const authenticate = opts.requireUser ?? requireUser;

  // Anything that escapes below becomes a JSON body with a code, never a bare 500.
  app.setErrorHandler((error, request, reply) => {
    if (isSchemaMissing(error)) {
      request.log.error({ detail: describeError(error) }, "[sophia] database tables are missing; run npx prisma db push in backend/");
      return reply.code(503).send(sophiaErrorBody("db_schema_missing"));
    }
    const statusCode = typeof (error as { statusCode?: unknown }).statusCode === "number"
      ? (error as { statusCode: number }).statusCode
      : 500;
    if (statusCode < 500) {
      return reply.code(statusCode).send({ error: error instanceof Error ? error.message : "Bad request." });
    }
    request.log.error({ detail: describeError(error) }, "[sophia] unexpected failure in a Sophia route");
    return reply.code(500).send(sophiaErrorBody("sophia_internal"));
  });

  app.get("/sophia/memory", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    return { memories: await listMemory(db, session.sub) };
  });

  app.get("/sophia/memory/settings", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    return { memoryEnabled: await isMemoryEnabled(session.sub, db) };
  });

  app.put("/sophia/memory/settings", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const body = request.body as { memoryEnabled?: unknown } | null;
    if (!body || typeof body.memoryEnabled !== "boolean") {
      return reply.code(400).send({ error: "Send { memoryEnabled: true | false }." });
    }
    return { memoryEnabled: await setMemoryEnabled(session.sub, body.memoryEnabled, db) };
  });

  app.delete("/sophia/memory", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const deleted = await db.sophiaMemory.deleteMany({ where: { userId: session.sub } });
    await rememberActivity(session, "Deleted what Sophia remembers");
    return { deleted: deleted.count };
  });

  app.delete("/sophia/memory/:id", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const id = (request.params as { id?: unknown }).id;
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
      return reply.code(400).send({ error: "That memory note was not found." });
    }
    const deleted = await db.sophiaMemory.deleteMany({ where: { id, userId: session.sub } });
    if (deleted.count === 0) return reply.code(404).send({ error: "That memory note was not found." });
    await rememberActivity(session, "Deleted one Sophia memory note");
    return { deleted: deleted.count };
  });

  app.post(
    "/sophia/avatar/turn",
    { bodyLimit: 8 * 1024, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const screened = screenAvatarRequest(request.body);
      if (!screened.ok) return reply.code(400).send({ error: screened.error });

      // Memory and consent live in tables a fresh checkout may not have yet.
      // Sophia still answers without them; the reply says what is missing.
      let memoryAvailable = true;
      let memory: Awaited<ReturnType<typeof listMemory>> = [];
      try {
        memory = (await isMemoryEnabled(session.sub, db)) ? await listMemory(db, session.sub) : [];
      } catch (error) {
        if (!isSchemaMissing(error)) throw error;
        memoryAvailable = false;
        request.log.error({ detail: describeError(error) }, "[sophia] sophia_memory table is missing; answering without memory. Run npx prisma db push in backend/");
      }
      let consent = false;
      try {
        const consentRow = await db.cloudSophiaConsent.findFirst({
          where: { userId: session.sub },
          orderBy: { grantedAt: "desc" },
        });
        consent = consentIsActive(consentRow, session.sub);
      } catch (error) {
        if (!isSchemaMissing(error)) throw error;
        request.log.error({ detail: describeError(error) }, "[sophia] cloud consent table is missing. Run npx prisma db push in backend/");
        return reply.code(503).send(sophiaErrorBody("db_schema_missing"));
      }

      // Crisis safety: assess before answering; a crisis reply is written with strict safety rules.
      const avatarCfg = opts.modelConfig ?? liveModelConfig();
      const crisisModel = isSophiaModelConfigured(avatarCfg) && consent
        ? async ({ purpose, system, user, maxTokens }: { purpose: string; system: string; user: string; maxTokens: number }) =>
            (await callSophiaModel({ purpose, config: { ...avatarCfg, reasoningEffort: "low" }, messages: [{ role: "system", content: system }, { role: "user", content: user }], maxTokens, temperature: purpose.startsWith("safety:") ? 0 : 0.6, timeoutMs: purpose.startsWith("safety:") ? 6_000 : 30_000 })).text
        : null;
      const crisisAssessment = await assessCrisis(screened.text, modelCrisisClassifier(crisisModel), { timeoutMs: 6_000 });
      if (crisisAssessment.severity !== "none") {
        const level = crisisAssessment.severity;
        const lang = detectReplyLang(screened.text, screened.language ?? null);
        let replyText = crisisFallbackReply(level, lang);
        if (crisisModel) {
          try {
            const out = (await crisisModel({ purpose: "avatar:crisis-support", system: ["You are Sophia, a warm AI companion.", crisisSafetyPrompt(level, lang, "sophia")].join("\n"), user: screened.text.slice(0, 1200), maxTokens: 420 })).trim();
            if (out.length >= 20 && !out.startsWith("{")) replyText = out;
          } catch {
            // Fixed safety message stays.
          }
        }
        return {
          reply: replyText,
          actions: [],
          tools: [],
          performance: { gestures: [], camera: [] },
          mode: "model" as const,
          reason: null,
          failure: null,
          memoryAvailable: true,
          learned: 0,
          crisis: buildCrisisCard(level, lang),
        };
      }

      const turn = await completeAvatarTurn({
        userText: screened.text,
        language: screened.language ?? null,
        memory: memory.map((item) => ({ kind: item.kind, text: item.text })),
        consent,
        profile: profilePromptBlock(await profileForPrompt(session.sub), "self"),
        config: opts.modelConfig ?? liveModelConfig(),
        log: request.log,
      });

      let learned = 0;
      if (turn.learned.length > 0 && memoryAvailable && (await isMemoryEnabled(session.sub, db))) {
        try {
          await db.sophiaMemory.createMany({
            data: turn.learned.map((note) => ({
              userId: session.sub,
              kind: note.kind,
              ciphertext: encryptMemoryText(note.text, env.TOTP_ENCRYPTION_KEY),
            })),
          });
          learned = turn.learned.length;
          const overflow = await db.sophiaMemory.findMany({
            where: { userId: session.sub },
            orderBy: { createdAt: "desc" },
            skip: MEMORY_CAP,
            select: { id: true },
          });
          if (overflow.length > 0) {
            await db.sophiaMemory.deleteMany({ where: { id: { in: overflow.map((row) => row.id) } } });
          }
          await rememberActivity(session, "Updated what Sophia remembers");
        } catch (error) {
          if (!isSchemaMissing(error)) {
            request.log.error({ detail: describeError(error) }, "[sophia] saving a memory note failed; the reply is still returned");
          }
          memoryAvailable = false;
        }
      }
      request.log.info(
        { userId: session.sub, mode: turn.mode, reason: turn.reason, failure: turn.failure?.code ?? null, tools: turn.tools.map((tool) => tool.name) },
        "[sophia] avatar turn",
      );
      return {
        reply: turn.reply,
        actions: turn.actions,
        tools: turn.tools,
        performance: turn.performance,
        mode: turn.mode,
        reason: turn.reason,
        failure: turn.failure,
        memoryAvailable,
        learned,
      };
    },
  );
}

async function listMemory(db: typeof prisma, userId: string) {
  if (!db.sophiaMemory) throw new Error("Cannot read properties of undefined (reading 'findMany')");
  const rows = await db.sophiaMemory.findMany({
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
