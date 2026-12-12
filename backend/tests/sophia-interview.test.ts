import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
  EMPTY_STATE, INTERVIEW_TOPICS, acceptModelExtraction, acceptModelQuestion, checkInHint, fallbackExtraction, fallbackQuestion,
  interviewDue, interviewProgress, normalizeBirthday, profilePromptBlock, type InterviewState, type ProfileFact,
} from "../src/sophia-interview.js";
import { memoryProfileStore } from "../src/sophia-profile-store.js";
import { featureLabel } from "../src/usage-summary.js";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
const { sophiaInterviewRoutes } = await import("../src/routes/sophia-interview.js");
const { agentSystemPrompt } = await import("../src/sophia-prompt.js");
const { avatarSystemPrompt } = await import("../src/sophia-avatar.js");

const NOW = new Date("2026-12-12T10:00:00Z");
const fact = (key: string, value: string, over: Partial<ProfileFact> = {}): ProfileFact => ({ key, category: "identity", value, confidence: 0.9, source: "interview", share: "private", ...over });
const state = (over: Partial<InterviewState> = {}): InterviewState => ({ ...EMPTY_STATE, skippedKeys: {}, ...over });

describe("interview: choosing the next question", () => {
  it("starts with the name, then moves on, and respects follow-up order", () => {
    assert.equal(fallbackQuestion([], state(), NOW)?.key, "identity.name");
    const q = fallbackQuestion([fact("identity.name", "Richard")], state(), NOW);
    assert.equal(q?.key, "identity.nickname");
    // work.company waits for work.role
    const keys: string[] = [];
    const facts: ProfileFact[] = [];
    for (let i = 0; i < 8; i += 1) {
      const next = fallbackQuestion(facts, state(), NOW)!;
      keys.push(next.key);
      if (next.key !== "work.role") facts.push(fact(next.key, "x"));
      else facts.push(fact("work.role", "Engineer"));
    }
    assert.ok(keys.indexOf("work.role") < keys.indexOf("work.company"));
  });

  it("does not re-ask a skipped topic for two weeks, and avoids repeating the last one", () => {
    const skipped = state({ skippedKeys: { "identity.name": NOW.toISOString() } });
    assert.equal(fallbackQuestion([], skipped, NOW)?.key, "identity.nickname");
    const later = new Date(NOW.getTime() + 15 * 86_400_000);
    assert.equal(fallbackQuestion([], skipped, later)?.key, "identity.name");
    assert.equal(fallbackQuestion([], state({ lastQuestionKey: "identity.name" }), NOW)?.key, "identity.nickname");
  });

  it("keeps going with depth questions once the core is known, then stops", () => {
    const all = INTERVIEW_TOPICS.map((t) => fact(t.key, "x", { category: t.category }));
    assert.equal(interviewProgress(all).percent, 100);
    assert.match(fallbackQuestion(all, state(), NOW)!.key, /^custom\./);
  });

  it("accepts a valid model question, rejects known keys, unknown keys and secrets", () => {
    const facts = [fact("identity.name", "Richard")];
    assert.equal(acceptModelQuestion('{"key":"work.role","question":"So what do you do for work, Richard?"}', facts)?.key, "work.role");
    assert.equal(acceptModelQuestion('{"key":"custom.first_startup","category":"work","question":"How did your first startup start?"}', facts)?.label, "First startup");
    assert.equal(acceptModelQuestion('{"key":"identity.name","question":"What is your name again?"}', facts), null);
    assert.equal(acceptModelQuestion('{"key":"random.thing","question":"What is up today?"}', facts), null);
    assert.equal(acceptModelQuestion('{"key":"custom.bank","question":"What is your credit card number?"}', facts), null);
    assert.equal(acceptModelQuestion("not json", facts), null);
  });
});

