import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
  GROUP_PREFIX, GROUP_TIMEOUTS, aggregate, applyGroupMessage, buildBallot, buildProposal, buildSlots, encodeGroupPayload, groupLive, mergePrefs,
  parseGroupPayload, prefsFromFacts, scoreSlot, scoreVenue, shouldBallot, shouldPropose, validateGroupMessage, validateGroupPrefs, DEFAULT_GROUP_PREFS,
  type Ballot, type GroupMessage, type GroupPlan, type GroupPlanSpec, type OptionScore,
} from "../src/agent-consensus.js";
import { parseVenues, suggestVenues } from "../src/group-venues.js";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const NOW = Date.parse("2026-12-11T10:00:00Z");
const at = (min: number) => new Date(NOW + min * 60_000).toISOString();
let n = 0;
const mid = () => "gm_" + String(++n).padStart(8, "0");
const CONV = "conv_test01";
const PLAN = "grp_test000001";
const members = [{ userId: "u_alice", name: "Alice" }, { userId: "u_bilal", name: "Bilal" }, { userId: "u_carla", name: "Carla" }];
const name = (id: string) => members.find((m) => m.userId === id)?.name ?? "X";

const spec: GroupPlanSpec = {
  title: "Dinner Friday", goal: "budget-friendly", budget: { amount: 15, currency: "JOD" }, members,
  slots: [
    { id: "s_1900", start: "2026-12-18T16:00:00.000Z", end: "2026-12-18T18:00:00.000Z" },
    { id: "s_2000", start: "2026-12-18T17:00:00.000Z", end: "2026-12-18T19:00:00.000Z" },
    { id: "s_2100", start: "2026-12-18T18:00:00.000Z", end: "2026-12-18T20:00:00.000Z" },
  ],
  venues: [
    { id: "v_pasta", name: "Pasta Corner", tags: ["italian", "vegetarian-friendly"], perPerson: { amount: 12, currency: "JOD" }, origin: "member" },
    { id: "v_steak", name: "Prime Steakhouse", tags: ["steakhouse", "grill"], perPerson: { amount: 14, currency: "JOD" }, origin: "member" },
    { id: "v_lux", name: "Sky Lounge", tags: ["rooftop", "bar"], perPerson: { amount: 40, currency: "JOD" }, origin: "member" },
  ],
  ballotDeadline: at(10),
};

function msg(raw: Record<string, unknown>): GroupMessage {
  const checked = validateGroupMessage({ v: 1, id: mid(), plan: PLAN, fromName: name(String(raw.from)), ...raw });
  if (!checked.ok) throw new Error(checked.error);
  return checked.message;
}
function fold(messages: GroupMessage[], start: GroupPlan | null = null) {
  let plan = start;
  for (const m of messages) {
    const result = applyGroupMessage(plan, CONV, m);
    if (!result.ok) throw new Error(result.error);
    plan = result.plan;
  }
  return plan!;
}
const open = () => msg({ kind: "open", by: "human", from: "u_alice", at: at(0), spec });
const ballot = (from: string, slots: Record<string, OptionScore>, venues: Record<string, OptionScore>, minute = 1, round = 1) =>
  msg({ kind: "ballot", by: "agent", from, at: at(minute), ballot: { round, slots, venues } satisfies Ballot });
const vote = (from: string, approve: boolean, round: number, minute: number, extra: Record<string, unknown> = {}) =>
  msg({ kind: "vote", by: "human", from, at: at(minute), vote: { round, approve, ...extra }, approval: { by: "human", at: at(minute) } });

