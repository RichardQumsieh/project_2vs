import type { NegotiationThread } from "../../frontend/lib/agents/negotiation";
import {
  encodePromisePayload, entryFromDeal, hashEntry, mergeEntry, nextEntry, politeNudge, promiseState, receiptIdForThread, signHash, verifyReceipt,
  type PromiseEntry, type PromisePayload, type PromiseReceipt, type PromiseTerms, type ReceiptCheck, type Signer,
} from "../../frontend/lib/agents/promises";
import type { LivingKv } from "./living-store";

/** Promise receipts kept in the encrypted chat database on this phone (never on the server). */

export const RECEIPTS_KEY = "promise:receipts:v1";

const listeners = new Set<() => void>();
export function subscribePromises(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function changed() {
  for (const l of listeners) { try { l(); } catch { /* ignore */ } }
}

let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

export async function loadReceipts(kv: LivingKv): Promise<Record<string, PromiseReceipt>> {
  try {
    const raw = await kv.get(RECEIPTS_KEY);
    const value = raw ? (JSON.parse(raw) as Record<string, PromiseReceipt>) : {};
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}
async function saveReceipts(kv: LivingKv, all: Record<string, PromiseReceipt>) {
  const list = Object.values(all).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 300);
  await kv.set(RECEIPTS_KEY, JSON.stringify(Object.fromEntries(list.map((r) => [r.id, r]))));
  changed();
}

export type ReceiptView = { receipt: PromiseReceipt; check: ReceiptCheck; state: ReturnType<typeof promiseState> };

export async function listReceipts(kv: LivingKv, now = Date.now()): Promise<ReceiptView[]> {
  const all = Object.values(await loadReceipts(kv));
  const views = await Promise.all(all.map(async (receipt) => {
    const check = await verifyReceipt(receipt);
    return { receipt, check, state: promiseState(check, now) };
  }));
  const rank = { overdue: 0, due: 1, "needs-signature": 2, upcoming: 3, "broken-chain": 4, kept: 5 } as const;
  return views.sort((a, b) => rank[a.state] - rank[b.state] || b.receipt.updatedAt.localeCompare(a.receipt.updatedAt));
}

export async function getReceipt(kv: LivingKv, id: string) {
  return (await loadReceipts(kv))[id] ?? null;
}

async function mergeLocal(kv: LivingKv, payload: PromisePayload, now: string) {
  if (payload.kind !== "entry") return { receipt: null, error: undefined as string | undefined };
  const all = await loadReceipts(kv);
  const result = await mergeEntry(all[payload.entry.receipt] ?? null, payload.entry, payload.sigs, now);
  if (!result.ok) return { receipt: all[payload.entry.receipt] ?? null, error: result.error };
  if (result.changed) {
    all[result.receipt.id] = result.receipt;
    await saveReceipts(kv, all);
  }
  return { receipt: result.receipt, error: undefined };
}

/** Fold an incoming (or my own sent) PM1PRM entry. Invalid or tampered entries are ignored. */
export function ingestPromise(kv: LivingKv, payload: PromisePayload, now = new Date().toISOString()) {
  return serial(() => mergeLocal(kv, payload, now));
}

/** Sign a version on this phone and return the payload to send (merged locally first). */
async function signAndMerge(kv: LivingKv, signer: Signer, entry: PromiseEntry, now: string) {
  const sig = await signHash(signer, await hashEntry(entry));
  const payload: PromisePayload = { v: 1, kind: "entry", entry, sigs: [sig] };
  const merged = await mergeLocal(kv, payload, now);
  if (merged.error) throw new Error(merged.error);
  return encodePromisePayload(payload);
}

/**
 * A committed deal becomes a receipt: both phones build the same version 1 and each signs it.
 * The owner's "Approve & commit" tap is the approval to sign. Returns the plaintext to send, or null.
 */
export function receiptForCommittedDeal(kv: LivingKv, signer: Signer | null, thread: NegotiationThread, now = new Date().toISOString()) {
  return serial(async () => {
    if (!signer || thread.status !== "committed" || !thread.agreed) return null;
    const commits = thread.entries.filter((e) => e.message.kind === "commit").map((e) => e.message.at).sort();
    const committedAt = commits[commits.length - 1];
    if (!committedAt) return null;
    const entry = entryFromDeal({ threadId: thread.id, conversationId: thread.conversationId, terms: thread.agreed, committedAt });
    const existing = (await loadReceipts(kv))[receiptIdForThread(thread.id)];
    if (existing?.chain[0]?.sigs.some((s) => s.userId === signer.userId)) return null;
    return { plaintext: await signAndMerge(kv, signer, entry, now), entry };
  });
}

/** Countersign the latest version (an edit proposed by the other person). */
export function countersign(kv: LivingKv, signer: Signer, receiptId: string, now = new Date().toISOString()) {
  return serial(async () => {
  const receipt = await getReceipt(kv, receiptId);
  const head = receipt?.chain[receipt.chain.length - 1];
  if (!receipt || !head) throw new Error("Receipt not found");
  return signAndMerge(kv, signer, head.entry, now);
  });
}

/** Propose an edit: a new version that needs both signatures again. */
export function proposeEdit(kv: LivingKv, signer: Signer, receiptId: string, terms: PromiseTerms, now = new Date().toISOString()) {
  return serial(async () => {
  const receipt = await getReceipt(kv, receiptId);
  if (!receipt) throw new Error("Receipt not found");
  return signAndMerge(kv, signer, nextEntry(receipt, "amend", signer.userId, now, terms), now);
  });
}

/** Mark as kept (signed by whoever marks it). */
export function markKept(kv: LivingKv, signer: Signer, receiptId: string, now = new Date().toISOString()) {
  return serial(async () => {
  const receipt = await getReceipt(kv, receiptId);
  if (!receipt) throw new Error("Receipt not found");
  return signAndMerge(kv, signer, nextEntry(receipt, "kept", signer.userId, now), now);
  });
}

/** The polite nudge text the owner sees and approves before anything is sent. */
export function nudgeDraft(receipt: PromiseReceipt, peerName?: string) {
  const head = receipt.chain[receipt.chain.length - 1];
  return politeNudge(head?.entry.terms.title ?? "our deal", peerName);
}

export function nudgePlaintext(receiptId: string, text: string, now = new Date().toISOString()) {
  return encodePromisePayload({ v: 1, kind: "nudge", receipt: receiptId, text, at: now });
}

export async function markNudged(kv: LivingKv, receiptId: string, field: "nudgedAt" | "remindedAt", at = new Date().toISOString()) {
  return serial(async () => {
    const all = await loadReceipts(kv);
    if (!all[receiptId]) return;
    all[receiptId] = { ...all[receiptId], [field]: at };
    await saveReceipts(kv, all);
  });
}
