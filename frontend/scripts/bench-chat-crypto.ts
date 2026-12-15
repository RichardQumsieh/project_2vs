/**
 * Chat crypto micro-benchmark (Node WebCrypto, a proxy for react-native-quick-crypto on Hermes).
 *
 *   cd frontend && npx tsx scripts/bench-chat-crypto.ts [rttMs]
 *
 * Times the primitives one chat message costs, then models a send with the measured crypto
 * plus a network round trip (default 150 ms) for the old and new send paths.
 */
import { createIdentityMaterial } from "../lib/crypto/identity";
import { encryptForDevice } from "../lib/crypto/multi-device";
import { ratchetDecrypt, ratchetEncrypt } from "../lib/crypto/ratchet";
import { acceptSession, initiateSession, type PreKeyBundle } from "../lib/crypto/x3dh";
import { encryptArchiveMessage } from "../lib/crypto/account-archive";
import { encryptDeviceBackup } from "../lib/crypto/device-backup";
import { dh, generateX25519 } from "../lib/crypto/keys";
import { b64ToBytes } from "../lib/crypto/bytes";
import type { IdentityMaterial, StoredSession } from "../lib/crypto/types";

const rtt = Number(process.argv[2] ?? 150);

function bundleFor(identity: IdentityMaterial, deviceId: string): PreKeyBundle {
  const otk = identity.oneTimePreKeys[0];
  return {
    deviceId,
    identityPublicKey: identity.identity.x25519.publicKey,
    signingPublicKey: identity.identity.signing.publicKey,
    signedPreKey: { id: identity.signedPreKey.keyId, publicKey: identity.signedPreKey.publicKey, signature: identity.signedPreKey.signature },
    oneTimePreKey: otk ? { id: otk.keyId, publicKey: otk.publicKey } : undefined,
  };
}

async function time(label: string, runs: number, fn: () => Promise<unknown>) {
  for (let i = 0; i < 3; i += 1) await fn();
  const start = performance.now();
  for (let i = 0; i < runs; i += 1) await fn();
  const each = (performance.now() - start) / runs;
  console.log(label.padEnd(46) + each.toFixed(3).padStart(9) + " ms");
  return each;
}

async function main() {
const alice = await createIdentityMaterial(4);
const bob = await createIdentityMaterial(4);
const archive = await generateX25519();
const vaultKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
const text = "Hey! Are we still on for dinner tonight at 8? 🍝";

const keygen = await time("X25519 key generation", 200, () => generateX25519());
await time("X25519 ECDH", 200, () => dh(alice.identity.x25519.privateJwk, b64ToBytes(bob.identity.x25519.publicKey)));
const x3dh = await time("X3DH initiate (once per device pair)", 50, () => initiateSession(alice, bundleFor(bob, "bob")));

const initiated = await initiateSession(alice, bundleFor(bob, "bob"));
let session: StoredSession = {
  conversationId: "c1", remoteDeviceId: "bob", direction: "outgoing",
  remoteIdentity: initiated.remoteIdentity, handshake: initiated.extra, state: initiated.state,
};
const ratchet = await time("Ratchet encrypt for one device (cached session)", 500, async () => {
  const out = await encryptForDevice(alice, "c1", text, "bob", undefined, session);
  session = out.session;
});
const archiveEnc = await time("Archive envelope (ephemeral ECDH+HKDF+AES)", 200, () =>
  encryptArchiveMessage("u1", "c1", crypto.randomUUID(), text, Buffer.from(archive.publicKey).toString("base64")));
const backup = await time("Recovery record AES-GCM", 500, () => encryptDeviceBackup(vaultKey, "scope", { id: "m", plaintext: text }));

// Receive: 100 messages decrypted serially through one ratchet (what opening a busy chat costs when nothing is cached).
const sender = await initiateSession(alice, bundleFor(bob, "bob"));
const wire: Awaited<ReturnType<typeof ratchetEncrypt>>[] = [];
for (let i = 0; i < 100; i += 1) wire.push(structuredClone(await ratchetEncrypt(sender.state, text + i, sender.extra)));
const first = wire[0]!.ratchetHeader;
const start = performance.now();
const receiver = await acceptSession(bob, alice.identity.x25519.publicKey, first.dh, first.otkId);
let state = receiver;
for (const message of wire) state = (await ratchetDecrypt(state, message.ratchetHeader, message.ciphertext, message.nonce)).state;
const decrypt100 = performance.now() - start;
console.log("Decrypt 100 incoming messages (serial ratchet)".padEnd(46) + decrypt100.toFixed(3).padStart(9) + " ms");

// One direct message to a 1:1 chat where each side has one device and both have archive keys.
const cryptoPerSend = ratchet + archiveEnc * 2 + backup * 2;
const oldPath = 5 * rtt + cryptoPerSend; // archive-keys GET, recipient-devices GET, recovery POST, send POST, recovery POST
const newDelivered = 1 * rtt + cryptoPerSend; // routing cached; recovery uploads off the critical path
console.log("");
console.log("Crypto per sent message (1:1)".padEnd(46) + cryptoPerSend.toFixed(2).padStart(9) + " ms");
console.log(("Old send: shown + delivered (" + rtt + " ms RTT)").padEnd(46) + oldPath.toFixed(0).padStart(9) + " ms (composer locked the whole time)");
console.log("New send: bubble on screen".padEnd(46) + "      ~16 ms (next frame, optimistic)");
console.log(("New send: delivered (" + rtt + " ms RTT, warm)").padEnd(46) + newDelivered.toFixed(0).padStart(9) + " ms");
console.log("Old receive: polling every 5 s".padEnd(46) + "     2500 ms average wait, up to 5000 ms + 2 RTT");
console.log(("New receive: WebSocket push").padEnd(46) + (rtt / 2 + ratchet).toFixed(0).padStart(9) + " ms (one-way + decrypt)");
void keygen; void x3dh;
}

void main();
