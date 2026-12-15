import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { MailMessage, MailResult } from "./mailer.js";
import { emailChangedMail, maskEmail, passwordChangedMail, resetPasswordMail, verifyEmailMail } from "./email-templates.js";

/**
 * Email verification, password reset and recovery-code reset.
 *
 * Everything here is pure over an injected repository and mailer, so the rules (expiry, attempts,
 * rate limits, generic answers) are tested without Postgres or SMTP. The Prisma repository is in
 * account-mail-store.ts and the HTTP layer in routes/account-mail.ts.
 */
export const CODE_MINUTES = 15;
export const MAX_ATTEMPTS = 5;
export const RESET_LOCK_MINUTES = 15;
const MIN_RESEND_MS = 60_000;
const HOUR_MS = 60 * 60 * 1000;
const VERIFY_PER_HOUR = 5;
const RESET_PER_HOUR = 3;

export type UserRec = {
  id: string;
  username: string;
  email: string;
  displayName: string | null;
  emailVerifiedAt: Date | null;
  pendingEmail: string | null;
  totpSecret: string | null;
  emailPrefs: string;
  timezone: string | null;
  resetLockedUntil: Date | null;
};

export type ChallengePurpose = "verify_email" | "reset_password";

export type ChallengeRec = {
  id: string;
  userId: string;
  purpose: ChallengePurpose;
  email: string;
  codeHash: string;
  linkHash: string | null;
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
};

export interface AccountMailRepo {
  findUserByIdentifier(identifier: string): Promise<UserRec | null>;
  findUserById(id: string): Promise<UserRec | null>;
  emailTaken(email: string, exceptUserId: string): Promise<boolean>;
  /** Creates a challenge and invalidates every older active one for the same user and purpose. */
  createChallenge(input: { userId: string; purpose: ChallengePurpose; email: string; codeHash: string; linkHash: string | null; expiresAt: Date }): Promise<ChallengeRec>;
  deleteChallenge(id: string): Promise<void>;
  latestChallenge(userId: string, purpose: ChallengePurpose): Promise<ChallengeRec | null>;
  countChallengesSince(userId: string, purpose: ChallengePurpose, since: Date): Promise<number>;
  challengeByLink(linkHash: string): Promise<ChallengeRec | null>;
  addAttempt(id: string): Promise<number>;
  setPendingEmail(userId: string, email: string | null): Promise<void>;
  /** Atomic: consume the challenge, move to the verified email, clear pendingEmail. */
  verifyEmail(input: { userId: string; challengeId: string; email: string; now: Date }): Promise<"ok" | "conflict" | "stale">;
  countRecoveryCodes(userId: string): Promise<number>;
  recoveryCodeExists(userId: string, codeHash: string): Promise<boolean>;
  replaceRecoveryCodes(userId: string, hashes: string[]): Promise<void>;
  recordResetFailure(userId: string, now: Date): Promise<void>;
  /**
   * Atomic: consume the challenge (if given) and each recovery code, set the password, bump
   * vaultVersion, revoke every session, trusted browser and messaging device, and clear throttles.
   * Returns false, changing nothing, if any one-time item was already used.
   */
  applyPasswordReset(input: { userId: string; passwordHash: string; now: Date; challengeId?: string; recoveryCodeHashes: string[] }): Promise<boolean>;
}

export type AccountMailDeps = {
  repo: AccountMailRepo;
  now: () => Date;
  /** Key material for hashing short codes. At least 32 bytes of secret. */
  secret: () => string;
  send: (message: MailMessage) => Promise<MailResult>;
  mailEnabled: () => boolean;
  appUrl: () => string;
  hashPassword: (password: string) => Promise<string>;
  checkTotp: (encryptedSecret: string, code: string) => Promise<boolean>;
  hashRecoveryCode: (code: string) => string;
  passwordPolicy: (password: string, email: string) => string | null;
  /** Called after a successful reset: close sockets. */
  afterReset?: (userId: string) => void;
  log?: (message: string, fields?: Record<string, unknown>) => void;
};

export function generateCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashCode(secret: string, purpose: ChallengePurpose, userId: string, code: string) {
  return createHmac("sha256", secret).update("email-code:" + purpose + ":" + userId + ":" + code).digest("hex");
}

