import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { clearSessionCookie, requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { consentIsActive } from "../cloud-sophia-policy.js";
import {
  CONTENT_REPORT_REASONS,
  CONTENT_REPORT_TARGET_TYPES,
  PRIVACY_VERSION,
  TERMS_VERSION,
  legalPolicySummary,
  needsAgeGate,
  needsLegalReconsent,
  validateAgeGate,
} from "../legal-policy.js";
import {
  createContentReport,
  deleteUserAccountCascade,
  exportUserData,
  type AccountComplianceDeps,
} from "../account-compliance.js";

const acceptConsentSchema = z.object({
  termsVersion: z.literal(TERMS_VERSION),
  privacyVersion: z.literal(PRIVACY_VERSION),
  dateOfBirth: z.string().trim().max(16).optional(),
  ageAttested18Plus: z.boolean().optional(),
});

const deleteAccountSchema = z.object({
  confirm: z.literal("DELETE"),
});

const createReportSchema = z.object({
  targetType: z.enum(CONTENT_REPORT_TARGET_TYPES),
  targetId: z.string().trim().min(1).max(160),
  targetUserId: z.string().trim().min(1).max(64).optional(),
  conversationId: z.string().trim().min(1).max(64).optional(),
  reason: z.enum(CONTENT_REPORT_REASONS),
  details: z.string().trim().max(1000).optional(),
  excerpt: z.string().trim().max(600).optional(),
});

export type LegalRouteOptions = {
  requireUser?: typeof requireUser;
  deps?: AccountComplianceDeps;
};

export async function legalRoutes(app: FastifyInstance, opts: LegalRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const db = opts.deps?.db ?? prisma;

  app.get("/legal/versions", async (_request, reply) => {
    reply.header("Cache-Control", "public, max-age=300");
    return legalPolicySummary();
  });

  app.get(
    "/legal/consent",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;

      const [user, cloudRow] = await Promise.all([
        db.user.findUnique({
          where: { id: session.sub },
          select: {
            termsAcceptedVersion: true,
            termsAcceptedAt: true,
            privacyAcceptedVersion: true,
            privacyAcceptedAt: true,
            ageAttestedAt: true,
            dateOfBirth: true,
          },
        }),
        db.cloudSophiaConsent.findFirst({
          where: { userId: session.sub },
          orderBy: { grantedAt: "desc" },
          select: { userId: true, purposeText: true, versionId: true, withdrawnAt: true },
        }),
      ]);

      if (!user) {
        return reply.code(404).send({ error: "Account not found" });
      }

      reply.header("Cache-Control", "no-store");
      return {
        current: {
          terms: TERMS_VERSION,
          privacy: PRIVACY_VERSION,
        },
        accepted: {
          termsVersion: user.termsAcceptedVersion,
          termsAcceptedAt: user.termsAcceptedAt?.toISOString() ?? null,
          privacyVersion: user.privacyAcceptedVersion,
          privacyAcceptedAt: user.privacyAcceptedAt?.toISOString() ?? null,
          ageAttestedAt: user.ageAttestedAt?.toISOString() ?? null,
          dateOfBirth: user.dateOfBirth ? user.dateOfBirth.toISOString().slice(0, 10) : null,
        },
        needsReconsent: needsLegalReconsent(user),
        needsAgeGate: needsAgeGate(user),
        cloudSophiaConsentActive: consentIsActive(cloudRow, session.sub),
      };
    },
  );

  app.post(
    "/legal/consent",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;

      const parsed = acceptConsentSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Please accept the current Terms of Service and Privacy Policy versions.",
          code: "invalid_legal_consent",
          required: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
        });
      }

      const existing = await db.user.findUnique({
        where: { id: session.sub },
        select: { id: true, username: true, ageAttestedAt: true, dateOfBirth: true },
      });
      if (!existing) {
        return reply.code(404).send({ error: "Account not found" });
      }

      const now = (opts.deps?.now ?? (() => new Date()))();
      let nextDob = existing.dateOfBirth;
      let nextAgeAttestedAt = existing.ageAttestedAt;

      if (!existing.ageAttestedAt || parsed.data.dateOfBirth || parsed.data.ageAttested18Plus !== undefined) {
        const ageCheck = validateAgeGate(
          {
            dateOfBirth: parsed.data.dateOfBirth,
            ageAttested18Plus: parsed.data.ageAttested18Plus ?? Boolean(existing.ageAttestedAt),
          },
          now,
        );
        if (!ageCheck.ok) {
          return reply.code(400).send({ error: ageCheck.error, code: ageCheck.code });
        }
        nextDob = ageCheck.dateOfBirth ?? existing.dateOfBirth;
        nextAgeAttestedAt = existing.ageAttestedAt ?? ageCheck.ageAttestedAt;
      }

      await db.user.update({
        where: { id: session.sub },
        data: {
          termsAcceptedVersion: parsed.data.termsVersion,
          termsAcceptedAt: now,
          privacyAcceptedVersion: parsed.data.privacyVersion,
          privacyAcceptedAt: now,
          ageAttestedAt: nextAgeAttestedAt,
          dateOfBirth: nextDob,
        },
      });

      reply.header("Cache-Control", "no-store");
      return {
        ok: true,
        accepted: {
          termsVersion: parsed.data.termsVersion,
          termsAcceptedAt: now.toISOString(),
          privacyVersion: parsed.data.privacyVersion,
          privacyAcceptedAt: now.toISOString(),
          ageAttestedAt: nextAgeAttestedAt?.toISOString() ?? null,
        },
        needsReconsent: false,
        needsAgeGate: false,
      };
    },
  );

  app.get(
    "/account/export",
    { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;

      const payload = await exportUserData(session.sub, { db, now: opts.deps?.now });
      reply.header("Cache-Control", "no-store");
      reply.header("Content-Disposition", 'attachment; filename="sophia-data-export.json"');
      return payload;
    },
  );

  const handleDeleteAccount = async (request: FastifyRequest, reply: FastifyReply) => {
    const session = await authenticate(request, reply);
    if (!session) return;

    const parsed = deleteAccountSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'Please confirm account deletion by sending { "confirm": "DELETE" }.',
        code: "confirmation_required",
      });
    }

    const result = await deleteUserAccountCascade(session.sub, opts.deps);
    clearSessionCookie(reply);
    reply.header("Cache-Control", "no-store");
    return { ok: true, ...result };
  };

  app.delete(
    "/account",
    { config: { rateLimit: { max: 5, timeWindow: "15 minutes" } } },
    handleDeleteAccount,
  );

  app.post(
    "/account/delete",
    { config: { rateLimit: { max: 5, timeWindow: "15 minutes" } } },
    handleDeleteAccount,
  );

  app.post(
    "/reports",
    { config: { rateLimit: { max: 30, timeWindow: "15 minutes" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;

      const parsed = createReportSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid report payload", details: parsed.error.flatten() });
      }

      if (parsed.data.targetUserId && parsed.data.targetUserId === session.sub) {
        return reply.code(400).send({ error: "You cannot report yourself." });
      }

      const report = await createContentReport(
        {
          reporterUserId: session.sub,
          targetType: parsed.data.targetType,
          targetId: parsed.data.targetId,
          targetUserId: parsed.data.targetUserId,
          conversationId: parsed.data.conversationId,
          reason: parsed.data.reason,
          details: parsed.data.details,
          excerpt: parsed.data.excerpt,
        },
        { db },
      );

      reply.header("Cache-Control", "no-store");
      return reply.code(201).send({ report });
    },
  );

  app.get(
    "/reports",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;

      const rows = await db.contentReport.findMany({
        where: { reporterUserId: session.sub },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          targetType: true,
          targetId: true,
          reason: true,
          status: true,
          createdAt: true,
        },
      });

      reply.header("Cache-Control", "no-store");
      return {
        reports: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
      };
    },
  );
}
