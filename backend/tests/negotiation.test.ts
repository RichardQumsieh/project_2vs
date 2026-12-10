import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  DEFAULT_PERSONA, agentRespond, applyNegotiation, checkDelegation, encodeNegotiationPayload, humanMessage, nearestFittingSlot,
  nextTrust, parseNegotiationPayload, validateNegotiationMessage, validatePersona,
  type AgentPersona, type NegotiationThread,
} from "../src/agent-negotiation.js";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const AMMAN = 180;
let counter = 0;
const newId = () => "id_" + String(++counter).padStart(6, "0");
const persona = (patch: Partial<AgentPersona> = {}): AgentPersona => ({ ...DEFAULT_PERSONA, enabled: true, hours: { start: "09:00", end: "21:00" }, spendLimit: { amount: 50, currency: "USD" }, ...patch });
const terms = { title: "Dinner", slot: { start: "2026-12-11T17:00:00.000Z", end: "2026-12-11T19:00:00.000Z" }, price: { amount: 80, currency: "USD" }, place: "Rainbow St" };

function must(result: ReturnType<typeof applyNegotiation>): NegotiationThread {
  if (!result.ok) throw new Error(result.error);
  return result.thread;
}

describe("negotiation: shared file", () => {
  it("backend and mobile copies never drift", () => {
    assert.equal(read("../src/agent-negotiation.ts"), read("../../frontend/lib/agents/negotiation.ts"));
  });
});

describe("negotiation: protocol", () => {
  it("round-trips a payload and rejects junk", () => {
    const message = humanMessage(null, "proposal", terms, { now: "2026-12-10T10:00:00.000Z", newId, offsetMinutes: AMMAN });
    const parsed = parseNegotiationPayload(encodeNegotiationPayload(message));
    assert.deepEqual(parsed, message);
    assert.equal(parseNegotiationPayload("PM1NEG:{nope"), null);
    assert.equal(parseNegotiationPayload("PM1NEG:" + JSON.stringify({ ...message, kind: "steal" })), null);
    assert.equal(parseNegotiationPayload("PM1NEG:" + JSON.stringify({ ...message, terms: { ...terms, price: { amount: -1, currency: "USD" } } })), null);
    assert.equal(parseNegotiationPayload("hello"), null);
  });

  it("only a human approval can commit", () => {
    const base = { v: 1, id: "id_commit1", thread: "neg_thread1", kind: "commit", seq: 3, replyTo: "id_prev01", terms, at: "2026-12-10T10:00:00Z" };
    assert.equal(validateNegotiationMessage({ ...base, by: "agent", approval: { by: "human", at: "2026-12-10T10:00:00Z" } }).ok, false);
    assert.equal(validateNegotiationMessage({ ...base, by: "human" }).ok, false);
    assert.equal(validateNegotiationMessage({ ...base, by: "human", approval: { by: "human", at: "2026-12-10T10:00:00Z" } }).ok, true);
  });

  it("two agents reach agreement and both people commit", () => {
    const now = "2026-12-10T10:00:00.000Z";
    const proposal = humanMessage(null, "proposal", terms, { now, newId, offsetMinutes: AMMAN });
    let mine = must(applyNegotiation(null, "conv-a", proposal, true));
    let theirs = must(applyNegotiation(null, "conv-b", proposal, false));

    // Their agent: 80 USD is over its 50 limit and 22:00 is past its hours, so it counters.
    const counterMsg = agentRespond(persona(), theirs, theirs.entries[0], { now, newId, offsetMinutes: AMMAN });
    assert.equal(counterMsg?.kind, "counter");
    assert.equal(counterMsg?.terms.price?.amount, 50);
    assert.equal(counterMsg?.terms.slot?.start, "2026-12-12T06:00:00.000Z");
    theirs = must(applyNegotiation(theirs, "conv-b", counterMsg!, true));
    mine = must(applyNegotiation(mine, "conv-a", counterMsg!, false));

    // My agent (limit 100) accepts in principle; nothing is binding yet.
    const accept = agentRespond(persona({ spendLimit: { amount: 100, currency: "USD" } }), mine, mine.entries[1], { now, newId, offsetMinutes: AMMAN });
    assert.equal(accept?.kind, "accept");
    mine = must(applyNegotiation(mine, "conv-a", accept!, true));
    theirs = must(applyNegotiation(theirs, "conv-b", accept!, false));
    assert.equal(mine.status, "agreed");
    assert.equal(agentRespond(persona(), theirs, theirs.entries[2], { now, newId }), null, "agents never commit");

    const myCommit = humanMessage(mine, "commit", mine.agreed!, { now, newId });
    mine = must(applyNegotiation(mine, "conv-a", myCommit, true));
    theirs = must(applyNegotiation(theirs, "conv-b", myCommit, false));
    assert.equal(mine.status, "agreed");
    const theirCommit = humanMessage(theirs, "commit", theirs.agreed!, { now, newId });
    theirs = must(applyNegotiation(theirs, "conv-b", theirCommit, true));
    mine = must(applyNegotiation(mine, "conv-a", theirCommit, false));
    assert.equal(mine.status, "committed");
    assert.equal(theirs.status, "committed");
    assert.equal(applyNegotiation(mine, "conv-a", humanMessage(mine, "counter", terms, { now, newId }), true).ok, false, "closed threads stay closed");
  });

  it("rejects out-of-order and mismatched moves", () => {
    const now = "2026-12-10T10:00:00.000Z";
    const proposal = humanMessage(null, "proposal", terms, { now, newId });
    const thread = must(applyNegotiation(null, "c", proposal, false));
    assert.equal(applyNegotiation(thread, "c", humanMessage(thread, "accept", { ...terms, price: { amount: 1, currency: "USD" } }, { now, newId }), true).ok, false);
    assert.equal(applyNegotiation(thread, "c", humanMessage(thread, "commit", terms, { now, newId }), true).ok, false);
    assert.equal(applyNegotiation(thread, "other", humanMessage(thread, "accept", terms, { now, newId }), true).ok, false);
    const dup = applyNegotiation(thread, "c", proposal, false);
    assert.ok(dup.ok && dup.duplicate);
  });
});