export function hashLinkToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function sameHex(a: string, b: string) {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

function isActive(challenge: ChallengeRec, now: Date) {
  return !challenge.consumedAt && challenge.expiresAt > now && challenge.attempts < MAX_ATTEMPTS;
}

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

function looksLikeEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

async function issueChallenge(deps: AccountMailDeps, user: UserRec, purpose: ChallengePurpose, email: string, withLink: boolean) {
  const code = generateCode();
  const linkToken = withLink ? randomBytes(32).toString("base64url") : null;
  const challenge = await deps.repo.createChallenge({
    userId: user.id,
    purpose,
    email,
    codeHash: hashCode(deps.secret(), purpose, user.id, code),
    linkHash: linkToken ? hashLinkToken(linkToken) : null,
    expiresAt: new Date(deps.now().getTime() + CODE_MINUTES * 60_000),
  });
  return { challenge, code, linkToken };
}

async function throttled(deps: AccountMailDeps, userId: string, purpose: ChallengePurpose, perHour: number) {
  const now = deps.now();
  const latest = await deps.repo.latestChallenge(userId, purpose);
  if (latest && now.getTime() - latest.createdAt.getTime() < MIN_RESEND_MS) return true;
  return (await deps.repo.countChallengesSince(userId, purpose, new Date(now.getTime() - HOUR_MS))) >= perHour;
}

/* ------------------------------ email verification ------------------------------ */

export type VerifyRequestResult =
  | { ok: true; sentTo: string; changing: boolean }
  | { ok: false; error: "mail_off" | "mail_misconfigured" | "rate_limited" | "already_verified" | "email_taken" | "invalid_email" | "send_failed" | "no_user" };

export async function requestEmailVerification(deps: AccountMailDeps, userId: string, requestedEmail?: string): Promise<VerifyRequestResult> {
  if (!deps.mailEnabled()) return { ok: false, error: "mail_off" };
  const user = await deps.repo.findUserById(userId);
  if (!user) return { ok: false, error: "no_user" };
  const target = requestedEmail === undefined ? (user.pendingEmail ?? user.email) : normalizeEmail(requestedEmail);
  if (!looksLikeEmail(target)) return { ok: false, error: "invalid_email" };
  const changing = target !== user.email;
  if (!changing && user.emailVerifiedAt) return { ok: false, error: "already_verified" };
  if (changing && (await deps.repo.emailTaken(target, user.id))) return { ok: false, error: "email_taken" };
  if (await throttled(deps, user.id, "verify_email", VERIFY_PER_HOUR)) return { ok: false, error: "rate_limited" };

  const { challenge, code } = await issueChallenge(deps, user, "verify_email", target, false);
  await deps.repo.setPendingEmail(user.id, changing ? target : null);
  const mail = verifyEmailMail({ name: user.displayName ?? user.username, code, minutes: CODE_MINUTES });
  const sent = await deps.send({ to: target, ...mail });
  if (!sent.ok) {
    await deps.repo.deleteChallenge(challenge.id);
    if (changing) await deps.repo.setPendingEmail(user.id, null);
    // "config" failures (bad login, sender refused, TLS mismatch) will not fix themselves: say so.
    if (sent.reason === "not_configured") return { ok: false, error: "mail_off" };
    if (sent.reason === "send_failed" && sent.kind === "config") return { ok: false, error: "mail_misconfigured" };
    return { ok: false, error: "send_failed" };
  }
  return { ok: true, sentTo: maskEmail(target), changing };
}

export type VerifyConfirmResult =
  | { ok: true; email: string; firstVerification: boolean; previousVerifiedEmail: string | null }
  | { ok: false; error: "invalid" | "too_many" | "conflict" };

export async function confirmEmailVerification(deps: AccountMailDeps, userId: string, rawCode: string): Promise<VerifyConfirmResult> {
  const now = deps.now();
  const user = await deps.repo.findUserById(userId);
  const challenge = user ? await deps.repo.latestChallenge(userId, "verify_email") : null;
  if (!user || !challenge || challenge.consumedAt || challenge.expiresAt <= now) return { ok: false, error: "invalid" };
  if (challenge.attempts >= MAX_ATTEMPTS) return { ok: false, error: "too_many" };
  const code = rawCode.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code) || !sameHex(challenge.codeHash, hashCode(deps.secret(), "verify_email", userId, code))) {
    const attempts = await deps.repo.addAttempt(challenge.id);
    return { ok: false, error: attempts >= MAX_ATTEMPTS ? "too_many" : "invalid" };
  }
  // Read before the write: the repository may hand back the same object it then updates.
  const before = { email: user.email, verifiedAt: user.emailVerifiedAt };
  const changed = challenge.email !== before.email;
  const result = await deps.repo.verifyEmail({ userId, challengeId: challenge.id, email: challenge.email, now });
  if (result === "conflict") return { ok: false, error: "conflict" };
  if (result === "stale") return { ok: false, error: "invalid" };
  return {
    ok: true,
    email: challenge.email,
    firstVerification: !before.verifiedAt || changed,
    previousVerifiedEmail: changed && before.verifiedAt ? before.email : null,
  };
}

