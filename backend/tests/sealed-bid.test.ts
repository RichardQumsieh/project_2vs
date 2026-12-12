import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  encodeSealedPayload, idealOutcome, ladderPoints, parseSealedPayload, sealedConclude, sealedFinish, sealedOpen, sealedReply,
  type SealedLadder, type SealedRole,
} from "../src/agent-sealed-bid.js";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const ladder: SealedLadder = { low: 300, high: 500, currency: "USD" };
const now = "2026-12-12T10:00:00.000Z";

async function run(initiator: SealedRole, payerMax: number, payeeMin: number) {
  const limits = { payer: payerMax, payee: payeeMin };
  const other: SealedRole = initiator === "payer" ? "payee" : "payer";
  const a = await sealedOpen({ session: "sb_session1", thread: "neg_thread1", role: initiator, limit: limits[initiator], ladder, now });
  const openWire = parseSealedPayload(encodeSealedPayload(a.message));
  assert.ok(openWire);
  const b = await sealedReply(openWire, { role: other, limit: limits[other], now });
  const replyWire = parseSealedPayload(encodeSealedPayload(b.message));
  assert.ok(replyWire);
  const fin = await sealedFinish(a.state, replyWire, now);
  const finWire = parseSealedPayload(encodeSealedPayload(fin.message));
  assert.ok(finWire);
  const responder = sealedConclude(b.state, finWire);
  return { initiator: fin.outcome, responder, wires: [encodeSealedPayload(a.message), encodeSealedPayload(b.message), encodeSealedPayload(fin.message)] };
}

describe("sealed bids: shared file", () => {
  it("backend and web/mobile copies never drift", () => {
    assert.equal(read("../src/agent-sealed-bid.ts"), read("../../frontend/lib/agents/sealed-bid.ts"));
  });
});

describe("sealed bids: protocol", () => {
  it("settles at the midpoint when both limits allow it", async () => {
    const r = await run("payer", 450, 350);
    assert.deepEqual(r.initiator, { deal: true, price: 400, currency: "USD", atMidpoint: true });
    assert.deepEqual(r.responder, r.initiator);
  });

  it("settles at the binding side's limit (rounded in its favour)", async () => {
    const r = await run("payee", 383, 320);
    assert.deepEqual(r.initiator, { deal: true, price: 380, currency: "USD", atMidpoint: false });
    assert.deepEqual(r.responder, r.initiator);
    const s = await run("payer", 470, 437);
    assert.deepEqual(s.initiator, { deal: true, price: 440, currency: "USD", atMidpoint: false });
    assert.deepEqual(s.responder, s.initiator);
  });

  it("reports no overlap to both sides", async () => {
    for (const [max, min] of [[340, 360], [390, 420], [420, 460], [100, 900]]) {
      const r = await run("payer", max, min);
      assert.deepEqual(r.initiator, { deal: false });
      assert.deepEqual(r.responder, { deal: false });
    }
  });

  it("matches the plain-math answer across many limits", async () => {
    const points = ladderPoints(ladder);
    assert.equal(points.length, 21);
    for (let i = 0; i < 12; i++) {
      const max = 290 + Math.round(Math.random() * 220);
      const min = 290 + Math.round(Math.random() * 220);
      const r = await run(i % 2 ? "payer" : "payee", max, min);
      assert.deepEqual(r.initiator, idealOutcome(max, min, ladder));
      assert.deepEqual(r.responder, idealOutcome(max, min, ladder));
      if (r.initiator.deal) {
        assert.ok(r.initiator.price <= max && r.initiator.price >= min, "settlement within both limits");
      }
    }
  });

  it("never puts a limit on the wire", async () => {
    const r = await run("payer", 437.5, 362.25);
    for (const wire of r.wires) {
      assert.ok(!wire.includes("437"));
      assert.ok(!wire.includes("362"));
    }
  });

  it("sends fixed-size sets whatever the limits are", async () => {
    const x = await sealedOpen({ session: "sb_session2", thread: "neg_thread1", role: "payer", limit: 301, ladder, now });
    const y = await sealedOpen({ session: "sb_session3", thread: "neg_thread1", role: "payer", limit: 499, ladder, now });
    assert.equal(x.message.set?.length, y.message.set?.length);
  });

  it("rejects junk and same-role replies", async () => {
    assert.equal(parseSealedPayload("PM1SBD:{nope"), null);
    assert.equal(parseSealedPayload("PM1SBD:" + JSON.stringify({ v: 1, kind: "open", session: "sb_x1234", thread: "neg_t1234", role: "payer", ladder, at: now, elem: "x", set: [] })), null);
    const a = await sealedOpen({ session: "sb_session4", thread: "neg_thread1", role: "payer", limit: 400, ladder, now });
    await assert.rejects(sealedReply(a.message, { role: "payer", limit: 400, now }));
  });
});
