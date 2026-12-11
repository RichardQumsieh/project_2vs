import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
  ROOM_PREFIX, applyRoomMessage, briefText, buildBrief, buildResearchPrompt, disclosableKnowledge, encodeRoomPayload, leakedPrivateIds,
  parseRoomPayload, planDisclosure, planResearchRound, researchRequest, roomStatus, validateRoomMessage,
  type DealRoom, type KnowledgeItem, type RoomMessage, type SharedKnowledge, type ShareRule,
} from "../src/agent-deal-room.js";
import { runResearch, SEARCH_UNCONFIGURED_NOTICE } from "../src/deal-room-research.js";
import type { SearchResult } from "../src/sophia-search.js";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const NOW = Date.parse("2026-12-11T10:00:00Z");
const at = (min: number) => new Date(NOW + min * 60_000).toISOString();
let n = 0;
const id = () => "m_" + String(++n).padStart(6, "0");

const SECRET = "My lowest acceptable salary is 1800 JOD and I am also interviewing at Zain";
const knowledge: KnowledgeItem[] = [
  { id: "k_private1", title: "Walk-away number", body: SECRET, tier: "private", updatedAt: at(0) },
  { id: "k_share01", title: "Team size", body: "The team has six engineers in Amman", tier: "shareable", updatedAt: at(0) },
  { id: "k_public1", title: "Office", body: "Office is in Abdali, hybrid three days a week", tier: "public", updatedAt: at(0) },
];

function env(kind: RoomMessage["kind"], agentId: string, extra: Record<string, unknown>, minute = 0): RoomMessage {
  const checked = validateRoomMessage({ v: 1, id: id(), room: "room_test0001", at: at(minute), agentId, agentName: agentId.toUpperCase(), role: agentId === "hr_agent" ? "HR" : agentId === "cand_agent" ? "Candidate" : "Hiring manager", kind, ...extra });
  if (!checked.ok) throw new Error(checked.error);
  return checked.message;
}
function apply(room: DealRoom | null, message: RoomMessage) {
  const result = applyRoomMessage(room, "conv-1", message);
  if (!result.ok) throw new Error(result.error);
  return result.room;
}
const openMsg = (maxRounds = 2) => env("open", "hr_agent", { open: { template: "hiring", goal: "Assess Lina for Senior Backend Engineer", subject: { name: "Lina Haddad", kind: "person" }, criteria: ["Relevant work experience", "Public work or portfolio", "Skills the role needs", "Professional references"], limits: { maxRounds, maxSearches: 6, deadline: at(60 * 48) } } });

function hiringRoom() {
  let room = apply(null, openMsg());
  room = apply(room, env("join", "mgr_agent", {}, 1));
  room = apply(room, env("join", "cand_agent", { isSubject: true }, 2));
  return room;
}

describe("deal rooms: shared file", () => {
  it("backend and mobile copies never drift", () => {
    assert.equal(read("../src/agent-deal-room.ts"), read("../../frontend/lib/agents/deal-room.ts"));
  });
});

