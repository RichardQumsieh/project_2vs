process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-at-least-32-characters-long";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import fastifyCookie from "@fastify/cookie";
import {
  CREDIT_TOPUP_EXPIRY_MONTHS,
  LEGAL_CONTACT_EMAIL,
  LEGAL_EFFECTIVE_DATE,
  MINIMUM_AGE_YEARS,
  PRIVACY_VERSION,
  TERMS_VERSION,
  needsAgeGate,
  needsLegalReconsent,
  validateAgeGate,
} from "../src/legal-policy.js";

const { deleteUserAccountCascade, exportUserData } = await import("../src/account-compliance.js");
const { legalRoutes } = await import("../src/routes/legal.js");
const FIXED_NOW = new Date("2027-01-25T12:00:00.000Z");

test("validateAgeGate enforces 18+ strictly across DOB and attestation", () => {
  // Exact 18th birthday -> accepted
  const exact18 = validateAgeGate({ dateOfBirth: "2009-01-25" }, FIXED_NOW);
  assert.equal(exact18.ok, true);
  if (exact18.ok) assert.equal(exact18.dateOfBirth?.toISOString().slice(0, 10), "2009-01-25");

  // 1 day under 18 -> rejected EVEN IF ageAttested18Plus is true
  const under18 = validateAgeGate(
    { dateOfBirth: "2009-01-26", ageAttested18Plus: true },
    FIXED_NOW,
  );
  assert.equal(under18.ok, false);
  if (!under18.ok) assert.equal(under18.code, "underage");

  // Attestation only -> accepted
  const attested = validateAgeGate({ ageAttested18Plus: true }, FIXED_NOW);
  assert.equal(attested.ok, true);
  if (attested.ok) assert.equal(attested.dateOfBirth, null);

  // Neither DOB nor attestation -> rejected
  const missing = validateAgeGate({ ageAttested18Plus: false }, FIXED_NOW);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.code, "age_required");

  // Invalid calendar date (Feb 30) or future date -> rejected
  const badDate = validateAgeGate({ dateOfBirth: "2000-02-30" }, FIXED_NOW);
  assert.equal(badDate.ok, false);
  if (!badDate.ok) assert.equal(badDate.code, "invalid_dob");

  const futureDate = validateAgeGate({ dateOfBirth: "2030-01-01" }, FIXED_NOW);
  assert.equal(futureDate.ok, false);
  if (!futureDate.ok) assert.equal(futureDate.code, "invalid_dob");
});

test("needsLegalReconsent detects outdated or missing versions", () => {
  assert.equal(
    needsLegalReconsent({
      termsAcceptedVersion: TERMS_VERSION,
      privacyAcceptedVersion: PRIVACY_VERSION,
    }),
    false,
  );
  assert.equal(
    needsLegalReconsent({
      termsAcceptedVersion: "2026-01-01.v0",
      privacyAcceptedVersion: PRIVACY_VERSION,
    }),
    true,
  );
  assert.equal(
    needsLegalReconsent({
      termsAcceptedVersion: null,
      privacyAcceptedVersion: null,
    }),
    true,
  );
  assert.equal(needsAgeGate({ ageAttestedAt: null }), true);
  assert.equal(needsAgeGate({ ageAttestedAt: FIXED_NOW }), false);
});

test("legal constants match agreed contact email and billing coordination", () => {
  assert.equal(LEGAL_CONTACT_EMAIL, "sophia.app.team@gmail.com");
  assert.equal(MINIMUM_AGE_YEARS, 18);
  assert.equal(CREDIT_TOPUP_EXPIRY_MONTHS, 12);
  assert.ok(LEGAL_EFFECTIVE_DATE.length === 10);
});