export async function notifyEmailChanged(deps: AccountMailDeps, user: { displayName: string | null; username: string }, previousEmail: string, newEmail: string) {
  const mail = emailChangedMail({ name: user.displayName ?? user.username, newEmailMasked: maskEmail(newEmail) });
  return deps.send({ to: previousEmail, ...mail });
}

/* ------------------------------ password reset by email ------------------------------ */

export type ResetRequestOutcome = "sent" | "unknown" | "unverified" | "throttled" | "mail_off" | "send_failed";

/**
 * Starts an emailed reset. The HTTP layer answers 202 with the same text for every outcome other than
 * "mail_off" (a server-wide fact, not a per-account one), so accounts cannot be enumerated. Only verified
 * addresses ever receive a code.
 */
export async function requestPasswordReset(deps: AccountMailDeps, identifier: string): Promise<ResetRequestOutcome> {
  if (!deps.mailEnabled()) return "mail_off";
  const user = await deps.repo.findUserByIdentifier(identifier.trim().toLowerCase());
  if (!user) return "unknown";
  if (!user.emailVerifiedAt) return "unverified";
  if (await throttled(deps, user.id, "reset_password", RESET_PER_HOUR)) return "throttled";
  const { challenge, code, linkToken } = await issueChallenge(deps, user, "reset_password", user.email, true);
  const base = deps.appUrl();
  const link = base && linkToken ? base + "/reset-password?token=" + encodeURIComponent(linkToken) : undefined;
  const mail = resetPasswordMail({ name: user.displayName ?? user.username, code, minutes: CODE_MINUTES, ...(link ? { link } : {}) });
  const sent = await deps.send({ to: user.email, ...mail });
  if (!sent.ok) {
    await deps.repo.deleteChallenge(challenge.id);
    return "send_failed";
  }
  return "sent";
}

export type ResetInput = {
  /** Web link token, or an identifier plus the 6-digit emailCode. */
  token?: string;
  identifier?: string;
  emailCode?: string;
  /** Authenticator code or an unused recovery code. Required when the account has two-step verification. */
  code?: string;
  password: string;
};

export type ResetResult =
  | { ok: true; vaultResetRequired: true }
  | { ok: false; error: "invalid" | "policy"; message: string };

const INVALID: ResetResult = { ok: false, error: "invalid", message: "That code is invalid or has expired." };

/** Verifies a second factor: a TOTP code, or an unused recovery code that differs from the ones already used. */
async function secondFactor(deps: AccountMailDeps, user: UserRec, code: string | undefined, alreadyUsed: string[]): Promise<{ ok: boolean; recoveryHash?: string }> {
  if (!user.totpSecret) return { ok: true };
  const value = (code ?? "").trim();
  if (!value) return { ok: false };
  if (/^\d{6}$/.test(value)) return { ok: await deps.checkTotp(user.totpSecret, value) };
  const hash = deps.hashRecoveryCode(value);
  if (alreadyUsed.includes(hash)) return { ok: false };
  return (await deps.repo.recoveryCodeExists(user.id, hash)) ? { ok: true, recoveryHash: hash } : { ok: false };
}

