import assert from "node:assert/strict";
import type { MailResult, SmtpCheckResult } from "../src/mailer.js";
import { before, describe, it } from "node:test";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import type { AccountMailDeps } from "../src/account-mail.js";
import type { EngagementDeps } from "../src/engagement.js";
import { makeUnsubscribeToken } from "../src/engagement.js";
import { MemoryMail, hashRecovery, type SentMail } from "./helpers/memory-mail.js";

const NOON = new Date("2026-12-12T12:00:00Z");
const SECRET = "r".repeat(40);
type Mod = typeof import("../src/routes/account-mail.js");
let accountMailRoutes: Mod["accountMailRoutes"];

before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({ accountMailRoutes } = await import("../src/routes/account-mail.js"));
});

async function build(opts: { mailEnabled?: boolean; engagementEnabled?: boolean; user?: string | null; admins?: string[]; limit?: boolean; sendResult?: MailResult; smtpCheck?: (o: { sendTo?: string }) => Promise<SmtpCheckResult> } = {}) {
  const repo = new MemoryMail();
  repo.clock = () => NOON;
  const sent: SentMail[] = [];
  const mailOn = { value: opts.mailEnabled ?? true };
  const deps: AccountMailDeps = {
    repo,
    now: () => NOON,
    secret: () => SECRET,
    send: async (message) => { if (opts.sendResult && !opts.sendResult.ok) return opts.sendResult; sent.push(message); return { ok: true }; },
    mailEnabled: () => mailOn.value,
    appUrl: () => "https://app.example.com",
    hashPassword: async (password) => "hash:" + password,
    checkTotp: async (_s, code) => code === "123456",
    hashRecoveryCode: hashRecovery,
    passwordPolicy: (password) => (password.length < 8 ? "Password is too short" : null),
  };
  const engagement: EngagementDeps = {
    repo,
    now: () => NOON,
    send: deps.send,
    enabled: () => opts.engagementEnabled ?? true,
    appUrl: () => "https://app.example.com",
    apiOrigin: () => "https://api.example.com",
    secret: () => SECRET,
    signals: () => [],
  };
  const audits: string[] = [];
  const app = Fastify();
  if (opts.limit) await app.register(rateLimit, { global: false });
  const userId = opts.user === undefined ? "u1" : opts.user;
  await app.register(accountMailRoutes, {
    deps,
    engagement,
    adminIds: new Set(opts.admins ?? []),
    authenticate: async (_request, reply) => {
      if (!userId) { reply.code(401).send({ error: "Unauthorized" }); return null; }
      return { sub: userId, username: userId };
    },
    verifyPassword: async (_id, password) => password === "right-password",
    verifyUserTotp: async (_id, code) => code === "123456",
    setPrefs: async (id, patch) => { Object.assign(repo.users.get(id)!, patch); },
    loadPrefs: async (id) => repo.users.get(id)!,
    audit: async (input) => { audits.push(input.summary); },
    ...(opts.smtpCheck ? { smtpCheck: opts.smtpCheck } : {}),
  });
  return { app, repo, sent, mailOn, audits };
}

const json = (response: { body: string }) => JSON.parse(response.body);
const code6 = (mail: SentMail) => /(\d{3}) (\d{3})/.exec(mail.subject)!.slice(1, 3).join("");

