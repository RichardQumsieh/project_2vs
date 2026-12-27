/**
 * PDF and Excel (.xlsx / .xls) bank statement importers for Money Overview.
 *
 * - PDF: extracts text via unpdf on a private byte copy (copyPdfBytes), then uses
 *   the backend's configured cloud AI model to extract structured transaction rows
 *   and strictly validates every row before categorizing and normalizing.
 * - Excel: parses .xlsx via read-excel-file (maintained, zero known vulnerabilities)
 *   and HTML/SpreadsheetML .xls exports, maps columns deterministically (English
 *   and Arabic headers), with AI column-mapping fallback when headers are non-standard.
 * - Handles Arabic statements, Arabic-Indic digits, and JOD / MENA currencies.
 */

import crypto from "node:crypto";
import readXlsxFile from "read-excel-file/node";
import { env } from "./env.js";
import { copyPdfBytes, extractPdfText } from "./sophia-documents.js";
import {
  categorizeMerchant,
  normalizeMerchantName,
  type MoneyCategory,
  type ParsedCsvRow,
} from "./concierge-money.js";

export type AiCompleteFn = (input: {
  system: string;
  user: string;
  maxTokens?: number;
}) => Promise<string>;

export type ExtractedRowInput = {
  date?: unknown;
  merchant?: unknown;
  amount?: unknown;
  currency?: unknown;
  direction?: unknown;
  category?: unknown;
  note?: unknown;
};

export type StatementPreviewRow = {
  date: string;
  merchant: string;
  amountCents: number;
  currency: string;
  category: MoneyCategory;
  direction: "debit" | "credit";
};

export type ParsedStatementResult = {
  format: "csv" | "pdf" | "excel";
  rows: ParsedCsvRow[];
  preview: StatementPreviewRow[];
  pageCount?: number;
  usedAi: boolean;
};

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_ARABIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export function normalizeArabicDigits(input: string): string {
  let out = "";
  for (const ch of input) {
    const idxA = ARABIC_DIGITS.indexOf(ch);
    if (idxA !== -1) {
      out += String(idxA);
      continue;
    }
    const idxE = EASTERN_ARABIC_DIGITS.indexOf(ch);
    if (idxE !== -1) {
      out += String(idxE);
      continue;
    }
    if (ch === "٫") {
      out += ".";
      continue;
    }
    if (ch === "٬") {
      out += ",";
      continue;
    }
    out += ch;
  }
  return out;
}

const CURRENCY_ALIASES: Array<{ pattern: RegExp; code: string }> = [
  { pattern: /(?:^|\b)(?:jod|jd)(?:\b|$)|د\.?\s*[أا]|دينار\s*أردني|دينار/i, code: "JOD" },
  { pattern: /(?:^|\b)sar(?:\b|$)|ر\.?\s*س|ريال\s*سعودي|ريال/i, code: "SAR" },
  { pattern: /(?:^|\b)aed(?:\b|$)|د\.?\s*إ|درهم/i, code: "AED" },
  { pattern: /(?:^|\b)kwd(?:\b|$)|د\.?\s*ك|دينار\s*كويتي/i, code: "KWD" },
  { pattern: /(?:^|\b)egp(?:\b|$)|ج\.?\s*م|جنيه/i, code: "EGP" },
  { pattern: /(?:^|\b)qar(?:\b|$)|ر\.?\s*ق/i, code: "QAR" },
  { pattern: /(?:^|\b)bhd(?:\b|$)|د\.?\s*ب/i, code: "BHD" },
  { pattern: /(?:^|\b)omr(?:\b|$)|ر\.?\s*ع/i, code: "OMR" },
  { pattern: /(?:^|\b)usd(?:\b|$)|\$|دولار/i, code: "USD" },
  { pattern: /(?:^|\b)eur(?:\b|$)|€|يورو/i, code: "EUR" },
  { pattern: /(?:^|\b)gbp(?:\b|$)|£|إسترليني/i, code: "GBP" },
];

export function normalizeCurrencyCode(raw: unknown, fallback = "USD"): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (text) {
    for (const entry of CURRENCY_ALIASES) {
      if (entry.pattern.test(text)) return entry.code;
    }
    const iso = text.toUpperCase().replace(/[^A-Z]/g, "");
    if (iso.length === 3) return iso;
  }
  const fb = fallback.trim().toUpperCase().replace(/[^A-Z]/g, "");
  return fb.length === 3 ? fb : "USD";
}

