/**
 * Promise receipts: a tamper-evident, dual-signed record of what two people agreed.
 *
 * Mirrored byte-for-byte in backend/src/agent-promises.ts and frontend/lib/agents/promises.ts
 * (drift-tested in backend/tests/promises.test.ts). Receipts travel as "PM1PRM:" + JSON inside
 * ordinary E2EE chat messages and are stored only on each phone.
 *
 * - A receipt is a hash chain of versions. Each version's hash is SHA-256 over its canonical JSON,
 *   which includes the previous version's hash, so editing any old version breaks the chain.
 * - Each phone signs the version hash with its device's Ed25519 identity signing key (the same key
 *   registered for E2EE). "create" and "amend" versions count only once signed by two different
 *   people; "kept" (mark as kept) needs its author's signature. A version made from a committed deal
 *   is built deterministically from the deal on both phones, so both sign the same bytes.
 * - Trust model: signatures prove which device key signed; the key-to-person binding comes from the
 *   server's device directory and your safety numbers, as for chat itself.
 */

export const PROMISE_PREFIX = "PM1PRM:";
const SIG_DOMAIN = "sophia-promise/v1\n";
export const PROMISE_LIMITS = { title: 120, note: 300, place: 120, text: 300, versions: 30, maxAmount: 10_000_000 } as const;

export type PromiseMoney = { amount: number; currency: string };
export type PromiseTerms = { title: string; amount?: PromiseMoney; due?: string; place?: string; note?: string };
export type PromiseKind = "create" | "amend" | "kept";

export type PromiseEntry = {
  v: 1;
  receipt: string;
  version: number;
  prev: string | null;
  kind: PromiseKind;
  conversationId: string;
  terms: PromiseTerms;
  /** The negotiation thread it came from, if any. */
  thread?: string;
  /** The person who made this version (absent on a deal-made create, which both sides build). */
  by?: string;
  at: string;
};

export type PromiseSignature = { userId: string; deviceId: string; key: string; sig: string };
export type SignedEntry = { entry: PromiseEntry; hash: string; sigs: PromiseSignature[] };
export type PromiseReceipt = { id: string; conversationId: string; chain: SignedEntry[]; nudgedAt?: string; remindedAt?: string; updatedAt: string };

export type PromisePayload =
  | { v: 1; kind: "entry"; entry: PromiseEntry; sigs: PromiseSignature[] }
  | { v: 1; kind: "nudge"; receipt: string; text: string; at: string };

export type Signer = { userId: string; deviceId: string; publicKey: Uint8Array; privateJwk: JsonWebKey };

const ID = /^[A-Za-z0-9_-]{4,80}$/;
const HEX = /^[0-9a-f]{64}$/;

// ---------- bytes ----------

