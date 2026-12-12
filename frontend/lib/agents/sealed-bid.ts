/**
 * Sealed bids: two negotiating agents find out whether their owners' private price limits overlap,
 * and agree on a settlement price, without either side (or the server) seeing the other's limit.
 *
 * Mirrored byte-for-byte in backend/src/agent-sealed-bid.ts and frontend/lib/agents/sealed-bid.ts
 * (drift-tested in backend/tests/sealed-bid.test.ts). Messages travel as "PM1SBD:" + JSON inside
 * ordinary E2EE chat messages, so the server only ever sees ciphertext.
 *
 * PROTOCOL (two small private set intersections on a public price ladder, 3 messages)
 * - The ladder is public: 21 evenly spaced prices between the two visible offers on the table
 *   (low = the payer's offer, high = the payee's ask). c = index 10 is the "split the difference" price.
 * - The payer's limit is a max, the payee's a min. Privately, uA = highest ladder index <= max and
 *   lB = lowest ladder index >= min. A deal exists on the ladder iff lB <= uA, and the settlement is
 *   median(lB, c, uA): the midpoint when both can live with it, otherwise the binding side's limit.
 * - PSI-1: the payer holds ONE element min(uA, c); the payee holds the set [lB..c], padded with
 *   random dummies to exactly c+1 items. PSI-2 mirrors it: the payee holds max(lB, c), the payer
 *   holds [c..uA] padded to k-c items. At most one PSI matches unless both match at c, so a match
 *   gives the settlement price and "no match in both" means no overlap.
 * - Each PSI is the classic DDH (commutative-masking) PSI: items are hashed onto Curve25519 and
 *   masked with a fresh per-session X25519 scalar on each side (X25519(a, X25519(b, H)) equals
 *   X25519(b, X25519(a, H))). Sets are shuffled before they leave the phone.
 *   open   (I -> R): I's masked element, I's masked shuffled set
 *   reply  (R -> I): R's masked element and set, plus R's re-masking of I's element and set
 *   finish (I -> R): I's re-masking of R's element and set
 *   Each side then checks both PSIs itself, so neither has to trust the other's report.
 *
 * HONEST SECURITY PROPERTIES
 * - Semi-honest (honest-but-curious) security under DDH on Curve25519 (and its twist, since hashed
 *   points may land there). A party that follows the protocol learns only the outcome: "no overlap",
 *   or "deal at price p". It does NOT learn the other limit, except what the outcome itself implies:
 *   when the midpoint is not acceptable to one side, the settlement price IS that side's limit rounded
 *   to the ladder step. When there is no overlap, nobody learns how far apart the limits were.
 * - The server sees nothing: it only relays E2EE ciphertext.
 * - Not malicious-secure: a cheating app can feed a fake limit, abort, or send garbage so the result
 *   comes out as "no overlap". It cannot forge a fake match for the other side, and the result is
 *   never binding: it only becomes a counter-offer that both owners must still approve.
 * - Inputs are self-reported. To stop probing, each thread runs at most one sealed round.
 * - Precision is the ladder step ((high - low) / 20). Limits are rounded in each owner's favour.
 */

export const SEALED_PREFIX = "PM1SBD:";
export const SEALED_STEPS = 20;
export const SEALED_MID = 10;
const DOMAIN = "sophia-sealed-bid/v1";

export type SealedRole = "payer" | "payee";
export type SealedKind = "open" | "reply" | "finish" | "skip";
export type SealedLadder = { low: number; high: number; currency: string };

export type SealedMessage = {
  v: 1;
  kind: SealedKind;
  session: string;
  thread: string;
  /** The sender's role. */
  role: SealedRole;
  ladder: SealedLadder;
  at: string;
  /** open/reply: the sender's masked element and shuffled masked set (base64). */
  elem?: string;
  set?: string[];
  /** reply/finish: the sender's re-masking of the other side's element and set (same order). */
  dElem?: string;
  dSet?: string[];
};

export type SealedOutcome = { deal: true; price: number; currency: string; atMidpoint: boolean } | { deal: false };