export function detectStatementCurrency(text: string, fallback = "USD"): string {
  const sample = text.slice(0, 6000);
  if (/\bJOD\b|\bJD\b|د\.?\s*[أا]|دينار\s*أردني|البنك العربي|بنك الإسكان|بنك الاتحاد|بنك القاهرة عمان|البنك الأردني الكويتي|البنك الإسلامي الأردني|بنك صفوة|كابيتال بنك/i.test(sample)) {
    return "JOD";
  }
  for (const entry of CURRENCY_ALIASES) {
    if (entry.pattern.test(sample)) return entry.code;
  }
  return normalizeCurrencyCode(fallback, "USD");
}

export function parseFlexibleDate(raw: unknown): Date | null {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 25_000 && raw < 80_000) {
    // Excel serial date (days since 1899-12-30)
    const ms = Math.round((raw - 25569) * 86_400 * 1000);
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw !== "string") return null;
  const cleaned = normalizeArabicDigits(raw).trim();
  if (!cleaned) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = cleaned.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const d = new Date(Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3])));
    if (!Number.isNaN(d.getTime())) return d;
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (standard in Jordan/MENA/EU banks)
  const dmyMatch = cleaned.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (dmyMatch) {
    let year = Number(dmyMatch[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    const first = Number(dmyMatch[1]);
    const second = Number(dmyMatch[2]);
    // If second > 12, it's MM/DD/YYYY; otherwise prefer DD/MM/YYYY
    const [day, month] = second > 12 ? [second, first] : [first, second];
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const d = new Date(Date.UTC(year, month - 1, day));
      if (!Number.isNaN(d.getTime())) return d;
    }
  }

  const parsed = new Date(cleaned);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

export function parseNumericAmount(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== "string") return null;
  let cleaned = normalizeArabicDigits(raw).trim();
  if (!cleaned) return null;
  // Handle accounting negatives like "(45.25)"
  const isParenNeg = /^\(.*\)$/.test(cleaned);
  cleaned = cleaned.replace(/[()]/g, "");
  // Remove currency symbols and letters, keep digits, dot, comma, minus
  cleaned = cleaned.replace(/[^\d.,-]/g, "");
  if (!cleaned) return null;
  // Handle European/Arabic comma decimal when only one comma and <= 3 digits after it and no dot
  if (cleaned.includes(",") && !cleaned.includes(".")) {
    const parts = cleaned.split(",");
    if (parts.length === 2 && parts[1]!.length <= 3) {
      cleaned = parts[0] + "." + parts[1];
    } else {
      cleaned = cleaned.replace(/,/g, "");
    }
  } else {
    cleaned = cleaned.replace(/,/g, "");
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return isParenNeg ? -Math.abs(num) : num;
}

const ARABIC_CATEGORY_RULES: Array<{ pattern: RegExp; category: MoneyCategory }> = [
  { pattern: /مطعم|مقهى|كافيه|كوفي|طلبات|كريم فود|بيتزا|برجر|شاورما|ستاربكس|ماكدونالدز/i, category: "dining" },
  { pattern: /سوبرماركت|بقالة|كارفور|سيفوي|كوزمو|سامح مول|ياسر مول|مخابز|خضار|فواكه/i, category: "groceries" },
  { pattern: /أوبر|كريم|تكسي|تاكسي|وقود|محطة|بنزين|توتال|جوبترول|المناصير|مواصلات/i, category: "transport" },
  { pattern: /طيران|الملكية الأردنية|فندق|حجز|تذكرة|سفر|مطار/i, category: "travel" },
  { pattern: /كهرباء|مياه|أمنية|زين|أورانج|اتصالات|إنترنت|فاتورة|إي فواتيركم|efawateercom/i, category: "utilities" },
  { pattern: /نتفلكس|سبوتيفاي|اشتراك|أبل|آي كلاود|جوجل|شاهد|أنجامي|أنغامي/i, category: "subscriptions" },
  { pattern: /صيدلية|مستشفى|عيادة|طبيب|مختبر|دواء|تأمين صحي/i, category: "health" },
  { pattern: /أمازون|شي إن|نون|مول|متجر|ملابس|إلكترونيات|تسوق/i, category: "shopping" },
  { pattern: /سينما|تذاكر|ألعاب|ترفيه/i, category: "entertainment" },
];

export function categorizeMerchantBilingual(merchant: string, explicitCategory?: string): MoneyCategory {
  const base = categorizeMerchant(merchant, explicitCategory);
  if (base !== "other") return base;
  for (const rule of ARABIC_CATEGORY_RULES) {
    if (rule.pattern.test(merchant)) return rule.category;
  }
  return "other";
}

/**
 * Strictly validates extracted transaction rows (from AI or spreadsheet parsing)
 * and converts them to normalized ParsedCsvRow entries ready for MoneyOverview.
 */
export function validateExtractedRows(
  rawRows: ExtractedRowInput[],
  defaultCurrency = "USD",
): { rows: ParsedCsvRow[]; preview: StatementPreviewRow[] } {
  const maxFutureMs = Date.now() + 31 * 86_400_000;
  const minYear = 1990;
  const rows: ParsedCsvRow[] = [];
  const preview: StatementPreviewRow[] = [];

  for (const raw of rawRows) {
    if (!raw || typeof raw !== "object") continue;
    const occurredAt = parseFlexibleDate(raw.date);
    if (!occurredAt) continue;
    if (occurredAt.getUTCFullYear() < minYear || occurredAt.getTime() > maxFutureMs) continue;

    const merchant = typeof raw.merchant === "string" ? raw.merchant.replace(/\s+/g, " ").trim() : "";
    if (!merchant || merchant.length < 2) continue;

    const numAmount = parseNumericAmount(raw.amount);
    if (numAmount === null || numAmount === 0) continue;
    const absAmount = Math.abs(numAmount);
    if (absAmount > 100_000_000) continue;

    const dirRaw = typeof raw.direction === "string" ? raw.direction.trim().toLowerCase() : "";
    const isCredit =
      dirRaw === "credit" ||
      dirRaw === "cr" ||
      dirRaw === "inflow" ||
      dirRaw === "deposit" ||
      dirRaw === "refund" ||
      dirRaw === "دائن" ||
      dirRaw === "إيداع" ||
      dirRaw === "ايداع";
    const isDebit =
      dirRaw === "debit" ||
      dirRaw === "dr" ||
      dirRaw === "outflow" ||
      dirRaw === "withdrawal" ||
      dirRaw === "purchase" ||
      dirRaw === "مدين" ||
      dirRaw === "سحب" ||
      dirRaw === "خصم";

    // Positive amountCents = spend/outflow, negative = refund/credit
    const direction: "debit" | "credit" = isCredit ? "credit" : isDebit ? "debit" : numAmount < 0 ? "credit" : "debit";
    const signedAmount = direction === "credit" ? -absAmount : absAmount;
    const amountCents = Math.round(signedAmount * 100);
    if (amountCents === 0) continue;

    const currency = normalizeCurrencyCode(raw.currency, defaultCurrency);
    const normalizedMerchant = normalizeMerchantName(merchant) || merchant.toLowerCase().slice(0, 120);
    const explicitCat = typeof raw.category === "string" ? raw.category : undefined;
    const category = categorizeMerchantBilingual(merchant, explicitCat);
    const isoDate = occurredAt.toISOString().slice(0, 10);
    const externalId = crypto
      .createHash("sha256")
      .update(`${isoDate}|${normalizedMerchant}|${amountCents}|${currency}`)
      .digest("hex")
      .slice(0, 40);

    const note = typeof raw.note === "string" ? raw.note.trim().slice(0, 240) || null : null;

    rows.push({
      externalId,
      occurredAt,
      merchant: merchant.slice(0, 140),
      normalizedMerchant: normalizedMerchant.slice(0, 120),
      category,
      amountCents,
      currency,
      note,
    });

    if (preview.length < 10) {
      preview.push({
        date: isoDate,
        merchant: merchant.slice(0, 140),
        amountCents,
        currency,
        category,
        direction,
      });
    }
  }

  return { rows, preview };
}

/**
 * Default cloud AI completion helper using the backend's configured OpenAI-compatible
 * endpoint (SOPHIA_MODEL_API_KEY / SOPHIA_MODEL_BASE_URL / SOPHIA_MODEL_NAME).
 */
export async function defaultCloudAiComplete(input: {
  system: string;
  user: string;
  maxTokens?: number;
}): Promise<string> {
  const apiKey = env.SOPHIA_MODEL_API_KEY;
  if (!apiKey) {
    throw new Error("Cloud AI is not configured on this server (SOPHIA_MODEL_API_KEY).");
  }
  const baseUrl = (env.SOPHIA_MODEL_BASE_URL || "https://api.x.ai/v1").replace(/\/$/, "");
  const model = env.SOPHIA_MODEL_NAME || "grok-4.7";
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: input.maxTokens ?? 3000,
      messages: [
        { role: "system", content: input.system },
        { role: "user", content: input.user },
      ],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`Cloud AI request failed with HTTP ${response.status}.`);
  }
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content ?? "";
  if (!content.trim()) {
    throw new Error("Cloud AI returned an empty response.");
  }
  return content;
}