function toB64(bytes: Uint8Array) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function fromB64(text: string) {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
const utf8 = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;

/** Stable JSON: keys sorted, undefined dropped. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const record = value as Record<string, unknown>;
  return "{" + Object.keys(record).filter((k) => record[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canonical(record[k])).join(",") + "}";
}

export async function hashEntry(entry: PromiseEntry): Promise<string> {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", utf8(canonical(entry))));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signHash(signer: Signer, hash: string): Promise<PromiseSignature> {
  const key = await globalThis.crypto.subtle.importKey("jwk", signer.privateJwk, { name: "Ed25519" }, false, ["sign"]);
  const sig = new Uint8Array(await globalThis.crypto.subtle.sign("Ed25519", key, utf8(SIG_DOMAIN + hash)));
  return { userId: signer.userId, deviceId: signer.deviceId, key: toB64(signer.publicKey), sig: toB64(sig) };
}

export async function verifySignature(hash: string, signature: PromiseSignature): Promise<boolean> {
  try {
    const raw = fromB64(signature.key);
    const sig = fromB64(signature.sig);
    if (raw.length !== 32 || sig.length !== 64) return false;
    const key = await globalThis.crypto.subtle.importKey("raw", raw as Uint8Array<ArrayBuffer>, { name: "Ed25519" }, false, ["verify"]);
    return await globalThis.crypto.subtle.verify("Ed25519", key, sig as Uint8Array<ArrayBuffer>, utf8(SIG_DOMAIN + hash));
  } catch {
    return false;
  }
}

// ---------- validation ----------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function clean(value: unknown, max: number) {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/[\u0000-\u001F\u007F]/g, " ").trim();
  return text ? text.slice(0, max) : undefined;
}
function isoOk(value: unknown): value is string {
  return typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value));
}

export function validatePromiseTerms(value: unknown): PromiseTerms | null {
  if (!isRecord(value)) return null;
  const title = clean(value.title, PROMISE_LIMITS.title);
  if (!title) return null;
  const terms: PromiseTerms = { title };
  if (value.amount !== undefined) {
    const a = value.amount;
    if (!isRecord(a) || typeof a.amount !== "number" || !Number.isFinite(a.amount) || a.amount < 0 || a.amount > PROMISE_LIMITS.maxAmount) return null;
    if (typeof a.currency !== "string" || !/^[A-Z]{3}$/.test(a.currency)) return null;
    terms.amount = { amount: Math.round(a.amount * 100) / 100, currency: a.currency };
  }
  if (value.due !== undefined) {
    if (!isoOk(value.due)) return null;
    terms.due = new Date(Date.parse(value.due)).toISOString();
  }
  const place = clean(value.place, PROMISE_LIMITS.place);
  if (place) terms.place = place;
  const note = clean(value.note, PROMISE_LIMITS.note);
  if (note) terms.note = note;
  return terms;
}

export function validateEntry(value: unknown): PromiseEntry | null {
  if (!isRecord(value) || value.v !== 1) return null;
  if (typeof value.receipt !== "string" || !ID.test(value.receipt)) return null;
  if (typeof value.version !== "number" || !Number.isInteger(value.version) || value.version < 1 || value.version > PROMISE_LIMITS.versions) return null;
  if (value.version === 1 ? value.prev !== null : typeof value.prev !== "string" || !HEX.test(value.prev)) return null;
  if (value.kind !== "create" && value.kind !== "amend" && value.kind !== "kept") return null;
  if ((value.kind === "create") !== (value.version === 1)) return null;
  if (typeof value.conversationId !== "string" || !value.conversationId || value.conversationId.length > 80) return null;
  if (!isoOk(value.at)) return null;
  const terms = validatePromiseTerms(value.terms);
  if (!terms) return null;
  const entry: PromiseEntry = { v: 1, receipt: value.receipt, version: value.version, prev: value.prev as string | null, kind: value.kind, conversationId: value.conversationId, terms, at: value.at };
  if (value.thread !== undefined) {
    if (typeof value.thread !== "string" || !ID.test(value.thread)) return null;
    entry.thread = value.thread;
  }
  if (value.by !== undefined) {
    if (typeof value.by !== "string" || !value.by || value.by.length > 80) return null;
    entry.by = value.by;
  }
  if (entry.kind !== "create" && !entry.by) return null;
  return entry;
}

function validSig(value: unknown): value is PromiseSignature {
  return isRecord(value) && typeof value.userId === "string" && value.userId.length > 0 && value.userId.length <= 80 &&
    typeof value.deviceId === "string" && value.deviceId.length <= 80 && typeof value.key === "string" && value.key.length <= 64 &&
    typeof value.sig === "string" && value.sig.length <= 100;
}

export function encodePromisePayload(payload: PromisePayload) {
  return PROMISE_PREFIX + JSON.stringify(payload);
}

export function parsePromisePayload(plaintext: string): PromisePayload | null {
  if (!plaintext.startsWith(PROMISE_PREFIX) || plaintext.length > 8000) return null;
  try {
    const value = JSON.parse(plaintext.slice(PROMISE_PREFIX.length)) as unknown;
    if (!isRecord(value) || value.v !== 1) return null;
    if (value.kind === "nudge") {
      const text = clean(value.text, PROMISE_LIMITS.text);
      if (typeof value.receipt !== "string" || !ID.test(value.receipt) || !text || !isoOk(value.at)) return null;
      return { v: 1, kind: "nudge", receipt: value.receipt, text, at: value.at };
    }
    if (value.kind !== "entry") return null;
    const entry = validateEntry(value.entry);
    if (!entry || !Array.isArray(value.sigs) || value.sigs.length > 4 || !value.sigs.every(validSig)) return null;
    return { v: 1, kind: "entry", entry, sigs: value.sigs as PromiseSignature[] };
  } catch {
    return null;
  }
}

// ---------- the chain ----------

export function receiptIdForThread(threadId: string) {
  return "prm_" + threadId.replace(/^neg_/, "");
}

/** The first version of a receipt made from a committed deal: identical bytes on both phones. */
export function entryFromDeal(input: { threadId: string; conversationId: string; terms: { title: string; price?: PromiseMoney; slot?: { start: string; end: string }; place?: string; note?: string }; committedAt: string }): PromiseEntry {
  const terms: PromiseTerms = { title: input.terms.title };
  if (input.terms.price) terms.amount = { ...input.terms.price };
  if (input.terms.slot) terms.due = input.terms.slot.start;
  if (input.terms.place) terms.place = input.terms.place;
  if (input.terms.note) terms.note = input.terms.note;
  return { v: 1, receipt: receiptIdForThread(input.threadId), version: 1, prev: null, kind: "create", conversationId: input.conversationId, terms: validatePromiseTerms(terms) ?? { title: input.terms.title }, thread: input.threadId, at: new Date(Date.parse(input.committedAt)).toISOString() };
}

export function nextEntry(receipt: PromiseReceipt, kind: "amend" | "kept", by: string, at: string, terms?: PromiseTerms): PromiseEntry {
  const head = receipt.chain[receipt.chain.length - 1];
  return { v: 1, receipt: receipt.id, version: head.entry.version + 1, prev: head.hash, kind, conversationId: receipt.conversationId, terms: kind === "amend" && terms ? terms : head.entry.terms, ...(head.entry.thread ? { thread: head.entry.thread } : {}), by, at };
}

/** Distinct people with a valid signature on this version. */
export async function validSigners(signed: SignedEntry): Promise<string[]> {
  const ok = new Set<string>();
  for (const sig of signed.sigs) if (await verifySignature(signed.hash, sig)) ok.add(sig.userId);
  return [...ok];
}

/** The two people bound by the receipt: the signers of version 1. */
export async function receiptParties(receipt: PromiseReceipt) {
  return receipt.chain[0] ? (await validSigners(receipt.chain[0])).slice(0, 2) : [];
}

export type MergeResult = { ok: true; receipt: PromiseReceipt; changed: boolean } | { ok: false; error: string };

/**
 * Fold one version and its signatures into the local copy. Rejects anything that does not hash,
 * link, or verify: a tampered or forked version never replaces what is stored.
 */
export async function mergeEntry(receipt: PromiseReceipt | null, entry: PromiseEntry, sigs: PromiseSignature[], now: string): Promise<MergeResult> {
  const checked = validateEntry(entry);
  if (!checked) return { ok: false, error: "bad entry" };
  const hash = await hashEntry(checked);
  const good: PromiseSignature[] = [];
  for (const sig of sigs) if (validSig(sig) && (await verifySignature(hash, sig))) good.push(sig);
  if (good.length !== sigs.length) return { ok: false, error: "a signature does not verify" };
  if (!receipt) {
    if (checked.version !== 1) return { ok: false, error: "unknown receipt" };
    return { ok: true, changed: true, receipt: { id: checked.receipt, conversationId: checked.conversationId, chain: [{ entry: checked, hash, sigs: good }], updatedAt: now } };
  }
  if (receipt.id !== checked.receipt || receipt.conversationId !== checked.conversationId) return { ok: false, error: "wrong receipt" };
  const index = checked.version - 1;
  const existing = receipt.chain[index];
  if (existing) {
    if (existing.hash !== hash) return { ok: false, error: "conflicting version (tampered or forked)" };
    const merged = [...existing.sigs];
    for (const sig of good) if (!merged.some((s) => s.userId === sig.userId && s.deviceId === sig.deviceId)) merged.push(sig);
    if (merged.length === existing.sigs.length) return { ok: true, changed: false, receipt };
    const chain = [...receipt.chain];
    chain[index] = { ...existing, sigs: merged };
    return { ok: true, changed: true, receipt: { ...receipt, chain, updatedAt: now } };
  }
  if (index !== receipt.chain.length) return { ok: false, error: "missing earlier versions" };
  const head = receipt.chain[receipt.chain.length - 1];
  if (checked.prev !== head.hash) return { ok: false, error: "does not link to the latest version" };
  const parties = await receiptParties(receipt);
  if (checked.by && parties.length === 2 && !parties.includes(checked.by)) return { ok: false, error: "only the two parties can change a receipt" };
  if (checked.by && !good.some((s) => s.userId === checked.by)) return { ok: false, error: "the author must sign their change" };
  return { ok: true, changed: true, receipt: { ...receipt, chain: [...receipt.chain, { entry: checked, hash, sigs: good }], updatedAt: now } };
}

export type VersionCheck = { version: number; kind: PromiseKind; signers: string[]; complete: boolean; linked: boolean };
export type ReceiptCheck = { intact: boolean; verified: boolean; parties: string[]; versions: VersionCheck[]; terms: PromiseTerms; agreedTerms: PromiseTerms | null; keptBy: string[]; pendingFor: string[] };

/** Re-verify everything from scratch: hashes, links and signatures. */
export async function verifyReceipt(receipt: PromiseReceipt): Promise<ReceiptCheck> {
  const versions: VersionCheck[] = [];
  let intact = receipt.chain.length > 0;
  let prev: string | null = null;
  let parties: string[] = [];
  let agreedTerms: PromiseTerms | null = null;
  const keptBy = new Set<string>();
  for (const signed of receipt.chain) {
    const hash = await hashEntry(signed.entry);
    const linked = hash === signed.hash && signed.entry.prev === prev && signed.entry.version === versions.length + 1;
    if (!linked) intact = false;
    const signers = linked ? await validSigners(signed) : [];
    if (signed.entry.version === 1) parties = signers.slice(0, 2);
    const inParties = signers.filter((s) => parties.includes(s));
    const complete = signed.entry.kind === "kept" ? Boolean(signed.entry.by && inParties.includes(signed.entry.by)) : parties.length === 2 && inParties.length === 2;
    if (complete && signed.entry.kind !== "kept") agreedTerms = signed.entry.terms;
    if (complete && signed.entry.kind === "kept" && signed.entry.by) keptBy.add(signed.entry.by);
    versions.push({ version: signed.entry.version, kind: signed.entry.kind, signers, complete, linked });
    prev = signed.hash;
  }
  const head = receipt.chain[receipt.chain.length - 1];
  const headCheck = versions[versions.length - 1];
  const pendingFor = head && headCheck && !headCheck.complete && head.entry.kind !== "kept" ? parties.filter((p) => !headCheck.signers.includes(p)) : [];
  return { intact, verified: intact && agreedTerms !== null, parties, versions, terms: head?.entry.terms ?? { title: "" }, agreedTerms, keptBy: [...keptBy], pendingFor };
}

export type PromiseState = "needs-signature" | "upcoming" | "due" | "overdue" | "kept" | "broken-chain";

export function promiseState(check: ReceiptCheck, now: number): PromiseState {
  if (!check.intact) return "broken-chain";
  if (check.keptBy.length > 0) return "kept";
  if (!check.agreedTerms || check.pendingFor.length > 0) return "needs-signature";
  const due = check.agreedTerms.due ? Date.parse(check.agreedTerms.due) : NaN;
  if (!Number.isFinite(due)) return "upcoming";
  if (now > due + 24 * 3_600_000) return "overdue";
  if (now >= due - 24 * 3_600_000) return "due";
  return "upcoming";
}

export function politeNudge(title: string, peerName?: string) {
  return "Hi" + (peerName ? " " + peerName : "") + ", a friendly reminder about our promise: “" + title.slice(0, 80) + "”. Let me know if anything changed 🙂";
}

export function chatPreviewPromise(payload: PromisePayload) {
  if (payload.kind === "nudge") return "🤝 Promise reminder";
  const e = payload.entry;
  return e.kind === "kept" ? "✅ Promise kept: " + e.terms.title : e.kind === "amend" ? "✍️ Promise change: " + e.terms.title : "🧾 Promise receipt: " + e.terms.title;
}