describe("interview: learning from answers", () => {
  const q = { key: "identity.name", category: "identity" as const, label: "Name", text: "What's your full name?", why: null, followUp: false };
  it("extracts with the model, drops secrets and keeps the asked key's share", () => {
    const out = acceptModelExtraction(JSON.stringify({ declined: false, ack: "Lovely to meet you.", facts: [
      { key: "identity.name", value: "Richard Qumsieh", confidence: 0.95 },
      { key: "identity.nickname", value: "Richie" },
      { key: "custom.pin", value: "my password is hunter2" },
    ] }), q)!;
    assert.deepEqual(out.facts.map((f) => f.key), ["identity.name", "identity.nickname"]);
    assert.equal(out.facts[0]!.share, "deals");
    assert.equal(out.facts[1]!.share, "private");
    assert.equal(out.ack, "Lovely to meet you.");
  });

  it("falls back to the tidied answer, and treats skip/later as declining", () => {
    const out = fallbackExtraction(q, "My name is Richard Qumsieh.");
    assert.equal(out.facts[0]!.value, "Richard Qumsieh");
    assert.match(out.ack, /Richard/);
    assert.equal(fallbackExtraction(q, "skip").declined, true);
    assert.equal(fallbackExtraction(q, "later please").declined, true);
  });

  it("normalises birthdays", () => {
    assert.equal(normalizeBirthday("12/03/1995"), "1995-03-12");
    assert.equal(normalizeBirthday("March 4th, 1990"), "1990-03-04");
    assert.equal(normalizeBirthday("4 of july"), "07-04");
    assert.equal(normalizeBirthday("dunno"), null);
  });
});

describe("interview: cadence and shared knowledge", () => {
  it("first run is due, then at most every 48 hours, and never while snoozed", () => {
    assert.deepEqual(interviewDue(state(), [], NOW), { due: true, firstRun: true });
    const done = state({ firstRunDoneAt: NOW.toISOString(), lastAskedAt: NOW.toISOString() });
    assert.equal(interviewDue(done, [], new Date(NOW.getTime() + 3_600_000)).due, false);
    assert.equal(interviewDue(done, [], new Date(NOW.getTime() + 49 * 3_600_000)).due, true);
    assert.equal(interviewDue({ ...done, snoozeUntil: new Date(NOW.getTime() + 99 * 3_600_000).toISOString() }, [], new Date(NOW.getTime() + 49 * 3_600_000)).due, false);
  });

  it("gives the agent chat and the avatar the same profile; deals see only shareable facts", () => {
    const facts = [fact("identity.name", "Richard", { share: "deals" }), fact("identity.birthday", "1990-03-04")];
    const self = profilePromptBlock(facts, "self");
    assert.match(self, /Richard/);
    assert.match(self, /1990-03-04 \[private\]/);
    const deals = profilePromptBlock(facts, "deals");
    assert.match(deals, /Richard/);
    assert.doesNotMatch(deals, /1990/);
    const chat = agentSystemPrompt({ memory: [], summary: null, appState: {}, mediaEnabled: false, profile: self, checkIn: checkInHint(fallbackQuestion(facts, state(), NOW)) });
    const avatar = avatarSystemPrompt([], self);
    assert.ok(chat.includes(self) && avatar.includes(self));
    assert.match(chat, /Can I ask you something/);
    assert.equal(featureLabel("ai:interview"), "Getting to know you");
  });
});

async function server(complete: ((p: { system: string; user: string; purpose: string }) => Promise<string>) | null, consent = true) {
  const app = Fastify();
  const store = memoryProfileStore();
  const purposes: string[] = [];
  await app.register(sophiaInterviewRoutes, {
    requireUser: (async (request: { headers: Record<string, unknown> }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
      const user = request.headers["x-test-user"];
      if (typeof user !== "string") { reply.code(401).send({ error: "Sign in" }); return null; }
      return { sub: user, username: user };
    }) as never,
    store,
    consent: async () => consent,
    complete: complete ? async (p) => { purposes.push(p.purpose); return complete(p); } : null,
    now: () => NOW,
  });
  const call = async (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown, user = "user-1") => {
    const res = await app.inject({ method, url, payload: payload as never, headers: { "x-test-user": user } });
    return { status: res.statusCode, body: res.json() as Record<string, any> };
  };
  return { app, store, call, purposes };
}