describe("deal rooms: knowledge tiers", () => {
  const rules: ShareRule[] = [{ id: "r1", itemId: "*", scope: "room", target: "room_test0001", createdAt: at(0) }];
  it("never discloses private items, even if a rule or a tap names them", () => {
    const plan = planDisclosure(knowledge, [...rules, { id: "r2", itemId: "k_private1", scope: "contact", target: "conv-1", createdAt: at(0) }], { conversationId: "conv-1", roomId: "room_test0001", approvedIds: ["k_private1"] });
    assert.deepEqual(plan.withheld.map((k) => k.id), ["k_private1"]);
    assert.ok(!plan.send.some((k) => k.tier === "private"));
  });
  it("asks before shareable items go out, unless a standing rule covers the room or contact", () => {
    const none = planDisclosure(knowledge, [], { conversationId: "conv-1", roomId: "room_test0001" });
    assert.deepEqual(none.ask.map((k) => k.id), ["k_share01"]);
    assert.deepEqual(none.send.map((k) => k.id), ["k_public1"]);
    assert.deepEqual(planDisclosure(knowledge, rules, { conversationId: "conv-1", roomId: "room_test0001" }).ask, []);
    assert.deepEqual(planDisclosure(knowledge, rules, { conversationId: "conv-1", roomId: "room_other01" }).ask.map((k) => k.id), ["k_share01"]);
    const contact: ShareRule[] = [{ id: "r3", itemId: "k_share01", scope: "contact", target: "conv-1", createdAt: at(0) }];
    assert.deepEqual(planDisclosure(knowledge, contact, { conversationId: "conv-1" }).ask, []);
    assert.deepEqual(planDisclosure(knowledge, [], { conversationId: "conv-1", approvedIds: ["k_share01"] }).ask, []);
  });
  it("keeps private items out of the research request and the cloud prompt", () => {
    let room = hiringRoom();
    room = apply(room, env("consent", "cand_agent", { granted: true, approval: { by: "human", at: at(3) } }, 3));
    const plan = planResearchRound(room, "hr_agent", NOW + 5 * 60_000);
    assert.ok(plan.ok);
    if (!plan.ok) return;
    const shared = disclosableKnowledge(knowledge, rules, { conversationId: "conv-1", roomId: room.id });
    const request = researchRequest(room, plan, shared);
    const prompt = buildResearchPrompt(request, [{ url: "https://example.com/lina", title: "Lina on GitHub", snippet: "Backend projects" }]);
    for (const text of [JSON.stringify(request), prompt.system, prompt.user]) {
      assert.ok(!text.includes(SECRET), "private body leaked");
      assert.deepEqual(leakedPrivateIds(text, knowledge), []);
    }
    assert.ok(prompt.user.includes("six engineers"));
    // A forged private item smuggled into the request is dropped again by the prompt builder.
    const forged = { ...request, knowledge: [...request.knowledge, { title: "x", body: SECRET, tier: "private" } as unknown as SharedKnowledge] };
    assert.ok(!buildResearchPrompt(forged, []).user.includes(SECRET));
    assert.ok(!JSON.stringify(researchRequest(room, plan, forged.knowledge)).includes(SECRET));
    assert.deepEqual(leakedPrivateIds("fyi: " + SECRET.toUpperCase(), knowledge), ["k_private1"]);
    assert.deepEqual(leakedPrivateIds("quoting part: lowest acceptable salary is 1800 JOD and I am", knowledge), ["k_private1"]);
  });
});

describe("deal rooms: protocol", () => {
  it("round-trips payloads and stays under the size limit", () => {
    const message = openMsg();
    assert.deepEqual(parseRoomPayload(encodeRoomPayload(message)), message);
    assert.equal(parseRoomPayload(ROOM_PREFIX + "{bad"), null);
    assert.equal(parseRoomPayload(ROOM_PREFIX + "x".repeat(70_000)), null);
    assert.equal(validateRoomMessage({ ...message, kind: "findings", findings: [{ id: "f_1234", claim: "x", sourceUrl: "http://insecure.example", origin: "web" }] }).ok, false);
    assert.equal(validateRoomMessage({ ...message, kind: "consent", granted: true }).ok, false, "consent needs a human tap");
  });
  it("blocks web research about a person until the subject consents", () => {
    let room = hiringRoom();
    const finding = { id: "f_web00001", claim: "Lina maintains a popular open-source queue library", sourceUrl: "https://github.com/lina", confidence: "medium", signal: "supports", criterion: "Public work or portfolio", origin: "web" };
    assert.equal(applyRoomMessage(room, "conv-1", env("findings", "hr_agent", { findings: [finding] }, 4)).ok, false);
    assert.equal(planResearchRound(room, "hr_agent", NOW).ok, false);
    assert.equal(applyRoomMessage(room, "conv-1", env("consent", "mgr_agent", { granted: true, approval: { by: "human", at: at(3) } }, 3)).ok, false, "only the subject consents");
    room = apply(room, env("consent", "cand_agent", { granted: true, approval: { by: "human", at: at(3) } }, 3));
    room = apply(room, env("findings", "hr_agent", { findings: [finding] }, 4));
    assert.equal(room.findings.length, 1);
  });
  it("lets agents confirm or challenge others, and only the subject dispute", () => {
    let room = hiringRoom();
    room = apply(room, env("consent", "cand_agent", { granted: true, approval: { by: "human", at: at(3) } }, 3));
    room = apply(room, env("findings", "hr_agent", { findings: [{ id: "f_a0000001", claim: "Five years at Aramex as backend lead", sourceUrl: "https://example.com/a", confidence: "medium", signal: "supports", criterion: "Relevant work experience", origin: "web" }] }, 4));
    assert.equal(applyRoomMessage(room, "conv-1", env("review", "hr_agent", { review: { findingId: "f_a0000001", verdict: "confirm" } }, 5)).ok, false, "no self-review");
    assert.equal(applyRoomMessage(room, "conv-1", env("review", "mgr_agent", { review: { findingId: "f_a0000001", verdict: "dispute" } }, 5)).ok, false, "only subject disputes");
    room = apply(room, env("review", "mgr_agent", { review: { findingId: "f_a0000001", verdict: "challenge", note: "LinkedIn says three years" } }, 5));
    room = apply(room, env("review", "cand_agent", { review: { findingId: "f_a0000001", verdict: "dispute", note: "It was four years", sourceUrl: "https://example.com/cv" } }, 6));
    room = apply(room, env("findings", "cand_agent", { findings: [{ id: "f_s0000001", claim: "Reference letter from Aramex CTO", sourceUrl: null, confidence: "high", signal: "supports", criterion: "Relevant work experience", origin: "subject" }] }, 7));
    assert.equal(applyRoomMessage(room, "conv-1", env("findings", "hr_agent", { findings: [{ id: "f_s0000002", claim: "x", sourceUrl: null, origin: "subject" }] }, 7)).ok, false);
    const brief = buildBrief(room, NOW + 10 * 60_000);
    assert.equal(brief.disagreements.length, 1);
    assert.deepEqual(brief.disagreements[0].sides.map((s) => s.position), ["added", "challenge", "dispute"]);
    assert.ok(brief.openQuestions.some((q) => q.startsWith("No evidence yet: Public work")));
  });
});