/** Secret, on-device state for one session. Never leaves the phone. */
export type SealedState = {
  session: string;
  thread: string;
  role: SealedRole;
  initiator: boolean;
  ladder: SealedLadder;
  key: JsonWebKey;
  elemIndex: number;
  /** My set in the shuffled order I sent it (-1 = dummy). */
  setOrder: number[];
  /** Responder only: my re-masking of the initiator's element and set. */
  theirElemDouble?: string;
  theirSetDouble?: string[];
  outcome?: SealedOutcome;
};

const ID = /^[A-Za-z0-9_-]{4,64}$/;
const B64 = /^[A-Za-z0-9+/]{43}=$/;

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

export function ladderPoints(ladder: SealedLadder): number[] {
  const out: number[] = [];
  for (let i = 0; i <= SEALED_STEPS; i++) out.push(round2(ladder.low + ((ladder.high - ladder.low) * i) / SEALED_STEPS));
  return out;
}

export function validLadder(value: unknown): SealedLadder | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.low !== "number" || typeof v.high !== "number" || !Number.isFinite(v.low) || !Number.isFinite(v.high)) return null;
  if (v.low < 0 || v.high > 10_000_000 || v.high - v.low < 0.2) return null;
  if (typeof v.currency !== "string" || !/^[A-Z]{3}$/.test(v.currency)) return null;
  return { low: round2(v.low), high: round2(v.high), currency: v.currency };
}

/** The private inputs: which ladder point I hold as an element, and which points form my set. */
export function sealedInputs(role: SealedRole, limit: number, ladder: SealedLadder) {
  const points = ladderPoints(ladder);
  const k = points.length;
  if (role === "payer") {
    let uA = -1;
    for (let i = 0; i < k; i++) if (points[i] <= limit) uA = i;
    const set: number[] = [];
    for (let j = SEALED_MID; j <= uA; j++) set.push(j);
    return { psi: 1 as const, element: uA < 0 ? -1 : Math.min(uA, SEALED_MID), set, setSize: k - SEALED_MID };
  }
  let lB = k;
  for (let i = k - 1; i >= 0; i--) if (points[i] >= limit) lB = i;
  const set: number[] = [];
  for (let j = lB; j <= SEALED_MID; j++) set.push(j);
  return { psi: 2 as const, element: lB >= k ? -1 : Math.max(lB, SEALED_MID), set, setSize: SEALED_MID + 1 };
}

/** The plain-math answer (for tests): what the protocol must compute. */
export function idealOutcome(payerMax: number, payeeMin: number, ladder: SealedLadder): SealedOutcome {
  const a = sealedInputs("payer", payerMax, ladder);
  const b = sealedInputs("payee", payeeMin, ladder);
  const points = ladderPoints(ladder);
  if (a.element >= 0 && b.set.includes(a.element)) return { deal: true, price: points[a.element], currency: ladder.currency, atMidpoint: a.element === SEALED_MID };
  if (b.element >= 0 && a.set.includes(b.element)) return { deal: true, price: points[b.element], currency: ladder.currency, atMidpoint: b.element === SEALED_MID };
  return { deal: false };
}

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
function randomBytes(n: number) {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}
function randomIndex(n: number) {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return buf[0] % n;
}

// ---------- the group operation ----------

async function hashPoint(session: string, psi: 1 | 2, index: number): Promise<Uint8Array> {
  if (index < 0) {
    const r = randomBytes(32);
    r[31] &= 0x7f;
    return r;
  }
  const data = new TextEncoder().encode(DOMAIN + "|" + session + "|" + psi + "|" + index);
  const h = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", data));
  h[31] &= 0x7f;
  return h;
}

