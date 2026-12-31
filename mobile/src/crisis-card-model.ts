/** Crisis card data types and validation (no UI imports, safe for unit tests). */

export type CrisisHelplineView = {
  id: string;
  region: string;
  name: string;
  contact: string;
  href: string;
  note: string;
};

export type CrisisCardData = {
  detected: true;
  severity: "concern" | "imminent";
  title: string;
  intro: string;
  helplines: CrisisHelplineView[];
  lang?: "en" | "ar";
};

export function crisisOf(value: unknown): CrisisCardData | null {
  if (!value || typeof value !== "object") return null;
  const c = value as Partial<CrisisCardData>;
  if (c.detected !== true || !Array.isArray(c.helplines) || c.helplines.length === 0) return null;
  if (typeof c.title !== "string" || typeof c.intro !== "string") return null;
  return {
    detected: true,
    severity: c.severity === "imminent" ? "imminent" : "concern",
    title: c.title,
    intro: c.intro,
    helplines: c.helplines.filter((h) => h && typeof h.contact === "string" && typeof h.href === "string"),
    lang: c.lang === "ar" || c.lang === "en" ? c.lang : undefined,
  };
}

