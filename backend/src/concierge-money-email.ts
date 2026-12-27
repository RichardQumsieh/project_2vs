/**
 * Opt-in automatic bank transaction sync from the user's connected email (Gmail / Outlook).
 *
 * - Read-only: uses only the existing mail OAuth scopes already granted.
 * - Low AI usage: cheap sender/subject/snippet prefiltering runs before fetching full
 *   email bodies or making any cloud AI calls, and already-synced message IDs are skipped.
 * - Supports Jordanian banks (Arab Bank, Housing Bank, Bank al Etihad, JKB, Cairo Amman Bank,
 *   Capital Bank, JIB, Safwa) plus global banks and generic EN/AR transaction alerts.
 * - Routes PDF, Excel (.xlsx/.xls), and CSV statement attachments through the statement importers.
 */

import type { PrismaClient } from "@prisma/client";
import { prisma } from "./db.js";
import {
  listAccounts,
  listEmails,
  readEmailWithAttachments,
  type ConnectorDeps,
  type MailSummary,
  type MailWithAttachments,
} from "./sophia-connectors.js";
import {
  parseBankStatementCsv,
  type MoneyOverview,
  type ParsedCsvRow,
} from "./concierge-money.js";
import {
  extractTransactionsWithAi,
  parseBankStatementExcel,
  parseBankStatementPdf,
  type AiCompleteFn,
} from "./concierge-money-statements.js";

export type BankMailReader = {
  listConnectedMailProviders(userId: string): Promise<Array<"google" | "microsoft">>;
  listCandidateMessages(userId: string, provider: "google" | "microsoft", max: number): Promise<MailSummary[]>;
  readFullMessage(userId: string, messageId: string): Promise<MailWithAttachments>;
};

export function createConnectorMailReader(deps: ConnectorDeps): BankMailReader {
  return {
    async listConnectedMailProviders(userId) {
      const accounts = await listAccounts(deps, userId);
      return accounts
        .filter((a) => a.provider === "google" || a.provider === "microsoft")
        .map((a) => a.provider as "google" | "microsoft");
    },
    async listCandidateMessages(userId, provider, max) {
      return listEmails(deps, userId, {
        provider,
        max,
        query: "bank OR statement OR purchase OR debited OR transaction OR كشف OR شراء OR خصم OR بطاقة OR بنك",
      });
    },
    async readFullMessage(userId, messageId) {
      return readEmailWithAttachments(deps, userId, messageId);
    },
  };
}

const KNOWN_BANK_SENDER_PATTERNS: RegExp[] = [
  // Jordanian banks
  /arabbank|البنك العربي/i,
  /hbtf|housingbank|housing bank|بنك الإسكان|بنك الاسكان/i,
  /bankaletihad|etihad|بنك الاتحاد/i,
  /jkb\.com|jordankuwait|jordan kuwait|البنك الأردني الكويتي|الأردني الكويتي/i,
  /cab\.jo|cairoamman|cairo amman|بنك القاهرة عمان|القاهرة عمان/i,
  /capitalbank|كابيتال بنك/i,
  /jordanislamicbank|jib\.com\.jo|البنك الإسلامي الأردني|الإسلامي الأردني/i,
  /safwabank|safwa|بنك صفوة|صفوة الإسلامي/i,
  /ahli\.com|investbank|jordancommercial|abk|jopacc|cliq/i,
  // Regional & global banks / cards
  /alrajhi|snbbank|emiratesnbd|adcb|fab\.ae|qnb|chase|bankofamerica|citibank|hsbc|barclays|revolut|wise\.com|monzo|americanexpress|amex|paypal/i,
];

const TRANSACTION_ALERT_KEYWORDS: RegExp[] = [
  /\b(?:card purchase|pos purchase|transaction alert|purchase alert|debited|credited|e-statement|estatement|bank statement|account statement|card ending|wire transfer|transfer notification|payment receipt|amount spent|cliq)\b/i,
  /(?:عملية شراء|حركة على بطاقتك|تم خصم|تم قيد|تم إيداع|تم ايداع|كشف حساب|إشعار حوالة|حوالة مالية|مشتريات|بطاقة الائتمان|بطاقة الصراف|دينار أردني|د\.أ)/i,
];