describe("deal rooms: bounded research", () => {
  it("guards against loops, repeats and over-budget rounds", () => {
    let room = hiringRoom();
    room = apply(room, env("consent", "cand_agent", { granted: true, approval: { by: "human", at: at(3) } }, 3));
    const first = planResearchRound(room, "hr_agent", NOW);
    assert.ok(first.ok && first.queries.length === 3 && first.round === 1);
    if (!first.ok) return;
    assert.equal(planResearchRound(room, "cand_agent", NOW).ok, false, "the subject doesn't research");
    room = apply(room, env("round", "hr_agent", { round: { round: 1, queries: first.queries, added: 0 } }, 4));
    const again = planResearchRound(room, "hr_agent", NOW);
    assert.equal(again.ok, false, "no back-to-back rounds without anyone else moving");
    const second = planResearchRound(room, "mgr_agent", NOW);
    assert.ok(second.ok);
    if (!second.ok) return;
    assert.ok(!second.queries.some((q) => first.queries.includes(q)), "never repeats a query");
    room = apply(room, env("round", "mgr_agent", { round: { round: 2, queries: second.queries, added: 0 } }, 5));
    assert.equal(roomStatus(room, NOW).status, "limit");
    assert.equal(applyRoomMessage(room, "conv-1", env("round", "hr_agent", { round: { round: 3, queries: ["x"], added: 0 } }, 6)).ok, false);
    assert.equal(planResearchRound(room, "hr_agent", NOW).ok, false);
    assert.equal(roomStatus(hiringRoom(), Date.parse(at(60 * 49))).status, "limit", "deadline ends the room");
  });
  it("stops after two empty rounds", () => {
    let room = apply(null, env("open", "hr_agent", { open: { template: "used-car", goal: "Check a 2018 Corolla", subject: { name: "2018 Toyota Corolla", kind: "thing" }, criteria: ["Known faults for this model", "Recalls", "Running costs", "Fair price"], limits: { maxRounds: 6, maxSearches: 24, deadline: at(600) } } }));
    room = apply(room, env("join", "mgr_agent", {}, 1));
    room = apply(room, env("round", "hr_agent", { round: { round: 1, queries: ["a"], added: 0 } }, 2));
    room = apply(room, env("round", "mgr_agent", { round: { round: 2, queries: ["b"], added: 0 } }, 3));
    const plan = planResearchRound(room, "hr_agent", NOW);
    assert.ok(!plan.ok && /stalled/.test(plan.reason));
  });
});

describe("deal rooms: meeting brief", () => {
  it("is identical on every phone and never records a decision", () => {
    const base = hiringRoom();
    const consent = env("consent", "cand_agent", { granted: true, approval: { by: "human", at: at(3) } }, 3);
    const a = env("findings", "hr_agent", { findings: [{ id: "f_b0000001", claim: "Led a payments migration", sourceUrl: "https://example.com/b", confidence: "high", signal: "supports", criterion: "Relevant work experience", origin: "web" }] }, 4);
    const b = env("findings", "mgr_agent", { findings: [{ id: "f_c0000001", claim: "Left two jobs within six months", sourceUrl: "https://example.com/c", confidence: "medium", signal: "concern", criterion: "Relevant work experience", origin: "web" }] }, 5);
    const done1 = env("complete", "hr_agent", {}, 6);
    const done2 = env("complete", "mgr_agent", {}, 7);
    const phone1 = [consent, a, b, done1, done2].reduce((room, m) => apply(room, m), base);
    const phone2 = [consent, b, a, done2, done1].reduce((room, m) => apply(room, m), base);
    assert.equal(roomStatus(phone1, NOW).status, "complete");
    const brief1 = buildBrief(phone1, NOW);
    const brief2 = buildBrief(phone2, NOW);
    assert.deepEqual(brief1, brief2);
    assert.equal(brief1.requirements[0].status, "mixed");
    assert.equal(brief1.redFlags.length, 1);
    assert.equal(brief1.sources.length, 2);
    const keys = JSON.stringify(Object.keys(brief1));
    assert.ok(!/decision|verdict|recommend|hire/i.test(keys));
    const text = briefText(brief1);
    assert.ok(text.includes("people in this room decide"));
    assert.ok(!/\b(hire|reject|recommend)\b/i.test(text.replace(brief1.goal, "")));
  });
});

