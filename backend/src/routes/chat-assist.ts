import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireUser } from "../auth.js";
import { buildAssistMessages, readAssistReply, screenAssistRequest } from "../chat-assist.js";
import { CLOUD_SOPHIA_CONSENT_VERSION, CLOUD_SOPHIA_PURPOSE, consentIsActive, type CloudConsentSnapshot } from "../cloud-sophia-policy.js";
import { prisma } from "../db.js";
import { callSophiaModel } from "../sophia-model.js";
import { SophiaModelError } from "../sophia-errors.js";
import {
  actualChatTurnCredits,
  estimateChatTurnCost,
  PrismaUsageLedgerStore,
  type UsageLedgerStore,
} from "../usage-ledger.js";
import { estimateTokens } from "../usage-meter.js";
import { liveModelConfig } from "./sophia-avatar.js";

export type ChatAssistRouteOptions = {
  requireUser?: (request: FastifyRequest, reply: FastifyReply) => Promise<{ sub: string } | null | undefined>;
  loadConsent?: (userId: string) => Promise<CloudConsentSnapshot | null>;
  complete?: (input: { system: string; user: string; purpose: string; maxTokens: number }) => Promise<string>;
  ledger?: UsageLedgerStore;
};

async function latestConsent(userId: string): Promise<CloudConsentSnapshot | null> {
  return prisma.cloudSophiaConsent.findFirst({ where: { userId }, orderBy: { grantedAt: "desc" } });
}

async function liveComplete(input: { system: string; user: string; purpose: string; maxTokens: number }) {
  const result = await callSophiaModel({
    config: liveModelConfig(),
    messages: [
      { role: "system", content: input.system },
      { role: "user", content: input.user },
    ],
    responseFormat: { type: "json_object" },
    temperature: 0.2,
    maxTokens: input.maxTokens,
    timeoutMs: 30_000,
    purpose: input.purpose,
  });
  return result.text;
}

/**
 * POST /sophia/chat/assist: catch-up summaries, structured chat briefs, and polished one-tap
 * translation of messages the person decrypted on their phone and explicitly chose to send.
 * Needs cloud Sophia consent; nothing is stored, chat text is never logged, and credits are
 * charged ONLY on success (refunded to 0 on any error or empty answer).
 */
export async function chatAssistRoutes(app: FastifyInstance, opts: ChatAssistRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const loadConsent = opts.loadConsent ?? latestConsent;
  const complete = opts.complete ?? liveComplete;
  const ledger: UsageLedgerStore = opts.ledger ?? new PrismaUsageLedgerStore(prisma);

  app.post(
    "/sophia/chat/assist",
    { bodyLimit: 96 * 1024, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const screened = screenAssistRequest(request.body);
      if (!screened.ok) return reply.code(400).send({ error: screened.error, code: "assist_invalid" });
      const consent = await loadConsent(session.sub);
      if (!consentIsActive(consent, session.sub)) {
        return reply.code(403).send({
          error: "Turn on cloud Sophia to use this.",
          code: "cloud_sophia_consent_required",
          purposeText: CLOUD_SOPHIA_PURPOSE,
          versionId: CLOUD_SOPHIA_CONSENT_VERSION,
        });
      }
      const task = screened.request.task;
      const prompt = buildAssistMessages(screened.request);
      const maxTokens = task === "brief" ? 1_100 : task === "catchup" ? 700 : 1_400;
      const purpose = task === "brief" ? "chat-brief" : task === "catchup" ? "chat-catchup" : "chat-translate";
      const inputTokens = estimateTokens(prompt.system.length + prompt.user.length);

      let reservationId: string | null = null;
      try {
        const est = estimateChatTurnCost({ estimatedInputTokens: inputTokens, maxOutputTokens: maxTokens, maxContinuations: 0 });
        const reserved = await ledger.reserve({
          userId: session.sub,
          kind: "chat",
          referenceId: purpose,
          estimatedCredits: est.estimatedCredits,
          meta: { purpose, task },
          now: new Date(),
        });
        if (reserved.ok) reservationId = reserved.reservation.id;
      } catch {
        // Usage tables may not exist in unit tests; proceed without blocking assist.
      }

      const refundReservation = async (reason: string) => {
        if (!reservationId) return;
        const id = reservationId;
        reservationId = null;
        await ledger.settle({
          reservationId: id,
          actualCredits: 0,
          status: "refunded",
          summary: `Chat assist refunded (${reason})`,
          meta: { purpose, reason },
          now: new Date(),
        }).catch(() => undefined);
      };

      let text: string;
      try {
        text = await complete({ ...prompt, purpose, maxTokens });
      } catch (error) {
        await refundReservation("model_error");
        const code = error instanceof SophiaModelError ? error.code : "model_error";
        request.log.warn({ task, code }, "chat assist model call failed");
        return reply.code(502).send({ error: "Sophia couldn't answer right now. Try again in a moment.", code });
      }

      const result =
        task === "brief"
          ? readAssistReply("brief", text)
          : task === "catchup"
            ? readAssistReply("catchup", text)
            : readAssistReply("translate", text);

      if (!result) {
        await refundReservation("empty_reply");
        return reply.code(502).send({ error: "Sophia's answer came back empty. Try again.", code: "assist_empty" });
      }

      if (reservationId) {
        const outputTokens = estimateTokens(text.length);
        const actual = actualChatTurnCredits({ inputTokens, outputTokens });
        await ledger.settle({
          reservationId,
          actualCredits: actual,
          status: "settled",
          summary: `Chat assist ${task} (${inputTokens} in / ${outputTokens} out tokens)`,
          meta: { purpose, inputTokens, outputTokens },
          now: new Date(),
        }).catch(() => undefined);
      }

      request.log.info({ task, lines: screened.request.task === "translate" ? 1 : screened.request.lines.length }, "chat assist");
      return { task, ...result };
    },
  );
}