const OTP_ONLY_PATTERN = /\b(?:otp|one[- ]time password|verification code|security code)\b|رمز التحقق|كلمة مرور لمرة واحدة/i;
const HAS_AMOUNT_OR_STATEMENT = /\b(?:jod|jd|usd|eur|sar|aed|gbp|statement|purchase|debited|credited)\b|[\d٠-٩]+[.,][\d٠-٩]{2}|كشف حساب|شراء|خصم|إيداع|دينار/i;

/**
 * Cheap deterministic prefilter before reading full messages or invoking cloud AI.
 */
export function isLikelyBankTransactionEmail(summary: Pick<MailSummary, "from" | "subject" | "snippet">): boolean {
  const from = summary.from || "";
  const subject = summary.subject || "";
  const snippet = summary.snippet || "";
  const combined = `${from} ${subject} ${snippet}`;

  // Skip pure OTP / verification code emails that have no transaction amount or statement cue.
  if (OTP_ONLY_PATTERN.test(combined) && !HAS_AMOUNT_OR_STATEMENT.test(`${subject} ${snippet}`)) {
    return false;
  }

  const fromKnownBank = KNOWN_BANK_SENDER_PATTERNS.some((re) => re.test(from) || re.test(subject));
  const hasAlertKeyword = TRANSACTION_ALERT_KEYWORDS.some((re) => re.test(subject) || re.test(snippet));

  if (fromKnownBank && (hasAlertKeyword || HAS_AMOUNT_OR_STATEMENT.test(`${subject} ${snippet}`))) {
    return true;
  }
  // Generic alert from an unlisted bank requires an explicit transaction/statement keyword plus amount/statement cue.
  return hasAlertKeyword && HAS_AMOUNT_OR_STATEMENT.test(`${subject} ${snippet}`);
}

export type SyncedEmailSummary = {
  messageId: string;
  from: string;
  subject: string;
  receivedAt: string | null;
  transactionCount: number;
};

export type EmailSyncStatus = {
  enabled: boolean;
  connectedProviders: Array<"google" | "microsoft">;
  lastSyncedAt: string | null;
  syncedEmails: SyncedEmailSummary[];
  recentTransactions: Array<{
    id: string;
    source: string;
    occurredAt: string;
    merchant: string;
    category: string;
    amountCents: number;
    currency: string;
    emailFrom: string | null;
    emailSubject: string | null;
  }>;
};

export type EmailSyncRunResult = {
  scanned: number;
  matched: number;
  skippedAlreadyProcessed: number;
  imported: number;
  skippedDuplicates: number;
  emailsUsed: SyncedEmailSummary[];
  overview: MoneyOverview;
};

const MAX_CANDIDATE_EMAILS_PER_PROVIDER = 15;
const MAX_NEW_EMAILS_PER_SYNC = 8;

export async function getMoneyEmailSyncStatus(
  userId: string,
  opts: {
    db?: PrismaClient;
    mailReader?: BankMailReader | null;
  } = {},
): Promise<EmailSyncStatus> {
  const db = opts.db ?? prisma;
  const conn = await db.bankConnection.findFirst({
    where: { userId, provider: "email" },
  });
  let connectedProviders: Array<"google" | "microsoft"> = [];
  if (opts.mailReader) {
    try {
      connectedProviders = await opts.mailReader.listConnectedMailProviders(userId);
    } catch {
      connectedProviders = [];
    }
  }

  const recentRows = await db.financeTransaction.findMany({
    where: { userId },
    orderBy: { occurredAt: "desc" },
    take: 40,
  });

  const emailMap = new Map<string, SyncedEmailSummary>();
  for (const row of recentRows) {
    if (row.source === "email" && row.emailMessageId) {
      const existing = emailMap.get(row.emailMessageId);
      if (existing) {
        existing.transactionCount += 1;
      } else {
        emailMap.set(row.emailMessageId, {
          messageId: row.emailMessageId,
          from: row.emailFrom ?? "Bank Email",
          subject: row.emailSubject ?? "(no subject)",
          receivedAt: row.emailReceivedAt ? row.emailReceivedAt.toISOString() : null,
          transactionCount: 1,
        });
      }
    }
  }

  return {
    enabled: conn?.status === "connected",
    connectedProviders,
    lastSyncedAt: conn?.lastSyncedAt ? conn.lastSyncedAt.toISOString() : null,
    syncedEmails: [...emailMap.values()].slice(0, 12),
    recentTransactions: recentRows.slice(0, 20).map((r) => ({
      id: r.id,
      source: r.source,
      occurredAt: r.occurredAt.toISOString().slice(0, 10),
      merchant: r.merchant,
      category: r.category,
      amountCents: r.amountCents,
      currency: r.currency,
      emailFrom: r.emailFrom ?? null,
      emailSubject: r.emailSubject ?? null,
    })),
  };
}

