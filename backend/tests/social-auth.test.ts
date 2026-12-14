import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import Fastify from "fastify";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { User } from "@prisma/client";
import type { SocialAuthDeps } from "../src/routes/social-auth.js";
import { createGoogleVerifier, InvalidIdentityToken, parseClientIds, type VerifiedIdentity } from "../src/google-identity.js";
import { displayNameFor, planSignIn, usernameCandidates } from "../src/social-auth.js";

type Mod = typeof import("../src/routes/social-auth.js");
let socialAuthRoutes: Mod["socialAuthRoutes"];

before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({ socialAuthRoutes } = await import("../src/routes/social-auth.js"));
});

const TOKEN = "header.payload.signature-long-enough";

function makeUser(over: Partial<User> = {}): User {
  return {
    id: "u-existing", username: "rich", email: "rich@example.com", passwordHash: "x", totpSecret: "enc",
    pendingTotpSecret: null, totpSetupExpiresAt: null, vaultVersion: 1, emailVerifiedAt: null, pendingEmail: null,
    emailPrefs: "all", timezone: null, lastActiveAt: null, resetFailures: 0, resetLockedUntil: null,
    displayName: "Rich", avatarUrl: null, avatarModelUrl: null, avatarConfig: null, greetingText: null,
    greetingAnimation: null, interests: [], createdAt: new Date(), updatedAt: new Date(),
    ...over,
  } as User;
}

function identity(over: Partial<VerifiedIdentity> = {}): VerifiedIdentity {
  return { provider: "google", subject: "g-123", email: "rich@example.com", emailVerified: true, name: "Richard Q", picture: null, ...over };
}

async function build(opts: {
  clientIds?: string[];
  verified?: VerifiedIdentity | Error;
  identityUserId?: string | null;
  emailUser?: User | null;
  signedIn?: boolean;
  taken?: string[];
} = {}) {
  const calls: { created: { username: string; email: string; displayName: string }[]; linked: string[]; completed: { userId: string; code?: string; trustBrowser: boolean }[]; touched: string[]; audits: string[] } = {
    created: [], linked: [], completed: [], touched: [], audits: [],
  };
  const users = new Map<string, User>();
  if (opts.emailUser) users.set(opts.emailUser.id, opts.emailUser);
  if (opts.identityUserId) users.set(opts.identityUserId, makeUser({ id: opts.identityUserId }));
  const deps: SocialAuthDeps = {
    googleClientIds: () => opts.clientIds ?? ["web.apps.googleusercontent.com", "android.apps.googleusercontent.com"],
    verifyGoogle: async () => {
      const v = opts.verified ?? identity();
      if (v instanceof Error) throw v;
      return v;
    },
    hasSession: async () => Boolean(opts.signedIn),
    findIdentity: async () => (opts.identityUserId ? { id: "ident-1", userId: opts.identityUserId } : null),
    touchIdentity: async (id) => { calls.touched.push(id); },
    findUserById: async (id) => users.get(id) ?? null,
    findUserByEmail: async (email) => (opts.emailUser && opts.emailUser.email === email ? opts.emailUser : null),
    usernameTaken: async (u) => (opts.taken ?? []).includes(u),
    createUserWithIdentity: async (input) => {
      calls.created.push({ username: input.username, email: input.email, displayName: input.displayName });
      return makeUser({ id: "u-new", username: input.username, email: input.email, totpSecret: null, displayName: input.displayName });
    },
    linkIdentity: async (user) => { calls.linked.push(user.id); return user; },
    completeSignIn: async (_request, _reply, user, input) => {
      calls.completed.push({ userId: user.id, code: input.code, trustBrowser: input.trustBrowser });
      if (!user.totpSecret) return { setupRequired: true, setupToken: "setup", secret: "S", otpauthUrl: "otpauth://x" };
      if (!input.code) return { mfaRequired: true, reason: "new_browser" };
      return { setupRequired: false, user: { id: user.id, username: user.username } };
    },
    audit: async (input) => { calls.audits.push(input.summary); },
  };
  const app = Fastify();
  await app.register(socialAuthRoutes, { deps });
  return { app, calls };
}

