/**
 * Read-only Money Overview:
 * - Spending by category and month
 * - Recurring charge & subscription detection (flagging possibly forgotten ones)
 * - Upcoming bill detection and push reminders via existing notification channels
 * - Data sources: bank-aggregator adapter interface (Plaid + Salt Edge for MENA),
 *   CSV/statement import (always available), and the app's own payment ledger.
 */

import crypto from "node:crypto";
import { prisma } from "./db.js";
import { env } from "./env.js";
import {
  parseBankStatementExcel,
  parseBankStatementPdf,
  type AiCompleteFn,
  type StatementPreviewRow,
} from "./concierge-money-statements.js";

import type { PlannedDelivery, PushPlatform } from "./notifications-policy.js";
import { defaultWebPushSender, sendExpoPush, sendWebPush } from "./push-delivery.js";

export type MoneyCategory =
  | "dining"
  | "groceries"
  | "transport"
  | "travel"
  | "utilities"
  | "subscriptions"
  | "shopping"
  | "health"
  | "entertainment"
  | "other";

export type NormalizedTransaction = {
  id: string;
  source: "csv" | "pdf" | "excel" | "email" | "plaid" | "saltedge" | "ledger";
  occurredAt: Date;
  merchant: string;
  normalizedMerchant: string;
  category: MoneyCategory;
  /** Positive = outflow/spend, negative = refund/credit. */
  amountCents: number;
  currency: string;
  note?: string | null;
};

export type CategorySpend = {
  category: MoneyCategory;
  totalCents: number;
  sharePct: number;
  count: number;
};

export type MonthlySpend = {
  month: string; // YYYY-MM
  totalCents: number;
  count: number;
};

export type DetectedSubscription = {
  merchant: string;
  normalizedMerchant: string;
  category: MoneyCategory;
  cadence: "weekly" | "monthly" | "annual";
  averageAmountCents: number;
  currency: string;
  occurrences: number;
  lastChargedAt: string;
  nextDueAt: string;
  possiblyForgotten: boolean;
  forgottenReason: string | null;
};

export type UpcomingBill = {
  reminderKey: string;
  merchant: string;
  category: MoneyCategory;
  amountCents: number;
  currency: string;
  dueDate: string;
  daysUntilDue: number;
  cadence: "weekly" | "monthly" | "annual";
};

export type MoneyOverview = {
  selectedMonth: string;
  currency: string;
  monthTotalCents: number;
  previousMonthTotalCents: number;
  monthDeltaPct: number | null;
  categories: CategorySpend[];
  monthlySeries: MonthlySpend[];
  subscriptions: DetectedSubscription[];
  forgottenCount: number;
  upcomingBills: UpcomingBill[];
  sources: Array<{ provider: string; institution: string; status: string; lastSyncedAt: string | null }>;
  transactionCount: number;
};

export type BankConnectSession = {
  provider: "plaid" | "saltedge";
  configured: boolean;
  connectUrl: string | null;
  linkToken: string | null;
  message: string;
};

export interface BankAggregatorAdapter {
  readonly provider: "plaid" | "saltedge";
  readonly regions: string;
  isConfigured(): boolean;
  createReadOnlyConnectSession(userId: string): Promise<BankConnectSession>;
}

/** Read-only Plaid adapter (US / CA / UK / EU). Configured via PLAID_CLIENT_ID & PLAID_SECRET. */
export class PlaidBankAdapter implements BankAggregatorAdapter {
  readonly provider = "plaid" as const;
  readonly regions = "US, CA, UK, EU";