test("exportUserData returns GDPR JSON with E2EE notice and excludes passwordHash/secrets", async () => {
  const mockDb: any = {
    user: {
      findUnique: async () => ({
        id: "u1",
        username: "richard",
        email: "richard@example.com",
        emailVerifiedAt: FIXED_NOW,
        emailPrefs: "all",
        timezone: "Asia/Amman",
        displayName: "Richard",
        bio: "Hello",
        interests: ["faith"],
        statusText: null,
        statusEmoji: null,
        statusPrivacy: "everyone",
        readReceipts: true,
        discoverability: "everyone",
        showInSuggestions: false,
        dateOfBirth: new Date("2003-02-01T00:00:00.000Z"),
        ageAttestedAt: FIXED_NOW,
        termsAcceptedVersion: TERMS_VERSION,
        termsAcceptedAt: FIXED_NOW,
        privacyAcceptedVersion: PRIVACY_VERSION,
        privacyAcceptedAt: FIXED_NOW,
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
        lastActiveAt: FIXED_NOW,
      }),
    },
    cloudSophiaConsent: { findMany: async () => [{ id: "c1", versionId: "cloud-sophia-v1", purposeText: "p", grantedAt: FIXED_NOW, withdrawnAt: null }] },
    aiAuthorizationConsent: { findMany: async () => [] },
    device: { findMany: async () => [{ id: "d1", deviceName: "Pixel", createdAt: FIXED_NOW, lastSeenAt: FIXED_NOW }] },
    pushDevice: { findMany: async () => [{ id: "p1", platform: "android", createdAt: FIXED_NOW, lastSeenAt: FIXED_NOW }] },
    conversationMember: { findMany: async () => [{ conversationId: "conv1", role: "member", joinedAt: FIXED_NOW }] },
    sophiaConversation: { findMany: async () => [{ id: "sc1", lastSeq: 1, createdAt: FIXED_NOW, updatedAt: FIXED_NOW }] },
    sophiaMessage: { findMany: async () => [{ id: "m1", conversationId: "sc1", role: "user", seq: 1, createdAt: FIXED_NOW }] },
    sophiaRoutine: { findMany: async () => [] },
    sophiaMemory: { findMany: async () => [] },
    sophiaArtifact: { findMany: async () => [] },
    sophiaConnectedAccount: { findMany: async () => [{ id: "conn1", provider: "gmail", accountEmail: "r@gmail.com", status: "connected", createdAt: FIXED_NOW }] },
    integrationConnection: { findMany: async () => [] },
    userBlock: { findMany: async () => [{ blockedUserId: "u2", createdAt: FIXED_NOW }] },
    contentReport: { findMany: async () => [{ id: "rep1", targetType: "ai_message", targetId: "m1", reason: "inaccurate", status: "open", createdAt: FIXED_NOW }] },
    savedBookmark: { findMany: async () => [] },
    task: { findMany: async () => [] },
    reminder: { findMany: async () => [] },
    accountActivityEvent: { findMany: async () => [] },
  };

  const exported = await exportUserData("u1", { db: mockDb, now: () => FIXED_NOW });
  assert.equal(exported.profile?.username, "richard");
  assert.equal(exported.legalConsents.termsAcceptedVersion, TERMS_VERSION);
  assert.equal(exported.legalConsents.dateOfBirth, "2003-02-01");
  assert.ok(exported.e2eeNotice.includes("SQLCipher"));
  assert.equal(exported.sophiaConversations[0]?.messages.length, 1);
  assert.equal(exported.blocks.length, 1);
  assert.equal(exported.contentReports.length, 1);
  assert.equal((exported.profile as any)?.passwordHash, undefined);
});

test("deleteUserAccountCascade deletes B2/vault media, revokes connectors, clears orphan tables, and deletes User", async () => {
  const deletedB2: string[] = [];
  const deletedVault: string[] = [];
  const revoked: string[] = [];
  const deletedTables: string[] = [];

  const mkDel = (name: string) => async () => {
    deletedTables.push(name);
    return { count: 1 };
  };

  const mockDb: any = {
    mediaObject: { findMany: async () => [{ objectKey: "b2/chat-1" }], deleteMany: mkDel("mediaObject") },
    profileImage: { findMany: async () => [{ objectKey: "b2/avatar-1" }] },
    glow: { findMany: async () => [{ objectKey: "b2/glow-1" }], deleteMany: mkDel("glow") },
    sophiaMedia: { findMany: async () => [{ savedObjectKey: "vault/img-1" }] },
    sophiaDocument: { findMany: async () => [{ storageKey: "vault/doc-1", filledStorageKey: "vault/doc-1-filled" }] },
    longVideoJob: { findMany: async () => [{ storageKey: "vault/vid-1" }] },
    sophiaArtifact: { findMany: async () => [{ objectKey: "vault/saved-1" }] },
    sophiaConnectedAccount: { findMany: async () => [{ id: "sc1", provider: "google", refreshCiphertext: "enc" }], deleteMany: mkDel("sophiaConnectedAccount") },
    integrationConnection: { findMany: async () => [{ id: "ic1", provider: "github", refreshTokenEncrypted: "enc" }], deleteMany: mkDel("integrationConnection") },
    bankConnection: { findMany: async () => [{ id: "bc1", provider: "plaid", accessTokenCiphertext: "enc" }], deleteMany: mkDel("bankConnection") },
    sophiaRoutinePendingAction: { deleteMany: mkDel("sophiaRoutinePendingAction") },
    sophiaMessage: { deleteMany: mkDel("sophiaMessage") },
    glowView: { deleteMany: mkDel("glowView") },
    glowAudienceMember: { deleteMany: mkDel("glowAudienceMember") },
    glowCloseFriend: { deleteMany: mkDel("glowCloseFriend") },
    scheduledMessage: { deleteMany: mkDel("scheduledMessage") },
    horizonSave: { deleteMany: mkDel("horizonSave") },
    horizonHiddenPlace: { deleteMany: mkDel("horizonHiddenPlace") },
    sharedMusicAccess: { deleteMany: mkDel("sharedMusicAccess") },
    conciergeBooking: { deleteMany: mkDel("conciergeBooking") },
    paymentAuditLog: { deleteMany: mkDel("paymentAuditLog") },
    paymentLedgerEntry: { deleteMany: mkDel("paymentLedgerEntry") },
    paymentGuardrail: { deleteMany: mkDel("paymentGuardrail") },
    financeTransaction: { deleteMany: mkDel("financeTransaction") },
    billReminderLog: { deleteMany: mkDel("billReminderLog") },
    pushDevice: { deleteMany: mkDel("pushDevice") },
    user: {
      delete: async ({ where }: { where: { id: string } }) => {
        deletedTables.push(`user:${where.id}`);
        return { id: where.id };
      },
    },
  };

  const result = await deleteUserAccountCascade("u1", {
    db: mockDb,
    deleteB2Object: async (k) => { deletedB2.push(k); },
    deleteVaultObject: async (k) => { deletedVault.push(k); },
    revokeOAuthToken: async (p) => { revoked.push(p); },
    now: () => FIXED_NOW,
  });

  assert.equal(result.deleted, true);
  assert.deepEqual(deletedB2.sort(), ["b2/avatar-1", "b2/chat-1", "b2/glow-1"]);
  assert.deepEqual(deletedVault.sort(), ["vault/doc-1", "vault/doc-1-filled", "vault/img-1", "vault/saved-1", "vault/vid-1"]);
  assert.deepEqual(revoked.sort(), ["github", "google", "plaid"]);
  assert.ok(deletedTables.includes("sophiaMessage"));
  assert.ok(deletedTables.includes("bankConnection"));
  assert.ok(deletedTables.includes("pushDevice"));
  assert.ok(deletedTables.includes("user:u1"));
});

