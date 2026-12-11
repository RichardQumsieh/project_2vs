import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_PERSONA, applyNegotiation, humanMessage, type NegotiationMessage, type NegotiationThread } from "../../frontend/lib/agents/negotiation";
import { memoryKv } from "./living-store";
import { formatAgo, liveStatus, threadScenario, type LiveContext } from "./negotiation-live";
import { getThread, ingestNegotiation, pendingAgentReply, resetReplyClaimsForTests, resumeAgent, savePersona } from "./negotiation-store";

let n = 0;
const newId = () => "l_" + String(++n).padStart(6, "0");
const T0 = Date.parse("2026-12-11T10:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const terms = { title: "Dinner", price: { amount: 80, currency: "USD" } };
const ctx = (now: number, patch: Partial<LiveContext["myAgent"]> = {}): LiveContext => ({ now, peerName: "Lina", myAgent: { enabled: true, name: "Sophia", answerHumans: false, ...patch } });

function fold(thread: NegotiationThread | null, message: NegotiationMessage, fromMe: boolean) {
  const result = applyNegotiation(thread, "chat", message, fromMe);
  if (!result.ok) throw new Error(result.error);
  return result.thread;
}
function agentMove(thread: NegotiationThread, kind: NegotiationMessage["kind"], at: number, patch: Partial<NegotiationMessage> = {}): NegotiationMessage {
  const last = thread.entries[thread.entries.length - 1].message;
  return { v: 1, id: newId(), thread: thread.id, kind, seq: thread.entries.length, by: "agent", agentName: "Max", terms: last.terms, summary: kind, replyTo: last.id, at: iso(at), ...patch };
}

beforeEach(() => resetReplyClaimsForTests());

describe("live deal status", () => {
  it("shows whose turn it is, then 'waiting for their app', then stuck", () => {
    const proposal = humanMessage(null, "proposal", terms, { now: iso(T0), newId, goal: "Dinner before the trip" });
    const thread = fold(null, proposal, true);
    expect(liveStatus(thread, ctx(T0 + 20_000))).toMatchObject({ state: "negotiating", turn: "them" });
    const waiting = liveStatus(thread, ctx(T0 + 5 * 60_000));
    expect(waiting.state).toBe("their-turn");
    expect(waiting.reason).toContain("Waiting for Lina's app to open");
    expect(waiting.actions).toContain("nudge");
    const stuck = liveStatus(thread, ctx(T0 + 3 * 3_600_000));
    expect(stuck.state).toBe("stuck");
    expect(stuck.reason).toContain("3h ago");
    expect(threadScenario(thread)).toMatchObject({ title: "Dinner", goal: "Dinner before the trip", startedByMe: true });
  });

  it("explains the loop guard, used-up counters, pauses and agreement", () => {
    let thread = fold(null, humanMessage(null, "proposal", terms, { now: iso(T0), newId }), false);
    const loop = fold(thread, { ...agentMove(thread, "escalate", T0 + 1000), by: "agent", reason: "stuck on over your 50 USD limit" }, true);
    expect(liveStatus(loop, ctx(T0 + 2000))).toMatchObject({ state: "stuck", turn: "me" });
    expect(liveStatus(loop, ctx(T0 + 2000)).reason).toContain("Loop guard");
    const rounds = fold(thread, { ...agentMove(thread, "escalate", T0 + 1000), reason: "no deal after 3 rounds" }, true);
    expect(liveStatus(rounds, ctx(T0 + 2000)).reason).toContain("used all its counters");
    const paused = { ...thread, takenOver: true };
    expect(liveStatus(paused, ctx(T0 + 1000))).toMatchObject({ state: "paused" });
    expect(liveStatus(paused, ctx(T0 + 1000)).actions).toContain("resume");
    expect(liveStatus(thread, ctx(T0 + 1000, { enabled: false })).reason).toContain("Your agent is off");
    thread = fold(thread, agentMove(thread, "accept", T0 + 2000, { by: "agent" }), true);
    expect(liveStatus(thread, ctx(T0 + 3000))).toMatchObject({ state: "agreed", actions: ["commit", "cancel"] });
  });

  it("highlights a person stepping in and never shows a frozen 'negotiating'", () => {
    let thread = fold(null, humanMessage(null, "proposal", terms, { now: iso(T0), newId }), true);
    const counter = humanMessage(thread, "counter", { ...terms, price: { amount: 60, currency: "USD" } }, { now: iso(T0 + 60_000), newId });
    thread = fold(thread, counter, false);
    const status = liveStatus(thread, ctx(T0 + 61_000));
    expect(status.humanStepIn).toBe(true);
    expect(status.label).toBe("Lina stepped in");
    expect(status.reason).toContain("stepped in personally");
    const note = humanMessage(thread, "note", thread.entries[1].message.terms, { now: iso(T0 + 70_000), newId, text: "Can we do 7pm instead?" });
    thread = fold(thread, note, false);
    expect(liveStatus(thread, ctx(T0 + 71_000)).reason).toContain("Can we do 7pm instead?");
    expect(formatAgo(10_000)).toBe("just now");
    expect(formatAgo(125_000)).toBe("2m ago");
  });
});

describe("human intervention in the store", () => {
  it("pauses my agent after I step in, until I let it continue", async () => {
    const kv = memoryKv();
    await savePersona(kv, { ...DEFAULT_PERSONA, enabled: true, spendLimit: { amount: 40, currency: "USD" } });
    const proposal = humanMessage(null, "proposal", terms, { now: iso(T0), newId });
    const first = await ingestNegotiation(kv, "chat", proposal, false, T0);
    expect(first.reply?.kind).toBe("counter");
    await ingestNegotiation(kv, "chat", first.reply!, true, T0 + 1000);
    // I step in personally with my own counter: my agent pauses.
    const mine = humanMessage(first.thread && (await getThread(kv, proposal.thread)), "counter", { ...terms, price: { amount: 45, currency: "USD" } }, { now: iso(T0 + 2000), newId });
    const after = await ingestNegotiation(kv, "chat", mine, true, T0 + 2000);
    expect(after.thread?.takenOver).toBe(true);
    // Their agent counters back; mine stays quiet while paused.
    const theirs: NegotiationMessage = { ...mine, id: newId(), seq: 3, by: "agent", agentName: "Max", terms: { ...terms, price: { amount: 30, currency: "USD" } }, replyTo: mine.id, at: iso(T0 + 3000), summary: "Counter" };
    expect((await ingestNegotiation(kv, "chat", theirs, false, T0 + 3000)).reply).toBeNull();
    expect(await pendingAgentReply(kv, proposal.thread, { now: T0 + 4000 })).toBeNull();
    // "Let my agent continue": it answers the move it skipped (30 fits the 40 limit → accept).
    const resumed = await resumeAgent(kv, proposal.thread, T0 + 5000);
    expect(resumed?.kind).toBe("accept");
    expect((await getThread(kv, proposal.thread))?.takenOver).toBe(false);
    // And only once.
    expect(await pendingAgentReply(kv, proposal.thread, { now: T0 + 6000, force: true })).toBeNull();
  });

  it("treats the other person's own counter as authoritative unless my rules allow answering", async () => {
    const run = async (answerHumans: boolean) => {
      resetReplyClaimsForTests();
      const kv = memoryKv();
      await savePersona(kv, { ...DEFAULT_PERSONA, enabled: true, answerHumans, spendLimit: { amount: 40, currency: "USD" } });
      const proposal = humanMessage(null, "proposal", { title: "Coffee", price: { amount: 30, currency: "USD" } }, { now: iso(T0), newId });
      await ingestNegotiation(kv, "chat", proposal, true, T0);
      const thread = await getThread(kv, proposal.thread);
      const theirCounter = humanMessage(thread, "counter", { title: "Coffee", price: { amount: 90, currency: "USD" } }, { now: iso(T0 + 1000), newId });
      return (await ingestNegotiation(kv, "chat", theirCounter, false, T0 + 1000)).reply;
    };
    expect(await run(false)).toBeNull();
    expect((await run(true))?.kind).toBe("counter");
  });
});