function parseJsonFromAi(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  const firstBrace = candidate.indexOf("{");
  const firstBracket = candidate.indexOf("[");
  let start = -1;
  if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) start = firstBrace;
  else if (firstBracket !== -1) start = firstBracket;
  const slice = start >= 0 ? candidate.slice(start) : candidate;
  return JSON.parse(slice);
}

export async function extractTransactionsWithAi(
  statementText: string,
  options: {
    defaultCurrency?: string;
    aiComplete?: AiCompleteFn;
    sourceHint?: string;
  } = {},
): Promise<{ rows: ParsedCsvRow[]; preview: StatementPreviewRow[] }> {
  const aiComplete = options.aiComplete ?? defaultCloudAiComplete;
  const detectedCurrency = detectStatementCurrency(statementText, options.defaultCurrency ?? "USD");
  const clipped = statementText.slice(0, 24_000);

  const system = [
    "You extract bank statement or bank alert transactions into strict JSON.",
    "Support English and Arabic statements and all currencies including JOD (Jordanian Dinar), SAR, AED, USD, EUR.",
    "Convert Arabic-Indic digits to standard ASCII digits. Ignore opening/closing balances, totals, headers, and marketing text.",
    'Return ONLY valid JSON of the form: {"rows":[{"date":"YYYY-MM-DD","merchant":"Merchant Name","amount":12.50,"currency":"JOD","direction":"debit"}]}',
    'direction MUST be "debit" for spending/purchases/withdrawals/fees or "credit" for refunds/deposits/transfers received.',
    'amount MUST be a positive number. If there are no valid transactions, return {"rows":[]}.',
  ].join(" ");

  const user = [
    options.sourceHint ? `Source: ${options.sourceHint}` : "",
    `Default currency if omitted on a row: ${detectedCurrency}`,
    "Extract all transactions from the following text:",
    clipped,
  ]
    .filter(Boolean)
    .join("\n\n");

  const rawReply = await aiComplete({ system, user, maxTokens: 3200 });
  let parsed: unknown;
  try {
    parsed = parseJsonFromAi(rawReply);
  } catch {
    throw new Error("Could not parse transactions from the statement.");
  }

  const rawRows: ExtractedRowInput[] = Array.isArray(parsed)
    ? (parsed as ExtractedRowInput[])
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { rows?: unknown }).rows)
      ? ((parsed as { rows: ExtractedRowInput[] }).rows)
      : [];

  return validateExtractedRows(rawRows, detectedCurrency);
}