async function newScalar(): Promise<JsonWebKey> {
  const pair = (await globalThis.crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair;
  return globalThis.crypto.subtle.exportKey("jwk", pair.privateKey);
}

/** X25519(scalar, u): commutative masking of a curve point. */
async function mask(key: JsonWebKey, point: Uint8Array): Promise<Uint8Array> {
  const priv = await globalThis.crypto.subtle.importKey("jwk", key, { name: "X25519" }, false, ["deriveBits"]);
  const pub = await globalThis.crypto.subtle.importKey("raw", point as Uint8Array<ArrayBuffer>, { name: "X25519" }, false, []);
  return new Uint8Array(await globalThis.crypto.subtle.deriveBits({ name: "X25519", public: pub } as AlgorithmIdentifier, priv, 256));
}

async function maskAll(key: JsonWebKey, values: string[]) {
  return Promise.all(values.map(async (v) => toB64(await mask(key, fromB64(v)))));
}

async function maskedInputs(session: string, role: SealedRole, limit: number, ladder: SealedLadder, key: JsonWebKey) {
  const inputs = sealedInputs(role, limit, ladder);
  const setPsi: 1 | 2 = inputs.psi === 1 ? 2 : 1;
  const order: number[] = [...inputs.set];
  while (order.length < inputs.setSize) order.push(-1);
  for (let i = order.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  const elem = toB64(await mask(key, await hashPoint(session, inputs.psi, inputs.element)));
  const set = await Promise.all(order.map(async (index) => toB64(await mask(key, await hashPoint(session, setPsi, index)))));
  return { elemIndex: inputs.element, order, elem, set };
}

function outcomeFor(ladder: SealedLadder, index: number): SealedOutcome {
  return { deal: true, price: ladderPoints(ladder)[index], currency: ladder.currency, atMidpoint: index === SEALED_MID };
}

/** Both PSIs from one side's point of view. */
function decide(state: SealedState, myElemDouble: string, theirSetDouble: string[], theirElemDouble: string, mySetDouble: string[]): SealedOutcome {
  if (state.elemIndex >= 0 && theirSetDouble.includes(myElemDouble)) return outcomeFor(state.ladder, state.elemIndex);
  const at = mySetDouble.indexOf(theirElemDouble);
  if (at >= 0 && state.setOrder[at] >= 0) return outcomeFor(state.ladder, state.setOrder[at]);
  return { deal: false };
}

// ---------- the three steps ----------

export async function sealedOpen(input: { session: string; thread: string; role: SealedRole; limit: number; ladder: SealedLadder; now: string }) {
  const key = await newScalar();
  const m = await maskedInputs(input.session, input.role, input.limit, input.ladder, key);
  const state: SealedState = { session: input.session, thread: input.thread, role: input.role, initiator: true, ladder: input.ladder, key, elemIndex: m.elemIndex, setOrder: m.order };
  const message: SealedMessage = { v: 1, kind: "open", session: input.session, thread: input.thread, role: input.role, ladder: input.ladder, at: input.now, elem: m.elem, set: m.set };
  return { state, message };
}

export async function sealedReply(open: SealedMessage, input: { role: SealedRole; limit: number; now: string }) {
  if (open.kind !== "open" || !open.elem || !open.set) throw new Error("not an open message");
  if (open.role === input.role) throw new Error("both sides have the same role");
  const key = await newScalar();
  const m = await maskedInputs(open.session, input.role, input.limit, open.ladder, key);
  const theirElemDouble = toB64(await mask(key, fromB64(open.elem)));
  const theirSetDouble = await maskAll(key, open.set);
  const state: SealedState = { session: open.session, thread: open.thread, role: input.role, initiator: false, ladder: open.ladder, key, elemIndex: m.elemIndex, setOrder: m.order, theirElemDouble, theirSetDouble };
  const message: SealedMessage = { v: 1, kind: "reply", session: open.session, thread: open.thread, role: input.role, ladder: open.ladder, at: input.now, elem: m.elem, set: m.set, dElem: theirElemDouble, dSet: theirSetDouble };
  return { state, message };
}

/** Initiator: learn the outcome and send the finishing message so the other side learns it too. */
export async function sealedFinish(state: SealedState, reply: SealedMessage, now: string) {
  if (reply.kind !== "reply" || reply.session !== state.session || !reply.elem || !reply.set || !reply.dElem || !reply.dSet) throw new Error("not a reply to this session");
  if (reply.dSet.length !== state.setOrder.length) throw new Error("bad reply size");
  const theirElemDouble = toB64(await mask(state.key, fromB64(reply.elem)));
  const theirSetDouble = await maskAll(state.key, reply.set);
  const outcome = decide(state, reply.dElem, theirSetDouble, theirElemDouble, reply.dSet);
  const message: SealedMessage = { v: 1, kind: "finish", session: state.session, thread: state.thread, role: state.role, ladder: state.ladder, at: now, dElem: theirElemDouble, dSet: theirSetDouble };
  return { state: { ...state, outcome }, message, outcome };
}

/** Responder: learn the outcome from the finishing message. */
export function sealedConclude(state: SealedState, finish: SealedMessage): SealedOutcome {
  if (finish.kind !== "finish" || finish.session !== state.session || !finish.dElem || !finish.dSet) throw new Error("not a finish for this session");
  if (!state.theirSetDouble || !state.theirElemDouble) throw new Error("not the responder");
  return decide(state, finish.dElem, state.theirSetDouble, state.theirElemDouble, finish.dSet);
}

// ---------- wire format ----------

export function validateSealedMessage(value: unknown): SealedMessage | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.v !== 1 || !["open", "reply", "finish", "skip"].includes(v.kind as string)) return null;
  if (typeof v.session !== "string" || !ID.test(v.session) || typeof v.thread !== "string" || !ID.test(v.thread)) return null;
  if (v.role !== "payer" && v.role !== "payee") return null;
  const ladder = validLadder(v.ladder);
  if (!ladder || typeof v.at !== "string" || v.at.length > 40 || !Number.isFinite(Date.parse(v.at))) return null;
  const point = (x: unknown) => typeof x === "string" && B64.test(x);
  const list = (x: unknown) => Array.isArray(x) && x.length > 0 && x.length <= SEALED_STEPS + 1 && x.every(point);
  const kind = v.kind as SealedKind;
  const out: SealedMessage = { v: 1, kind, session: v.session, thread: v.thread, role: v.role, ladder, at: v.at };
  if (kind === "open" || kind === "reply") {
    if (!point(v.elem) || !list(v.set)) return null;
    out.elem = v.elem as string;
    out.set = v.set as string[];
  }
  if (kind === "reply" || kind === "finish") {
    if (!point(v.dElem) || !list(v.dSet)) return null;
    out.dElem = v.dElem as string;
    out.dSet = v.dSet as string[];
  }
  return out;
}