describe("interview routes", () => {
  it("runs a fallback interview end to end without a model", async () => {
    const { call, app } = await server(null);
    assert.equal((await app.inject({ method: "GET", url: "/sophia/interview/state" })).statusCode, 401);
    const start = await call("GET", "/sophia/interview/state");
    assert.equal(start.body.firstRun, true);
    const next = await call("POST", "/sophia/interview/next", {});
    assert.equal(next.body.mode, "fallback");
    assert.equal(next.body.reason, "unconfigured");
    assert.equal(next.body.question.key, "identity.name");
    const answer = await call("POST", "/sophia/interview/answer", { question: next.body.question, answer: "I'm Richard" });
    assert.equal(answer.body.learned[0].value, "Richard");
    assert.equal(answer.body.state.progress.known, 1);
    const next2 = await call("POST", "/sophia/interview/next", { recent: [{ question: "name?", answer: "Richard" }] });
    assert.equal(next2.body.question.key, "identity.nickname");
    const skip = await call("POST", "/sophia/interview/answer", { question: next2.body.question, answer: "skip" });
    assert.equal(skip.body.declined, true);
    assert.equal((await call("POST", "/sophia/interview/next", {})).body.question.key, "work.role");
    const dismissed = await call("POST", "/sophia/interview/dismiss", {});
    assert.equal(dismissed.body.state.firstRunDone, true);
    assert.equal(dismissed.body.state.due, false);
    const later = await call("POST", "/sophia/interview/skip", { later: true });
    assert.ok(later.body.state.snoozeUntil);
  });

  it("uses the model (metered as interview) only with cloud consent", async () => {
    const model = async (p: { system: string; user: string }) => p.system.includes("ONE short")
      ? '{"key":"work.role","category":"work","question":"What keeps you busy at work these days?"}'
      : '{"declined":false,"ack":"Love that.","facts":[{"key":"work.role","value":"Founder of Sophia"},{"key":"work.company","value":"Sophia"}]}';
    const { call, purposes } = await server(model);
    const next = await call("POST", "/sophia/interview/next", {});
    assert.equal(next.body.mode, "model");
    assert.equal(next.body.question.text, "What keeps you busy at work these days?");
    const answer = await call("POST", "/sophia/interview/answer", { question: next.body.question, answer: "I'm building Sophia" });
    assert.deepEqual(answer.body.learned.map((f: ProfileFact) => f.key).sort(), ["work.company", "work.role"]);
    assert.deepEqual(purposes, ["interview", "interview"]);
    const noConsent = await server(model, false);
    const fb = await noConsent.call("POST", "/sophia/interview/next", {});
    assert.equal(fb.body.mode, "fallback");
    assert.equal(fb.body.reason, "consent");
    assert.equal(noConsent.purposes.length, 0);
  });

  it("lets you view, edit, re-share and delete what Sophia knows, and only your own", async () => {
    const { call, store } = await server(null);
    await store.upsertFacts("user-1", [fact("identity.name", "Richard"), fact("life.location", "Amman", { category: "life" })]);
    const list = await call("GET", "/sophia/profile");
    assert.equal(list.body.facts.length, 2);
    const id = list.body.facts.find((f: ProfileFact) => f.key === "life.location").id;
    const edited = await call("PATCH", "/sophia/profile/" + id, { value: "Amman, Jordan", share: "deals" });
    assert.equal(edited.body.fact.value, "Amman, Jordan");
    assert.equal(edited.body.fact.source, "edit");
    assert.equal(edited.body.fact.share, "deals");
    assert.equal((await call("PATCH", "/sophia/profile/" + id, { value: "my password is x" })).status, 400);
    assert.equal((await call("DELETE", "/sophia/profile/" + id, undefined, "user-2")).status, 404);
    assert.equal((await call("DELETE", "/sophia/profile/" + id)).status, 200);
    assert.equal((await call("DELETE", "/sophia/profile")).body.deleted, 1);
    assert.equal((await call("GET", "/sophia/profile")).body.facts.length, 0);
  });
});
