import { describe, expect, it } from "vitest";
import { menuItems } from "./chat-header-model";
import {
  ALL_POLICY_SLUGS,
  CREDIT_TOPUP_EXPIRY_MONTHS,
  LEGAL_CONTACT_EMAIL,
  LEGAL_EFFECTIVE_DATE,
  PRIVACY_VERSION,
  TERMS_VERSION,
  getMobileLegalPolicy,
  legalWebUrl,
  needsConsentPrompt,
  validateMobileAgeGate,
} from "./legal-policies";

const FIXED_NOW = new Date("2027-01-25T12:00:00.000Z");

describe("legal compliance (mobile)", () => {
  it("enforces 18+ age gate with DOB and attestation", () => {
    expect(validateMobileAgeGate({ dateOfBirth: "2009-01-25", ageAttested18Plus: false }, FIXED_NOW)).toEqual({
      ok: true,
      dateOfBirth: "2009-01-25",
      ageAttested18Plus: true,
    });
    expect(validateMobileAgeGate({ dateOfBirth: "2009-01-26", ageAttested18Plus: true }, FIXED_NOW)).toEqual({
      ok: false,
      code: "underage",
    });
    expect(validateMobileAgeGate({ dateOfBirth: "2000-02-30", ageAttested18Plus: true }, FIXED_NOW)).toEqual({
      ok: false,
      code: "invalid_dob",
    });
    expect(validateMobileAgeGate({ ageAttested18Plus: true }, FIXED_NOW)).toEqual({
      ok: true,
      ageAttested18Plus: true,
    });
    expect(validateMobileAgeGate({ ageAttested18Plus: false }, FIXED_NOW)).toEqual({
      ok: false,
      code: "age_required",
    });
  });

  it("triggers re-consent when versions change or age gate is missing", () => {
    expect(
      needsConsentPrompt({
        needsReconsent: false,
        needsAgeGate: false,
        accepted: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
      }),
    ).toBe(false);
    expect(
      needsConsentPrompt({
        needsReconsent: false,
        needsAgeGate: false,
        accepted: { termsVersion: "old", privacyVersion: PRIVACY_VERSION },
      }),
    ).toBe(true);
    expect(needsConsentPrompt({ needsReconsent: false, needsAgeGate: true })).toBe(true);
  });

  it("provides all 6 policies in English and Arabic with the verified contact email", () => {
    expect(LEGAL_CONTACT_EMAIL).toBe("sophia.app.team@gmail.com");
    expect(CREDIT_TOPUP_EXPIRY_MONTHS).toBe(12);
    for (const slug of ALL_POLICY_SLUGS) {
      expect(legalWebUrl(slug)).toBe(`https://sophia.apps.grok.bot/${slug}`);
      for (const locale of ["en", "ar"] as const) {
        const doc = getMobileLegalPolicy(slug, locale);
        expect(doc.title.length).toBeGreaterThan(2);
        expect(doc.effectiveDate).toBe(LEGAL_EFFECTIVE_DATE);
        expect(doc.sections.length).toBeGreaterThan(0);
        const joined = doc.sections.flatMap((s) => [...s.paragraphs, ...(s.bullets ?? [])]).join(" ");
        expect(joined).toContain("sophia.app.team@gmail.com");
      }
    }
  });

  it("includes Report and Block in 1:1 P2P chat overflow menu, not in group chats", () => {
    const direct = menuItems(390, false);
    const group = menuItems(390, true);
    expect(direct).toContain("report");
    expect(direct).toContain("block");
    expect(direct[direct.length - 1]).toBe("delete");
    expect(group).not.toContain("report");
    expect(group).not.toContain("block");
  });
});
