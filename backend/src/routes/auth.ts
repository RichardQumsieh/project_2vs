import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import argon2 from "argon2";
import { Prisma, type User } from "@prisma/client";
import {
  beginTotpSetup as createTotpSetup,
  createOpaqueToken,
  createRecoveryCodes,
  decryptTotpSecret,
  encryptTotpSecret,
  hashRecoveryCode,
  hashToken,
  verifyTotp,
} from "../auth-security.js";
import {
  authCookieBase,
  clearSessionCookie,
  createTotpSetupToken,
  getSession,
  requireUser,
  revokeSession,
  setSessionCookie,
  signSession,
  verifyTotpSetupToken,
} from "../auth.js";
import { authRateLimits } from "../auth-rate-limit.js";
import { consumeRateLimit, pruneRateLimits, type RateBucket } from "../rate-limit.js";

const loginFailureBuckets = new Map<string, RateBucket>();
const LOGIN_ACCOUNT_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_ACCOUNT_MAX_FAILURES = 15;
let dummyPasswordHashPromise: Promise<string> | null = null;
function getDummyPasswordHash(): Promise<string> {
  if (!dummyPasswordHashPromise) {
    dummyPasswordHashPromise = argon2.hash("sophia-timing-equalizer-placeholder", { type: argon2.argon2id });
  }
  return dummyPasswordHashPromise;
}
import { tryRecordAccountActivity } from "../account-activity-store.js";
import { prisma } from "../db.js";
import {
  confirmTotpSchema,
  loginSchema,
  registerSchema,
} from "../schemas.js";
import { passwordErrorFromBody, passwordPolicyFailure } from "../password-policy.js";
import { PRIVACY_VERSION, TERMS_VERSION, validateAgeGate } from "../legal-policy.js";
import { publicUser } from "../util.js";
import { normalizePrivacy } from "../profile.js";
import { networkPrefixForIp } from "../trusted-browser.js";
import { closeSessionSockets } from "../ws.js";

const trustedBrowserCookieName = "messenger_trusted_browser";
const trustedBrowserLifetimeMs = 30 * 24 * 60 * 60 * 1000;

export async function beginTotpSetup(
  user: { id: string; email: string },
) {
  const setup = createTotpSetup(user.email);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  await prisma.user.update({
    where: { id: user.id },
    data: {
      pendingTotpSecret: encryptTotpSecret(setup.secret),
      totpSetupExpiresAt: expiresAt,
    },
  });

  return {
    setupRequired: true as const,
    setupToken: await createTotpSetupToken(user.id),
    secret: setup.secret,
    otpauthUrl: setup.otpauthUrl,
  };
}

async function verifyAndConsumeLoginFactor(
  userId: string,
  encryptedSecret: string,
  code: string,
): Promise<"totp" | "recovery" | false> {
  if (/^\d{6}$/.test(code)) {
    const secret = decryptTotpSecret(encryptedSecret);
    if (await verifyTotp(secret, code)) {
      return "totp";
    }
  }

  const recoveryCode = await prisma.recoveryCode.findFirst({
    where: {
      userId,
      codeHash: hashRecoveryCode(code),
      usedAt: null,
    },
    select: { id: true },
  });

  if (!recoveryCode) {
    return false;
  }

  const consumed = await prisma.recoveryCode.updateMany({
    where: {
      id: recoveryCode.id,
      usedAt: null,
    },
    data: { usedAt: new Date() },
  });

  return consumed.count === 1 ? "recovery" : false;
}

function setTrustedBrowserCookie(reply: Parameters<typeof setSessionCookie>[0], token: string) {
  reply.setCookie(trustedBrowserCookieName, token, {
    ...authCookieBase(),
    maxAge: trustedBrowserLifetimeMs / 1000,
  });
}

function clearTrustedBrowserCookie(reply: Parameters<typeof clearSessionCookie>[0]) {
  reply.clearCookie(trustedBrowserCookieName, authCookieBase());
}

/**
 * Second half of every sign-in (password, Google): authenticator setup for accounts without one,
 * the trusted-browser shortcut, then the authenticator or recovery code, then the session cookie.
 * Shared so a social sign-in can never be weaker than a password sign-in.
 */
