import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import {
  activeStatus,
  canSeeStatus,
  checkProfileImage,
  resolveStatusExpiry,
  setStatusSchema,
  sniffImage,
  statusFor,
  updateAboutSchema,
  uploadProfileImageSchema,
  profileImageUrl,
} from "../src/profile.ts";
import { publicUser } from "../src/util.ts";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
const { serializeConversation } = await import("../src/routes/conversations.ts");
// conversations.ts opens Redis clients on import; close them so the test process can exit.
after(async () => {
  const { redis, redisSub } = await import("../src/redis.ts");
  redis.disconnect();
  redisSub.disconnect();
  const { prisma } = await import("../src/db.ts");
  await prisma.$disconnect();
});

const NOW = new Date("2026-12-14T12:00:00Z");
const hour = 60 * 60 * 1000;

function png(width: number, height: number) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

function jpeg(width: number, height: number) {
  // SOI, an APP0 segment, then SOF0 with the size.
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46,
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
  ]);
}

function webpX(width: number, height: number) {
  const bytes = new Uint8Array(30);
  bytes.set([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBPVP8X")]);
  const w = width - 1;
  const h = height - 1;
  bytes.set([w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff, h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff], 24);
  return bytes;
}

describe("status line validation", () => {
  it("accepts text up to 80 characters with an optional emoji", () => {
    const ok = setStatusSchema.safeParse({ text: "  In a meeting  ", emoji: "📅" });
    assert.equal(ok.success, true);
    if (ok.success) assert.equal(ok.data.text, "In a meeting");
    assert.equal(setStatusSchema.safeParse({ text: "a".repeat(80) }).success, true);
    assert.equal(setStatusSchema.safeParse({ text: "a".repeat(81) }).success, false);
    assert.equal(setStatusSchema.safeParse({ emoji: "🌴" }).success, true, "emoji alone is a status");
    assert.equal(setStatusSchema.safeParse({ emoji: "🇯🇴" }).success, true, "flags are one emoji");
    assert.equal(setStatusSchema.safeParse({ emoji: "👩🏽‍💻" }).success, true, "ZWJ sequences are one emoji");
  });

  it("rejects empty, multi-line, letter 'emoji' and unknown fields", () => {
    assert.equal(setStatusSchema.safeParse({ text: "   " }).success, false);
    assert.equal(setStatusSchema.safeParse({ text: "line\nbreak" }).success, false);
    assert.equal(setStatusSchema.safeParse({ text: "hi", emoji: "abc" }).success, false);
    assert.equal(setStatusSchema.safeParse({ text: "hi", color: "red" }).success, false);
    assert.equal(setStatusSchema.safeParse({ text: "hi", privacy: "friends" }).success, false);
    assert.equal(setStatusSchema.safeParse({ text: "hi", expiresAt: "tomorrow" }).success, false);
  });

  it("checks the expiry on the server clock", () => {
    assert.equal(resolveStatusExpiry(null, NOW), null);
    assert.equal(resolveStatusExpiry(undefined, NOW), null);
    const inAnHour = resolveStatusExpiry(new Date(NOW.getTime() + hour).toISOString(), NOW);
    assert.ok(inAnHour instanceof Date);
    assert.deepEqual(resolveStatusExpiry(new Date(NOW.getTime() - hour).toISOString(), NOW), { error: "That time has already passed" });
    assert.ok("error" in (resolveStatusExpiry(new Date(NOW.getTime() + 9 * 24 * hour).toISOString(), NOW) as object));
  });

  it("validates the about fields", () => {
    assert.equal(updateAboutSchema.safeParse({ bio: "Builder in Amman.\nCoffee first." }).success, true);
    assert.equal(updateAboutSchema.safeParse({ bio: "x".repeat(161) }).success, false);
    assert.equal(updateAboutSchema.safeParse({ displayName: "" }).success, false);
    assert.equal(updateAboutSchema.safeParse({ statusPrivacy: "contacts" }).success, true);
    assert.equal(updateAboutSchema.safeParse({}).success, false);
  });
});

describe("status expiry and privacy", () => {
  const user = { statusText: "On vacation", statusEmoji: "🌴", statusExpiresAt: new Date(NOW.getTime() + hour), statusPrivacy: "everyone" };

  it("hides a status once it has expired", () => {
    assert.deepEqual(activeStatus(user, NOW), { text: "On vacation", emoji: "🌴", expiresAt: new Date(NOW.getTime() + hour).toISOString() });
    assert.equal(activeStatus(user, new Date(NOW.getTime() + 2 * hour)), null);
    assert.deepEqual(activeStatus({ statusText: "Focus", statusExpiresAt: null }, NOW), { text: "Focus", emoji: null, expiresAt: null });
    assert.equal(activeStatus({ statusText: "  ", statusEmoji: null }, NOW), null);
  });

  it("enforces everyone / contacts / nobody", () => {
    assert.equal(canSeeStatus("everyone", "stranger"), true);
    assert.equal(canSeeStatus("contacts", "stranger"), false);
    assert.equal(canSeeStatus("contacts", "contact"), true);
    assert.equal(canSeeStatus("nobody", "contact"), false);
    assert.equal(canSeeStatus("nobody", "self"), true);
    assert.equal(canSeeStatus("weird", "stranger"), true, "unknown values fall back to the default (everyone)");
    assert.equal(statusFor({ ...user, statusPrivacy: "contacts" }, "stranger", NOW), null);
    assert.ok(statusFor({ ...user, statusPrivacy: "contacts" }, "contact", NOW));
  });

  it("publicUser shows the most private view unless told otherwise", () => {
    const row = { id: "u1", username: "ada", displayName: "Ada", avatarUrl: null, coverUrl: "https://api.example/profile-images/c", bio: "  Hi  ", ...user, statusPrivacy: "contacts" };
    assert.equal(publicUser(row, { now: NOW }).status, null);
    assert.equal(publicUser(row, { relation: "contact", now: NOW }).status?.text, "On vacation");
    assert.equal(publicUser(row, { relation: "self", now: NOW }).status?.emoji, "🌴");
    assert.equal(publicUser(row, { now: NOW }).bio, "Hi");
    assert.equal(publicUser(row, { now: NOW }).coverUrl, "https://api.example/profile-images/c");
  });

  it("conversation lists treat members as contacts", () => {
    const peer = { id: "u2", username: "bea", displayName: "Bea", avatarUrl: null, statusText: "Heads down", statusEmoji: "🎧", statusExpiresAt: null, statusPrivacy: "contacts" };
    const hidden = { ...peer, statusPrivacy: "nobody" };
    const me = { id: "u1", username: "ada", displayName: "Ada", avatarUrl: null };
    const conversation = serializeConversation({ id: "c1", type: "DIRECT", updatedAt: NOW, members: [{ userId: "u1", user: me }, { userId: "u2", user: peer }] }, "u1");
    assert.equal(conversation.peer?.status?.text, "Heads down");
    assert.equal(conversation.members.find((member) => member.userId === "u2")?.status?.emoji, "🎧");
    const secret = serializeConversation({ id: "c1", type: "DIRECT", updatedAt: NOW, members: [{ userId: "u1", user: me }, { userId: "u2", user: hidden }] }, "u1");
    assert.equal(secret.peer?.status, null);
  });
});

describe("profile photo checks", () => {
  it("reads the real type and size from PNG, JPEG and WebP headers", () => {
    assert.deepEqual(sniffImage(png(512, 512)), { mime: "image/png", width: 512, height: 512 });
    assert.deepEqual(sniffImage(jpeg(1500, 500)), { mime: "image/jpeg", width: 1500, height: 500 });
    assert.deepEqual(sniffImage(webpX(800, 800)), { mime: "image/webp", width: 800, height: 800 });
    assert.equal(sniffImage(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>")), null);
    assert.equal(sniffImage(new Uint8Array(4)), null);
  });

  it("accepts a square avatar and a wide cover", () => {
    assert.ok(!("error" in checkProfileImage("avatar", "image/png", png(512, 512))));
    assert.ok(!("error" in checkProfileImage("cover", "image/jpeg", jpeg(1500, 500))));
  });

  it("rejects lies, wrong shapes and oversize files", () => {
    assert.deepEqual(checkProfileImage("avatar", "image/jpeg", png(512, 512)), { error: "The file is not the image type it claims to be" });
    assert.deepEqual(checkProfileImage("avatar", "image/jpeg", jpeg(1500, 500)), { error: "Profile photos must be square" });
    assert.deepEqual(checkProfileImage("cover", "image/png", png(512, 512)), { error: "Cover photos must be wide" });
    assert.deepEqual(checkProfileImage("avatar", "image/png", png(16, 16)), { error: "That image is too small" });
    assert.deepEqual(checkProfileImage("avatar", "image/png", png(8000, 8000)), { error: "That image is too large" });
    const big = new Uint8Array(1024 * 1024 + 1);
    big.set(png(512, 512));
    assert.deepEqual(checkProfileImage("avatar", "image/png", big), { error: "Profile photos can be up to 1 MB" });
    assert.deepEqual(checkProfileImage("avatar", "image/png", new TextEncoder().encode("GIF89a................................")), { error: "Use a JPEG, PNG or WebP image" });
  });

  it("only takes base64 images of an allowed type", () => {
    const data = Buffer.from(png(512, 512)).toString("base64");
    assert.equal(uploadProfileImageSchema.safeParse({ kind: "avatar", mime: "image/png", data }).success, true);
    assert.equal(uploadProfileImageSchema.safeParse({ kind: "avatar", mime: "image/svg+xml", data }).success, false);
    assert.equal(uploadProfileImageSchema.safeParse({ kind: "banner", mime: "image/png", data }).success, false);
    assert.equal(uploadProfileImageSchema.safeParse({ kind: "avatar", mime: "image/png", data: "not base64!!" }).success, false);
    assert.equal(profileImageUrl("https://api.sophia-build.com/", "abc"), "https://api.sophia-build.com/profile-images/abc");
  });
});
