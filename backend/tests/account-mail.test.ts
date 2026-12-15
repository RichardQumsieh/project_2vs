import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CODE_MINUTES,
  MAX_ATTEMPTS,
  completePasswordReset,
  confirmEmailVerification,
  hashCode,
  requestEmailVerification,
  requestPasswordReset,
  resetWithRecoveryCode,
  type AccountMailDeps,
} from "../src/account-mail.js";
import { MemoryMail, hashRecovery, type SentMail } from "./helpers/memory-mail.js";

const T0 = new Date("2026-12-12T10:00:00Z");
const SECRET = "s".repeat(40);

function setup() {
  const repo = new MemoryMail();
  const clock = { now: new Date(T0) };
  repo.clock = () => clock.now;
  const sent: SentMail[] = [];
  const resets: string[] = [];
  const flags: { mailEnabled: boolean; failSend: boolean; failKind?: "config" | "temporary" } = { mailEnabled: true, failSend: false };
  const deps: AccountMailDeps = {
    repo,
    now: () => clock.now,
    secret: () => SECRET,
    send: async (message) => {
      if (flags.failSend) return flags.failKind ? { ok: false, reason: "send_failed", kind: flags.failKind } : { ok: false, reason: "send_failed" };
      sent.push(message);
      return { ok: true };
    },
    mailEnabled: () => flags.mailEnabled,
    appUrl: () => "https://app.example.com",
    hashPassword: async (password) => "hash:" + password,
    checkTotp: async (_secret, code) => code === "123456",
    hashRecoveryCode: hashRecovery,
    passwordPolicy: (password) => (password.length < 8 ? "Password is too short" : null),
    afterReset: (id) => resets.push(id),
  };
  const advance = (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); };
  return { repo, deps, sent, resets, flags, advance, clock };
}

const codeFrom = (mail: SentMail) => /(\d{3}) (\d{3})/.exec(mail.subject)!.slice(1, 3).join("");

describe("email verification", () => {
  it("sends a 6-digit code to the account email and verifies it once", async () => {
    const { repo, deps, sent } = setup();
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com" });
    const result = await requestEmailVerification(deps, "u1");
    assert.equal(result.ok, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.to, "alex@example.com");
    assert.match(sent[0]!.html, /Confirm your email/);
    const code = codeFrom(sent[0]!);
    assert.match(code, /^\d{6}$/);
    // Hashed at rest: the code itself is stored nowhere.
    assert.ok(!JSON.stringify(repo.challenges).includes(code));
    assert.equal(repo.challenges[0]!.codeHash, hashCode(SECRET, "verify_email", "u1", code));

    const done = await confirmEmailVerification(deps, "u1", code);
    assert.equal(done.ok && done.firstVerification, true);
    assert.ok(repo.users.get("u1")!.emailVerifiedAt);
    // Single use.
    const again = await confirmEmailVerification(deps, "u1", code);
    assert.equal(again.ok, false);
  });

  it("locks the code after 5 wrong tries, even if the right code follows", async () => {
    const { repo, deps, sent } = setup();
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com" });
    await requestEmailVerification(deps, "u1");
    const code = codeFrom(sent[0]!);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) assert.equal((await confirmEmailVerification(deps, "u1", wrong)).ok, false);
    const late = await confirmEmailVerification(deps, "u1", code);
    assert.deepEqual(late, { ok: false, error: "too_many" });
    assert.equal(repo.users.get("u1")!.emailVerifiedAt, null);
  });

  it("expires after 15 minutes", async () => {
    const { repo, deps, sent, advance } = setup();
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com" });
    await requestEmailVerification(deps, "u1");
    advance((CODE_MINUTES + 1) * 60_000);
    assert.equal((await confirmEmailVerification(deps, "u1", codeFrom(sent[0]!))).ok, false);
  });

  it("rate limits resends: 60 second cooldown and 5 per hour", async () => {
    const { repo, deps, advance } = setup();
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com" });
    assert.equal((await requestEmailVerification(deps, "u1")).ok, true);
    assert.deepEqual(await requestEmailVerification(deps, "u1"), { ok: false, error: "rate_limited" });
    for (let i = 0; i < 4; i += 1) {
      advance(61_000);
      assert.equal((await requestEmailVerification(deps, "u1")).ok, true);
    }
    advance(61_000);
    assert.deepEqual(await requestEmailVerification(deps, "u1"), { ok: false, error: "rate_limited" });
  });

  it("changes the email only after the new address proves itself, and warns the old one", async () => {
    const { repo, deps, sent } = setup();
    repo.addUser({ id: "u1", username: "alex", email: "old@example.com", emailVerifiedAt: T0 });
    repo.addUser({ id: "u2", username: "sam", email: "taken@example.com" });
    assert.deepEqual(await requestEmailVerification(deps, "u1", "taken@example.com"), { ok: false, error: "email_taken" });
    assert.deepEqual(await requestEmailVerification(deps, "u1", "nope"), { ok: false, error: "invalid_email" });
    const result = await requestEmailVerification(deps, "u1", "New@Example.com");
    assert.equal(result.ok && result.changing, true);
    assert.equal(sent[0]!.to, "new@example.com");
    assert.equal(repo.users.get("u1")!.email, "old@example.com");
    const done = await confirmEmailVerification(deps, "u1", codeFrom(sent[0]!));
    assert.equal(done.ok && done.previousVerifiedEmail, "old@example.com");
    assert.equal(repo.users.get("u1")!.email, "new@example.com");
  });

  it("degrades without SMTP and when the send fails", async () => {
    const { repo, deps, flags } = setup();
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com" });
    flags.mailEnabled = false;
    assert.deepEqual(await requestEmailVerification(deps, "u1"), { ok: false, error: "mail_off" });
    flags.mailEnabled = true;
    flags.failSend = true;
    assert.deepEqual(await requestEmailVerification(deps, "u1"), { ok: false, error: "send_failed" });
    assert.equal(repo.challenges.length, 0, "a failed send leaves no live code behind");
    flags.failKind = "config";
    assert.deepEqual(await requestEmailVerification(deps, "u1"), { ok: false, error: "mail_misconfigured" }, "a rejected login is not a 'try again' error");
    flags.failKind = "temporary";
    assert.deepEqual(await requestEmailVerification(deps, "u1"), { ok: false, error: "send_failed" });
  });
});