const fakeSearch = (urls: string[]) => async (input: { query: string }): Promise<SearchResult> => ({
  kind: "web", query: input.query, provider: "brave", summary: null, approximateMetrics: false,
  items: urls.map((url, i) => ({ title: "Result " + i, url, source: "example.com", publishedAt: null, snippet: "snippet for " + input.query })),
});
const baseRequest = {
  roomId: "room_test0001", template: "used-car" as const, goal: "Check a car", subject: { name: "2018 Toyota Corolla", kind: "thing" as const }, consent: false,
  criteria: ["Recalls"], queries: ["2018 Toyota Corolla Recalls"], knownUrls: ["https://example.com/known"], knowledge: [],
};

describe("deal rooms: research engine", () => {
  it("degrades clearly when web search isn't configured", async () => {
    const result = await runResearch(baseRequest, { searchAvailable: () => false, search: fakeSearch([]) });
    assert.equal(result.degraded, "search_unconfigured");
    assert.equal(result.notice, SEARCH_UNCONFIGURED_NOTICE);
    assert.equal(result.findings.length, 0);
  });
  it("refuses research about a person without consent", async () => {
    await assert.rejects(runResearch({ ...baseRequest, subject: { name: "Lina", kind: "person" } }, { searchAvailable: () => true, search: fakeSearch(["https://example.com/x"]) }), /consent/);
  });
  it("drops findings whose URL the search never returned, and skips known sources", async () => {
    const result = await runResearch(baseRequest, {
      searchAvailable: () => true,
      search: fakeSearch(["https://example.com/known", "https://nhtsa.example/recall"]),
      complete: async () => JSON.stringify({ findings: [
        { claim: "Airbag recall in 2019", url: "https://nhtsa.example/recall", confidence: "high", signal: "concern", criterion: "Recalls" },
        { claim: "Made-up claim", url: "https://invented.example/fake", confidence: "high", signal: "supports" },
      ] }),
    });
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].sourceUrl, "https://nhtsa.example/recall");
    assert.equal(result.findings[0].origin, "web");
  });
  it("falls back to raw, low-confidence results without the model", async () => {
    const result = await runResearch(baseRequest, { searchAvailable: () => true, search: fakeSearch(["https://example.com/r1"]) });
    assert.equal(result.degraded, "model_unavailable");
    assert.equal(result.findings[0].confidence, "low");
    assert.equal(result.findings[0].criterion, "Recalls");
  });
});

describe("deal rooms: routes", () => {
  it("checks sign-in, rejects private knowledge and missing consent, and degrades without search", async () => {
    process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
    process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
    process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
    process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
    const { dealRoomRoutes } = await import("../src/routes/deal-rooms.js");
    const app = Fastify();
    await app.register(dealRoomRoutes, {
      requireUser: (async (request: { headers: Record<string, unknown> }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
        if (request.headers["x-test-user"] !== "u1") { reply.code(401).send({ error: "Sign in" }); return null; }
        return { sub: "u1" };
      }) as never,
      modelConfig: {},
      search: { provider: "off" },
    });
    const headers = { "x-test-user": "u1" };
    assert.equal((await app.inject({ method: "POST", url: "/deal-rooms/research", payload: baseRequest })).statusCode, 401);
    const priv = await app.inject({ method: "POST", url: "/deal-rooms/research", headers, payload: { ...baseRequest, knowledge: [{ title: "x", body: SECRET, tier: "private" }] } });
    assert.equal(priv.statusCode, 400);
    const person = await app.inject({ method: "POST", url: "/deal-rooms/research", headers, payload: { ...baseRequest, subject: { name: "Lina", kind: "person" } } });
    assert.equal(person.statusCode, 403);
    const ok = await app.inject({ method: "POST", url: "/deal-rooms/research", headers, payload: baseRequest });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().degraded, "search_unconfigured");
    const caps = await app.inject({ method: "GET", url: "/deal-rooms/capabilities", headers });
    assert.deepEqual(caps.json(), { search: false, model: false });
    await app.close();
  });
});