  constructor(
    private readonly clientId: string | undefined = env.PLAID_CLIENT_ID,
    private readonly secret: string | undefined = env.PLAID_SECRET,
    private readonly plaidEnv: "sandbox" | "development" | "production" = env.PLAID_ENV,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.clientId && this.secret);
  }

  private baseUrl(): string {
    if (this.plaidEnv === "production") return "https://production.plaid.com";
    if (this.plaidEnv === "development") return "https://development.plaid.com";
    return "https://sandbox.plaid.com";
  }

  async createReadOnlyConnectSession(userId: string): Promise<BankConnectSession> {
    if (!this.isConfigured()) {
      return {
        provider: "plaid",
        configured: false,
        connectUrl: null,
        linkToken: null,
        message: "Plaid is not configured on this server. Set PLAID_CLIENT_ID and PLAID_SECRET, or import a CSV statement.",
      };
    }
    const response = await this.fetchImpl(`${this.baseUrl()}/link/token/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: this.clientId,
        secret: this.secret,
        client_name: "Sophia Money Overview (Read-Only)",
        language: "en",
        country_codes: ["US", "GB", "CA"],
        user: { client_user_id: userId },
        products: ["transactions"],
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      link_token?: string;
      hosted_link_url?: string;
      error_message?: string;
    };
    if (!response.ok || !payload.link_token) {
      return {
        provider: "plaid",
        configured: true,
        connectUrl: null,
        linkToken: null,
        message: payload.error_message || `Plaid returned HTTP ${response.status}`,
      };
    }
    return {
      provider: "plaid",
      configured: true,
      connectUrl: payload.hosted_link_url ?? null,
      linkToken: payload.link_token,
      message: "Read-only Plaid link session created.",
    };
  }
}

/** Read-only Salt Edge adapter (MENA including Jordan, plus global banks). Configured via SALTEDGE_APP_ID & SALTEDGE_SECRET. */
export class SaltEdgeBankAdapter implements BankAggregatorAdapter {
  readonly provider = "saltedge" as const;
  readonly regions = "MENA (Jordan, UAE, KSA) & Global";

  constructor(
    private readonly appId: string | undefined = env.SALTEDGE_APP_ID,
    private readonly secret: string | undefined = env.SALTEDGE_SECRET,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.appId && this.secret);
  }

  async createReadOnlyConnectSession(userId: string): Promise<BankConnectSession> {
    if (!this.isConfigured()) {
      return {
        provider: "saltedge",
        configured: false,
        connectUrl: null,
        linkToken: null,
        message: "Salt Edge is not configured on this server. Set SALTEDGE_APP_ID and SALTEDGE_SECRET, or import a CSV statement.",
      };
    }
    const response = await this.fetchImpl("https://www.saltedge.com/api/v5/connect_sessions/create", {
      method: "POST",
      headers: {
        "App-id": this.appId!,
        Secret: this.secret!,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        data: {
          customer_id: userId,
          consent: { scopes: ["account_details", "transactions_details"] },
          attempt: { return_to: `${env.FRONTEND_ORIGIN}/money-connected` },
        },
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      data?: { connect_url?: string };
      error?: { message?: string };
    };
    if (!response.ok || !payload.data?.connect_url) {
      return {
        provider: "saltedge",
        configured: true,
        connectUrl: null,
        linkToken: null,
        message: payload.error?.message || `Salt Edge returned HTTP ${response.status}`,
      };
    }
    return {
      provider: "saltedge",
      configured: true,
      connectUrl: payload.data.connect_url,
      linkToken: null,
      message: "Read-only Salt Edge connect session created.",
    };
  }
}

export function normalizeMerchantName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[*#0-9]+/g, " ")
    .replace(/\b(pos|card|purchase|payment|debit|credit|inc|llc|ltd|co|amman|jo|us)\b/g, " ")
    .replace(/[^a-z\u0600-\u06ff\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "unknown";
}

const CATEGORY_RULES: Array<{ category: MoneyCategory; pattern: RegExp }> = [
  { category: "subscriptions", pattern: /netflix|spotify|apple\.com|icloud|youtube|hulu|disney|chatgpt|openai|claude|cursor|adobe|figma|notion|dropbox|prime|xbox|playstation|gym|fitness|patreon|substack/i },
  { category: "utilities", pattern: /electric|water|zain|orange|umniah|telecom|internet|fiber|gas|rent|municipality|bill|insurance/i },
  { category: "groceries", pattern: /carrefour|safeway|cozmo|spinneys|lulu|supermarket|grocery|market|bakery|whole foods|trader joe/i },
  { category: "dining", pattern: /cafe|coffee|starbucks|restaurant|burger|pizza|shawarma|talabat|deliveroo|doordash|ubereats|bistro|grill|kitchen|sushi/i },
  { category: "transport", pattern: /uber|careem|lyft|taxi|fuel|petrol|gas station|jo ?petrol|totalenergies|parking|metro|bus/i },
  { category: "travel", pattern: /airline|royal jordanian|emirates|qatar|duffel|booking\.com|airbnb|hotel|flight|marriott|hilton|expedia/i },
  { category: "health", pattern: /pharmacy|clinic|hospital|doctor|dental|medical|lab|optician/i },
  { category: "entertainment", pattern: /cinema|movie|concert|ticket|steam|game|bowling|theater/i },
  { category: "shopping", pattern: /amazon|shein|zara|ikea|apple store|mall|clothing|shoes|electronics|store/i },
];

export function categorizeMerchant(merchant: string, explicitCategory?: string): MoneyCategory {
  const explicit = (explicitCategory ?? "").trim().toLowerCase() as MoneyCategory;
  const valid: MoneyCategory[] = [
    "dining", "groceries", "transport", "travel", "utilities",
    "subscriptions", "shopping", "health", "entertainment", "other",
  ];
  if (valid.includes(explicit)) return explicit;
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(merchant)) return rule.category;
  }
  return "other";
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export type ParsedCsvRow = {
  externalId: string;
  occurredAt: Date;
  merchant: string;
  normalizedMerchant: string;
  category: MoneyCategory;
  amountCents: number;
  currency: string;
  note: string | null;
};

/**
 * Pure TypeScript RFC-4180 CSV bank statement parser.
 * Accepts common headers: date, merchant/description/payee, amount (or debit/credit), currency, category.
 */
export function parseBankStatementCsv(csvText: string, defaultCurrency = "USD"): ParsedCsvRow[] {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return [];

  const headers = splitCsvLine(lines[0]!).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const idxDate = headers.findIndex((h) => h === "date" || h === "posteddate" || h === "transactiondate" || h === "occurredat");
  const idxMerchant = headers.findIndex((h) => h === "merchant" || h === "description" || h === "payee" || h === "name" || h === "narration");
  const idxAmount = headers.findIndex((h) => h === "amount" || h === "value" || h === "total");
  const idxDebit = headers.findIndex((h) => h === "debit" || h === "outflow" || h === "withdrawal");
  const idxCredit = headers.findIndex((h) => h === "credit" || h === "inflow" || h === "deposit");
  const idxCurrency = headers.findIndex((h) => h === "currency" || h === "ccy");
  const idxCategory = headers.findIndex((h) => h === "category" || h === "type");

  if (idxDate === -1 || idxMerchant === -1 || (idxAmount === -1 && idxDebit === -1)) {
    throw new Error("CSV must include Date, Description/Merchant, and Amount (or Debit) columns.");
  }

  const parsed: ParsedCsvRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]!);
    const rawDate = cols[idxDate] ?? "";
    const merchant = (cols[idxMerchant] ?? "").trim();
    if (!rawDate || !merchant) continue;
    const occurredAt = new Date(rawDate);
    if (Number.isNaN(occurredAt.getTime())) continue;

    let amountNum = 0;
    if (idxAmount !== -1 && cols[idxAmount]) {
      const cleaned = cols[idxAmount]!.replace(/[^0-9.-]/g, "");
      const num = Number(cleaned);
      if (!Number.isFinite(num) || num === 0) continue;
      // Bank statements often list expenses as negative (-15.99); treat negative as spend unless credit column exists
      amountNum = num < 0 ? Math.abs(num) : num;
    } else {
      const debit = idxDebit !== -1 ? Number((cols[idxDebit] ?? "").replace(/[^0-9.]/g, "")) : 0;
      const credit = idxCredit !== -1 ? Number((cols[idxCredit] ?? "").replace(/[^0-9.]/g, "")) : 0;
      if (debit > 0) amountNum = debit;
      else if (credit > 0) amountNum = -credit;
      else continue;
    }

    const amountCents = Math.round(amountNum * 100);
    if (amountCents === 0) continue;

    const currency = (idxCurrency !== -1 && cols[idxCurrency] ? cols[idxCurrency]! : defaultCurrency).toUpperCase().slice(0, 8);
    const explicitCat = idxCategory !== -1 ? cols[idxCategory] : undefined;
    const normalizedMerchant = normalizeMerchantName(merchant);
    const category = categorizeMerchant(merchant, explicitCat);
    const externalId = crypto
      .createHash("sha256")
      .update(`${occurredAt.toISOString().slice(0, 10)}|${normalizedMerchant}|${amountCents}|${currency}`)
      .digest("hex")
      .slice(0, 40);

    parsed.push({
      externalId,
      occurredAt,
      merchant: merchant.slice(0, 140),
      normalizedMerchant: normalizedMerchant.slice(0, 120),
      category,
      amountCents,
      currency,
      note: null,
    });
  }
  return parsed;
}

function monthKeyOf(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function prevMonthKey(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  const d = new Date(Date.UTC(y!, (m! - 1) - 1, 1));
  return monthKeyOf(d);
}

/**
 * Pure analytics: spending by category & month, recurring subscriptions (with
 * forgotten flags) and upcoming bills due in the next 14 days.
 */
export function buildMoneyOverview(
  transactions: NormalizedTransaction[],
  options: {
    month?: string;
    now?: Date;
    sources?: Array<{ provider: string; institution: string; status: string; lastSyncedAt: string | null }>;
  } = {},
): MoneyOverview {
  const now = options.now ?? new Date();
  const outflows = transactions.filter((t) => t.amountCents > 0);
  const currency = outflows[0]?.currency ?? "USD";
  const selectedMonth = options.month && /^\d{4}-\d{2}$/.test(options.month)
    ? options.month
    : monthKeyOf(now);
  const prevMonth = prevMonthKey(selectedMonth);

  // Monthly totals
  const monthMap = new Map<string, { totalCents: number; count: number }>();
  for (const tx of outflows) {
    const mk = monthKeyOf(tx.occurredAt);
    const prev = monthMap.get(mk) ?? { totalCents: 0, count: 0 };
    prev.totalCents += tx.amountCents;
    prev.count += 1;
    monthMap.set(mk, prev);
  }
  const monthlySeries: MonthlySpend[] = [...monthMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-6)
    .map(([month, v]) => ({ month, totalCents: v.totalCents, count: v.count }));

  const monthOutflows = outflows.filter((t) => monthKeyOf(t.occurredAt) === selectedMonth);
  const monthTotalCents = monthOutflows.reduce((sum, t) => sum + t.amountCents, 0);
  const previousMonthTotalCents = monthMap.get(prevMonth)?.totalCents ?? 0;
  const monthDeltaPct = previousMonthTotalCents > 0
    ? Math.round(((monthTotalCents - previousMonthTotalCents) / previousMonthTotalCents) * 100)
    : null;

  // Category breakdown for selectedMonth
  const catMap = new Map<MoneyCategory, { totalCents: number; count: number }>();
  for (const tx of monthOutflows) {
    const prev = catMap.get(tx.category) ?? { totalCents: 0, count: 0 };
    prev.totalCents += tx.amountCents;
    prev.count += 1;
    catMap.set(tx.category, prev);
  }
  const categories: CategorySpend[] = [...catMap.entries()]
    .sort((a, b) => b[1].totalCents - a[1].totalCents)
    .map(([category, v]) => ({
      category,
      totalCents: v.totalCents,
      sharePct: monthTotalCents > 0 ? Math.round((v.totalCents / monthTotalCents) * 100) : 0,
      count: v.count,
    }));

  // Recurring subscription & bill detection
  const byMerchant = new Map<string, NormalizedTransaction[]>();
  for (const tx of outflows) {
    const list = byMerchant.get(tx.normalizedMerchant) ?? [];
    list.push(tx);
    byMerchant.set(tx.normalizedMerchant, list);
  }

  const subscriptions: DetectedSubscription[] = [];
  const upcomingBills: UpcomingBill[] = [];
  const msPerDay = 86_400_000;

  for (const [norm, list] of byMerchant.entries()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
    const avgAmount = Math.round(sorted.reduce((s, t) => s + t.amountCents, 0) / sorted.length);
    const consistentAmount = sorted.every((t) => Math.abs(t.amountCents - avgAmount) <= Math.max(100, avgAmount * 0.15));
    if (!consistentAmount) continue;

    const gaps: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
      gaps.push((sorted[i]!.occurredAt.getTime() - sorted[i - 1]!.occurredAt.getTime()) / msPerDay);
    }
    const avgGap = gaps.reduce((s, g) => s + g, 0) / gaps.length;

    let cadence: "weekly" | "monthly" | "annual" | null = null;
    let stepDays = 30;
    if (avgGap >= 5.5 && avgGap <= 9) {
      cadence = "weekly";
      stepDays = 7;
    } else if (avgGap >= 25 && avgGap <= 36) {
      cadence = "monthly";
      stepDays = 30;
    } else if (avgGap >= 345 && avgGap <= 385) {
      cadence = "annual";
      stepDays = 365;
    }
    if (!cadence) continue;

    const latest = sorted[sorted.length - 1]!;
    const nextDue = new Date(latest.occurredAt.getTime() + stepDays * msPerDay);
    const daysUntilDue = Math.ceil((nextDue.getTime() - now.getTime()) / msPerDay);

    // Flag subscriptions that look forgotten: 3+ consecutive identical charges on subscription/entertainment, or silent small recurring charges
    let possiblyForgotten = false;
    let forgottenReason: string | null = null;
    if ((latest.category === "subscriptions" || latest.category === "entertainment") && sorted.length >= 3) {
      possiblyForgotten = true;
      forgottenReason = `Charged ${sorted.length} cycles in a row — check if you still use it.`;
    } else if (cadence === "monthly" && sorted.length >= 2 && avgAmount <= 2500 && latest.category !== "utilities") {
      possiblyForgotten = true;
      forgottenReason = "Small recurring monthly charge — easy to overlook.";
    }

    subscriptions.push({
      merchant: latest.merchant,
      normalizedMerchant: norm,
      category: latest.category,
      cadence,
      averageAmountCents: avgAmount,
      currency: latest.currency,
      occurrences: sorted.length,
      lastChargedAt: latest.occurredAt.toISOString(),
      nextDueAt: nextDue.toISOString(),
      possiblyForgotten,
      forgottenReason,
    });

    if (daysUntilDue >= 0 && daysUntilDue <= 14) {
      const dueKey = nextDue.toISOString().slice(0, 7);
      upcomingBills.push({
        reminderKey: `${norm}:${dueKey}`,
        merchant: latest.merchant,
        category: latest.category,
        amountCents: avgAmount,
        currency: latest.currency,
        dueDate: nextDue.toISOString(),
        daysUntilDue,
        cadence,
      });
    }
  }

  subscriptions.sort((a, b) => Number(b.possiblyForgotten) - Number(a.possiblyForgotten) || b.averageAmountCents - a.averageAmountCents);
  upcomingBills.sort((a, b) => a.daysUntilDue - b.daysUntilDue);

  return {
    selectedMonth,
    currency,
    monthTotalCents,
    previousMonthTotalCents,
    monthDeltaPct,
    categories,
    monthlySeries,
    subscriptions,
    forgottenCount: subscriptions.filter((s) => s.possiblyForgotten).length,
    upcomingBills,
    sources: options.sources ?? [],
    transactionCount: outflows.length,
  };
}

function asPlatform(value: string): PushPlatform | null {
  if (value === "ios" || value === "android" || value === "web") return value;
  return null;
}

export class ConciergeMoneyService {
  constructor(
    private readonly db: typeof prisma = prisma,
    private readonly aggregators: { plaid: BankAggregatorAdapter; saltedge: BankAggregatorAdapter } = {
      plaid: new PlaidBankAdapter(),
      saltedge: new SaltEdgeBankAdapter(),
    },
  ) {}

  listProviders() {
    return [
      {
        provider: "saltedge" as const,
        name: "Salt Edge (Read-Only)",
        regions: this.aggregators.saltedge.regions,
        configured: this.aggregators.saltedge.isConfigured(),
      },
      {
        provider: "plaid" as const,
        name: "Plaid (Read-Only)",
        regions: this.aggregators.plaid.regions,
        configured: this.aggregators.plaid.isConfigured(),
      },
      {
        provider: "csv" as const,
        name: "CSV Bank Statement Import",
        regions: "Any bank worldwide",
        configured: true,
      },
    ];
  }

  async createConnectSession(userId: string, provider: "plaid" | "saltedge"): Promise<BankConnectSession> {
    const adapter = provider === "plaid" ? this.aggregators.plaid : this.aggregators.saltedge;
    return adapter.createReadOnlyConnectSession(userId);
  }

  async importCsv(userId: string, csvText: string, options?: { institution?: string; currency?: string }): Promise<{
    imported: number;
    skippedDuplicates: number;
    overview: MoneyOverview;
  }> {
    const rows = parseBankStatementCsv(csvText, options?.currency ?? "USD");
    if (rows.length === 0) {
      throw new Error("No valid transactions found in CSV.");
    }

    const institution = (options?.institution || "CSV Statement").trim().slice(0, 120);
    let conn = await this.db.bankConnection.findFirst({
      where: { userId, provider: "csv", institution },
    });
    if (!conn) {
      conn = await this.db.bankConnection.create({
        data: { userId, provider: "csv", institution, status: "connected", lastSyncedAt: new Date() },
      });
    } else {
      conn = await this.db.bankConnection.update({
        where: { id: conn.id },
        data: { lastSyncedAt: new Date() },
      });
    }

    let imported = 0;
    let skippedDuplicates = 0;
    for (const row of rows) {
      try {
        await this.db.financeTransaction.create({
          data: {
            userId,
            source: "csv",
            connectionId: conn.id,
            externalId: row.externalId,
            occurredAt: row.occurredAt,
            merchant: row.merchant,
            normalizedMerchant: row.normalizedMerchant,
            category: row.category,
            amountCents: row.amountCents,
            currency: row.currency,
            note: row.note,
          },
        });
        imported += 1;
      } catch {
        skippedDuplicates += 1;
      }
    }

    const overview = await this.getOverview(userId);
    return { imported, skippedDuplicates, overview };
  }

  async importStatement(
    userId: string,
    input: {
      filename: string;
      mimeType?: string;
      base64?: string;
      text?: string;
      institution?: string;
      currency?: string;
    },
    aiComplete?: AiCompleteFn,
  ): Promise<{
    format: "csv" | "pdf" | "excel";
    imported: number;
    skippedDuplicates: number;
    preview: StatementPreviewRow[];
    overview: MoneyOverview;
  }> {
    const lowerName = (input.filename || "").toLowerCase();
    const lowerMime = (input.mimeType || "").toLowerCase();

    let format: "csv" | "pdf" | "excel";
    let rows: ParsedCsvRow[];
    let preview: StatementPreviewRow[];

    if (lowerName.endsWith(".pdf") || lowerMime.includes("pdf")) {
      if (!input.base64) throw new Error("PDF file content (base64) is required.");
      const bytes = Buffer.from(input.base64, "base64");
      const parsed = await parseBankStatementPdf(bytes, { defaultCurrency: input.currency, aiComplete });
      format = "pdf";
      rows = parsed.rows;
      preview = parsed.preview;
    } else if (
      lowerName.endsWith(".xlsx") ||
      lowerName.endsWith(".xls") ||
      lowerMime.includes("spreadsheetml") ||
      lowerMime.includes("ms-excel")
    ) {
      if (!input.base64) throw new Error("Excel file content (base64) is required.");
      const bytes = Buffer.from(input.base64, "base64");
      const parsed = await parseBankStatementExcel(bytes, { defaultCurrency: input.currency, aiComplete });
      format = "excel";
      rows = parsed.rows;
      preview = parsed.preview;
    } else {
      const csvText = input.text ?? (input.base64 ? Buffer.from(input.base64, "base64").toString("utf8") : "");
      if (!csvText.trim()) throw new Error("Statement content is empty.");
      rows = parseBankStatementCsv(csvText, input.currency ?? "USD");
      if (rows.length === 0) throw new Error("No valid transactions found in CSV.");
      format = "csv";
      preview = rows.slice(0, 10).map((r) => ({
        date: r.occurredAt.toISOString().slice(0, 10),
        merchant: r.merchant,
        amountCents: r.amountCents,
        currency: r.currency,
        category: r.category,
        direction: r.amountCents < 0 ? "credit" : "debit",
      }));
    }

    const defaultInst = format === "pdf" ? "PDF Statement" : format === "excel" ? "Excel Statement" : "CSV Statement";
    const institution = (input.institution || input.filename || defaultInst).trim().slice(0, 120);
    let conn = await this.db.bankConnection.findFirst({
      where: { userId, provider: format, institution },
    });
    if (!conn) {
      conn = await this.db.bankConnection.create({
        data: { userId, provider: format, institution, status: "connected", lastSyncedAt: new Date() },
      });
    } else {
      conn = await this.db.bankConnection.update({
        where: { id: conn.id },
        data: { lastSyncedAt: new Date() },
      });
    }

    let imported = 0;
    let skippedDuplicates = 0;
    for (const row of rows) {
      try {
        await this.db.financeTransaction.create({
          data: {
            userId,
            source: format,
            connectionId: conn.id,
            externalId: row.externalId,
            occurredAt: row.occurredAt,
            merchant: row.merchant,
            normalizedMerchant: row.normalizedMerchant,
            category: row.category,
            amountCents: row.amountCents,
            currency: row.currency,
            note: row.note,
          },
        });
        imported += 1;
      } catch {
        skippedDuplicates += 1;
      }
    }

    const overview = await this.getOverview(userId);
    return { format, imported, skippedDuplicates, preview, overview };
  }

  async deleteTransaction(userId: string, transactionId: string): Promise<{ deleted: boolean; overview: MoneyOverview }> {
    const res = await this.db.financeTransaction.deleteMany({
      where: { id: transactionId, userId },
    });
    const overview = await this.getOverview(userId);
    return { deleted: res.count > 0, overview };
  }


  async getOverview(userId: string, month?: string, now = new Date()): Promise<MoneyOverview> {
    const [txRows, ledgerRows, connections] = await Promise.all([
      this.db.financeTransaction.findMany({
        where: { userId },
        orderBy: { occurredAt: "desc" },
        take: 1500,
      }),
      this.db.paymentLedgerEntry.findMany({
        where: { userId, status: { in: ["succeeded", "awaiting_checkout"] } },
        orderBy: { createdAt: "desc" },
        take: 300,
      }),
      this.db.bankConnection.findMany({
        where: { userId },
        orderBy: { updatedAt: "desc" },
      }),
    ]);

    const combined: NormalizedTransaction[] = [
      ...txRows.map((r) => ({
        id: r.id,
        source: r.source as "csv" | "pdf" | "excel" | "email" | "plaid" | "saltedge",
        occurredAt: r.occurredAt,
        merchant: r.merchant,
        normalizedMerchant: r.normalizedMerchant,
        category: categorizeMerchant(r.merchant, r.category),
        amountCents: r.amountCents,
        currency: r.currency,
        note: r.note,
      })),
      ...ledgerRows.map((l) => ({
        id: `ledger_${l.id}`,
        source: "ledger" as const,
        occurredAt: l.confirmedByUserAt ?? l.createdAt,
        merchant: l.merchant,
        normalizedMerchant: normalizeMerchantName(l.merchant),
        category: categorizeMerchant(l.merchant, l.category),
        amountCents: l.amountCents,
        currency: l.currency,
        note: l.description,
      })),
    ];

    const sources = [
      ...connections.map((c) => ({
        provider: c.provider,
        institution: c.institution,
        status: c.status,
        lastSyncedAt: c.lastSyncedAt ? c.lastSyncedAt.toISOString() : null,
      })),
      ...(ledgerRows.length > 0
        ? [{ provider: "ledger", institution: "Sophia Payments Ledger", status: "connected", lastSyncedAt: ledgerRows[0]!.createdAt.toISOString() }]
        : []),
    ];

    return buildMoneyOverview(combined, { month, now, sources });
  }

  /**
   * Sends push notifications for bills due within 3 days via the existing
   * PushDevice + sendExpoPush / sendWebPush pipeline, deduplicated by BillReminderLog.
   */
  async dispatchBillReminders(
    userId: string,
    options: { now?: Date; windowDays?: number; fetchImpl?: typeof fetch } = {},
  ): Promise<{ sent: number; bills: UpcomingBill[] }> {
    const now = options.now ?? new Date();
    const windowDays = options.windowDays ?? 3;
    const overview = await this.getOverview(userId, undefined, now);
    const dueSoon = overview.upcomingBills.filter((b) => b.daysUntilDue <= windowDays);
    if (dueSoon.length === 0) return { sent: 0, bills: [] };

    const [pref, devices, existingLogs] = await Promise.all([
      this.db.notificationPreference.findUnique({ where: { userId } }),
      this.db.pushDevice.findMany({ where: { userId, revokedAt: null } }),
      this.db.billReminderLog.findMany({
        where: { userId, reminderKey: { in: dueSoon.map((b) => b.reminderKey) } },
      }),
    ]);

    const hidePreviews = Boolean(pref?.hidePreviews);

    const sentKeys = new Set(existingLogs.map((l) => l.reminderKey));
    const freshBills = dueSoon.filter((b) => !sentKeys.has(b.reminderKey));
    if (freshBills.length === 0) return { sent: 0, bills: dueSoon };

    const deliveries: PlannedDelivery[] = [];
    for (const bill of freshBills) {
      const amount = (bill.amountCents / 100).toFixed(2);
      const when = bill.daysUntilDue === 0 ? "today" : bill.daysUntilDue === 1 ? "tomorrow" : `in ${bill.daysUntilDue} days`;
      for (const device of devices) {
        const platform = asPlatform(device.platform);
        if (!platform) continue;
        const keys = (device.keys && typeof device.keys === "object" ? device.keys : {}) as Record<string, unknown>;
        deliveries.push({
          userId,
          platform,
          token: device.token,
          endpoint: typeof keys.endpoint === "string" ? keys.endpoint : undefined,
          p256dh: typeof keys.p256dh === "string" ? keys.p256dh : undefined,
          auth: typeof keys.auth === "string" ? keys.auth : undefined,
          channelId: "messages",
          priority: "high",
          ttlSeconds: 3600,
          collapseKey: `bill:${bill.reminderKey}`,
          badge: null,
          title: hidePreviews ? "Upcoming bill reminder" : `Upcoming bill: ${bill.merchant}`,
          body: hidePreviews ? "Open Money Overview to review your upcoming bill." : `${bill.currency} ${amount} expected ${when}.`,
          payload: { kind: "message", conversationId: `bill:${bill.reminderKey}`, senderId: "sophia-money" },
        });
      }
    }

    if (deliveries.length > 0) {
      const expo = await sendExpoPush(deliveries, options.fetchImpl);
      let dropTokens = expo.dropTokens;
      if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT) {
        const web = await sendWebPush(deliveries, (delivery) => defaultWebPushSender({
          ...delivery,
          subject: env.VAPID_SUBJECT!,
          publicKey: env.VAPID_PUBLIC_KEY!,
          privateKey: env.VAPID_PRIVATE_KEY!,
        }));
        dropTokens = dropTokens.concat(web.dropTokens);
      }
      if (dropTokens.length > 0) {
        await this.db.pushDevice.updateMany({ where: { token: { in: dropTokens } }, data: { revokedAt: now } });
      }
    }

    for (const bill of freshBills) {
      await this.db.billReminderLog.create({
        data: {
          userId,
          reminderKey: bill.reminderKey,
          merchant: bill.merchant,
          amountCents: bill.amountCents,
          currency: bill.currency,
          dueDate: new Date(bill.dueDate),
        },
      }).catch(() => undefined);
    }

    return { sent: freshBills.length, bills: freshBills };
  }
}