describe("group consensus spec", () => {
  it("is mirrored byte-for-byte on web/mobile", () => {
    assert.equal(read("../src/agent-consensus.ts"), read("../../frontend/lib/agents/consensus.ts"));
  });

  it("round-trips payloads and rejects bad or forged moves", () => {
    const m = open();
    const text = encodeGroupPayload(m);
    assert.ok(text.startsWith(GROUP_PREFIX));
    assert.deepEqual(parseGroupPayload(text), m);
    assert.equal(parseGroupPayload("PM1GRP:{nope"), null);
    // Agents can't vote, people can't forge ballots, votes need a human approval.
    assert.equal(validateGroupMessage({ v: 1, id: mid(), plan: PLAN, from: "u_bilal", at: at(1), by: "agent", kind: "vote", vote: { round: 1, approve: true }, approval: { by: "human", at: at(1) } }).ok, false);
    assert.equal(validateGroupMessage({ v: 1, id: mid(), plan: PLAN, from: "u_bilal", at: at(1), by: "human", kind: "vote", vote: { round: 1, approve: true } }).ok, false);
    assert.equal(validateGroupMessage({ v: 1, id: mid(), plan: PLAN, from: "u_bilal", at: at(1), by: "human", kind: "ballot", ballot: { round: 1, slots: {}, venues: {} } }).ok, false);
    assert.equal(validateGroupMessage({ v: 1, id: mid(), plan: PLAN, from: "u_zed", at: at(0), by: "human", kind: "open", spec }).ok, false, "organiser must be a member");
    assert.equal(validateGroupMessage({ v: 1, id: mid(), plan: PLAN, from: "u_alice", at: at(0), by: "human", kind: "open", spec: { ...spec, members: [members[0]] } }).ok, false);
  });
});

describe("aggregation", () => {
  it("maximises the minimum satisfaction and respects vetoes and the plan budget", () => {
    const plan = fold([
      open(),
      ballot("u_alice", { s_1900: { s: 1 }, s_2000: { s: 0.8 }, s_2100: { s: 0.6 } }, { v_pasta: { s: 0.7 }, v_steak: { s: 1 }, v_lux: { s: 1 } }),
      ballot("u_bilal", { s_1900: { s: 0, veto: true, why: "busy" }, s_2000: { s: 0.7 }, s_2100: { s: 1 } }, { v_pasta: { s: 0.8 }, v_steak: { s: 0.9 }, v_lux: { s: 1 } }),
      ballot("u_carla", { s_1900: { s: 1 }, s_2000: { s: 0.9 }, s_2100: { s: 0.5 } }, { v_pasta: { s: 0.9 }, v_steak: { s: 0, veto: true, why: "diet" }, v_lux: { s: 1 } }),
    ]);
    const result = aggregate(plan);
    assert.equal(result.compromise, false);
    assert.deepEqual([result.best?.slotId, result.best?.venueId], ["s_2000", "v_pasta"]);
    assert.ok(result.combos.filter((c) => c.venueId === "v_lux").every((c) => !c.feasible && c.blockedBy === "budget"), "over the plan budget is a hard no");
    assert.ok(result.combos.filter((c) => c.slotId === "s_1900").every((c) => !c.feasible), "a busy member vetoes the slot");
    assert.ok(result.combos.filter((c) => c.venueId === "v_steak").every((c) => !c.feasible));
    // A utilitarian sum would pick 19:00 for Alice and Carla; max-min doesn't leave Bilal out.
    const proposal = buildProposal(plan)!;
    assert.deepEqual(proposal.budget, { amount: 12, currency: "JOD" });
    assert.deepEqual(proposal.pending, []);
    assert.equal(proposal.conflicts.length, 0);
  });

  it("counts silent members as pending and offers the least-blocking compromise when nothing fits everyone", () => {
    const plan = fold([
      open(),
      ballot("u_alice", { s_1900: { s: 1 }, s_2000: { s: 0, veto: true }, s_2100: { s: 0, veto: true } }, {}),
      ballot("u_bilal", { s_1900: { s: 0, veto: true }, s_2000: { s: 1 }, s_2100: { s: 1 } }, {}),
    ]);
    const result = aggregate(plan);
    assert.deepEqual(result.pending, ["u_carla"]);
    assert.equal(result.compromise, true);
    assert.equal(result.best?.vetoes.length, 1);
    assert.notEqual(result.best?.venueId, "v_lux", "a compromise never breaks the plan budget");
    assert.equal(buildProposal(plan)!.conflicts.length, 1);
  });

  it("treats options a member has not scored as neutral", () => {
    const plan = fold([open(), ballot("u_alice", { s_2000: { s: 1 } }, {})]);
    const combo = aggregate(plan).combos.find((c) => c.slotId === "s_1900" && c.venueId === "v_pasta")!;
    assert.equal(combo.perMember.u_alice, 0.5);
  });
});