describe("password reset routes", () => {
  it("answers forgot-password identically whether or not the account exists", async () => {
    const { app, repo, sent } = await build();
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com", emailVerifiedAt: NOON, totpSecret: "enc" });
    repo.addUser({ id: "u2", username: "sam", email: "sam@example.com" });
    const bodies = [];
    for (const identifier of ["alex", "sam", "ghost", "ghost@example.com"]) {
      const response = await app.inject({ method: "POST", url: "/auth/password/forgot", payload: { identifier } });
      assert.equal(response.statusCode, 202);
      bodies.push(response.body);
    }
    assert.equal(new Set(bodies).size, 1);
    assert.equal(sent.length, 1);
    // The old body shape (email) still works for existing web clients.
    const legacy = await app.inject({ method: "POST", url: "/auth/password/forgot", payload: { email: "alex@example.com" } });
    assert.equal(legacy.statusCode, 202);
  });

  it("returns 503 (a server-wide fact) when email is off, and recovery-options says so", async () => {
    const { app } = await build({ mailEnabled: false });
    const response = await app.inject({ method: "POST", url: "/auth/password/forgot", payload: { identifier: "alex" } });
    assert.equal(response.statusCode, 503);
    assert.equal(json(response).emailRecovery, false);
    const options = await app.inject({ method: "GET", url: "/auth/recovery-options" });
    assert.deepEqual(json(options), { emailRecovery: false, recoveryCodes: true });
  });

  it("resets with the emailed code and authenticator code", async () => {
    const { app, repo, sent } = await build();
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com", emailVerifiedAt: NOON, totpSecret: "enc" });
    await app.inject({ method: "POST", url: "/auth/password/forgot", payload: { identifier: "alex" } });
    const emailCode = code6(sent[0]!);
    const mismatch = await app.inject({ method: "POST", url: "/auth/password/reset", payload: { identifier: "alex", emailCode, code: "123456", password: "new-password-1", passwordConfirm: "different-1" } });
    assert.equal(mismatch.statusCode, 400);
    const wrong = await app.inject({ method: "POST", url: "/auth/password/reset", payload: { identifier: "alex", emailCode, code: "000000", password: "new-password-1", passwordConfirm: "new-password-1" } });
    assert.equal(wrong.statusCode, 401);
    const ok = await app.inject({ method: "POST", url: "/auth/password/reset", payload: { identifier: "alex", emailCode, code: "123456", password: "new-password-1", passwordConfirm: "new-password-1" } });
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(json(ok), { ok: true, vaultResetRequired: true });
    assert.equal(repo.users.get("u1")!.sessionsRevoked, 1);
  });

  it("rate limits forgot-password per IP (5 per 15 minutes)", async () => {
    const { app } = await build({ limit: true });
    const statuses = [];
    for (let i = 0; i < 7; i += 1) {
      statuses.push((await app.inject({ method: "POST", url: "/auth/password/forgot", payload: { identifier: "ghost" } })).statusCode);
    }
    assert.deepEqual(statuses, [202, 202, 202, 202, 202, 429, 429]);
  });

  it("resets with a recovery code when there is no email at all", async () => {
    const { app, repo } = await build({ mailEnabled: false });
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com", totpSecret: "enc" });
    repo.addRecoveryCodes("u1", [hashRecovery("AAAA-BBBB-CCCC-DDDD-EEEE")]);
    const response = await app.inject({ method: "POST", url: "/auth/password/reset-with-recovery-code", payload: { identifier: "alex", recoveryCode: "AAAA-BBBB-CCCC-DDDD-EEEE", code: "123456", password: "new-password-1", passwordConfirm: "new-password-1" } });
    assert.equal(response.statusCode, 200);
    assert.equal(repo.users.get("u1")!.vaultVersion, 2);
    const bad = await app.inject({ method: "POST", url: "/auth/password/reset-with-recovery-code", payload: { identifier: "alex", recoveryCode: "AAAA-BBBB-CCCC-DDDD-EEEE", code: "123456", password: "new-password-1", passwordConfirm: "new-password-1" } });
    assert.equal(bad.statusCode, 401);
  });
});