export async function setMoneyEmailSyncOptIn(
  userId: string,
  enabled: boolean,
  db: PrismaClient = prisma,
): Promise<{ enabled: boolean }> {
  const existing = await db.bankConnection.findFirst({
    where: { userId, provider: "email" },
  });
  if (!existing) {
    await db.bankConnection.create({
      data: {
        userId,
        provider: "email",
        institution: "Connected Email",
        status: enabled ? "connected" : "disabled",
        lastSyncedAt: null,
      },
    });
  } else {
    await db.bankConnection.update({
      where: { id: existing.id },
      data: { status: enabled ? "connected" : "disabled" },
    });
  }
  return { enabled };
}

export async function runMoneyEmailSync(
  userId: string,
  opts: {
    db?: PrismaClient;
    mailReader: BankMailReader;
    aiComplete?: AiCompleteFn;
    getOverview: (userId: string) => Promise<MoneyOverview>;
    defaultCurrency?: string;
    onTransactionsImported?: (userId: string, rows: ParsedCsvRow[]) => Promise<void>;
  },
): Promise<EmailSyncRunResult> {
  const db = opts.db ?? prisma;
  const providers = await opts.mailReader.listConnectedMailProviders(userId);
  if (providers.length === 0) {
    throw new Error("Connect Gmail or Outlook in Connected Apps first to sync bank alerts from email.");
  }

  let conn = await db.bankConnection.findFirst({
    where: { userId, provider: "email" },
  });
  if (!conn) {
    conn = await db.bankConnection.create({
      data: { userId, provider: "email", institution: "Connected Email", status: "connected", lastSyncedAt: new Date() },
    });
  }

  // Load already-processed email message IDs so we never re-parse or re-call AI for them.
  const existingEmailRows = await db.financeTransaction.findMany({
    where: { userId, source: "email", emailMessageId: { not: null } },
    select: { emailMessageId: true },
  });
  const processedIds = new Set(
    existingEmailRows.map((r) => r.emailMessageId).filter((id): id is string => typeof id === "string"),
  );

  let scanned = 0;
  let matched = 0;
  let skippedAlreadyProcessed = 0;
  let imported = 0;
  let skippedDuplicates = 0;
  const emailsUsed: SyncedEmailSummary[] = [];
  const newlyImportedRows: ParsedCsvRow[] = [];

  for (const provider of providers) {
    let summaries: MailSummary[] = [];
    try {
      summaries = await opts.mailReader.listCandidateMessages(userId, provider, MAX_CANDIDATE_EMAILS_PER_PROVIDER);
    } catch {
      continue;
    }

    let processedThisProvider = 0;
    for (const summary of summaries) {
      scanned += 1;
      if (!isLikelyBankTransactionEmail(summary)) continue;
      matched += 1;

      if (processedIds.has(summary.id)) {
        skippedAlreadyProcessed += 1;
        continue;
      }
      if (processedThisProvider >= MAX_NEW_EMAILS_PER_SYNC) break;
      processedThisProvider += 1;

      let full: MailWithAttachments;
      try {
        full = await opts.mailReader.readFullMessage(userId, summary.id);
      } catch {
        continue;
      }

      const candidateRows: ParsedCsvRow[] = [];

      // 1. Run statement attachments (PDF / Excel / CSV) through our statement importers
      for (const att of full.attachments) {
        const lower = att.filename.toLowerCase();
        const mime = att.mimeType.toLowerCase();
        try {
          if (lower.endsWith(".pdf") || mime.includes("pdf")) {
            const res = await parseBankStatementPdf(att.bytes, {
              defaultCurrency: opts.defaultCurrency,
              aiComplete: opts.aiComplete,
            });
            candidateRows.push(...res.rows);
          } else if (lower.endsWith(".xlsx") || lower.endsWith(".xls") || mime.includes("spreadsheetml") || mime.includes("ms-excel")) {
            const res = await parseBankStatementExcel(att.bytes, {
              defaultCurrency: opts.defaultCurrency,
              aiComplete: opts.aiComplete,
            });
            candidateRows.push(...res.rows);
          } else if (lower.endsWith(".csv") || mime.includes("text/csv")) {
            const rows = parseBankStatementCsv(att.bytes.toString("utf8"), opts.defaultCurrency ?? "USD");
            candidateRows.push(...rows);
          }
        } catch {
          // Ignore unreadable attachments; fall through to email body if needed.
        }
      }

      // 2. If no attachment rows were extracted, extract transaction alerts from the email body
      if (candidateRows.length === 0 && full.text.trim().length >= 15) {
        try {
          const res = await extractTransactionsWithAi(
            `From: ${full.from}\nSubject: ${full.subject}\nDate: ${full.date}\n\n${full.text}`,
            {
              defaultCurrency: opts.defaultCurrency,
              aiComplete: opts.aiComplete,
              sourceHint: "Bank transaction alert email",
            },
          );
          candidateRows.push(...res.rows);
        } catch {
          // Skip unparseable email without failing the rest of the sync.
        }
      }

      if (candidateRows.length === 0) continue;

      const receivedAt = full.date && Number.isFinite(Date.parse(full.date)) ? new Date(full.date) : null;
      let emailImportedCount = 0;

      for (const row of candidateRows) {
        try {
          await db.financeTransaction.create({
            data: {
              userId,
              source: "email",
              connectionId: conn.id,
              externalId: row.externalId,
              occurredAt: row.occurredAt,
              merchant: row.merchant,
              normalizedMerchant: row.normalizedMerchant,
              category: row.category,
              amountCents: row.amountCents,
              currency: row.currency,
              note: row.note ?? `Email: ${full.subject.slice(0, 180)}`,
              emailMessageId: full.id,
              emailFrom: full.from.slice(0, 160),
              emailSubject: full.subject.slice(0, 200),
              emailReceivedAt: receivedAt,
            },
          });
          imported += 1;
          emailImportedCount += 1;
          newlyImportedRows.push(row);
        } catch {
          // Unique constraint (userId, source, externalId) => duplicate transaction fingerprint
          skippedDuplicates += 1;
        }
      }

      if (emailImportedCount > 0) {
        processedIds.add(full.id);
        emailsUsed.push({
          messageId: full.id,
          from: full.from.slice(0, 160),
          subject: full.subject.slice(0, 200),
          receivedAt: receivedAt ? receivedAt.toISOString() : null,
          transactionCount: emailImportedCount,
        });
      }
    }
  }

  await db.bankConnection.update({
    where: { id: conn.id },
    data: { lastSyncedAt: new Date(), status: "connected" },
  });

  if (newlyImportedRows.length > 0 && opts.onTransactionsImported) {
    await opts.onTransactionsImported(userId, newlyImportedRows).catch(() => undefined);
  }

  const overview = await opts.getOverview(userId);
  return {
    scanned,
    matched,
    skippedAlreadyProcessed,
    imported,
    skippedDuplicates,
    emailsUsed,
    overview,
  };
}

/**
 * Periodic scheduler for users who opted in to automatic email bank sync.
 * Runs every 30 minutes and stays quiet when no users have opted in.
 */
export function startMoneyEmailSyncScheduler(
  runForUser: (userId: string) => Promise<void>,
  log?: (fields: object) => void,
  intervalMs = 30 * 60 * 1000,
): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const optedIn = await prisma.bankConnection.findMany({
        where: { provider: "email", status: "connected" },
        select: { userId: true },
      });
      for (const row of optedIn) {
        try {
          await runForUser(row.userId);
        } catch (err) {
          log?.({ userId: row.userId, error: err instanceof Error ? err.message : String(err) });
        }
      }
    } catch (err) {
      log?.({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => { void tick(); }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