describe("state machine", () => {
  const scores = { s_1900: { s: 0.9 }, s_2000: { s: 0.8 }, s_2100: { s: 0.7 } };
  const venues = { v_pasta: { s: 0.9 }, v_steak: { s: 0.6 }, v_lux: { s: 0.5 } };
  const collected = () => fold([open(), ballot("u_alice", scores, venues), ballot("u_bilal", scores, venues), ballot("u_carla", scores, venues, 2)]);

  it("collects, proposes once, and only agrees when every member approves by hand", () => {
    let plan = collected();
    assert.equal(plan.status, "collecting");
    assert.equal(shouldPropose(plan, "u_alice", NOW + 2 * 60_000 + 1), true, "organiser proposes as soon as all answered");
    assert.equal(shouldPropose(plan, "u_bilal", Date.parse(at(2)) + 1000), false, "others wait for the organiser");
    assert.equal(shouldPropose(plan, "u_bilal", Date.parse(at(2)) + GROUP_TIMEOUTS.takeoverMs), true, "then take over");
    const proposal = buildProposal(plan)!;
    plan = fold([msg({ kind: "proposal", by: "agent", from: "u_alice", at: at(3), proposal })], plan);
    assert.equal(plan.status, "proposed");
    assert.equal(applyGroupMessage(plan, CONV, msg({ kind: "proposal", by: "agent", from: "u_bilal", at: at(3), proposal })).ok, false, "one proposal per round");
    assert.equal(applyGroupMessage(plan, CONV, ballot("u_bilal", scores, venues, 4)).ok, false, "scoring is over");
    plan = fold([vote("u_alice", true, 1, 4), vote("u_bilal", true, 1, 5)], plan);
    assert.equal(plan.status, "proposed");
    assert.equal(groupLive(plan, Date.parse(at(5))).headline, "2 of 3 approved");
    const done = applyGroupMessage(plan, CONV, vote("u_carla", true, 1, 6));
    assert.ok(done.ok && done.plan.status === "agreed" && done.changed === "agreed");
  });

  it("a decline triggers exactly one re-plan that avoids the declined part", () => {
    let plan = collected();
    const first = buildProposal(plan)!;
    assert.deepEqual([first.slotId, first.venueId], ["s_1900", "v_pasta"]);
    plan = fold([msg({ kind: "proposal", by: "agent", from: "u_alice", at: at(3), proposal: first }), vote("u_alice", true, 1, 4)], plan);
    const declined = applyGroupMessage(plan, CONV, vote("u_carla", false, 1, 5, { part: "time", reason: "I land at 7" }));
    assert.ok(declined.ok && declined.changed === "replan");
    plan = declined.plan;
    assert.equal(plan.status, "collecting");
    assert.equal(plan.round, 2);
    assert.deepEqual(plan.votes, {}, "approvals reset for the new proposal");
    assert.equal(shouldBallot(plan, "u_carla"), true, "the decliner's agent re-scores");
    assert.equal(shouldBallot(plan, "u_bilal"), false, "others' scores carry over");
    const second = buildProposal(plan)!;
    assert.equal(second.round, 2);
    assert.notEqual(second.slotId, "s_1900");
    assert.equal(second.venueId, "v_pasta");
    assert.equal(shouldPropose(plan, "u_alice", Date.parse(at(5))), true, "all ballots carried over: propose now");
    plan = fold([msg({ kind: "proposal", by: "agent", from: "u_alice", at: at(6), proposal: second })], plan);
    assert.equal(applyGroupMessage(plan, CONV, vote("u_alice", true, 1, 7)).ok, false, "stale round votes are refused");
    const failed = applyGroupMessage(plan, CONV, vote("u_bilal", false, 2, 7, { part: "place" }));
    assert.ok(failed.ok && failed.plan.status === "failed", "only one re-plan");
  });

  it("waits for silent agents until the deadline, then proposes without them", () => {
    const plan = fold([open(), ballot("u_alice", scores, venues)]);
    assert.equal(shouldPropose(plan, "u_alice", Date.parse(at(5))), false);
    assert.equal(groupLive(plan, Date.parse(at(5))).members.find((m) => m.userId === "u_bilal")?.state, "scoring");
    assert.equal(shouldPropose(plan, "u_alice", Date.parse(at(10))), true);
    assert.equal(groupLive(plan, Date.parse(at(11))).members.find((m) => m.userId === "u_bilal")?.state, "pending");
    assert.deepEqual(buildProposal(plan)!.pending, ["u_bilal", "u_carla"]);
  });

  it("refuses outsiders, duplicates, other chats and cancels from non-organisers", () => {
    const plan = fold([open()]);
    assert.equal(applyGroupMessage(plan, CONV, msg({ kind: "ballot", by: "agent", from: "u_zed", at: at(1), ballot: { round: 1, slots: {}, venues: {} } })).ok, false);
    assert.equal(applyGroupMessage(plan, "other", ballot("u_bilal", scores, venues)).ok, false);
    const b = ballot("u_bilal", scores, venues);
    const once = fold([b], plan);
    const again = applyGroupMessage(once, CONV, b);
    assert.ok(again.ok && again.duplicate);
    assert.equal(applyGroupMessage(plan, CONV, msg({ kind: "cancel", by: "human", from: "u_bilal", at: at(1) })).ok, false);
    const cancelled = fold([msg({ kind: "cancel", by: "human", from: "u_alice", at: at(1) })], plan);
    assert.equal(cancelled.status, "cancelled");
  });

  it("new places make agents re-score", () => {
    let plan = fold([open(), ballot("u_bilal", scores, venues)]);
    assert.equal(shouldBallot(plan, "u_bilal"), false);
    plan = fold([msg({ kind: "venues", by: "human", from: "u_carla", at: at(2), venues: [{ id: "v_falafel", name: "Falafel Spot", origin: "member" }] })], plan);
    assert.equal(plan.venues.at(-1)?.addedBy, "u_carla");
    assert.equal(shouldBallot(plan, "u_bilal"), true);
  });
});