export function encodeSealedPayload(message: SealedMessage) {
  const checked = validateSealedMessage(message);
  if (!checked) throw new Error("bad sealed-bid message");
  return SEALED_PREFIX + JSON.stringify(checked);
}

export function parseSealedPayload(plaintext: string): SealedMessage | null {
  if (!plaintext.startsWith(SEALED_PREFIX) || plaintext.length > 12_000) return null;
  try {
    return validateSealedMessage(JSON.parse(plaintext.slice(SEALED_PREFIX.length)));
  } catch {
    return null;
  }
}

export function formatPrice(amount: number, currency: string) {
  return (Number.isInteger(amount) ? String(amount) : amount.toFixed(2)) + " " + currency;
}

/** The line shown in the live negotiation view. */
export function describeSealed(outcome: SealedOutcome | null | undefined, kind?: SealedKind) {
  if (!outcome) return kind === "skip" ? "Sealed bids skipped: one side has no private limit set" : "Comparing sealed bids privately…";
  return outcome.deal
    ? "Sealed bids compared privately: deal possible at " + formatPrice(outcome.price, outcome.currency)
    : "No overlap; nobody saw anyone's number";
}

export function chatPreviewSealed(message: SealedMessage) {
  return message.kind === "skip" ? "🔒 Sealed bids skipped" : message.kind === "finish" ? "🔒 Sealed bids compared" : "🔒 Comparing sealed bids privately";
}
