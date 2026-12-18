/**
 * Getting to know you: Sophia asks, you answer (or skip, or say later).
 *
 *   GET    /sophia/interview/state      progress, whether a check-in is due, first run
 *   POST   /sophia/interview/next       the next question (model picks; question bank fallback)
 *   POST   /sophia/interview/answer     answer the current question; facts are extracted
 *   POST   /sophia/interview/skip       skip this question, or { later: true } to pause
 *   POST   /sophia/interview/dismiss    close the first-run tutorial (resumable from You)
 *   GET    /sophia/profile              what Sophia knows about you
 *   PATCH  /sophia/profile/:id          edit a value or who may use it (private | deals)
 *   DELETE /sophia/profile/:id, DELETE /sophia/profile (everything, and resets the interview)
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { consentIsActive } from "../cloud-sophia-policy.js";
import { resolveModelMode, type ModelClientConfig } from "../model-provider.js";
import { callSophiaModel } from "../sophia-model.js";
import {
  INTERVIEW_CADENCE, acceptModelExtraction, acceptModelQuestion, cleanValue, extractionPrompt, fallbackExtraction, fallbackQuestion,
  interviewDue, interviewProgress, isCategory, nextQuestionPrompt, topicFor, humanLabel, type InterviewQuestion, type InterviewState, type ProfileFact,
} from "../sophia-interview.js";
import { liveProfileStore, type ProfileStore } from "../sophia-profile-store.js";

export type InterviewRouteOptions = {
  requireUser?: typeof requireUser;
  store?: ProfileStore;
  /** Tests: replace the model (system + user in, text out). null = no model. */
  complete?: ((prompt: { system: string; user: string; purpose: string }) => Promise<string>) | null;
  /** Tests: replace the cloud-consent check. */
  consent?: (userId: string) => Promise<boolean>;
  modelConfig?: ModelClientConfig & { reasoningEffort?: string };
  now?: () => Date;
};

const recentSchema = z.array(z.object({ question: z.string().max(400), answer: z.string().max(1500) }).strict()).max(8);
const nextSchema = z.object({ recent: recentSchema.optional(), locale: z.string().max(20).optional() }).strict();
const questionSchema = z.object({ key: z.string().min(3).max(48), category: z.string().max(20), text: z.string().min(3).max(400) }).strip();
const answerSchema = z.object({ question: questionSchema, answer: z.string().trim().min(1).max(1500) }).strict();
const skipSchema = z.object({ key: z.string().max(48).optional(), later: z.boolean().optional() }).strict();
const patchSchema = z.object({ value: z.string().trim().min(1).max(300).optional(), share: z.enum(["private", "deals"]).optional(), shareForDiscovery: z.boolean().optional() }).strict();
const categoryDiscoverySchema = z.object({ shareForDiscovery: z.boolean() }).strict();
const ID = /^[0-9a-f-]{36}$/i;

function view(fact: ProfileFact) {
  return { ...fact, label: topicFor(fact.key)?.label ?? humanLabel(fact.key) };
}