describe("settings routes", () => {
  it("verifies an email, sends the welcome email once, and reports status", async () => {
    const { app, repo, sent, audits } = await build();
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com", totpSecret: "enc" });
    const before = json(await app.inject({ method: "GET", url: "/me/security" }));
    assert.equal(before.emailVerified, false);
    assert.equal(before.mailAvailable, true);
    assert.equal(before.emailPrefs, "all");

    const request = await app.inject({ method: "POST", url: "/me/email/verification", payload: {} });
    assert.equal(request.statusCode, 200);
    assert.equal(json(request).sentTo, "a***@example.com");
    const again = await app.inject({ method: "POST", url: "/me/email/verification", payload: {} });
    assert.equal(again.statusCode, 429);

    const bad = await app.inject({ method: "POST", url: "/me/email/verify", payload: { code: "000000" } });
    assert.equal(bad.statusCode, 400);
    const ok = await app.inject({ method: "POST", url: "/me/email/verify", payload: { code: code6(sent[0]!) } });
    assert.equal(ok.statusCode, 200);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(sent.some((mail) => mail.subject === "Welcome to Sophia"));
    assert.ok(audits.includes("Verified email address"));
    assert.equal(json(await app.inject({ method: "GET", url: "/me/security" })).emailVerified, true);
  });

  it("requires sign-in", async () => {
    const { app } = await build({ user: null });
    for (const [method, url] of [["GET", "/me/security"], ["POST", "/me/email/verification"], ["POST", "/me/email/verify"], ["PUT", "/me/email/preferences"], ["POST", "/me/recovery-codes/regenerate"]] as const) {
      const response = await app.inject({ method, url, payload: {} });
      assert.equal(response.statusCode, 401, method + " " + url);
    }
  });

  it("saves preferences and a valid timezone, ignores bad ones", async () => {
    const { app, repo } = await build();
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com" });
    const response = await app.inject({ method: "PUT", url: "/me/email/preferences", payload: { emailPrefs: "essential", timezone: "Asia/Amman" } });
    assert.equal(response.statusCode, 200);
    assert.equal(repo.users.get("u1")!.emailPrefs, "essential");
    assert.equal(repo.users.get("u1")!.timezone, "Asia/Amman");
    await app.inject({ method: "PUT", url: "/me/email/preferences", payload: { timezone: "Mars/Olympus" } });
    assert.equal(repo.users.get("u1")!.timezone, "Asia/Amman");
    assert.equal((await app.inject({ method: "PUT", url: "/me/email/preferences", payload: { emailPrefs: "spam-me" } })).statusCode, 400);
  });

  it("regenerates 10 recovery codes after password and authenticator, shown once", async () => {
    const { app, repo } = await build();
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com", totpSecret: "enc" });
    repo.addRecoveryCodes("u1", [hashRecovery("OLD0-OLD0-OLD0-OLD0-OLD0")]);
    const wrong = await app.inject({ method: "POST", url: "/me/recovery-codes/regenerate", payload: { password: "nope", code: "123456" } });
    assert.equal(wrong.statusCode, 401);
    const response = await app.inject({ method: "POST", url: "/me/recovery-codes/regenerate", payload: { password: "right-password", code: "123456" } });
    assert.equal(response.statusCode, 200);
    const codes: string[] = json(response).recoveryCodes;
    assert.equal(codes.length, 10);
    assert.equal(new Set(codes).size, 10);
    assert.equal(await repo.countRecoveryCodes("u1"), 10);
    assert.equal(await repo.recoveryCodeExists("u1", hashRecovery("OLD0-OLD0-OLD0-OLD0-OLD0")), false);
    // Hashed at rest: nothing in the store equals a clear code.
    const stored = JSON.stringify([...repo.recovery.get("u1")!.keys()]);
    for (const code of codes) assert.ok(!stored.includes(code));
    assert.equal((await app.inject({ method: "GET", url: "/me/security" })).statusCode, 200);
    assert.equal(json(await app.inject({ method: "GET", url: "/me/security" })).recoveryCodesRemaining, 10);
  });
});

