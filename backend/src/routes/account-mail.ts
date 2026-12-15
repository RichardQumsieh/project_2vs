import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import argon2 from "argon2";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { env } from "../env.js";
import { prisma } from "../db.js";
import { tryRecordAccountActivity } from "../account-activity-store.js";
import {
  createRecoveryCodes,
  decryptTotpSecret,
  hashRecoveryCode,
  verifyTotp,
} from "../auth-security.js";
import { passwordPolicyFailure } from "../password-policy.js";
import { parseAdminIds } from "../usage-summary.js";
import { checkSmtp, currentMailConfig, mailEnabled, sendMail, type SmtpCheckResult } from "../mailer.js";
import { prismaAccountMailRepo } from "../account-mail-store.js";
import {
  CODE_MINUTES,
  completePasswordReset,
  confirmEmailVerification,
  issueRecoveryCodes,
  notifyEmailChanged,
  requestEmailVerification,
  requestPasswordReset,
  resetWithRecoveryCode,
  type AccountMailDeps,
} from "../account-mail.js";
import {
  defaultEngagementDeps,
  engagementActive,
} from "../engagement-runtime.js";
import {
  ENGAGEMENT_KINDS,
  announceUpdate,
  normalizeLevel,
  queueWelcome,
  readUnsubscribeToken,
  renderEngagement,
  validTimezone,
  type EngagementDeps,
  type EngagementKind,
} from "../engagement.js";
import { escapeHtml } from "../email-templates.js";
import { authRateLimits } from "../auth-rate-limit.js";

export type AccountMailRouteOptions = {
  deps?: AccountMailDeps;
  engagement?: EngagementDeps;
  authenticate?: (request: FastifyRequest, reply: FastifyReply) => Promise<{ sub: string; username: string } | null | undefined | void>;
  adminIds?: Set<string>;
  /** Tests replace argon2 password checks and prisma-backed lookups. */
  verifyPassword?: (userId: string, password: string) => Promise<boolean>;
  verifyUserTotp?: (userId: string, code: string) => Promise<boolean>;
  /** Tests replace the live SMTP login check. */
  smtpCheck?: (options: { sendTo?: string }) => Promise<SmtpCheckResult>;
  setPrefs?: (userId: string, patch: { emailPrefs?: string; timezone?: string }) => Promise<void>;
  loadPrefs?: (userId: string) => Promise<{ emailPrefs: string; timezone: string | null; email: string; emailVerifiedAt: Date | null; pendingEmail: string | null }>;
  generateCodes?: () => string[];
  audit?: (input: { ownerUserId: string; actorUserId: string; actorLabel: string; action: string; summary: string; subjectKind?: string | null; subjectId?: string | null }) => Promise<unknown>;
};

function defaultDeps(): AccountMailDeps {
  const cfg = () => currentMailConfig();
  return {
    repo: prismaAccountMailRepo,
    now: () => new Date(),
    secret: () => env.JWT_SECRET,
    send: sendMail,
    mailEnabled,
    appUrl: () => cfg()?.appUrl ?? env.FRONTEND_ORIGIN,
    hashPassword: (password) => argon2.hash(password, { type: argon2.argon2id }),
    checkTotp: (encrypted, code) => verifyTotp(decryptTotpSecret(encrypted), code),
    hashRecoveryCode,
    passwordPolicy: passwordPolicyFailure,
    afterReset: (userId) => { void import("../ws.js").then((ws) => ws.closeUserSockets(userId)).catch(() => undefined); },
  };
}

const identifierSchema = z.string().trim().toLowerCase().min(3).max(254);
const passwordPair = { password: z.string().min(1).max(128), passwordConfirm: z.string().min(1).max(128) };
const samePassword = (value: { password: string; passwordConfirm: string }) => value.password === value.passwordConfirm;

const forgotSchema = z.union([
  z.object({ identifier: identifierSchema }),
  z.object({ email: identifierSchema }),
]);

const resetSchema = z.object({
  token: z.string().min(20).max(200).optional(),
  identifier: identifierSchema.optional(),
  emailCode: z.string().trim().max(12).optional(),
  code: z.string().trim().max(40).optional(),
  ...passwordPair,
}).refine(samePassword, { message: "Passwords do not match", path: ["passwordConfirm"] })
  .refine((value) => Boolean(value.token) || (Boolean(value.identifier) && Boolean(value.emailCode)), { message: "Missing reset code" });

const recoveryResetSchema = z.object({
  identifier: identifierSchema,
  recoveryCode: z.string().trim().min(10).max(40),
  code: z.string().trim().min(6).max(40),
  ...passwordPair,
}).refine(samePassword, { message: "Passwords do not match", path: ["passwordConfirm"] });

const GENERIC_FORGOT = { ok: true, message: "If that account has a verified email, a reset code is on its way." };