export async function sophiaInterviewRoutes(app: FastifyInstance, opts: InterviewRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const now = opts.now ?? (() => new Date());
  const store = async () => opts.store ?? await liveProfileStore();

  async function modelConfig() {
    if (opts.modelConfig) return opts.modelConfig;
    const { liveModelConfig } = await import("./sophia-avatar.js");
    return liveModelConfig();
  }
  async function hasConsent(userId: string) {
    if (opts.consent) return opts.consent(userId);
    try {
      const { prisma } = await import("../db.js");
      const row = await prisma.cloudSophiaConsent.findFirst({ where: { userId }, orderBy: { grantedAt: "desc" } });
      return consentIsActive(row, userId);
    } catch {
      return false;
    }
  }
  /** The model, when it may be used for this person; null means use the question bank. */
  async function model(userId: string, log: { warn: (o: Record<string, unknown>, m: string) => void; info: (o: Record<string, unknown>, m: string) => void }) {
    if (opts.complete === null) return { complete: null, reason: "unconfigured" as const };
    if (!(await hasConsent(userId))) return { complete: null, reason: "consent" as const };
    if (opts.complete) return { complete: opts.complete, reason: null };
    const config = await modelConfig();
    if (resolveModelMode(config) !== "real") return { complete: null, reason: "unconfigured" as const };
    return {
      reason: null,
      complete: async (prompt: { system: string; user: string; purpose: string }) => (await callSophiaModel({
        purpose: prompt.purpose,
        config,
        log,
        temperature: 0.6,
        maxTokens: 500,
        timeoutMs: 20_000,
        responseFormat: { type: "json_object" },
        messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }],
      })).text,
    };
  }

  function stateView(state: InterviewState, facts: ProfileFact[]) {
    const at = now();
    const due = interviewDue(state, facts, at);
    return { status: state.status, asked: state.asked, answered: state.answered, skipped: state.skipped, snoozeUntil: state.snoozeUntil, firstRunDone: Boolean(state.firstRunDoneAt), ...due, progress: interviewProgress(facts), hasMore: Boolean(fallbackQuestion(facts, state, at)) };
  }

  app.get("/sophia/interview/state", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const s = await store();
    const [facts, state] = await Promise.all([s.listFacts(session.sub), s.getState(session.sub)]);
    return stateView(state, facts);
  });

  app.post("/sophia/interview/next", { bodyLimit: 16 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const parsed = nextSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "That request isn't valid." });
    const s = await store();
    const [facts, state] = await Promise.all([s.listFacts(session.sub), s.getState(session.sub)]);
    const at = now();
    const fallback = fallbackQuestion(facts, state, at);
    let question: InterviewQuestion | null = null;
    let mode: "model" | "fallback" = "fallback";
    const brain = await model(session.sub, request.log);
    let reason: string | null = brain.reason;
    if (brain.complete) {
      try {
        const prompt = nextQuestionPrompt({ facts, state, recent: parsed.data.recent ?? [], now: at, locale: parsed.data.locale });
        question = acceptModelQuestion(await brain.complete({ ...prompt, purpose: "interview" }), facts);
        if (question) mode = "model"; else reason = "model_bad_response";
      } catch {
        reason = "model_error";
      }
    }
    question = question ?? fallback;
    const next: InterviewState = question
      ? { ...state, status: "active", asked: state.asked + 1, lastQuestionKey: question.key, lastQuestion: question.text, lastAskedAt: at.toISOString() }
      : { ...state, status: "done" };
    await s.saveState(session.sub, next);
    return { question, mode, reason, state: stateView(next, facts) };
  });

  app.post("/sophia/interview/answer", { bodyLimit: 16 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const parsed = answerSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "That answer isn't valid." });
    const topic = topicFor(parsed.data.question.key);
    const key = parsed.data.question.key.toLowerCase();
    if (!topic && !/^custom\.[a-z0-9_]{1,40}$/.test(key)) return reply.code(400).send({ error: "Unknown question." });
    const question: InterviewQuestion = {
      key,
      category: topic?.category ?? (isCategory(parsed.data.question.category) ? parsed.data.question.category : "life"),
      label: topic?.label ?? humanLabel(key),
      text: cleanValue(parsed.data.question.text, 400) ?? topic?.question ?? key,
      why: null,
      followUp: false,
    };
    const s = await store();
    const [facts, state] = await Promise.all([s.listFacts(session.sub), s.getState(session.sub)]);
    let mode: "model" | "fallback" = "fallback";
    const brain = await model(session.sub, request.log);
    let extraction = null;
    if (brain.complete) {
      try {
        extraction = acceptModelExtraction(await brain.complete({ ...extractionPrompt({ question, answer: parsed.data.answer, facts }), purpose: "interview" }), question);
        if (extraction) mode = "model";
      } catch { /* fall back */ }
    }
    extraction = extraction ?? fallbackExtraction(question, parsed.data.answer);
    const learned = extraction.facts.length ? await s.upsertFacts(session.sub, extraction.facts) : [];
    const at = now();
    const next: InterviewState = extraction.declined
      ? { ...state, skipped: state.skipped + 1, skippedKeys: { ...state.skippedKeys, [key]: at.toISOString() } }
      : { ...state, answered: state.answered + 1, status: "active" };
    await s.saveState(session.sub, next);
    const all = await s.listFacts(session.sub);
    return { declined: extraction.declined, ack: extraction.ack, learned: learned.map(view), mode, state: stateView(next, all) };
  });

  app.post("/sophia/interview/skip", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = skipSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "That request isn't valid." });
    const s = await store();
    const [facts, state] = await Promise.all([s.listFacts(session.sub), s.getState(session.sub)]);
    const at = now();
    const key = (parsed.data.key ?? state.lastQuestionKey ?? "").toLowerCase();
    let next: InterviewState = { ...state };
    if (key && !parsed.data.later) next = { ...next, skipped: next.skipped + 1, skippedKeys: { ...next.skippedKeys, [key]: at.toISOString() } };
    if (parsed.data.later) next = { ...next, status: "paused", snoozeUntil: new Date(at.getTime() + INTERVIEW_CADENCE.laterSnoozeHours * 3_600_000).toISOString(), firstRunDoneAt: next.firstRunDoneAt ?? at.toISOString() };
    await s.saveState(session.sub, next);
    return { state: stateView(next, facts) };
  });

  app.post("/sophia/interview/dismiss", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const s = await store();
    const [facts, state] = await Promise.all([s.listFacts(session.sub), s.getState(session.sub)]);
    const at = now();
    const next: InterviewState = { ...state, status: state.status === "done" ? "done" : "paused", firstRunDoneAt: state.firstRunDoneAt ?? at.toISOString(), lastAskedAt: at.toISOString() };
    await s.saveState(session.sub, next);
    return { state: stateView(next, facts) };
  });

  app.get("/sophia/profile", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const facts = await (await store()).listFacts(session.sub);
    return { facts: facts.map(view), progress: interviewProgress(facts) };
  });

  app.patch("/sophia/profile/:id", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const id = (request.params as { id?: string }).id ?? "";
    const parsed = patchSchema.safeParse(request.body);
    if (!ID.test(id) || !parsed.success) return reply.code(400).send({ error: "That change isn't valid." });
    const value = parsed.data.value === undefined ? undefined : cleanValue(parsed.data.value);
    if (parsed.data.value !== undefined && !value) return reply.code(400).send({ error: "That can't be saved (passwords and card numbers are never stored)." });
    const fact = await (await store()).updateFact(session.sub, id, { value: value ?? undefined, share: parsed.data.share, shareForDiscovery: parsed.data.shareForDiscovery });
    if (!fact) return reply.code(404).send({ error: "Not found." });
    return { fact: view(fact) };
  });

  app.patch("/sophia/profile/category/:category", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const category = (request.params as { category?: string }).category ?? "";
    const parsed = categoryDiscoverySchema.safeParse(request.body);
    if (!isCategory(category) || !parsed.success) return reply.code(400).send({ error: "That change isn't valid." });
    const updated = await (await store()).setCategoryDiscovery(session.sub, category, parsed.data.shareForDiscovery);
    return { category, shareForDiscovery: parsed.data.shareForDiscovery, updated };
  });

  app.delete("/sophia/profile/:id", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const id = (request.params as { id?: string }).id ?? "";
    if (!ID.test(id)) return reply.code(400).send({ error: "Not found." });
    const ok = await (await store()).deleteFact(session.sub, id);
    if (!ok) return reply.code(404).send({ error: "Not found." });
    return { deleted: 1 };
  });

  app.delete("/sophia/profile", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const deleted = await (await store()).deleteAll(session.sub);
    return { deleted };
  });
}