export async function completeSignIn(
  request: FastifyRequest,
  reply: FastifyReply,
  user: User,
  input: { code?: string; trustBrowser: boolean; invalidCodeMessage?: string },
) {
  if (!user.totpSecret) {
    reply.header("Cache-Control", "no-store");
    return beginTotpSetup(user);
  }

  const currentNetworkPrefix = networkPrefixForIp(request.ip);
  const trustedBrowserToken = request.cookies[trustedBrowserCookieName];
  const trustedBrowser = trustedBrowserToken
    ? await prisma.trustedBrowser.findUnique({
        where: { tokenHash: hashToken(trustedBrowserToken) },
        select: { id: true, userId: true, networkPrefix: true, expiresAt: true },
      })
    : null;
  if (trustedBrowser && trustedBrowser.expiresAt <= new Date()) {
    await prisma.trustedBrowser.deleteMany({
      where: { id: trustedBrowser.id },
    });
  }
  const trustedBrowserIsValid = Boolean(
    trustedBrowser &&
    trustedBrowser.userId === user.id &&
    trustedBrowser.expiresAt > new Date() &&
    currentNetworkPrefix &&
    trustedBrowser.networkPrefix === currentNetworkPrefix,
  );

  if (!input.code) {
    if (trustedBrowserIsValid) {
      await prisma.trustedBrowser.update({
        where: { id: trustedBrowser!.id },
        data: { lastUsedAt: new Date() },
      });
      const token = await signSession({
        sub: user.id,
        username: user.username,
      });
      setSessionCookie(reply, token);
      reply.header("Cache-Control", "no-store");
      await tryRecordAccountActivity({
        ownerUserId: user.id,
        actorUserId: user.id,
        actorLabel: user.username,
        action: "LOGIN",
        summary: "Signed in",
      });
      return {
        setupRequired: false,
        user: publicUser(user, { relation: "self" }),
      };
    }
    reply.header("Cache-Control", "no-store");
    return {
      mfaRequired: true as const,
      reason: trustedBrowser &&
        trustedBrowser.userId === user.id &&
        trustedBrowser.expiresAt > new Date()
        ? "network_changed" as const
        : "new_browser" as const,
    };
  }

  const validFactor = await verifyAndConsumeLoginFactor(
    user.id,
    user.totpSecret,
    input.code,
  );

  if (!validFactor) {
    return reply.code(401).send({
      error: input.invalidCodeMessage ?? "Invalid email, password, or authenticator code",
    });
  }

  if (validFactor === "totp" && input.trustBrowser) {
    const trustedToken = createOpaqueToken();
    const expiresAt = new Date(Date.now() + trustedBrowserLifetimeMs);
    await prisma.$transaction(async (tx) => {
      if (trustedBrowserToken) {
        await tx.trustedBrowser.deleteMany({
          where: { tokenHash: hashToken(trustedBrowserToken) },
        });
      }
      await tx.trustedBrowser.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(trustedToken),
          networkPrefix: currentNetworkPrefix,
          expiresAt,
        },
      });
    });
    setTrustedBrowserCookie(reply, trustedToken);
  } else {
    if (trustedBrowserToken) {
      await prisma.trustedBrowser.deleteMany({
        where: { tokenHash: hashToken(trustedBrowserToken) },
      });
    }
    clearTrustedBrowserCookie(reply);
  }

  const token = await signSession({
    sub: user.id,
    username: user.username,
  });
  setSessionCookie(reply, token);
  reply.header("Cache-Control", "no-store");
  await tryRecordAccountActivity({
    ownerUserId: user.id,
    actorUserId: user.id,
    actorLabel: user.username,
    action: "LOGIN",
    summary: "Signed in",
  });
  return {
    setupRequired: false,
    user: publicUser(user, { relation: "self" }),
  };
}

