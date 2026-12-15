import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireUser } from "../auth.js";
import { buildAssistMessages, readAssistReply, screenAssistRequest } from "../chat-assist.js";
import { CLOUD_SOPHIA_CONSENT_VERSION, CLOUD_SOPHIA_PURPOSE, consentIsActive, type CloudConsentSnapshot } from "../cloud-sophia-policy.js";
import { prisma } from "../db.js";
import { callSophiaModel } from "../sophia-model.js";
import { SophiaModelError } from "../sophia-errors.js";
import { liveModelConfig } from "./sophia-avatar.js";

export type ChatAssistRouteOptions = {
  requireUser?: (request: FastifyRequest, reply: FastifyReply) => Promise<{ sub: string } | null | undefined>;
  loadConsent?: (userId: string) => Promise<CloudConsentSnapshot | null>;
  complete?: (input: { system: string; user: string; purpose: string; maxTokens: number }) => Promise<string>;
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
    timeoutMs: 25_000,
    purpose: input.purpose,
  });
  return result.text;
}

/**
 * POST /sophia/chat/assist: catch-up summaries and translation of messages the person decrypted on
 * their phone and chose to send. Needs cloud Sophia consent; nothing is stored, and chat text is
 * never logged.
 */
export async function chatAssistRoutes(app: FastifyInstance, opts: ChatAssistRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const loadConsent = opts.loadConsent ?? latestConsent;
  const complete = opts.complete ?? liveComplete;

  app.post(
    "/sophia/chat/assist",
    { bodyLimit: 64 * 1024, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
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
      let text: string;
      try {
        text = await complete({ ...prompt, purpose: task === "catchup" ? "chat-catchup" : "chat-translate", maxTokens: task === "catchup" ? 700 : 1_400 });
      } catch (error) {
        const code = error instanceof SophiaModelError ? error.code : "model_error";
        request.log.warn({ task, code }, "chat assist model call failed");
        return reply.code(502).send({ error: "Sophia couldn't answer right now. Try again in a moment.", code });
      }
      const result = task === "catchup" ? readAssistReply("catchup", text) : readAssistReply("translate", text);
      if (!result) return reply.code(502).send({ error: "Sophia's answer came back empty. Try again.", code: "assist_empty" });
      request.log.info({ task, lines: screened.request.task === "catchup" ? screened.request.lines.length : 1 }, "chat assist");
      return { task, ...result };
    },
  );
}
