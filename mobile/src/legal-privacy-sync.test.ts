import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getMobileLegalPolicy, LEGAL_CONTACT_EMAIL, PRIVACY_VERSION } from "./legal-policies";

function sections(doc: { sections: Array<{ id: string; heading: string; paragraphs: string[]; bullets?: string[] }> }) {
  return doc.sections.map((s) => ({ id: s.id, heading: s.heading, paragraphs: s.paragraphs, bullets: s.bullets ?? [] }));
}

describe("privacy policy stays in sync between web and mobile", () => {
  const web = readFileSync(resolve(__dirname, "../../frontend/lib/legal/policies.ts"), "utf8");
  for (const locale of ["en", "ar"] as const) {
    it(`mobile ${locale} privacy policy has the full section set and new retention periods`, () => {
      const doc = getMobileLegalPolicy("privacy", locale);
      expect(doc.version).toBe(PRIVACY_VERSION);
      expect(doc.sections.map((s) => s.id)).toEqual([
        "controller", "categories", "legal-bases", "e2ee-and-ai", "processors",
        "transfers", "retention", "children", "rights", "security-changes",
      ]);
      for (const s of doc.sections) {
        expect(web).toContain(s.heading);
        for (const p of [...s.paragraphs, ...(s.bullets ?? [])]) { const norm = web.replace(/\$\{MINIMUM_AGE_YEARS\}/g, "18").replace(/"\s*\+\s*email\s*\+\s*"/g, "${email}");
        expect(norm).toContain(p.split(LEGAL_CONTACT_EMAIL).join("${email}")); }
      }
      expect(sections(doc).find((s) => s.id === "retention")!.bullets.length).toBeGreaterThanOrEqual(10);
    });
  }
});
