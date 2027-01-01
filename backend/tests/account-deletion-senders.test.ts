import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-at-least-32-characters-long";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

const { prisma } = await import("../src/db.js");
const { deleteUserAccountCascade } = await import("../src/account-compliance.js");

async function dbAvailable() {
  try {
    await prisma.$queryRawUnsafe("select 1");
    return true;
  } catch {
    return false;
  }
}

const available = await dbAvailable();

test(
  "deleting a user who sent P2P and group messages succeeds and keeps other members' ciphertext",
  { skip: available ? false : "needs a Postgres database with the Prisma schema (prisma db push)" },
  async () => {
    const tag = `del${Date.now()}`;
    const mk = async (name: string) => {
      const user = await prisma.user.create({
        data: { username: `${tag}${name}`, email: `${tag}${name}@example.com`, passwordHash: "x" },
      });
      const device = await prisma.device.create({
        data: {
          userId: user.id,
          deviceName: "test",
          identityPublicKey: Buffer.alloc(32, 7),
          signingPublicKey: Buffer.alloc(32, 2),
          signedPreKeyId: 1,
          signedPreKey: Buffer.alloc(32, 3),
          signedPreKeySig: Buffer.alloc(64, 4),
        },
      });
      return { user, device };
    };
    const alice = await mk("alice");
    const bob = await mk("bob");
    try {
      const direct = await prisma.conversation.create({
        data: { type: "DIRECT", members: { create: [{ userId: alice.user.id }, { userId: bob.user.id }] } },
      });
      await prisma.message.create({
        data: {
          conversationId: direct.id,
          senderDeviceId: alice.device.id,
          recipientDeviceId: bob.device.id,
          ciphertext: Buffer.from("ciphertext"),
          nonce: Buffer.alloc(12),
          ratchetHeader: {},
        },
      });
      const group = await prisma.conversation.create({
        data: { type: "GROUP", members: { create: [{ userId: alice.user.id }, { userId: bob.user.id }] } },
      });
      await prisma.groupMlsBlob.create({
        data: { conversationId: group.id, senderDeviceId: alice.device.id, kind: "commit", payload: Buffer.from("commit") },
      });
      await prisma.groupMlsBlob.create({
        data: {
          conversationId: group.id,
          senderDeviceId: alice.device.id,
          recipientDeviceId: bob.device.id,
          kind: "welcome",
          payload: Buffer.from("welcome"),
        },
      });

      const result = await deleteUserAccountCascade(alice.user.id);
      assert.equal(result.deleted, true);
      assert.equal(await prisma.user.findUnique({ where: { id: alice.user.id } }), null);
      assert.ok(await prisma.user.findUnique({ where: { id: bob.user.id } }));

      const messages = await prisma.message.findMany({ where: { conversationId: direct.id } });
      assert.equal(messages.length, 1, "undelivered ciphertext for Bob is kept");
      assert.equal(messages[0]!.senderDeviceId, null);
      assert.equal(messages[0]!.senderUserId, alice.user.id);
      assert.equal(Buffer.from(messages[0]!.senderIdentityPublicKey ?? []).length, 32);
      assert.equal(messages[0]!.recipientDeviceId, bob.device.id);

      const blobs = await prisma.groupMlsBlob.findMany({ where: { conversationId: group.id } });
      assert.equal(blobs.length, 2, "group commits and welcomes stay for the other members");
      assert.ok(blobs.every((blob) => blob.senderDeviceId === null));
      assert.equal(blobs.find((blob) => blob.kind === "welcome")?.recipientDeviceId, bob.device.id);
    } finally {
      await prisma.user.deleteMany({ where: { id: { in: [alice.user.id, bob.user.id] } } });
      await prisma.$disconnect();
    }
  },
);