export async function completePasswordReset(deps: AccountMailDeps, input: ResetInput): Promise<ResetResult> {
  const now = deps.now();
  let challenge: ChallengeRec | null = null;
  let viaLink = false;
  if (input.token) {
    viaLink = true;
    challenge = await deps.repo.challengeByLink(hashLinkToken(input.token));
  } else if (input.identifier && input.emailCode) {
    const found = await deps.repo.findUserByIdentifier(input.identifier.trim().toLowerCase());
    challenge = found ? await deps.repo.latestChallenge(found.id, "reset_password") : null;
  }
  if (!challenge || challenge.purpose !== "reset_password" || !isActive(challenge, now)) return INVALID;
  const user = await deps.repo.findUserById(challenge.userId);
  if (!user || !user.emailVerifiedAt || user.email !== challenge.email) return INVALID;

  const policy = deps.passwordPolicy(input.password, user.email);
  if (policy) return { ok: false, error: "policy", message: policy };

  if (!viaLink) {
    const supplied = (input.emailCode ?? "").replace(/\s/g, "");
    if (!/^\d{6}$/.test(supplied) || !sameHex(challenge.codeHash, hashCode(deps.secret(), "reset_password", user.id, supplied))) {
      await deps.repo.addAttempt(challenge.id);
      return INVALID;
    }
  }
  const factor = await secondFactor(deps, user, input.code, []);
  if (!factor.ok) {
    await deps.repo.addAttempt(challenge.id);
    return INVALID;
  }
  const passwordHash = await deps.hashPassword(input.password);
  const applied = await deps.repo.applyPasswordReset({
    userId: user.id,
    passwordHash,
    now,
    challengeId: challenge.id,
    recoveryCodeHashes: factor.recoveryHash ? [factor.recoveryHash] : [],
  });
  if (!applied) return INVALID;
  await finishReset(deps, user);
  return { ok: true, vaultResetRequired: true };
}

/* --------------------------- reset with offline recovery codes --------------------------- */

export type RecoveryResetInput = {
  identifier: string;
  recoveryCode: string;
  /** Authenticator code, or a second, different recovery code. */
  code: string;
  password: string;
};

const RECOVERY_INVALID: ResetResult = { ok: false, error: "invalid", message: "Those details didn\u2019t match, or too many tries. Wait a few minutes and try again." };

/** No-email fallback: a recovery code stands in for the mailbox, plus a second factor. */
export async function resetWithRecoveryCode(deps: AccountMailDeps, input: RecoveryResetInput): Promise<ResetResult> {
  const now = deps.now();
  const user = await deps.repo.findUserByIdentifier(input.identifier.trim().toLowerCase());
  if (!user || !user.totpSecret) {
    // Burn comparable time so an unknown account looks like a wrong code.
    await deps.hashPassword(input.password).catch(() => undefined);
    return RECOVERY_INVALID;
  }
  if (user.resetLockedUntil && user.resetLockedUntil > now) return RECOVERY_INVALID;
  const policy = deps.passwordPolicy(input.password, user.email);
  if (policy) return { ok: false, error: "policy", message: policy };

  const primary = deps.hashRecoveryCode(input.recoveryCode);
  const primaryOk = /^[0-9A-Fa-f-\s]{10,}$/.test(input.recoveryCode.trim()) && (await deps.repo.recoveryCodeExists(user.id, primary));
  const factor = primaryOk ? await secondFactor(deps, user, input.code, [primary]) : { ok: false };
  if (!primaryOk || !factor.ok) {
    await deps.repo.recordResetFailure(user.id, now);
    return RECOVERY_INVALID;
  }
  const passwordHash = await deps.hashPassword(input.password);
  const applied = await deps.repo.applyPasswordReset({
    userId: user.id,
    passwordHash,
    now,
    recoveryCodeHashes: [primary, ...(factor.recoveryHash ? [factor.recoveryHash] : [])],
  });
  if (!applied) {
    await deps.repo.recordResetFailure(user.id, now);
    return RECOVERY_INVALID;
  }
  await finishReset(deps, user);
  return { ok: true, vaultResetRequired: true };
}

async function finishReset(deps: AccountMailDeps, user: UserRec) {
  deps.afterReset?.(user.id);
  if (user.emailVerifiedAt && deps.mailEnabled()) {
    const whenLabel = deps.now().toISOString().replace("T", " ").slice(0, 16) + " UTC";
    const sent = await deps.send({ to: user.email, ...passwordChangedMail({ name: user.displayName ?? user.username, whenLabel }) });
    if (!sent.ok) deps.log?.("password-changed notice not sent");
  }
}

/* ----------------------------------- recovery codes ----------------------------------- */

export async function issueRecoveryCodes(deps: AccountMailDeps, userId: string, generate: () => string[]) {
  const codes = generate();
  await deps.repo.replaceRecoveryCodes(userId, codes.map((code) => deps.hashRecoveryCode(code)));
  return codes;
}