/**
 * Parses a PDF bank statement:
 * 1. Extracts text with unpdf using copyPdfBytes() so the input buffer is never detached.
 * 2. Uses the cloud AI model to turn the text into structured rows.
 * 3. Strictly validates every row and categorizes merchants.
 */
export async function parseBankStatementPdf(
  buffer: Buffer | Uint8Array,
  options: {
    defaultCurrency?: string;
    aiComplete?: AiCompleteFn;
  } = {},
): Promise<ParsedStatementResult> {
  const safeBytes = copyPdfBytes(buffer);
  const { text, pageCount } = await extractPdfText(safeBytes);
  const trimmed = text.trim();
  if (trimmed.length < 15) {
    throw new Error("This PDF has no readable text (it may be a scanned image). Export a text PDF, Excel, or CSV statement from your bank.");
  }

  const { rows, preview } = await extractTransactionsWithAi(trimmed, {
    defaultCurrency: options.defaultCurrency,
    aiComplete: options.aiComplete,
    sourceHint: "PDF bank statement",
  });

  if (rows.length === 0) {
    throw new Error("No valid transactions were found in this PDF statement.");
  }

  return { format: "pdf", rows, preview, pageCount, usedAi: true };
}

// ---- Excel (.xlsx / .xls) parsing ------------------------------------------