describe("member agent", () => {
  it("learns diet, likes, budget and area from facts", () => {
    const learned = prefsFromFacts([
      { label: "Diet", value: "I'm vegetarian and allergic to peanuts" },
      { label: "Favourite food", value: "I love Italian and sushi" },
      { label: "Food", value: "I hate seafood" },
      { label: "Dinner budget", value: "Around 20 JOD per person for a dinner out" },
      { label: "Location", value: "Abdoun, Amman" },
      { label: "Habits", value: "Total night owl" },
    ]);
    assert.ok(learned.diet?.includes("vegetarian"));
    assert.ok(learned.diet?.includes("no-peanut"));
    assert.ok(learned.likes?.includes("italian") && learned.likes.includes("sushi"));
    assert.ok(learned.dislikes?.includes("seafood"));
    assert.deepEqual(learned.budgetCap, { amount: 20, currency: "JOD" });
    assert.equal(learned.area, "Abdoun, Amman");
    assert.deepEqual(learned.times, ["evening", "late"]);
    const merged = mergePrefs({ ...DEFAULT_GROUP_PREFS, budgetCap: { amount: 10, currency: "JOD" }, likes: ["seafood"] }, learned);
    assert.deepEqual(merged.budgetCap, { amount: 10, currency: "JOD" }, "explicit settings win");
    assert.ok(!merged.dislikes.includes("seafood"));
    assert.deepEqual(validateGroupPrefs({ diet: ["Halal", 3], times: ["evening", "noon"], offDays: [5, 9] }).diet, ["halal"]);
  });

  it("scores from the calendar and preferences, and shares only scores", () => {
    const prefs = { ...DEFAULT_GROUP_PREFS, budgetCap: { amount: 13, currency: "JOD" }, diet: ["vegetarian"], likes: ["italian"], times: ["evening" as const] };
    const busy = [{ start: "2026-12-18T15:30:00.000Z", end: "2026-12-18T16:30:00.000Z" }];
    assert.deepEqual(scoreSlot(spec.slots[0], { prefs, busy, offsetMinutes: 180 }), { s: 0, veto: true, why: "busy" });
    assert.equal(scoreSlot(spec.slots[1], { prefs, busy, offsetMinutes: 180 }).why, "pref-time");
    assert.equal(scoreVenue(spec.venues[1], { prefs }).why, "over-budget");
    assert.equal(scoreVenue({ ...spec.venues[1], perPerson: undefined }, { prefs }).why, "diet");
    assert.equal(scoreVenue(spec.venues[0], { prefs }).why, "like");
    const plan = fold([open()]);
    const ballotOut = buildBallot({ plan, me: "u_bilal", prefs, busy, offsetMinutes: 180 });
    const wire = JSON.stringify(ballotOut);
    assert.ok(!wire.includes("13") && !wire.includes("vegetarian") && !wire.includes("italian"), "no preferences on the wire");
    assert.equal(ballotOut.slots.s_1900.veto, true);
  });

  it("builds evenly spread slots in the organiser's local time", () => {
    const slots = buildSlots({ dates: ["2026-12-18"], from: "18:00", to: "23:00", durationMinutes: 120, offsetMinutes: 180 });
    assert.deepEqual(slots.map((s) => s.start), ["2026-12-18T15:00:00.000Z", "2026-12-18T16:00:00.000Z", "2026-12-18T17:00:00.000Z", "2026-12-18T18:00:00.000Z"]);
    const many = buildSlots({ dates: ["2026-12-18", "2026-12-19", "2026-12-20"], from: "08:00", to: "22:00", durationMinutes: 60, stepMinutes: 30, offsetMinutes: 0 });
    assert.equal(many.length, 12);
    assert.equal(buildSlots({ dates: ["2026-12-18"], from: "20:00", to: "21:00", durationMinutes: 180, offsetMinutes: 0 }).length, 1);
    assert.equal(buildSlots({ dates: ["2026-12-10"], from: "18:00", to: "20:00", durationMinutes: 60, offsetMinutes: 0, now: NOW }).length, 0, "no past slots");
  });
});