describe("social sign-in routes", () => {
  it("is off when GOOGLE_OAUTH_CLIENT_IDS is unset: 503 and providers say so", async () => {
    const { app, calls } = await build({ clientIds: [] });
    const providers = await app.inject({ method: "GET", url: "/auth/providers" });
    assert.equal(providers.statusCode, 200);
    assert.deepEqual(providers.json(), { google: { enabled: false, webClientId: null } });
    const res = await app.inject({ method: "POST", url: "/auth/google", payload: { idToken: TOKEN } });
    assert.equal(res.statusCode, 503);
    assert.equal(res.json().code, "provider_disabled");
    assert.equal(calls.completed.length, 0);
  });

  it("providers report Google on with the web client id first", async () => {
    const { app } = await build();
    const res = await app.inject({ method: "GET", url: "/auth/providers" });
    assert.deepEqual(res.json(), { google: { enabled: true, webClientId: "web.apps.googleusercontent.com" } });
    assert.ok(!("apple" in res.json()));
  });

  it("creates a new account for a new verified Google user and starts authenticator setup", async () => {
    const { app, calls } = await build({ taken: ["rich"] });
    const res = await app.inject({ method: "POST", url: "/auth/google", payload: { idToken: TOKEN } });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.setupRequired, true);
    assert.equal(body.isNewAccount, true);
    assert.equal(body.provider, "google");
    assert.equal(calls.created.length, 1);
    assert.notEqual(calls.created[0].username, "rich");
    assert.match(calls.created[0].username, /^[a-z0-9_]{3,24}$/);
    assert.equal(calls.created[0].email, "rich@example.com");
    assert.equal(calls.created[0].displayName, "Richard Q");
    assert.equal(calls.linked.length, 0);
  });

  it("links to an existing account with the same verified email", async () => {
    const existing = makeUser();
    const { app, calls } = await build({ emailUser: existing });
    const res = await app.inject({ method: "POST", url: "/auth/google", payload: { idToken: TOKEN } });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(calls.linked, ["u-existing"]);
    assert.equal(calls.created.length, 0);
    assert.equal(res.json().isNewAccount, false);
    // Linked accounts with 2FA still need the authenticator, exactly like password sign-in.
    assert.equal(res.json().mfaRequired, true);
    assert.deepEqual(calls.audits, ["Linked Google sign-in"]);
  });

  it("signs a known identity straight into its account and passes the 2FA code through", async () => {
    const { app, calls } = await build({ identityUserId: "u-known" });
    const res = await app.inject({ method: "POST", url: "/auth/google", payload: { idToken: TOKEN, code: "123456", trustBrowser: true } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().setupRequired, false);
    assert.deepEqual(calls.completed, [{ userId: "u-known", code: "123456", trustBrowser: true }]);
    assert.deepEqual(calls.touched, ["ident-1"]);
    assert.equal(calls.created.length + calls.linked.length, 0);
  });

  it("rejects an invalid token with 401", async () => {
    const { app, calls } = await build({ verified: new InvalidIdentityToken() });
    const res = await app.inject({ method: "POST", url: "/auth/google", payload: { idToken: TOKEN } });
    assert.equal(res.statusCode, 401);
    assert.equal(calls.completed.length, 0);
  });

  it("refuses to create or link with an unverified Google email", async () => {
    const { app, calls } = await build({ verified: identity({ emailVerified: false }), emailUser: makeUser() });
    const res = await app.inject({ method: "POST", url: "/auth/google", payload: { idToken: TOKEN } });
    assert.equal(res.statusCode, 403);
    assert.equal(calls.linked.length + calls.created.length + calls.completed.length, 0);
  });

  it("asks a signed-in client to sign out first and validates the body", async () => {
    const signed = await build({ signedIn: true });
    assert.equal((await signed.app.inject({ method: "POST", url: "/auth/google", payload: { idToken: TOKEN } })).statusCode, 409);
    const bad = await build();
    assert.equal((await bad.app.inject({ method: "POST", url: "/auth/google", payload: { idToken: "short" } })).statusCode, 400);
  });
});