describe("negotiation: delegation and trust", () => {
  it("escalates instead of looping or overspending", () => {
    const now = "2026-12-10T10:00:00.000Z";
    const thread = must(applyNegotiation(null, "c", humanMessage(null, "proposal", terms, { now, newId }), false));
    assert.equal(agentRespond(persona({ maxRounds: 0 }), thread, thread.entries[0], { now, newId, offsetMinutes: AMMAN })?.kind, "escalate");
    assert.equal(agentRespond(persona({ spendLimit: null }), thread, thread.entries[0], { now, newId, offsetMinutes: AMMAN })?.kind, "escalate");
    assert.equal(agentRespond(persona({ spendLimit: { amount: 500, currency: "JOD" } }), thread, thread.entries[0], { now, newId, offsetMinutes: AMMAN })?.kind, "escalate");
    assert.equal(agentRespond(persona({ trustEnabled: true, minTrust: 60 }), thread, thread.entries[0], { now, newId, trust: 40, offsetMinutes: AMMAN })?.kind, "escalate");
    assert.equal(agentRespond(persona({ enabled: false }), thread, thread.entries[0], { now, newId }), null);
    assert.equal(agentRespond(persona(), { ...thread, takenOver: true }, thread.entries[0], { now, newId }), null);
    const ok = checkDelegation(persona({ spendLimit: { amount: 100, currency: "USD" }, hours: { start: "09:00", end: "23:00" } }), terms, { offsetMinutes: AMMAN });
    assert.deepEqual(ok, { ok: true });
  });

  it("finds the next slot inside working hours", () => {
    const p = persona({ days: [1, 2, 3, 4, 5], hours: { start: "09:00", end: "17:00" } });
    // Saturday 12 Dec, 10:00 Amman → Monday 14 Dec at opening, 09:00 Amman (06:00Z)
    const slot = nearestFittingSlot(p, { start: "2026-12-12T07:00:00.000Z", end: "2026-12-12T08:00:00.000Z" }, AMMAN);
    assert.deepEqual(slot, { start: "2026-12-14T06:00:00.000Z", end: "2026-12-14T07:00:00.000Z" });
    assert.equal(nearestFittingSlot(p, { start: "2026-12-14T00:00:00.000Z", end: "2026-12-14T10:00:00.000Z" }, AMMAN), null);
  });

  it("sanitises personas and clamps trust", () => {
    const p = validatePersona({ enabled: true, name: "  Agent  ", hours: { start: "18:00", end: "09:00" }, days: [1, 1, 9], maxRounds: 99, minTrust: 300, spendLimit: { amount: 20, currency: "jod" } });
    assert.equal(p.name, "Agent");
    assert.deepEqual(p.hours, DEFAULT_PERSONA.hours);
    assert.deepEqual(p.days, [1]);
    assert.equal(p.maxRounds, 8);
    assert.equal(p.minTrust, 100);
    assert.deepEqual(p.spendLimit, { amount: 20, currency: "JOD" });
    let trust = nextTrust(null, "committed", "now");
    assert.equal(trust.score, 58);
    for (let i = 0; i < 5; i++) trust = nextTrust(trust, "broken", "now");
    assert.equal(trust.score, 0);
    assert.equal(trust.broken, 5);
  });
});