const preferencesSchema = z.object({
  emailPrefs: z.enum(["off", "essential", "all"]).optional(),
  timezone: z.string().trim().max(64).optional(),
});

function page(title: string, body: string) {
  return "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>" + escapeHtml(title) +
    "</title><style>body{margin:0;background:#EEEAF8;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1B1630}main{max-width:460px;margin:12vh auto;background:#fff;border-radius:24px;padding:32px}h1{font-family:Georgia,serif;font-weight:400;color:#6D4AFF;margin:0 0 12px}button{background:#6D4AFF;color:#fff;border:0;border-radius:999px;padding:12px 22px;font-size:15px;font-weight:600}p{line-height:1.6}</style></head><body><main><h1>Sophia</h1>" + body + "</main></body></html>";
}

export async function accountMailRoutes(app: FastifyInstance, opts: AccountMailRouteOptions = {}) {
  const deps = opts.deps ?? defaultDeps();
  const engagement = opts.engagement ?? defaultEngagementDeps();
  const authenticate = opts.authenticate ?? requireUser;
  const admins = opts.adminIds ?? parseAdminIds(env.SOPHIA_ADMIN_USER_IDS);

  const verifyPassword = opts.verifyPassword ?? (async (userId: string, password: string) => {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
    return Boolean(user) && (await argon2.verify(user!.passwordHash, password));
  });
  const verifyUserTotp = opts.verifyUserTotp ?? (async (userId: string, code: string) => {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { totpSecret: true } });
    return Boolean(user?.totpSecret) && (await verifyTotp(decryptTotpSecret(user!.totpSecret!), code));
  });
  const setPrefs = opts.setPrefs ?? (async (userId: string, patch: { emailPrefs?: string; timezone?: string }) => {
    await prisma.user.update({ where: { id: userId }, data: patch });
  });
  const loadPrefs = opts.loadPrefs ?? (async (userId: string) =>
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { emailPrefs: true, timezone: true, email: true, emailVerifiedAt: true, pendingEmail: true } }));

  const record = opts.audit ?? tryRecordAccountActivity;
  const audit = (userId: string, label: string, summary: string, subjectId: string) =>
    record({ ownerUserId: userId, actorUserId: userId, actorLabel: label, action: "SETTING_CHANGED", summary, subjectKind: "setting", subjectId });

  // RFC 8058 one-click unsubscribe is a form POST from the mail app; the token travels in the URL.
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: 4096 }, (_request, _body, done) => done(null, {}));

  /* ---------------------------------- public: recovery ---------------------------------- */

  app.get("/auth/recovery-options", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return { emailRecovery: deps.mailEnabled(), recoveryCodes: true };
  });

  app.post("/auth/password/forgot", { config: { rateLimit: authRateLimits.forgotPassword } }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const parsed = forgotSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Enter your email or username" });
    if (!deps.mailEnabled()) {
      // A server-wide fact, so it reveals nothing about any account.
      return reply.code(503).send({
        error: "Email recovery isn't set up on this server. Use a recovery code instead.",
        emailRecovery: false,
      });
    }
    const identifier = "identifier" in parsed.data ? parsed.data.identifier : parsed.data.email;
    // Do the work after answering so timing and body are identical for every account.
    const work = requestPasswordReset(deps, identifier).catch((error) => {
      request.log.error({ err: error }, "password reset request failed");
    });
    if (opts.deps) await work;
    return reply.code(202).send(GENERIC_FORGOT);
  });

  app.post("/auth/password/reset", { config: { rateLimit: authRateLimits.resetPassword } }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const parsed = resetSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Check the reset code and that both passwords match." });
    const result = await completePasswordReset(deps, parsed.data);
    if (!result.ok) return reply.code(result.error === "policy" ? 400 : 401).send({ error: result.message });
    return { ok: true, vaultResetRequired: true };
  });

  app.post("/auth/password/reset-with-recovery-code", { config: { rateLimit: authRateLimits.recoveryReset } }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const parsed = recoveryResetSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Check your details and that both passwords match." });
    const result = await resetWithRecoveryCode(deps, parsed.data);
    if (!result.ok) return reply.code(result.error === "policy" ? 400 : 401).send({ error: result.message });
    return { ok: true, vaultResetRequired: true };
  });

  /* --------------------------------- signed-in: settings --------------------------------- */

  app.get("/me/security", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const session = await authenticate(request, reply);
    if (!session) return;
    const prefs = await loadPrefs(session.sub);
    return {
      email: prefs.email,
      emailVerified: Boolean(prefs.emailVerifiedAt),
      pendingEmail: prefs.pendingEmail,
      emailPrefs: normalizeLevel(prefs.emailPrefs),
      timezone: prefs.timezone,
      mailAvailable: deps.mailEnabled(),
      engagementActive: engagementActive(),
      recoveryCodesRemaining: await deps.repo.countRecoveryCodes(session.sub),
    };
  });

  app.post("/me/email/verification", { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = z.object({ email: z.string().trim().max(254).optional() }).safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid email" });
    const result = await requestEmailVerification(deps, session.sub, parsed.data.email || undefined);
    if (result.ok) return { ok: true, sentTo: result.sentTo, changing: result.changing, expiresInMinutes: CODE_MINUTES };
    const map = {
      mail_off: [503, "Email isn't set up on this server yet. Use your recovery codes for now."],
      mail_misconfigured: [503, "Email on this server is set up incorrectly: the mail provider rejected Sophia's sign-in. The server owner needs to check the SMTP settings (run the smtp-check script)."],
      rate_limited: [429, "Please wait a minute before asking for another code."],
      already_verified: [409, "This email is already verified."],
      email_taken: [409, "That email is already used by another account."],
      invalid_email: [400, "Enter a valid email address."],
      send_failed: [502, "We couldn't reach the mail server just now. Try again in a few minutes."],
      no_user: [401, "Unauthorized"],
    } as const;
    const [status, error] = map[result.error];
    if (result.error === "send_failed" || result.error === "mail_misconfigured") {
      request.log.warn({ smtp: result.error }, "[smtp] email verification could not be sent (details in the [smtp] line above)");
    }
    return reply.code(status).send({ error, code: result.error });
  });

  app.post("/me/email/verify", { config: { rateLimit: { max: 15, timeWindow: "15 minutes" } } }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = z.object({ code: z.string().trim().min(4).max(12) }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Enter the 6-digit code." });
    const result = await confirmEmailVerification(deps, session.sub, parsed.data.code);
    if (!result.ok) {
      const messages = {
        invalid: "That code is wrong or has expired.",
        too_many: "Too many wrong tries. Ask for a new code.",
        conflict: "That email is already used by another account.",
      } as const;
      return reply.code(result.error === "conflict" ? 409 : 400).send({ error: messages[result.error] });
    }
    const user = await deps.repo.findUserById(session.sub);
    if (user && result.previousVerifiedEmail) {
      void notifyEmailChanged(deps, user, result.previousVerifiedEmail, result.email).catch(() => undefined);
    }
    if (result.firstVerification) void queueWelcome(engagement, session.sub).catch(() => undefined);
    await audit(session.sub, session.username, "Verified email address", "email");
    return { ok: true, email: result.email };
  });

  app.put("/me/email/preferences", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = preferencesSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid preferences" });
    const patch: { emailPrefs?: string; timezone?: string } = {};
    if (parsed.data.emailPrefs) patch.emailPrefs = parsed.data.emailPrefs;
    if (parsed.data.timezone && validTimezone(parsed.data.timezone)) patch.timezone = parsed.data.timezone;
    if (Object.keys(patch).length) await setPrefs(session.sub, patch);
    if (patch.emailPrefs) await audit(session.sub, session.username, "Changed email preferences", "email-preferences");
    return { ok: true, ...patch };
  });

  app.post("/me/recovery-codes/regenerate", { config: { rateLimit: { max: 5, timeWindow: "15 minutes" } } }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = z.object({ password: z.string().min(1).max(128), code: z.string().trim().regex(/^\d{6}$/) }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Enter your password and the 6-digit authenticator code." });
    if (!(await verifyPassword(session.sub, parsed.data.password)) || !(await verifyUserTotp(session.sub, parsed.data.code))) {
      return reply.code(401).send({ error: "Password or authenticator code is wrong." });
    }
    const codes = await issueRecoveryCodes(deps, session.sub, opts.generateCodes ?? createRecoveryCodes);
    await audit(session.sub, session.username, "Generated new recovery codes", "recovery-codes");
    return { ok: true, recoveryCodes: codes };
  });

  /* ---------------------------------- public: unsubscribe ---------------------------------- */

  const unsubscribe = async (request: FastifyRequest, reply: FastifyReply, level: "off" | "all") => {
    const token = typeof (request.query as { t?: unknown })?.t === "string" ? (request.query as { t: string }).t : "";
    const userId = readUnsubscribeToken(engagement.secret(), token);
    // The page itself sets inline styles; relax the API's default-src 'none' for this one response.
    reply.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    reply.header("Cache-Control", "no-store");
    if (!userId) return reply.code(400).type("text/html").send(page("Link not valid", "<p>This unsubscribe link isn't valid. You can change email settings in the app under You \u2192 Email &amp; recovery.</p>"));
    await setPrefs(userId, { emailPrefs: level });
    const body = level === "off"
      ? "<p>You're unsubscribed. We'll only send security emails, like password resets you ask for.</p><form method=\"post\" action=\"/email/resubscribe?t=" + encodeURIComponent(token) + "\"><button type=\"submit\">Changed your mind? Turn emails back on</button></form>"
      : "<p>Welcome back. Friendly updates are on again. You can change this any time in the app.</p>";
    return reply.type("text/html").send(page(level === "off" ? "Unsubscribed" : "Subscribed", body));
  };

  // GET works from the link in the email. POST is the RFC 8058 one-click form that mail apps submit.
  app.get("/email/unsubscribe", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, (request, reply) => unsubscribe(request, reply, "off"));
  app.post("/email/unsubscribe", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, (request, reply) => unsubscribe(request, reply, "off"));
  app.post("/email/resubscribe", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, (request, reply) => unsubscribe(request, reply, "all"));

  /* ------------------------------------ admin: preview ------------------------------------ */

  const adminGate = async (request: FastifyRequest, reply: FastifyReply) => {
    const session = await authenticate(request, reply);
    if (!session) return null;
    if (!admins.has(session.sub)) {
      reply.code(404).send({ error: "Not found" });
      return null;
    }
    return session;
  };

  const kindSchema = z.object({ kind: z.enum(["welcome", "miss_7", "miss_21", "digest", "update"]) });
  const sampleUser = (userId: string) => ({ id: userId, displayName: "Alex", username: "alex" });
  const samplePayload = (kind: EngagementKind) =>
    kind === "digest"
      ? { items: [{ count: 2, label: "tasks due soon" }, { count: 1, label: "action waiting for your OK" }] }
      : kind === "update"
        ? { version: "1.2.0", notes: ["Promise receipts", "Sealed-bid deals", "Faster chat loading"], url: engagement.appUrl() }
        : null;

  app.get("/admin/email/preview", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await adminGate(request, reply);
    if (!session) return;
    const parsed = kindSchema.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: "kind must be one of " + ENGAGEMENT_KINDS.join(", ") });
    return renderEngagement(engagement, sampleUser(session.sub), parsed.data.kind, samplePayload(parsed.data.kind));
  });

  // Sends a sample to the admin's own verified address only. It needs SMTP but not the engagement switch,
  // so the owner can confirm SMTP works before turning the real emails on.
  app.post("/admin/email/test", { config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } }, async (request, reply) => {
    const session = await adminGate(request, reply);
    if (!session) return;
    const parsed = kindSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "kind must be one of " + ENGAGEMENT_KINDS.join(", ") });
    if (!deps.mailEnabled()) return reply.code(503).send({ error: "SMTP is not configured" });
    const user = await deps.repo.findUserById(session.sub);
    if (!user?.emailVerifiedAt) return reply.code(409).send({ error: "Verify your own email first (You \u2192 Email & recovery)." });
    const rendered = renderEngagement(engagement, user, parsed.data.kind, samplePayload(parsed.data.kind));
    const result = await deps.send({ to: user.email, ...rendered, subject: "[Test] " + rendered.subject });
    if (!result.ok) return reply.code(502).send({ error: "Send failed", reason: result.reason });
    return { ok: true, sentTo: "your verified address" };
  });

  // Logs in to the SMTP server and reports why it fails (no secrets). { send: true } also mails the admin's own address.
  app.post("/admin/email/smtp-check", { config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const session = await adminGate(request, reply);
    if (!session) return;
    const parsed = z.object({ send: z.boolean().optional() }).safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "Body is { send?: boolean }" });
    let sendTo: string | undefined;
    if (parsed.data.send) {
      const user = await deps.repo.findUserById(session.sub);
      sendTo = user?.email || undefined;
    }
    const check = opts.smtpCheck ?? ((options: { sendTo?: string }) => checkSmtp(options));
    const result = await check(sendTo ? { sendTo } : {});
    if (!result.ok) request.log.warn({ smtp: result.failure?.code ?? "not_configured" }, "[smtp] admin smtp-check failed: " + (result.failure?.hint ?? result.problems.join("; ")));
    return result;
  });

  app.post("/admin/email/announce", { config: { rateLimit: { max: 5, timeWindow: "10 minutes" } } }, async (request, reply) => {
    const session = await adminGate(request, reply);
    if (!session) return;
    const parsed = z.object({
      version: z.string().trim().min(1).max(32),
      notes: z.array(z.string().trim().min(1).max(200)).max(6).default([]),
      url: z.string().url().max(500).refine((value) => /^https?:\/\//.test(value)),
    }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "version, notes[] and an https url are required" });
    const result = await announceUpdate(engagement, parsed.data);
    if (!result.enabled) return reply.code(409).send({ error: "Engagement emails are off (needs SMTP, SOPHIA_ENGAGEMENT_EMAILS=on and API_PUBLIC_ORIGIN)." });
    return { ok: true, queued: result.queued, sent: result.sent };
  });
}