function normalizeHeaderCell(val: unknown): string {
  const str = normalizeArabicDigits(String(val ?? "")).trim().toLowerCase();
  return str.replace(/[\s_\-.:/()]+/g, "");
}

const DATE_HEADERS = new Set([
  "date", "posteddate", "transactiondate", "txndate", "valuedate", "occurredat", "bookingdate", "postingdate",
  "التاريخ", "تاريخ", "تاريخالحركة", "تاريخالمعاملة", "تاريخالعملية", "تاريخالقيد",
]);
const MERCHANT_HEADERS = new Set([
  "merchant", "description", "payee", "name", "narration", "details", "particulars", "memo", "transaction", "beneficiary",
  "البيان", "الوصف", "التاجر", "التفاصيل", "العملية", "شرحالحركة", "اسمالتاجر", "المستفيد",
]);
const AMOUNT_HEADERS = new Set([
  "amount", "value", "total", "txnamount", "transactionamount",
  "المبلغ", "القيمة", "قيمةالحركة", "مبلغالحركة",
]);
const DEBIT_HEADERS = new Set([
  "debit", "outflow", "withdrawal", "debitamount", "dr", "paidout",
  "مدين", "سحب", "خصم", "مسحوبات", "المبالغالمدينة",
]);
const CREDIT_HEADERS = new Set([
  "credit", "inflow", "deposit", "creditamount", "cr", "paidin",
  "دائن", "إيداع", "ايداع", "إيداعات", "المبالغالدائنة",
]);
const CURRENCY_HEADERS = new Set(["currency", "ccy", "curr", "العملة", "عملة"]);
const CATEGORY_HEADERS = new Set(["category", "type", "الفئة", "التصنيف", "النوع"]);
const DIRECTION_HEADERS = new Set(["drcr", "direction", "debitcredit", "type", "نوعالحركة"]);

type ColumnMapping = {
  headerRowIndex: number;
  dateCol: number;
  merchantCol: number;
  amountCol: number;
  debitCol: number;
  creditCol: number;
  currencyCol: number;
  categoryCol: number;
  directionCol: number;
};

function detectColumnsDeterministic(grid: unknown[][]): ColumnMapping | null {
  const scanLimit = Math.min(grid.length, 18);
  for (let r = 0; r < scanLimit; r++) {
    const row = grid[r];
    if (!Array.isArray(row) || row.length < 3) continue;
    const norm = row.map(normalizeHeaderCell);
    const dateCol = norm.findIndex((h) => DATE_HEADERS.has(h));
    const merchantCol = norm.findIndex((h) => MERCHANT_HEADERS.has(h));
    const amountCol = norm.findIndex((h) => AMOUNT_HEADERS.has(h));
    const debitCol = norm.findIndex((h) => DEBIT_HEADERS.has(h));
    const creditCol = norm.findIndex((h) => CREDIT_HEADERS.has(h));
    if (dateCol !== -1 && merchantCol !== -1 && (amountCol !== -1 || debitCol !== -1)) {
      return {
        headerRowIndex: r,
        dateCol,
        merchantCol,
        amountCol,
        debitCol,
        creditCol,
        currencyCol: norm.findIndex((h) => CURRENCY_HEADERS.has(h)),
        categoryCol: norm.findIndex((h) => CATEGORY_HEADERS.has(h)),
        directionCol: norm.findIndex((h) => DIRECTION_HEADERS.has(h)),
      };
    }
  }
  return null;
}

