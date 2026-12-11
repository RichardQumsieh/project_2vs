import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_PERSONA, agentRespond, applyNegotiation, diffTerms, humanMessage, isHumanIntervention, parseNegotiationPayload,
  encodeNegotiationPayload, validateNegotiationMessage, validatePersona,
  type AgentPersona, type NegotiationMessage, type NegotiationThread,
} from "../src/agent-negotiation.js";

let counter = 0;
const newId = () => "hv_" + String(++counter).padStart(6, "0");
const now = "2026-12-11T10:00:00.000Z";
const persona = (patch: Partial<AgentPersona> = {}): AgentPersona => ({ ...DEFAULT_PERSONA, enabled: true, spendLimit: { amount: 50, currency: "USD" }, ...patch });
const coffee = { title: "Coffee", price: { amount: 30, currency: "USD" } };

function fold(thread: NegotiationThread | null, message: NegotiationMessage, fromMe: boolean): NegotiationThread {
  const result = applyNegotiation(thread, "chat", message, fromMe);
  if (!result.ok) throw new Error(result.error);
  return result.thread;
}

describe("negotiation: people stepping in", () => {
  it("a human counter is authoritative: no auto-counter unless the owner allows it", () => {
    let thread = fold(null, humanMessage(null, "proposal", coffee, { now, newId }), true);
    const theirs = humanMessage(thread, "counter", { ...coffee, price: { amount: 90, currency: "USD" } }, { now, newId });
    assert.equal(isHumanIntervention(theirs), true);
    thread = fold(thread, theirs, false);
    const entry = thread.entries[thread.entries.length - 1];
    assert.equal(agentRespond(persona(), thread, entry, { now, newId }), null);
    const allowed = agentRespond(persona({ answerHumans: true }), thread, entry, { now, newId });
    assert.equal(allowed?.kind, "counter");
    assert.equal(allowed?.by, "agent");
  });

  it("a person's opening proposal is still answered by the agent (that is how deals start)", () => {
    const thread = fold(null, humanMessage(null, "proposal", coffee, { now, newId }), false);
    assert.equal(isHumanIntervention(thread.entries[0].message), false);
    assert.equal(agentRespond(persona(), thread, thread.entries[0], { now, newId })?.kind, "accept");
  });

  it("notes are person-only free text that never change terms or status", () => {
    let thread = fold(null, humanMessage(null, "proposal", coffee, { now, newId, goal: "Catch up before Friday" }), true);
    assert.equal(thread.entries[0].message.goal, "Catch up before Friday");
    const note = humanMessage(thread, "note", coffee, { now, newId, text: "Could we make it Rainbow St?" });
    assert.equal(note.text, "Could we make it Rainbow St?");
    assert.equal(parseNegotiationPayload(encodeNegotiationPayload(note))?.text, note.text);
    thread = fold(thread, note, false);
    assert.equal(thread.status, "open");
    // The agent never answers a note.
    assert.equal(agentRespond(persona({ answerHumans: true }), thread, thread.entries[1], { now, newId }), null);
    assert.equal(validateNegotiationMessage({ ...note, by: "agent" }).ok, false);
    assert.equal(validateNegotiationMessage({ ...note, text: "" }).ok, false);
    // A goal only rides on a proposal.
    assert.equal(validateNegotiationMessage({ ...note, goal: "x" }).ok && "goal" in (validateNegotiationMessage({ ...note, goal: "x" }) as { message: object }).message, false);
  });

  it("diffs terms in plain words and keeps answerHumans off by default", () => {
    const changes = diffTerms(coffee, { ...coffee, price: { amount: 25, currency: "USD" }, place: "Jabal Amman" }, 180);
    assert.deepEqual(changes, [{ field: "price", from: "30 USD", to: "25 USD" }, { field: "place", to: "Jabal Amman" }]);
    assert.deepEqual(diffTerms(null, coffee), []);
    assert.equal(validatePersona({ enabled: true }).answerHumans, false);
    assert.equal(validatePersona({ enabled: true, answerHumans: true }).answerHumans, true);
  });
});