describe("place ideas", () => {
  const searchItems = [{ title: "Pasta Corner Amman", url: "https://example.com/pasta", source: "x", publishedAt: null, snippet: "Cheap Italian" }];
  it("keeps only URLs the search returned and degrades without a model", async () => {
    const venues = parseVenues(JSON.stringify({ venues: [{ name: "Pasta Corner", url: "https://example.com/pasta", tags: ["Italian"], perPerson: { amount: 9, currency: "jod" } }, { name: "Fake", url: "https://evil.example/x" }] }), new Set(["https://example.com/pasta"]), "web", () => 0.1);
    assert.equal(venues[0].url, "https://example.com/pasta");
    assert.deepEqual(venues[0].tags, ["italian"]);
    assert.equal(venues[1].url, undefined);
    const none = await suggestVenues({ title: "Dinner" }, { searchAvailable: () => true, search: async () => { throw new Error("unused"); } });
    assert.equal(none.mode, "none");
    assert.equal(none.venues.length, 0);
    const web = await suggestVenues({ title: "Dinner", area: "Amman" }, {
      searchAvailable: () => true,
      search: async (input) => ({ kind: "web", query: input.query, provider: "brave", items: searchItems, summary: null } as never),
      complete: async ({ user }) => { assert.ok(user.includes("example.com/pasta")); return JSON.stringify({ venues: [{ name: "Pasta Corner", url: "https://example.com/pasta" }] }); },
    });
    assert.equal(web.mode, "web");
    assert.equal(web.venues[0].origin, "web");
  });

  it("route requires sign-in and validates input", async () => {
    process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
    process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
    process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
    process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
    const { groupPlanRoutes } = await import("../src/routes/group-plans.js");
    const app = Fastify();
    await app.register(groupPlanRoutes, {
      requireUser: (async (request: { headers: Record<string, unknown> }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
        if (request.headers["x-test-user"] !== "u1") { reply.code(401).send({ error: "Sign in" }); return null; }
        return { sub: "u1" };
      }) as never,
      modelConfig: {} as never,
      deps: { searchAvailable: () => false, complete: async () => JSON.stringify({ venues: [{ name: "Hashem", tags: ["falafel"] }] }) },
    });
    assert.equal((await app.inject({ method: "POST", url: "/group-plans/venues", payload: { title: "Dinner" } })).statusCode, 401);
    assert.equal((await app.inject({ method: "POST", url: "/group-plans/venues", headers: { "x-test-user": "u1" }, payload: { title: "" } })).statusCode, 400);
    const ok = await app.inject({ method: "POST", url: "/group-plans/venues", headers: { "x-test-user": "u1" }, payload: { title: "Dinner", budget: { amount: 10, currency: "jod" } } });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().mode, "model");
    assert.equal(ok.json().venues[0].name, "Hashem");
    await app.close();
  });
});