async function detectColumnsWithAi(
  grid: unknown[][],
  aiComplete: AiCompleteFn,
): Promise<ColumnMapping | null> {
  const sample = grid.slice(0, 10).map((row, idx) => ({
    rowIndex: idx,
    cells: (Array.isArray(row) ? row : []).slice(0, 12).map((c) => String(c ?? "").slice(0, 80)),
  }));
  const system = [
    "You map columns of a bank statement spreadsheet (English or Arabic) into zero-based column indices.",
    'Return ONLY JSON: {"headerRowIndex":0,"dateCol":0,"merchantCol":1,"amountCol":2,"debitCol":-1,"creditCol":-1,"currencyCol":-1,"categoryCol":-1,"directionCol":-1}',
    "Use -1 when a column does not exist. If no header row exists, set headerRowIndex to -1.",
  ].join(" ");
  const raw = await aiComplete({
    system,
    user: `Spreadsheet preview rows:\n${JSON.stringify(sample)}`,
    maxTokens: 300,
  });
  let obj: Record<string, unknown>;
  try {
    obj = parseJsonFromAi(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  const intOr = (v: unknown, fallback: number) =>
    typeof v === "number" && Number.isInteger(v) && v >= -1 && v < 40 ? v : fallback;
  const dateCol = intOr(obj.dateCol, -1);
  const merchantCol = intOr(obj.merchantCol, -1);
  const amountCol = intOr(obj.amountCol, -1);
  const debitCol = intOr(obj.debitCol, -1);
  if (dateCol < 0 || merchantCol < 0 || (amountCol < 0 && debitCol < 0)) return null;
  return {
    headerRowIndex: intOr(obj.headerRowIndex, 0),
    dateCol,
    merchantCol,
    amountCol,
    debitCol,
    creditCol: intOr(obj.creditCol, -1),
    currencyCol: intOr(obj.currencyCol, -1),
    categoryCol: intOr(obj.categoryCol, -1),
    directionCol: intOr(obj.directionCol, -1),
  };
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .trim();
}

/** Parses HTML-table .xls or Excel 2003 XML SpreadsheetML .xls exports (common in MENA banks). */
export function parseLegacyTextXlsToGrid(text: string): unknown[][] | null {
  const lower = text.slice(0, 2000).toLowerCase();
  if (lower.includes("<table") || lower.includes("<tr")) {
    const grid: string[][] = [];
    const trMatches = text.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
    for (const tr of trMatches) {
      const cells: string[] = [];
      const tdMatches = tr.match(/<(?:td|th)[^>]*>([\s\S]*?)<\/(?:td|th)>/gi) ?? [];
      for (const td of tdMatches) {
        const inner = td.replace(/<[^>]+>/g, " ");
        cells.push(decodeHtmlEntities(inner).replace(/\s+/g, " "));
      }
      if (cells.some((c) => c.length > 0)) grid.push(cells);
    }
    return grid.length > 0 ? grid : null;
  }
  if (lower.includes("<workbook") || lower.includes("<row")) {
    const grid: string[][] = [];
    const rowMatches = text.match(/<Row\b[\s\S]*?<\/Row>/gi) ?? [];
    for (const r of rowMatches) {
      const cells: string[] = [];
      const dataMatches = r.match(/<Data[^>]*>([\s\S]*?)<\/Data>/gi) ?? [];
      for (const d of dataMatches) {
        const inner = d.replace(/<[^>]+>/g, "");
        cells.push(decodeHtmlEntities(inner));
      }
      if (cells.some((c) => c.length > 0)) grid.push(cells);
    }
    return grid.length > 0 ? grid : null;
  }
  return null;
}

function isZipMagic(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

function isOle2Magic(buf: Buffer): boolean {
  return buf.length >= 8 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;
}

export async function parseBankStatementExcel(
  buffer: Buffer | Uint8Array,
  options: {
    defaultCurrency?: string;
    aiComplete?: AiCompleteFn;
  } = {},
): Promise<ParsedStatementResult> {
  const buf = Buffer.from(buffer);
  let grid: unknown[][] = [];

  if (isZipMagic(buf)) {
    try {
      const sheets = await readXlsxFile(buf) as unknown;
      if (Array.isArray(sheets) && sheets.length > 0 && Array.isArray((sheets[0] as { data?: unknown })?.data)) {
        const first = (sheets as Array<{ data: unknown[][] }>).find((s) => Array.isArray(s.data) && s.data.length > 0);
        grid = first ? first.data : [];
      } else if (Array.isArray(sheets)) {
        grid = sheets as unknown[][];
      }
    } catch (err) {
      throw new Error(
        err instanceof Error
          ? `Could not read Excel (.xlsx) file: ${err.message}`
          : "Could not read Excel (.xlsx) file.",
      );
    }
  } else if (isOle2Magic(buf)) {
    throw new Error(
      "Legacy binary .xls files are not supported directly. Please save the spreadsheet as .xlsx or .csv (or upload the PDF statement).",
    );
  } else {
    // Many MENA/Jordanian banks export HTML tables or SpreadsheetML with a .xls extension.
    const text = buf.toString("utf8");
    const legacy = parseLegacyTextXlsToGrid(text);
    if (!legacy) {
      throw new Error("Could not read this Excel file. Please upload a valid .xlsx, .xls, or .csv bank statement.");
    }
    grid = legacy;
  }

  if (grid.length < 2) {
    throw new Error("This Excel spreadsheet has no transaction rows.");
  }

  const sheetTextSample = grid
    .slice(0, 20)
    .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? "")).join(" ") : ""))
    .join(" ");
  const detectedCurrency = detectStatementCurrency(sheetTextSample, options.defaultCurrency ?? "USD");

  let mapping = detectColumnsDeterministic(grid);
  let usedAi = false;
  if (!mapping) {
    const aiComplete = options.aiComplete ?? defaultCloudAiComplete;
    mapping = await detectColumnsWithAi(grid, aiComplete);
    usedAi = true;
  }
  if (!mapping) {
    throw new Error("Could not identify Date, Description/Merchant, and Amount columns in this Excel file.");
  }

  const extracted: ExtractedRowInput[] = [];
  const startRow = mapping.headerRowIndex + 1;
  for (let r = startRow; r < grid.length; r++) {
    const row = grid[r];
    if (!Array.isArray(row)) continue;
    const rawDate = row[mapping.dateCol];
    const rawMerchant = row[mapping.merchantCol];
    if (rawDate == null || rawMerchant == null) continue;

    let amount: number | null = null;
    let direction: "debit" | "credit" | undefined;

    if (mapping.amountCol >= 0 && row[mapping.amountCol] != null && String(row[mapping.amountCol]).trim() !== "") {
      const val = parseNumericAmount(row[mapping.amountCol]);
      if (val === null || val === 0) continue;
      amount = Math.abs(val);
      if (mapping.directionCol >= 0 && row[mapping.directionCol] != null) {
        direction = String(row[mapping.directionCol]).toLowerCase() as "debit" | "credit";
      } else {
        // Bank statements often list expenses as negative; treat negative as debit unless credit column exists
        direction = mapping.creditCol >= 0 && val > 0 ? "credit" : "debit";
      }
    } else {
      const debit = mapping.debitCol >= 0 ? parseNumericAmount(row[mapping.debitCol]) : null;
      const credit = mapping.creditCol >= 0 ? parseNumericAmount(row[mapping.creditCol]) : null;
      if (debit && Math.abs(debit) > 0) {
        amount = Math.abs(debit);
        direction = "debit";
      } else if (credit && Math.abs(credit) > 0) {
        amount = Math.abs(credit);
        direction = "credit";
      } else {
        continue;
      }
    }

    const currency =
      mapping.currencyCol >= 0 && row[mapping.currencyCol]
        ? String(row[mapping.currencyCol])
        : detectedCurrency;
    const category =
      mapping.categoryCol >= 0 && row[mapping.categoryCol]
        ? String(row[mapping.categoryCol])
        : undefined;

    extracted.push({
      date: rawDate,
      merchant: String(rawMerchant),
      amount,
      currency,
      direction,
      category,
    });
  }

  const { rows, preview } = validateExtractedRows(extracted, detectedCurrency);
  if (rows.length === 0) {
    throw new Error("No valid transactions were found in this Excel statement.");
  }

  return { format: "excel", rows, preview, usedAi };
}