describe("password reset by email", () => {
  const verifiedUser = (repo: MemoryMail, extra = {}) =>
    repo.addUser({ id: "u1", username: "alex", email: "alex@example.com", emailVerifiedAt: T0, totpSecret: "enc", ...extra });

  it("only mails verified addresses and says nothing different for unknown or unverified accounts", async () => {
    const { repo, deps, sent } = setup();
    repo.addUser({ id: "u2", username: "sam", email: "sam@example.com" });
    verifiedUser(repo);
    assert.equal(await requestPasswordReset(deps, "ghost"), "unknown");
    assert.equal(await requestPasswordReset(deps, "sam"), "unverified");
    assert.equal(await requestPasswordReset(deps, "sam@example.com"), "unverified");
    assert.equal(sent.length, 0);
    assert.equal(await requestPasswordReset(deps, "ALEX"), "sent");
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.to, "alex@example.com");
    assert.match(sent[0]!.text, /https:\/\/app\.example\.com\/reset-password\?token=/);
    assert.match(sent[0]!.text, /history recovery code/);
  });

  it("completes with the emailed code plus an authenticator code, then revokes everything", async () => {
    const { repo, deps, sent, resets } = setup();
    verifiedUser(repo);
    await requestPasswordReset(deps, "alex");
    const code = codeFrom(sent[0]!);
    const ok = await completePasswordReset(deps, { identifier: "alex", emailCode: code, code: "123456", password: "new-password-1" });
    assert.deepEqual(ok, { ok: true, vaultResetRequired: true });
    const user = repo.users.get("u1")!;
    assert.equal(user.passwordHash, "hash:new-password-1");
    assert.equal(user.vaultVersion, 2);
    assert.equal(user.sessionsRevoked, 1);
    assert.equal(user.devicesRevoked, 1);
    assert.equal(user.trustedBrowsers, 0);
    assert.deepEqual(resets, ["u1"]);
    assert.equal(sent.at(-1)!.subject, "Your Sophia password was changed");
    // Single use.
    const replay = await completePasswordReset(deps, { identifier: "alex", emailCode: code, code: "123456", password: "other-password-2" });
    assert.equal(replay.ok, false);
  });

  it("works from the web link token and never stores the token or code in clear", async () => {
    const { repo, deps, sent } = setup();
    verifiedUser(repo);
    await requestPasswordReset(deps, "alex");
    const token = decodeURIComponent(/token=([^\s"&]+)/.exec(sent[0]!.text)![1]!);
    const stored = JSON.stringify(repo.challenges);
    assert.ok(!stored.includes(token));
    assert.ok(!stored.includes(codeFrom(sent[0]!)));
    const ok = await completePasswordReset(deps, { token, code: "123456", password: "new-password-1" });
    assert.equal(ok.ok, true);
  });

  it("requires the second factor when TOTP is on, and counts every failure toward 5 attempts", async () => {
    const { repo, deps, sent } = setup();
    verifiedUser(repo);
    await requestPasswordReset(deps, "alex");
    const code = codeFrom(sent[0]!);
    assert.equal((await completePasswordReset(deps, { identifier: "alex", emailCode: code, password: "new-password-1" })).ok, false);
    assert.equal((await completePasswordReset(deps, { identifier: "alex", emailCode: code, code: "000000", password: "new-password-1" })).ok, false);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 3; i += 1) assert.equal((await completePasswordReset(deps, { identifier: "alex", emailCode: wrong, code: "123456", password: "new-password-1" })).ok, false);
    assert.equal(repo.challenges[0]!.attempts, MAX_ATTEMPTS);
    // Five failures burn the code: the correct code and factor no longer work.
    assert.equal((await completePasswordReset(deps, { identifier: "alex", emailCode: code, code: "123456", password: "new-password-1" })).ok, false);
    assert.equal(repo.users.get("u1")!.passwordHash, "old-hash");
  });

  it("accepts an unused recovery code as the second factor and burns it", async () => {
    const { repo, deps, sent } = setup();
    verifiedUser(repo);
    repo.addRecoveryCodes("u1", [hashRecovery("AAAA-BBBB-CCCC-DDDD-EEEE")]);
    await requestPasswordReset(deps, "alex");
    const code = codeFrom(sent[0]!);
    const ok = await completePasswordReset(deps, { identifier: "alex", emailCode: code, code: "aaaa-bbbb-cccc-dddd-eeee", password: "new-password-1" });
    assert.equal(ok.ok, true);
    assert.equal(await repo.recoveryCodeExists("u1", hashRecovery("AAAABBBBCCCCDDDDEEEE")), false);
  });

  it("expires after 15 minutes and rejects weak passwords without burning an attempt", async () => {
    const { repo, deps, sent, advance } = setup();
    verifiedUser(repo);
    await requestPasswordReset(deps, "alex");
    const code = codeFrom(sent[0]!);
    const weak = await completePasswordReset(deps, { identifier: "alex", emailCode: code, code: "123456", password: "short" });
    assert.deepEqual(weak, { ok: false, error: "policy", message: "Password is too short" });
    assert.equal(repo.challenges[0]!.attempts, 0);
    advance(16 * 60_000);
    assert.equal((await completePasswordReset(deps, { identifier: "alex", emailCode: code, code: "123456", password: "new-password-1" })).ok, false);
  });

  it("rate limits requests per account: 60s cooldown, then 3 per hour", async () => {
    const { repo, deps, advance } = setup();
    verifiedUser(repo);
    assert.equal(await requestPasswordReset(deps, "alex"), "sent");
    assert.equal(await requestPasswordReset(deps, "alex"), "throttled");
    advance(61_000);
    assert.equal(await requestPasswordReset(deps, "alex"), "sent");
    advance(61_000);
    assert.equal(await requestPasswordReset(deps, "alex"), "sent");
    advance(61_000);
    assert.equal(await requestPasswordReset(deps, "alex"), "throttled");
  });

  it("a new request invalidates the previous code", async () => {
    const { repo, deps, sent, advance } = setup();
    verifiedUser(repo);
    await requestPasswordReset(deps, "alex");
    const first = codeFrom(sent[0]!);
    advance(61_000);
    await requestPasswordReset(deps, "alex");
    const second = codeFrom(sent[1]!);
    if (first !== second) {
      assert.equal((await completePasswordReset(deps, { identifier: "alex", emailCode: first, code: "123456", password: "new-password-1" })).ok, false);
    }
    assert.equal((await completePasswordReset(deps, { identifier: "alex", emailCode: second, code: "123456", password: "new-password-1" })).ok, true);
  });

  it("is off, without throwing, when SMTP is not configured", async () => {
    const { repo, deps, flags, sent } = setup();
    verifiedUser(repo);
    flags.mailEnabled = false;
    assert.equal(await requestPasswordReset(deps, "alex"), "mail_off");
    assert.equal(sent.length, 0);
  });

  it("allows an email reset without TOTP only when the account never enrolled one", async () => {
    const { repo, deps, sent } = setup();
    verifiedUser(repo, { totpSecret: null });
    await requestPasswordReset(deps, "alex");
    const ok = await completePasswordReset(deps, { identifier: "alex", emailCode: codeFrom(sent[0]!), password: "new-password-1" });
    assert.equal(ok.ok, true);
  });
});

describe("offline recovery-code reset", () => {
  const CODES = ["1111-2222-3333-4444-5555", "AAAA-BBBB-CCCC-DDDD-EEEE", "9999-8888-7777-6666-5555"];
  const account = () => {
    const ctx = setup();
    ctx.repo.addUser({ id: "u1", username: "alex", email: "alex@example.com", totpSecret: "enc" });
    ctx.repo.addRecoveryCodes("u1", CODES.map(hashRecovery));
    return ctx;
  };

  it("resets with one recovery code plus the authenticator, burning the code", async () => {
    const { repo, deps, resets } = account();
    const result = await resetWithRecoveryCode(deps, { identifier: "alex", recoveryCode: CODES[0]!, code: "123456", password: "new-password-1" });
    assert.deepEqual(result, { ok: true, vaultResetRequired: true });
    assert.equal(repo.users.get("u1")!.vaultVersion, 2);
    assert.deepEqual(resets, ["u1"]);
    assert.equal(await repo.countRecoveryCodes("u1"), 2);
    const replay = await resetWithRecoveryCode(deps, { identifier: "alex", recoveryCode: CODES[0]!, code: "123456", password: "new-password-2" });
    assert.equal(replay.ok, false);
  });

  it("lets a user who lost their phone use two different recovery codes", async () => {
    const { repo, deps } = account();
    const same = await resetWithRecoveryCode(deps, { identifier: "alex", recoveryCode: CODES[0]!, code: CODES[0]!, password: "new-password-1" });
    assert.equal(same.ok, false);
    const ok = await resetWithRecoveryCode(deps, { identifier: "alex", recoveryCode: CODES[0]!, code: CODES[1]!, password: "new-password-1" });
    assert.equal(ok.ok, true);
    assert.equal(await repo.countRecoveryCodes("u1"), 1);
  });

  it("works by email address too, and answers identically for unknown accounts", async () => {
    const { deps } = account();
    const real = await resetWithRecoveryCode(deps, { identifier: "alex@example.com", recoveryCode: "0000-0000-0000-0000-0000", code: "123456", password: "new-password-1" });
    const ghost = await resetWithRecoveryCode(deps, { identifier: "ghost", recoveryCode: "0000-0000-0000-0000-0000", code: "123456", password: "new-password-1" });
    assert.deepEqual(real, ghost);
  });

  it("locks the flow for 15 minutes after 5 failures, even for the right code", async () => {
    const { repo, deps, advance } = account();
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      const bad = await resetWithRecoveryCode(deps, { identifier: "alex", recoveryCode: "0000-0000-0000-0000-0000", code: "123456", password: "new-password-1" });
      assert.equal(bad.ok, false);
    }
    assert.ok(repo.users.get("u1")!.resetLockedUntil);
    const locked = await resetWithRecoveryCode(deps, { identifier: "alex", recoveryCode: CODES[0]!, code: "123456", password: "new-password-1" });
    assert.equal(locked.ok, false);
    advance(16 * 60_000);
    const after = await resetWithRecoveryCode(deps, { identifier: "alex", recoveryCode: CODES[0]!, code: "123456", password: "new-password-1" });
    assert.equal(after.ok, true);
  });

  it("requires a second factor and refuses accounts that never enrolled TOTP", async () => {
    const { repo, deps } = account();
    const noFactor = await resetWithRecoveryCode(deps, { identifier: "alex", recoveryCode: CODES[0]!, code: "999999", password: "new-password-1" });
    assert.equal(noFactor.ok, false);
    repo.addUser({ id: "u3", username: "kim", email: "kim@example.com" });
    const noTotp = await resetWithRecoveryCode(deps, { identifier: "kim", recoveryCode: CODES[0]!, code: "123456", password: "new-password-1" });
    assert.equal(noTotp.ok, false);
  });

  it("does not need email at all", async () => {
    const { deps, flags, sent } = account();
    flags.mailEnabled = false;
    const ok = await resetWithRecoveryCode(deps, { identifier: "alex", recoveryCode: CODES[2]!, code: "123456", password: "new-password-1" });
    assert.equal(ok.ok, true);
    assert.equal(sent.length, 0);
  });
});
