import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import argon2 from "argon2";
import { randomBytes } from "node:crypto";
import { Prisma, type User } from "@prisma/client";
import { z } from "zod";
import { authRateLimits } from "../auth-rate-limit.js";
import {
  createGoogleVerifier,
  InvalidIdentityToken,
  parseClientIds,
  type VerifiedIdentity,
} from "../google-identity.js";
import { displayNameFor, planSignIn, usernameCandidates } from "../social-auth.js";

export const googleSignInSchema = z.object({
  idToken: z.string().trim().min(20).max(8192),
  code: z.string().trim().min(1).max(32).optional(),
  trustBrowser: z.boolean().optional().default(false),
});

type Provider = "google";

export type SocialAuthDeps = {
  googleClientIds: () => string[];
  verifyGoogle: (idToken: string) => Promise<VerifiedIdentity>;
  hasSession: (request: FastifyRequest) => Promise<boolean>;
  findIdentity: (provider: Provider, subject: string) => Promise<{ id: string; userId: string } | null>;
  touchIdentity: (id: string) => Promise<void>;
  findUserById: (id: string) => Promise<User | null>;
  findUserByEmail: (email: string) => Promise<User | null>;
  usernameTaken: (username: string) => Promise<boolean>;
  /** Creates the account and its identity in one transaction. Throws P2002 on a race. */
  createUserWithIdentity: (input: { username: string; email: string; displayName: string; identity: VerifiedIdentity }) => Promise<User>;
  /** Links the identity to an existing account (see linkIdentityToUser for the safety rules). */
  linkIdentity: (user: User, identity: VerifiedIdentity) => Promise<User>;
  /** The shared second half of sign-in: authenticator setup / code / trusted browser / session. */
  completeSignIn: (request: FastifyRequest, reply: FastifyReply, user: User, input: { code?: string; trustBrowser: boolean; invalidCodeMessage?: string }) => Promise<unknown>;
  audit: (input: { userId: string; username: string; action: string; summary: string }) => Promise<void>;
};

const DEP_KEYS: (keyof SocialAuthDeps)[] = [
  "googleClientIds", "verifyGoogle", "hasSession", "findIdentity", "touchIdentity", "findUserById",
  "findUserByEmail", "usernameTaken", "createUserWithIdentity", "linkIdentity", "completeSignIn", "audit",
];

export type SocialAuthRouteOptions = { deps?: Partial<SocialAuthDeps> };

const DISABLED = { error: "Google sign-in isn't available right now. Use your email and password.", code: "provider_disabled" };

async function defaultDeps(): Promise<SocialAuthDeps> {
  const [{ prisma }, { env }, auth, routes, activity] = await Promise.all([
    import("../db.js"),
    import("../env.js"),
    import("../auth.js"),
    import("./auth.js"),
    import("../account-activity-store.js"),
  ]);
  const clientIds = parseClientIds(env.GOOGLE_OAUTH_CLIENT_IDS);
  const verify = createGoogleVerifier(clientIds);
  return {
    googleClientIds: () => clientIds,
    verifyGoogle: verify,
    hasSession: async (request) => Boolean(await auth.getSession(request)),
    findIdentity: (provider, subject) => prisma.authIdentity.findUnique({
      where: { provider_subject: { provider, subject } },
      select: { id: true, userId: true },
    }),
    touchIdentity: async (id) => { await prisma.authIdentity.update({ where: { id }, data: { lastUsedAt: new Date() } }).catch(() => undefined); },
    findUserById: (id) => prisma.user.findUnique({ where: { id } }),
    findUserByEmail: (email) => prisma.user.findUnique({ where: { email } }),
    usernameTaken: async (username) => Boolean(await prisma.user.findUnique({ where: { username }, select: { id: true } })),
    createUserWithIdentity: async ({ username, email, displayName, identity }) => {
      // Social accounts get an unusable random password; "Forgot password" can set a real one later.
      const passwordHash = await argon2.hash(randomBytes(32).toString("base64url"), { type: argon2.argon2id });
      return prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: { username, email, passwordHash, displayName, emailVerifiedAt: new Date() },
        });
        await tx.authIdentity.create({
          data: { provider: identity.provider, subject: identity.subject, userId: created.id, email: identity.email },
        });
        return created;
      });
    },
    linkIdentity: async (user, identity) => {
      const unfinished = !user.totpSecret;
      const passwordHash = unfinished
        ? await argon2.hash(randomBytes(32).toString("base64url"), { type: argon2.argon2id })
        : undefined;
      return prisma.$transaction(async (tx) => {
        await tx.authIdentity.create({
          data: { provider: identity.provider, subject: identity.subject, userId: user.id, email: identity.email },
        });
        return tx.user.update({
          where: { id: user.id },
          data: {
            emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
            // An account that never finished authenticator setup may have been pre-registered by
            // someone else with this email. The verified owner takes it over: drop that password
            // and any half-made authenticator setup.
            ...(unfinished ? { passwordHash, pendingTotpSecret: null, totpSetupExpiresAt: null } : {}),
          },
        });
      });
    },
    completeSignIn: routes.completeSignIn,
    audit: async ({ userId, username, action, summary }) => {
      await activity.tryRecordAccountActivity({
        ownerUserId: userId,
        actorUserId: userId,
        actorLabel: username,
        action,
        summary,
      });
    },
  };
}

