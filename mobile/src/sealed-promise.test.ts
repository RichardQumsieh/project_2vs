import { describe, expect, it } from "vitest";
import { DEFAULT_PERSONA, agentRespond, applyNegotiation, humanMessage, type AgentPersona, type NegotiationThread } from "../../frontend/lib/agents/negotiation";
import { parsePromisePayload, verifyReceipt, type Signer } from "../../frontend/lib/agents/promises";
import { parseSealedPayload } from "../../frontend/lib/agents/sealed-bid";
import type { LivingKv } from "./living-store";
import { listReceipts, ingestPromise, markKept, receiptForCommittedDeal } from "./promise-store";
import { afterSealed, ingestSealed, maybeOpenSealed, sealedAccept } from "./sealed-store";

function memoryKv(): LivingKv {
  const map = new Map<string, string>();
  return { get: async (k: string) => map.get(k) ?? null, set: async (k: string, v: string) => { map.set(k, v); } } as unknown as LivingKv;
}
let n = 0;
const newId = () => "id_" + String(++n).padStart(6, "0");
const now = new Date().toISOString();
const persona = (patch: Partial<AgentPersona>): AgentPersona => ({ ...DEFAULT_PERSONA, enabled: true, hours: { start: "00:00", end: "23:59" }, ...patch });

function must(r: ReturnType<typeof applyNegotiation>): NegotiationThread {
  if (!r.ok) throw new Error(r.error);
  return r.thread;
}

async function sealedRound(payerMax: number, payeeFloor: number | null) {
  const payer = persona({ spendLimit: { amount: payerMax, currency: "USD" } });
  const payee = persona({ spendLimit: null, earnFloor: payeeFloor === null ? null : { amount: payeeFloor, currency: "USD" } });
  const kvA = memoryKv();
  const kvB = memoryKv();
  const proposal = humanMessage(null, "proposal", { title: "Logo", price: { amount: 500, currency: "USD" } }, { now, newId });
  const threadA = must(applyNegotiation(null, "conv", proposal, false));
  const threadB = must(applyNegotiation(null, "conv", proposal, true));
  const reply = agentRespond(payer, threadA, threadA.entries[0], { now, newId });
  expect(reply?.kind).toBe("counter");
  const open = await maybeOpenSealed(kvA, payer, threadA, proposal, reply!, now);
  expect(open).toBeTruthy();
  expect(open).not.toContain(String(payerMax));
  const stepB = await ingestSealed(kvB, "conv", parseSealedPayload(open!)!, payee, now);
  const stepA = await ingestSealed(kvA, "conv", parseSealedPayload(stepB.send!)!, payer, now);
  const doneB = stepA.send ? await ingestSealed(kvB, "conv", parseSealedPayload(stepA.send)!, payee, now) : stepB;
  return { payer, payee, threadA, threadB, stepA, doneB };
}

describe("sealed bids inside agent negotiations", () => {
  it("settles privately and the other agent accepts the settlement", async () => {
    const { payer, payee, threadA, threadB, stepA, doneB } = await sealedRound(450, 380);
    expect(stepA.outcome).toEqual({ deal: true, price: 400, currency: "USD", atMidpoint: true });
    expect(doneB.outcome).toEqual(stepA.outcome);
    const counter = afterSealed(threadA, payer, stepA.record!, now, newId);
    expect(counter?.kind).toBe("counter");
    expect(counter?.terms.price?.amount).toBe(400);
    expect(counter?.reason).toContain("Sealed bids compared privately");
    const threadB2 = must(applyNegotiation(threadB, "conv", counter!, false));
    const accept = sealedAccept(threadB2, payee, doneB.record, counter!, now, newId);
    expect(accept?.kind).toBe("accept");
    expect(must(applyNegotiation(threadB2, "conv", accept!, true)).status).toBe("agreed");
  });

  it("hands over with 'no overlap' when limits don't meet", async () => {
    const { payer, threadA, stepA, doneB } = await sealedRound(320, 480);
    expect(stepA.outcome).toEqual({ deal: false });
    expect(doneB.outcome).toEqual({ deal: false });
    const move = afterSealed(threadA, payer, stepA.record!, now, newId);
    expect(move?.kind).toBe("escalate");
    expect(move?.reason).toBe("No overlap; nobody saw anyone's number");
  });

  it("skips when the other side has no secret floor", async () => {
    const { stepA } = await sealedRound(420, null);
    expect(stepA.record?.stage).toBe("skipped");
  });
});

async function signer(userId: string): Promise<Signer> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  return { userId, deviceId: userId + "-d", publicKey: new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)), privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey) };
}

describe("promise receipts from committed deals", () => {
  it("both phones sign the same receipt and see it verified", async () => {
    const thread: NegotiationThread = {
      id: "neg_abcdefghijklmnop", conversationId: "conv", title: "Logo", status: "committed", takenOver: false, updatedAt: now,
      agreed: { title: "Logo", price: { amount: 400, currency: "USD" } },
      entries: [{ fromMe: true, message: { v: 1, id: "id_c1", thread: "neg_abcdefghijklmnop", kind: "commit", seq: 3, by: "human", terms: { title: "Logo" }, summary: "", at: now, replyTo: "id_x" } }],
    };
    const kvA = memoryKv();
    const kvB = memoryKv();
    const alice = await signer("alice");
    const bob = await signer("bob");
    const a = await receiptForCommittedDeal(kvA, alice, thread);
    const b = await receiptForCommittedDeal(kvB, bob, thread);
    expect(await receiptForCommittedDeal(kvA, alice, thread)).toBeNull();
    await ingestPromise(kvA, parsePromisePayload(b!.plaintext)!);
    await ingestPromise(kvB, parsePromisePayload(a!.plaintext)!);
    for (const kv of [kvA, kvB]) {
      const [view] = await listReceipts(kv);
      expect(view.check.verified).toBe(true);
      expect(view.check.parties.sort()).toEqual(["alice", "bob"]);
    }
    const kept = await markKept(kvB, bob, "prm_abcdefghijklmnop");
    await ingestPromise(kvA, parsePromisePayload(kept)!);
    const [view] = await listReceipts(kvA);
    expect(view.state).toBe("kept");
    const tampered = structuredClone(view.receipt);
    tampered.chain[0].entry.terms.title = "Something else";
    expect((await verifyReceipt(tampered)).intact).toBe(false);
  });
});