export async function authRoutes(app: FastifyInstance) {
  app.post(
    "/auth/register",
    {
      config: {
        rateLimit: authRateLimits.register,
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (await getSession(request)) {
        return reply.code(409).send({
          error: "Sign out before creating or switching accounts",
        });
      }

      const parsed = registerSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: passwordErrorFromBody(request.body) ?? "Invalid input",
          details: parsed.error.flatten(),
        });
      }

      const passwordError = passwordPolicyFailure(parsed.data.password, parsed.data.email);
      if (passwordError) {
        return reply.code(400).send({ error: passwordError });
      }

      const ageCheck = validateAgeGate({
        dateOfBirth: parsed.data.dateOfBirth,
        ageAttested18Plus: parsed.data.ageAttested18Plus,
      });
      if (!ageCheck.ok) {
        return reply.code(400).send({ error: ageCheck.error, code: ageCheck.code });
      }
      if (
        parsed.data.termsAcceptedVersion !== TERMS_VERSION ||
        parsed.data.privacyAcceptedVersion !== PRIVACY_VERSION
      ) {
        return reply.code(400).send({
          error: "Please accept the current Terms of Service and Privacy Policy to create an account.",
          code: "legal_consent_required",
          required: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
        });
      }

      const {
        username,
        email,
        password,
        displayName,
      } = parsed.data;

      const existing = await prisma.user.findFirst({
        where: {
          OR: [{ email }, { username }],
        },
        select: { id: true },
      });
      if (existing) {
        return reply.code(409).send({
          error: "Email or username already in use",
        });
      }

      let user;
      try {
        const passwordHash = await argon2.hash(password, {
          type: argon2.argon2id,
        });
        user = await prisma.$transaction(async (tx) => {
          const consentedAt = new Date();
          const created = await tx.user.create({
            data: {
              username,
              email,
              passwordHash,
              displayName: displayName ?? username,
              dateOfBirth: ageCheck.dateOfBirth,
              ageAttestedAt: ageCheck.ageAttestedAt,
              termsAcceptedVersion: TERMS_VERSION,
              termsAcceptedAt: consentedAt,
              privacyAcceptedVersion: PRIVACY_VERSION,
              privacyAcceptedAt: consentedAt,
            },
          });
          const consent = parsed.data.cloudSophiaConsent;
          if (consent) {
            await tx.cloudSophiaConsent.create({
              data: {
                userId: created.id,
                purposeText: consent.purposeText,
                versionId: consent.versionId,
              },
            });
            await tx.accountActivityEvent.create({
              data: {
                ownerUserId: created.id,
                actorUserId: created.id,
                actorLabel: created.username,
                action: "CLOUD_CONSENT_GRANTED",
                summary: "Granted cloud Sophia consent",
                subjectKind: "consent",
                subjectId: consent.versionId,
              },
            });
          }
          return created;
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          return reply.code(409).send({
            error: "Email or username already in use",
          });
        }
        throw error;
      }

      reply.header("Cache-Control", "no-store");
      return beginTotpSetup(user);
    },
  );

  app.post(
    "/auth/login",
    {
      config: {
        rateLimit: authRateLimits.login,
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (await getSession(request)) {
        return reply.code(409).send({
          error: "Sign out before switching accounts",
        });
      }

      const parsed = loginSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid input" });
      }

      const accountKey = `login:${parsed.data.email.trim().toLowerCase()}`;
      const now = Date.now();
      pruneRateLimits(loginFailureBuckets, LOGIN_ACCOUNT_WINDOW_MS, now);
      const existingBucket = loginFailureBuckets.get(accountKey);
      if (existingBucket && now - existingBucket.start < LOGIN_ACCOUNT_WINDOW_MS && existingBucket.count >= LOGIN_ACCOUNT_MAX_FAILURES) {
        return reply.code(429).send({
          error: "Too many sign-in attempts. Wait a few minutes and try again.",
        });
      }

      const user = await prisma.user.findUnique({
        where: { email: parsed.data.email },
      });

      const hashToVerify = user ? user.passwordHash : await getDummyPasswordHash();
      const passwordValid = await argon2.verify(hashToVerify, parsed.data.password);

      if (!user || !passwordValid) {
        consumeRateLimit(loginFailureBuckets, accountKey, LOGIN_ACCOUNT_MAX_FAILURES, LOGIN_ACCOUNT_WINDOW_MS, now);
        return reply.code(401).send({
          error: "Invalid email or password",
        });
      }

      loginFailureBuckets.delete(accountKey);

      return completeSignIn(request, reply, user, {
        code: parsed.data.code,
        trustBrowser: parsed.data.trustBrowser,
      });
    },
  );

  app.post(
    "/auth/totp/confirm",
    {
      config: {
        rateLimit: authRateLimits.totpConfirm,
      },
    },
    async (request, reply) => {
      const parsed = confirmTotpSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid input" });
      }

      let userId: string;
      try {
        userId = await verifyTotpSetupToken(
          parsed.data.setupToken,
        );
      } catch {
        return reply.code(401).send({
          error: "Your authenticator setup expired. Sign in to restart it.",
        });
      }

      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          username: true,
          pendingTotpSecret: true,
          totpSetupExpiresAt: true,
        },
      });

      if (
        !user?.pendingTotpSecret ||
        !user.totpSetupExpiresAt ||
        user.totpSetupExpiresAt <= new Date()
      ) {
        return reply.code(401).send({
          error: "Your authenticator setup expired. Sign in to restart it.",
        });
      }

      const pendingSecret = user.pendingTotpSecret;
      if (
        !(await verifyTotp(
          decryptTotpSecret(pendingSecret),
          parsed.data.code,
        ))
      ) {
        return reply.code(401).send({
          error: "That authenticator code is not valid",
        });
      }

      const recoveryCodes = createRecoveryCodes();
      const now = new Date();
      const activated = await prisma.$transaction(async (tx) => {
        const result = await tx.user.updateMany({
          where: {
            id: user.id,
            pendingTotpSecret: pendingSecret,
            totpSetupExpiresAt: { gt: now },
            totpSecret: null,
          },
          data: {
            totpSecret: pendingSecret,
            pendingTotpSecret: null,
            totpSetupExpiresAt: null,
          },
        });

        if (result.count !== 1) {
          return false;
        }

        await tx.recoveryCode.deleteMany({
          where: { userId: user.id },
        });
        await tx.recoveryCode.createMany({
          data: recoveryCodes.map((code) => ({
            userId: user.id,
            codeHash: hashRecoveryCode(code),
          })),
        });
        return true;
      });

      if (!activated) {
        return reply.code(409).send({
          error: "Authenticator setup has already been completed",
        });
      }

      if (parsed.data.trustBrowser) {
        const trustedToken = createOpaqueToken();
        await prisma.trustedBrowser.create({
          data: {
            userId: user.id,
            tokenHash: hashToken(trustedToken),
            networkPrefix: networkPrefixForIp(request.ip),
            expiresAt: new Date(Date.now() + trustedBrowserLifetimeMs),
          },
        });
        setTrustedBrowserCookie(reply, trustedToken);
      }

      const token = await signSession({
        sub: user.id,
        username: user.username,
      });
      setSessionCookie(reply, token);
      reply.header("Cache-Control", "no-store");
      await tryRecordAccountActivity({
        ownerUserId: user.id,
        actorUserId: user.id,
        actorLabel: user.username,
        action: "LOGIN",
        summary: "Signed in",
      });

      return {
        user: publicUser({
          ...user,
          displayName: null,
          avatarUrl: null,
        }),
        recoveryCodes,
      };
    },
  );

  app.post("/auth/logout", {
    config: {
      rateLimit: authRateLimits.logout,
    },
  }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const session = await getSession(request);
    if (session) {
      await revokeSession(session.sessionId);
      closeSessionSockets(session.sessionId);
    }
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.get("/me", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const session = await requireUser(request, reply);
    if (!session) return;

    const user = await prisma.user.findUnique({
      where: { id: session.sub },
      include: {
        devices: {
          where: { revokedAt: null },
          select: {
            id: true,
            deviceName: true,
            createdAt: true,
            lastSeenAt: true,
          },
        },
      },
    });
    if (!user) return reply.code(401).send({ error: "Unauthorized" });

    return {
      user: {
        ...publicUser(user, { relation: "self" }),
        statusPrivacy: normalizePrivacy(user.statusPrivacy),
        interests: user.interests,
        vaultVersion: user.vaultVersion,
      },
      devices: user.devices,
    };
  });
}