export async function socialAuthRoutes(app: FastifyInstance, opts: SocialAuthRouteOptions = {}) {
  // Tests inject every dependency; production loads the database, env and session helpers lazily.
  const injected = opts.deps ?? {};
  const complete = DEP_KEYS.every((key) => typeof injected[key] === "function");
  const deps: SocialAuthDeps = complete
    ? injected as SocialAuthDeps
    : { ...(await defaultDeps()), ...injected };

  app.get("/auth/providers", { config: { rateLimit: authRateLimits.providers } }, async (_request, reply) => {
    reply.header("Cache-Control", "public, max-age=300");
    const ids = deps.googleClientIds();
    return {
      google: { enabled: ids.length > 0, webClientId: ids[0] ?? null },
    };
  });

  app.post("/auth/google", { config: { rateLimit: authRateLimits.social } }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (deps.googleClientIds().length === 0) return reply.code(503).send(DISABLED);
    if (await deps.hasSession(request)) {
      return reply.code(409).send({ error: "Sign out before switching accounts" });
    }
    const parsed = googleSignInSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid input" });

    let identity: VerifiedIdentity;
    try {
      identity = await deps.verifyGoogle(parsed.data.idToken);
    } catch (error) {
      if (error instanceof InvalidIdentityToken) return reply.code(401).send({ error: error.message });
      throw error;
    }

    const known = await deps.findIdentity(identity.provider, identity.subject);
    const emailUser = !known && identity.email ? await deps.findUserByEmail(identity.email) : null;
    const plan = planSignIn({
      identityUserId: known?.userId ?? null,
      emailUserId: emailUser?.id ?? null,
      emailVerified: identity.emailVerified,
    });

    let user: User | null = null;
    let isNewAccount = false;
    if (plan.kind === "unverified-email") {
      return reply.code(403).send({ error: "Your Google email isn't verified yet. Verify it with Google, then try again." });
    }
    if (plan.kind === "existing-identity") {
      user = await deps.findUserById(plan.userId);
      if (!user) return reply.code(401).send({ error: "That account no longer exists." });
      await deps.touchIdentity(known!.id);
    } else if (plan.kind === "link-by-email") {
      try {
        user = await deps.linkIdentity(emailUser!, identity);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          return reply.code(409).send({ error: "That Google account was just linked. Please try again." });
        }
        throw error;
      }
      await deps.audit({ userId: user.id, username: user.username, action: "SETTING_CHANGED", summary: "Linked Google sign-in" });
    } else {
      const displayName = displayNameFor(identity.name, identity.email);
      for (const candidate of usernameCandidates(identity.email, identity.name)) {
        if (await deps.usernameTaken(candidate)) continue;
        try {
          user = await deps.createUserWithIdentity({ username: candidate, email: identity.email!, displayName, identity });
          isNewAccount = true;
          break;
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") continue;
          throw error;
        }
      }
      if (!user) return reply.code(409).send({ error: "We couldn't finish creating your account. Please try again." });
    }

    const result = await deps.completeSignIn(request, reply, user, {
      code: parsed.data.code,
      trustBrowser: parsed.data.trustBrowser,
      invalidCodeMessage: "That authenticator or recovery code isn't valid",
    });
    if (reply.sent || !result || typeof result !== "object") return result;
    return {
      ...result,
      provider: identity.provider,
      isNewAccount,
      profile: { name: identity.name, email: identity.email },
    };
  });
}