test("legalRoutes handles /legal/versions, consent versioning, reports, and DELETE /account confirmation", async () => {
  const userState: any = {
    id: "u1",
    username: "richard",
    termsAcceptedVersion: "old-v0",
    termsAcceptedAt: null,
    privacyAcceptedVersion: null,
    privacyAcceptedAt: null,
    ageAttestedAt: null,
    dateOfBirth: null,
  };
  const reports: any[] = [];

  const mockDb: any = {
    user: {
      findUnique: async () => ({ ...userState }),
      update: async ({ data }: any) => {
        Object.assign(userState, data);
        return { ...userState };
      },
      delete: async () => ({ id: "u1" }),
    },
    cloudSophiaConsent: { findFirst: async () => null },
    contentReport: {
      create: async ({ data }: any) => {
        const row = { id: "rep-1", ...data, status: "open", createdAt: FIXED_NOW };
        reports.push(row);
        return row;
      },
      findMany: async () => reports,
    },
  };

  const app = Fastify();
  await app.register(fastifyCookie);
  await app.register(legalRoutes, {
    requireUser: async () => ({ sub: "u1", username: "richard" }) as any,
    deps: {
      db: mockDb,
      deleteB2Object: async () => undefined,
      deleteVaultObject: async () => undefined,
      revokeOAuthToken: async () => undefined,
      now: () => FIXED_NOW,
    },
  });

  // 1. Public versions endpoint
  const vRes = await app.inject({ method: "GET", url: "/legal/versions" });
  assert.equal(vRes.statusCode, 200);
  const vBody = vRes.json();
  assert.equal(vBody.versions.terms, TERMS_VERSION);
  assert.equal(vBody.contactEmail, "sophia.app.team@gmail.com");

  // 2. Consent check reports needsReconsent + needsAgeGate
  const c1 = await app.inject({ method: "GET", url: "/legal/consent" });
  assert.equal(c1.statusCode, 200);
  assert.equal(c1.json().needsReconsent, true);
  assert.equal(c1.json().needsAgeGate, true);

  // 3. Rejects outdated version
  const badVer = await app.inject({
    method: "POST",
    url: "/legal/consent",
    payload: { termsVersion: "old-v0", privacyVersion: PRIVACY_VERSION, ageAttested18Plus: true },
  });
  assert.equal(badVer.statusCode, 400);

  // 4. Rejects underage DOB
  const underageRes = await app.inject({
    method: "POST",
    url: "/legal/consent",
    payload: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, dateOfBirth: "2012-05-01" },
  });
  assert.equal(underageRes.statusCode, 400);
  assert.equal(underageRes.json().code, "underage");

  // 5. Accepts valid 18+ consent
  const goodConsent = await app.inject({
    method: "POST",
    url: "/legal/consent",
    payload: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, dateOfBirth: "2003-02-01" },
  });
  assert.equal(goodConsent.statusCode, 200);
  assert.equal(goodConsent.json().needsReconsent, false);

  // 6. Content report
  const repRes = await app.inject({
    method: "POST",
    url: "/reports",
    payload: { targetType: "ai_message", targetId: "msg-42", reason: "inaccurate", excerpt: "Bad answer" },
  });
  assert.equal(repRes.statusCode, 201);
  assert.equal(reports.length, 1);

  // 7. DELETE /account requires confirm: "DELETE"
  const badDel = await app.inject({ method: "DELETE", url: "/account", payload: { confirm: "NOPE" } });
  assert.equal(badDel.statusCode, 400);

  const okDel = await app.inject({ method: "DELETE", url: "/account", payload: { confirm: "DELETE" } });
  assert.equal(okDel.statusCode, 200);
  assert.equal(okDel.json().deleted, true);

  await app.close();
});
