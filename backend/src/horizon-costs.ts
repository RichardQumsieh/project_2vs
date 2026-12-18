/**
 * Pure cost-estimate and local-currency helpers for Horizon.
 *
 * Rule: Costs must NEVER be invented as guaranteed fact. Every figure is prefixed
 * with "≈" and explicitly labeled "estimated" ("تقديري" in Arabic), with a source
 * link when available and a "last checked" timestamp.
 */

export type CostRange = {
  min: number;
  max: number;
};

export type HorizonCostBreakdown = {
  currency: string;
  entry: CostRange | null;
  meal: CostRange | null;
  transport: CostRange | null;
  totalMin: number;
  totalMax: number;
  isFree: boolean;
  /** Always true: Horizon never presents estimated outing costs as guaranteed prices. */
  estimated: true;
  labelEn: string;
  labelAr: string;
  sourceUrl: string | null;
  sourceName: string | null;
};

const COUNTRY_CURRENCY: Record<string, string> = {
  JO: "JOD",
  AE: "AED",
  SA: "SAR",
  QA: "QAR",
  KW: "KWD",
  BH: "BHD",
  OM: "OMR",
  EG: "EGP",
  LB: "USD",
  PS: "ILS",
  US: "USD",
  CA: "CAD",
  GB: "GBP",
  UK: "GBP",
  DE: "EUR",
  FR: "EUR",
  ES: "EUR",
  IT: "EUR",
  NL: "EUR",
  TR: "TRY",
  MA: "MAD",
  TN: "TND",
  IQ: "IQD",
  JP: "JPY",
  AU: "AUD",
};

const CURRENCY_AR: Record<string, string> = {
  JOD: "د.أ",
  AED: "د.إ",
  SAR: "ر.س",
  QAR: "ر.ق",
  KWD: "د.ك",
  BHD: "د.ب",
  OMR: "ر.ع",
  EGP: "ج.م",
  USD: "دولار",
  EUR: "يورو",
  GBP: "جنيه",
  TRY: "ليرة",
};

export function currencyForCountry(countryCode: string | null | undefined): string {
  const code = (countryCode ?? "").trim().toUpperCase();
  return COUNTRY_CURRENCY[code] ?? "USD";
}

export function currencyLabel(currency: string, lang: "en" | "ar"): string {
  const code = currency.trim().toUpperCase() || "USD";
  return lang === "ar" ? (CURRENCY_AR[code] ?? code) : code;
}

function clampRange(range: CostRange | null | undefined): CostRange | null {
  if (!range) return null;
  const min = Number.isFinite(range.min) ? Math.max(0, Math.round(range.min)) : 0;
  const max = Number.isFinite(range.max) ? Math.max(min, Math.round(range.max)) : min;
  return { min, max };
}

export function formatEstimatedRange(min: number, max: number, currency: string, lang: "en" | "ar"): string {
  const safeMin = Math.max(0, Math.round(min));
  const safeMax = Math.max(safeMin, Math.round(max));
  const unit = currencyLabel(currency, lang);
  if (safeMin === 0 && safeMax === 0) {
    return lang === "ar" ? "مجاني · تقديري" : "Free · estimated";
  }
  const amount = safeMin === safeMax ? `≈ ${safeMin} ${unit}` : `≈ ${safeMin}–${safeMax} ${unit}`;
  return lang === "ar" ? `${amount} · تقديري` : `${amount} · estimated`;
}

export function buildCostBreakdown(input: {
  currency: string;
  entry?: CostRange | null;
  meal?: CostRange | null;
  transport?: CostRange | null;
  sourceUrl?: string | null;
  sourceName?: string | null;
}): HorizonCostBreakdown {
  const currency = (input.currency || "USD").trim().toUpperCase();
  const entry = clampRange(input.entry);
  const meal = clampRange(input.meal);
  const transport = clampRange(input.transport);

  const totalMin = (entry?.min ?? 0) + (meal?.min ?? 0) + (transport?.min ?? 0);
  const totalMax = (entry?.max ?? 0) + (meal?.max ?? 0) + (transport?.max ?? 0);
  const isFree = totalMax === 0;

  return {
    currency,
    entry,
    meal,
    transport,
    totalMin,
    totalMax,
    isFree,
    estimated: true,
    labelEn: formatEstimatedRange(totalMin, totalMax, currency, "en"),
    labelAr: formatEstimatedRange(totalMin, totalMax, currency, "ar"),
    sourceUrl: input.sourceUrl ?? null,
    sourceName: input.sourceName ?? null,
  };
}

export function matchesBudgetFilter(costs: HorizonCostBreakdown, maxBudget: number | "free" | null | undefined): boolean {
  if (maxBudget === null || maxBudget === undefined) return true;
  if (maxBudget === "free") return costs.isFree || (costs.entry?.max ?? 0) === 0;
  return costs.totalMin <= maxBudget;
}