describe("Google ID token verification", () => {
  const AUD = "web.apps.googleusercontent.com";
  let keys: ReturnType<typeof createLocalJWKSet>;
  let privateKey: CryptoKey;
  before(async () => {
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey as CryptoKey;
    const jwk = await exportJWK(pair.publicKey);
    keys = createLocalJWKSet({ keys: [{ ...jwk, kid: "k1", alg: "RS256", use: "sig" }] });
  });
  async function token(claims: Record<string, unknown>, opts: { aud?: string; iss?: string; exp?: string } = {}) {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(opts.iss ?? "https://accounts.google.com")
      .setAudience(opts.aud ?? AUD)
      .setSubject("1234567890")
      .setIssuedAt()
      .setExpirationTime(opts.exp ?? "10m")
      .sign(privateKey);
  }

  it("accepts a valid token and returns the verified email", async () => {
    const verify = createGoogleVerifier([AUD, "android.apps.googleusercontent.com"], keys);
    const id = await verify(await token({ email: "Rich@Example.com", email_verified: true, name: "Rich" }));
    assert.deepEqual(id, { provider: "google", subject: "1234567890", email: "rich@example.com", emailVerified: true, name: "Rich", picture: null });
  });

  it("marks an unverified email as unverified", async () => {
    const verify = createGoogleVerifier([AUD], keys);
    const id = await verify(await token({ email: "a@b.com", email_verified: false }));
    assert.equal(id.emailVerified, false);
  });

  it("rejects the wrong audience, wrong issuer, expired tokens and garbage", async () => {
    const verify = createGoogleVerifier([AUD], keys);
    await assert.rejects(verify(await token({}, { aud: "someone-else" })), InvalidIdentityToken);
    await assert.rejects(verify(await token({}, { iss: "https://evil.example" })), InvalidIdentityToken);
    await assert.rejects(verify(await token({}, { exp: "-5m" })), InvalidIdentityToken);
    await assert.rejects(verify("not-a-jwt"), InvalidIdentityToken);
    await assert.rejects(createGoogleVerifier([], keys)(await token({})), InvalidIdentityToken);
  });
});

describe("social sign-in helpers", () => {
  it("parses the client id list", () => {
    assert.deepEqual(parseClientIds(" a , b,,a "), ["a", "b"]);
    assert.deepEqual(parseClientIds(undefined), []);
  });
  it("suggests valid usernames", () => {
    const list = usernameCandidates("Ríchard.Q+tag@gmail.com", "Richard Qumsieh", () => 4242);
    assert.equal(list[0], "richard_q_tag");
    assert.ok(list.includes("richard_qumsieh"));
    assert.ok(list.includes("richard_q_tag4242"));
    for (const u of list) assert.match(u, /^[a-z0-9_]{3,24}$/);
    assert.equal(usernameCandidates("x@y.z", null, () => 1111)[0], "sophia_user");
  });
  it("picks a display name", () => {
    assert.equal(displayNameFor("  Rich  ", "a@b.c"), "Rich");
    assert.equal(displayNameFor(null, "rich@b.c"), "rich");
  });
  it("plans who a Google sign-in becomes", () => {
    assert.deepEqual(planSignIn({ identityUserId: "u1", emailUserId: "u2", emailVerified: false }), { kind: "existing-identity", userId: "u1" });
    assert.deepEqual(planSignIn({ identityUserId: null, emailUserId: "u2", emailVerified: true }), { kind: "link-by-email", userId: "u2" });
    assert.deepEqual(planSignIn({ identityUserId: null, emailUserId: "u2", emailVerified: false }), { kind: "unverified-email" });
    assert.deepEqual(planSignIn({ identityUserId: null, emailUserId: null, emailVerified: true }), { kind: "create" });
  });
});