describe("unsubscribe", () => {
  it("unsubscribes from the emailed link, from the one-click POST, and can undo", async () => {
    const { app, repo } = await build();
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com", emailVerifiedAt: NOON });
    const token = makeUnsubscribeToken(SECRET, "u1");
    const get = await app.inject({ method: "GET", url: "/email/unsubscribe?t=" + encodeURIComponent(token) });
    assert.equal(get.statusCode, 200);
    assert.match(get.body, /unsubscribed/i);
    assert.equal(repo.users.get("u1")!.emailPrefs, "off");
    assert.match(String(get.headers["content-security-policy"]), /style-src 'unsafe-inline'/);

    await app.inject({ method: "POST", url: "/email/resubscribe?t=" + encodeURIComponent(token) });
    assert.equal(repo.users.get("u1")!.emailPrefs, "all");

    const oneClick = await app.inject({ method: "POST", url: "/email/unsubscribe?t=" + encodeURIComponent(token), headers: { "content-type": "application/x-www-form-urlencoded" }, payload: "List-Unsubscribe=One-Click" });
    assert.equal(oneClick.statusCode, 200);
    assert.equal(repo.users.get("u1")!.emailPrefs, "off");
  });

  it("rejects forged tokens", async () => {
    const { app, repo } = await build();
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com", emailVerifiedAt: NOON });
    const forged = await app.inject({ method: "GET", url: "/email/unsubscribe?t=u1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
    assert.equal(forged.statusCode, 400);
    assert.equal(repo.users.get("u1")!.emailPrefs, "all");
    assert.equal((await app.inject({ method: "GET", url: "/email/unsubscribe" })).statusCode, 400);
  });
});

describe("verification email failures say what is wrong", () => {
  it("separates 'not set up', 'set up wrong' and 'try again later', with a code for the app", async () => {
    const off = await build({ mailEnabled: false });
    off.repo.addUser({ id: "u1", username: "alex", email: "alex@example.com" });
    const offRes = await off.app.inject({ method: "POST", url: "/me/email/verification", payload: {} });
    assert.equal(offRes.statusCode, 503);
    assert.equal(json(offRes).code, "mail_off");

    const wrong = await build({ sendResult: { ok: false, reason: "send_failed", error: "EAUTH", kind: "config" } });
    wrong.repo.addUser({ id: "u1", username: "alex", email: "alex@example.com" });
    const wrongRes = await wrong.app.inject({ method: "POST", url: "/me/email/verification", payload: {} });
    assert.equal(wrongRes.statusCode, 503);
    assert.equal(json(wrongRes).code, "mail_misconfigured");
    assert.match(json(wrongRes).error, /SMTP/);

    const later = await build({ sendResult: { ok: false, reason: "send_failed", error: "ETIMEDOUT", kind: "temporary" } });
    later.repo.addUser({ id: "u1", username: "alex", email: "alex@example.com" });
    const laterRes = await later.app.inject({ method: "POST", url: "/me/email/verification", payload: {} });
    assert.equal(laterRes.statusCode, 502);
    assert.equal(json(laterRes).code, "send_failed");
    assert.match(json(laterRes).error, /few minutes/);
  });
});

describe("admin smtp-check", () => {
  const okResult: SmtpCheckResult = { ok: true, configured: true, summary: { host: "smtp.gmail.com", port: 465, secure: true, user: "me***@gmail.com", from: "Sophia <me***@gmail.com>", passLength: 16, sources: {} }, problems: [], warnings: [] };

  it("is hidden from non-admins", async () => {
    const { app } = await build({ admins: ["someone-else"], smtpCheck: async () => okResult });
    assert.equal((await app.inject({ method: "POST", url: "/admin/email/smtp-check", payload: {} })).statusCode, 404);
  });

  it("returns the check result and only mails the admin's own address", async () => {
    const calls: { sendTo?: string }[] = [];
    const { app, repo } = await build({ admins: ["u1"], smtpCheck: async (o) => { calls.push(o); return okResult; } });
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com" });
    const res = await app.inject({ method: "POST", url: "/admin/email/smtp-check", payload: {} });
    assert.equal(res.statusCode, 200);
    assert.equal(json(res).ok, true);
    await app.inject({ method: "POST", url: "/admin/email/smtp-check", payload: { send: true } });
    assert.deepEqual(calls, [{}, { sendTo: "alex@example.com" }]);
  });
});

describe("admin email tools", () => {
  it("hides them from everyone but SOPHIA_ADMIN_USER_IDS", async () => {
    const { app } = await build({ admins: ["someone-else"] });
    assert.equal((await app.inject({ method: "GET", url: "/admin/email/preview?kind=welcome" })).statusCode, 404);
    assert.equal((await app.inject({ method: "POST", url: "/admin/email/test", payload: { kind: "welcome" } })).statusCode, 404);
    assert.equal((await app.inject({ method: "POST", url: "/admin/email/announce", payload: { version: "1", notes: [], url: "https://x.example" } })).statusCode, 404);
  });

  it("previews every kind and sends a test only to the admin's own verified address", async () => {
    const { app, repo, sent } = await build({ admins: ["u1"] });
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com" });
    for (const kind of ["welcome", "miss_7", "miss_21", "digest", "update"]) {
      const preview = await app.inject({ method: "GET", url: "/admin/email/preview?kind=" + kind });
      assert.equal(preview.statusCode, 200, kind);
      assert.ok(json(preview).html.includes("<html"));
    }
    assert.equal((await app.inject({ method: "GET", url: "/admin/email/preview?kind=bogus" })).statusCode, 400);
    assert.equal((await app.inject({ method: "POST", url: "/admin/email/test", payload: { kind: "digest" } })).statusCode, 409);
    repo.users.get("u1")!.emailVerifiedAt = NOON;
    const test = await app.inject({ method: "POST", url: "/admin/email/test", payload: { kind: "digest" } });
    assert.equal(test.statusCode, 200);
    assert.equal(sent.at(-1)!.to, "alex@example.com");
    assert.match(sent.at(-1)!.subject, /^\[Test\]/);
  });

  it("announces an update through the engagement rules, and refuses while the switch is off", async () => {
    const on = await build({ admins: ["u1"] });
    on.repo.addUser({ id: "u1", username: "alex", email: "alex@example.com", emailVerifiedAt: NOON, timezone: "Asia/Amman" });
    const response = await on.app.inject({ method: "POST", url: "/admin/email/announce", payload: { version: "2.0.0", notes: ["Sealed bids"], url: "https://get.example.com" } });
    assert.deepEqual(json(response), { ok: true, queued: 1, sent: 1 });
    const bad = await on.app.inject({ method: "POST", url: "/admin/email/announce", payload: { version: "2.0.0", notes: [], url: "javascript:alert(1)" } });
    assert.equal(bad.statusCode, 400);

    const off = await build({ admins: ["u1"], engagementEnabled: false });
    off.repo.addUser({ id: "u1", username: "alex", email: "alex@example.com", emailVerifiedAt: NOON });
    const refused = await off.app.inject({ method: "POST", url: "/admin/email/announce", payload: { version: "2.0.0", notes: [], url: "https://get.example.com" } });
    assert.equal(refused.statusCode, 409);
    assert.equal(off.sent.length, 0);
  });
});
