/**
 * Single source of truth for Sophia legal & Play Store compliance constants,
 * policy versioning, and 18+ age-gate validation.
 *
 * Coordinated with billing (cas142-billing) via CREDIT_TOPUP_EXPIRY_MONTHS and
 * MONTHLY_CREDIT_GRANT_RESETS.
 */

export const LEGAL_CONTACT_EMAIL =
  process.env.LEGAL_CONTACT_EMAIL?.trim() || "sophia.app.team@gmail.com";

// TODO(richard): Update to the actual Google Play release date when publishing.
export const LEGAL_EFFECTIVE_DATE = "2027-01-25";

export const TERMS_VERSION = "2027-01-25.v1";
export const PRIVACY_VERSION = "2027-01-25.v1";
export const AI_POLICY_VERSION = "2027-01-25.v1";
export const CHILD_SAFETY_VERSION = "2027-01-25.v1";
export const REFUND_POLICY_VERSION = "2027-01-25.v1";

export const MINIMUM_AGE_YEARS = 18;
export const MAXIMUM_AGE_YEARS = 120;

/** Billing coordination constants: monthly grant resets each cycle; purchased top-ups expire after 12 months. */
export const MONTHLY_CREDIT_GRANT_RESETS = true;
export const CREDIT_TOPUP_EXPIRY_MONTHS = 12;

export const LEGAL_WEB_BASE_URL = (
  process.env.APP_PUBLIC_URL?.trim() ||
  process.env.FRONTEND_ORIGIN?.split(",")[0]?.trim() ||
  "https://sophia.apps.grok.bot"
).replace(/\/+$/, "");

export const LEGAL_POLICY_PATHS = {
  privacy: "/privacy",
  terms: "/terms",
  aiPolicy: "/ai-policy",
  childSafety: "/child-safety",
  accountDeletion: "/account-deletion",
  refunds: "/refunds",
} as const;

export const CONTENT_REPORT_TARGET_TYPES = [
  "ai_message",
  "ai_media",
  "user",
  "p2p_message",
] as const;
export type ContentReportTargetType = (typeof CONTENT_REPORT_TARGET_TYPES)[number];

export const CONTENT_REPORT_REASONS = [
  "csae",
  "harassment",
  "hate",
  "violence",
  "self_harm",
  "sexual",
  "spam",
  "inaccurate",
  "other",
] as const;
export type ContentReportReason = (typeof CONTENT_REPORT_REASONS)[number];

export type AgeGateInput = {
  dateOfBirth?: string | null;
  ageAttested18Plus?: boolean | null;
};

export type AgeGateResult =
  | { ok: true; dateOfBirth: Date | null; ageAttestedAt: Date }
  | { ok: false; code: "age_required" | "invalid_dob" | "underage"; error: string };

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Compute completed age in whole calendar years (UTC) between dob and now. */
export function computeAgeYears(dob: Date, now: Date = new Date()): number {
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < dob.getUTCDate())) {
    age -= 1;
  }
  return age;
}

/**
 * Validates the 18+ age gate.
 * - If dateOfBirth is provided, it must be a valid calendar date and >= 18 years old
 *   (a minor cannot bypass the check by also setting ageAttested18Plus = true).
 * - Otherwise, ageAttested18Plus === true is required.
 */
export function validateAgeGate(input: AgeGateInput, now: Date = new Date()): AgeGateResult {
  const rawDob = typeof input.dateOfBirth === "string" ? input.dateOfBirth.trim() : "";

  if (rawDob.length > 0) {
    const match = ISO_DATE_RE.exec(rawDob);
    if (!match) {
      return {
        ok: false,
        code: "invalid_dob",
        error: "Date of birth must be in YYYY-MM-DD format.",
      };
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      return {
        ok: false,
        code: "invalid_dob",
        error: "Date of birth is not a valid calendar date.",
      };
    }
    if (parsed.getTime() > now.getTime()) {
      return {
        ok: false,
        code: "invalid_dob",
        error: "Date of birth cannot be in the future.",
      };
    }
    const age = computeAgeYears(parsed, now);
    if (age > MAXIMUM_AGE_YEARS) {
      return {
        ok: false,
        code: "invalid_dob",
        error: "Please enter a valid date of birth.",
      };
    }
    if (age < MINIMUM_AGE_YEARS) {
      return {
        ok: false,
        code: "underage",
        error: `You must be at least ${MINIMUM_AGE_YEARS} years old to use Sophia.`,
      };
    }
    return { ok: true, dateOfBirth: parsed, ageAttestedAt: now };
  }

  if (input.ageAttested18Plus === true) {
    return { ok: true, dateOfBirth: null, ageAttestedAt: now };
  }

  return {
    ok: false,
    code: "age_required",
    error: `You must confirm that you are at least ${MINIMUM_AGE_YEARS} years old to use Sophia.`,
  };
}

export type UserLegalConsentSnapshot = {
  termsAcceptedVersion: string | null;
  termsAcceptedAt: Date | null;
  privacyAcceptedVersion: string | null;
  privacyAcceptedAt: Date | null;
  ageAttestedAt: Date | null;
  dateOfBirth: Date | null;
};

export function needsLegalReconsent(user: Pick<UserLegalConsentSnapshot, "termsAcceptedVersion" | "privacyAcceptedVersion">): boolean {
  return (
    user.termsAcceptedVersion !== TERMS_VERSION ||
    user.privacyAcceptedVersion !== PRIVACY_VERSION
  );
}

export function needsAgeGate(user: Pick<UserLegalConsentSnapshot, "ageAttestedAt">): boolean {
  return !user.ageAttestedAt;
}

export function legalPolicySummary() {
  return {
    effectiveDate: LEGAL_EFFECTIVE_DATE,
    contactEmail: LEGAL_CONTACT_EMAIL,
    minimumAgeYears: MINIMUM_AGE_YEARS,
    creditTopupExpiryMonths: CREDIT_TOPUP_EXPIRY_MONTHS,
    monthlyCreditGrantResets: MONTHLY_CREDIT_GRANT_RESETS,
    versions: {
      terms: TERMS_VERSION,
      privacy: PRIVACY_VERSION,
      aiPolicy: AI_POLICY_VERSION,
      childSafety: CHILD_SAFETY_VERSION,
      refunds: REFUND_POLICY_VERSION,
    },
    urls: {
      privacy: `${LEGAL_WEB_BASE_URL}${LEGAL_POLICY_PATHS.privacy}`,
      terms: `${LEGAL_WEB_BASE_URL}${LEGAL_POLICY_PATHS.terms}`,
      aiPolicy: `${LEGAL_WEB_BASE_URL}${LEGAL_POLICY_PATHS.aiPolicy}`,
      childSafety: `${LEGAL_WEB_BASE_URL}${LEGAL_POLICY_PATHS.childSafety}`,
      accountDeletion: `${LEGAL_WEB_BASE_URL}${LEGAL_POLICY_PATHS.accountDeletion}`,
      refunds: `${LEGAL_WEB_BASE_URL}${LEGAL_POLICY_PATHS.refunds}`,
    },
  };
}
