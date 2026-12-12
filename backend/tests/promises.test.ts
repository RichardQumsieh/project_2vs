import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  encodePromisePayload, entryFromDeal, hashEntry, mergeEntry, nextEntry, parsePromisePayload, promiseState, signHash, verifyReceipt, verifySignature,
  type PromiseReceipt, type Signer,
} from "../src/agent-promises.js";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const now = "2026-12-12T10:00:00.000Z";

async function signer(userId: string): Promise<Signer> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  return { userId, deviceId: userId + "-phone", publicKey: new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)), privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey) };
}

const deal = { threadId: "neg_abcdefghijklmnop", conversationId: "conv_1", terms: { title: "Logo design", price: { amount: 400, currency: "USD" }, slot: { start: "2026-12-18T09:00:00.000Z", end: "2026-12-18T10:00:00.000Z" } }, committedAt: now };

async function signedPair() {
  const alice = await signer("alice");
  const bob = await signer("bob");
  // Each phone builds the receipt independently from the committed deal: same bytes, same hash.
  const a = entryFromDeal(deal);
  const b = entryFromDeal(deal);
  assert.equal(await hashEntry(a), await hashEntry(b));
  const h = await hashEntry(a);
  let r1 = await mergeEntry(null, a, [await signHash(alice, h)], now);
  assert.ok(r1.ok);
  r1 = await mergeEntry(r1.receipt, b, [await signHash(bob, h)], now);
  assert.ok(r1.ok);
  return { alice, bob, receipt: r1.receipt };
}

describe("promises: shared file", () => {
  it("backend and web/mobile copies never drift", () => {
    assert.equal(read("../src/agent-promises.ts"), read("../../frontend/lib/agents/promises.ts"));
  });
});

describe("promises: signatures", () => {
  it("is verified only once both people sign", async () => {
    const alice = await signer("alice");
    const entry = entryFromDeal(deal);
    const h = await hashEntry(entry);
    const one = await mergeEntry(null, entry, [await signHash(alice, h)], now);
    assert.ok(one.ok);
    const check1 = await verifyReceipt(one.receipt);
    assert.equal(check1.verified, false);
    assert.equal(promiseState(check1, Date.parse(now)), "needs-signature");
    const { receipt } = await signedPair();
    const check2 = await verifyReceipt(receipt);
    assert.equal(check2.verified, true);
    assert.deepEqual(check2.parties.sort(), ["alice", "bob"]);
    assert.equal(promiseState(check2, Date.parse(now)), "upcoming");
    assert.equal(promiseState(check2, Date.parse("2026-12-18T00:00:00Z")), "due");
    assert.equal(promiseState(check2, Date.parse("2026-12-20T00:00:00Z")), "overdue");
  });

  it("rejects a signature over other bytes", async () => {
    const alice = await signer("alice");
    const entry = entryFromDeal(deal);
    const sig = await signHash(alice, await hashEntry(entry));
    const forged = { ...entry, terms: { ...entry.terms, amount: { amount: 4000, currency: "USD" } } };
    assert.equal(await verifySignature(await hashEntry(forged), sig), false);
    const merged = await mergeEntry(null, forged, [sig], now);
    assert.equal(merged.ok, false);
  });
});

describe("promises: tamper evidence and versions", () => {
  it("detects an edited old version", async () => {
    const { receipt } = await signedPair();
    const tampered: PromiseReceipt = structuredClone(receipt);
    tampered.chain[0].entry.terms.amount = { amount: 1, currency: "USD" };
    const check = await verifyReceipt(tampered);
    assert.equal(check.intact, false);
    assert.equal(promiseState(check, Date.parse(now)), "broken-chain");
  });

  it("an edit needs both signatures again and keeps history", async () => {
    const { alice, bob, receipt } = await signedPair();
    const amend = nextEntry(receipt, "amend", "alice", now, { title: "Logo design", amount: { amount: 450, currency: "USD" }, due: "2026-12-19T09:00:00.000Z" });
    const h = await hashEntry(amend);
    let r = await mergeEntry(receipt, amend, [await signHash(alice, h)], now);
    assert.ok(r.ok);
    let check = await verifyReceipt(r.receipt);
    assert.deepEqual(check.pendingFor, ["bob"]);
    assert.equal(check.agreedTerms?.amount?.amount, 400, "old terms stand until both sign");
    r = await mergeEntry(r.receipt, amend, [await signHash(bob, h)], now);
    assert.ok(r.ok);
    check = await verifyReceipt(r.receipt);
    assert.equal(check.agreedTerms?.amount?.amount, 450);
    assert.equal(check.versions.length, 2);
  });

  it("refuses a fork and an outsider's change", async () => {
    const { alice, receipt } = await signedPair();
    const mallory = await signer("mallory");
    const evil = nextEntry(receipt, "amend", "mallory", now, { title: "Pay me", amount: { amount: 9999, currency: "USD" } });
    const bad = await mergeEntry(receipt, evil, [await signHash(mallory, await hashEntry(evil))], now);
    assert.equal(bad.ok, false);
    const a1 = nextEntry(receipt, "amend", "alice", now, { title: "A" });
    const r = await mergeEntry(receipt, a1, [await signHash(alice, await hashEntry(a1))], now);
    assert.ok(r.ok);
    const a2 = nextEntry(receipt, "amend", "alice", now, { title: "B" });
    const fork = await mergeEntry(r.receipt, a2, [await signHash(alice, await hashEntry(a2))], now);
    assert.equal(fork.ok, false);
  });

  it("mark as kept is signed by its author and survives the wire", async () => {
    const { bob, receipt } = await signedPair();
    const kept = nextEntry(receipt, "kept", "bob", now);
    const sigs = [await signHash(bob, await hashEntry(kept))];
    const wire = parsePromisePayload(encodePromisePayload({ v: 1, kind: "entry", entry: kept, sigs }));
    assert.ok(wire && wire.kind === "entry");
    const r = await mergeEntry(receipt, wire.entry, wire.sigs, now);
    assert.ok(r.ok);
    const check = await verifyReceipt(r.receipt);
    assert.deepEqual(check.keptBy, ["bob"]);
    assert.equal(promiseState(check, Date.parse(now)), "kept");
    assert.equal(parsePromisePayload("PM1PRM:{bad"), null);
  });
});
