/** Client API for concierge bookings, guarded payments, and read-only Money Overview. */

import { request } from "./api";

export type BookingCategory = "restaurant" | "flight" | "hotel" | "ride";

export type BookingOption = {
  id: string;
  category: BookingCategory;
  provider: string;
  providerLabel: string;
  mode: "api" | "deeplink";
  title: string;
  subtitle: string;
  priceCents: number | null;
  currency: string;
  priceLabel: string;
  timeLabel: string;
  rating: number | null;
  terms: string;
  handoffUrl: string | null;
};

export type ConciergeBookingView = {
  id: string;
  category: BookingCategory;
  provider: string;
  mode: "api" | "deeplink";
  status: "proposed" | "approved" | "confirmed" | "handoff" | "cancelled" | "failed";
  title: string;
  subtitle: string | null;
  amountCents: number | null;
  currency: string;
  scheduledAt: string | null;
  rating: number | null;
  terms: string | null;
  handoffUrl: string | null;
  providerRef: string | null;
  confirmationCode: string | null;
  options: BookingOption[];
  selectedOptionId: string | null;
  approvedAt: string | null;
  confirmedAt: string | null;
  createdAt: string;
};

export type PaymentGuardrailView = {
  monthlyLimitCents: number;
  perTxCapCents: number | null;
  currency: string;
  requireBiometric: boolean;
  monthSpentCents: number;
  monthRemainingCents: number;
};

export type PaymentLedgerView = {
  id: string;
  bookingId: string | null;
  merchant: string;
  description: string;
  category: string;
  amountCents: number;
  currency: string;
  status: "pending_confirmation" | "awaiting_checkout" | "succeeded" | "cancelled" | "failed" | "rejected_limit";
  provider: string;
  providerIntentId: string | null;
  checkoutUrl: string | null;
  confirmationToken?: string;
  confirmedByUserAt: string | null;
  receiptNumber: string | null;
  failureReason: string | null;
  createdAt: string;
};

export type MoneyCategory =
  | "dining" | "groceries" | "transport" | "travel" | "utilities"
  | "subscriptions" | "shopping" | "health" | "entertainment" | "other";

export type MoneyOverview = {
  selectedMonth: string;
  currency: string;
  monthTotalCents: number;
  previousMonthTotalCents: number;
  monthDeltaPct: number | null;
  categories: Array<{ category: MoneyCategory; totalCents: number; sharePct: number; count: number }>;
  monthlySeries: Array<{ month: string; totalCents: number; count: number }>;
  subscriptions: Array<{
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
  }>;
  forgottenCount: number;
  upcomingBills: Array<{
    reminderKey: string;
    merchant: string;
    category: MoneyCategory;
    amountCents: number;
    currency: string;
    dueDate: string;
    daysUntilDue: number;
    cadence: "weekly" | "monthly" | "annual";
  }>;
  sources: Array<{ provider: string; institution: string; status: string; lastSyncedAt: string | null }>;
  transactionCount: number;
};

export type MoneySummaryEffect = {
  selectedMonth: string;
  currency: string;
  monthTotalCents: number;
  monthDeltaPct: number | null;
  topCategory: { category: MoneyCategory; totalCents: number; sharePct: number; count: number } | null;
  subscriptionCount: number;
  forgottenCount: number;
  upcomingBillsCount: number;
  transactionCount: number;
};

export type BankProviderInfo = {
  provider: "saltedge" | "plaid" | "csv";
  name: string;
  regions: string;
  configured: boolean;
};

export function formatMoneyCents(cents: number, currency: string): string {
  return `${currency.toUpperCase()} ${(cents / 100).toFixed(2)}`;
}

export async function approveConciergeBooking(
  cookie: string,
  bookingId: string,
  selectedOptionId: string,
  idempotencyKey: string,
): Promise<{ booking: ConciergeBookingView; message: string }> {
  return request(`/concierge/bookings/${encodeURIComponent(bookingId)}/approve`, {
    method: "POST",
    body: JSON.stringify({ selectedOptionId, userApproved: true, idempotencyKey }),
  }, cookie);
}

export async function cancelConciergeBooking(
  cookie: string,
  bookingId: string,
): Promise<{ booking: ConciergeBookingView }> {
  return request(`/concierge/bookings/${encodeURIComponent(bookingId)}/cancel`, { method: "POST" }, cookie);
}

export async function getPaymentGuardrails(cookie: string): Promise<{ guardrails: PaymentGuardrailView }> {
  return request("/concierge/payments/guardrails", {}, cookie);
}

export async function updatePaymentGuardrails(
  cookie: string,
  body: { monthlyLimitCents: number; perTxCapCents: number | null; currency?: string; requireBiometric?: boolean },
): Promise<{ guardrails: PaymentGuardrailView }> {
  return request("/concierge/payments/guardrails", { method: "PUT", body: JSON.stringify(body) }, cookie);
}

export async function getPaymentLedger(cookie: string): Promise<{ entries: PaymentLedgerView[] }> {
  return request("/concierge/payments/ledger", {}, cookie);
}

export async function confirmConciergePayment(
  cookie: string,
  ledgerId: string,
  body: {
    confirmationToken: string;
    idempotencyKey: string;
    authMethod?: "biometric" | "device_passcode" | "explicit_confirm";
  },
): Promise<{ receipt: PaymentLedgerView; guardrails: PaymentGuardrailView; idempotentReplay: boolean }> {
  return request(`/concierge/payments/${encodeURIComponent(ledgerId)}/confirm`, {
    method: "POST",
    body: JSON.stringify({ ...body, userConfirmed: true }),
  }, cookie);
}

export async function cancelConciergePayment(cookie: string, ledgerId: string): Promise<{ entry: PaymentLedgerView }> {
  return request(`/concierge/payments/${encodeURIComponent(ledgerId)}/cancel`, { method: "POST" }, cookie);
}

export async function getMoneyOverview(cookie: string, month?: string): Promise<{ overview: MoneyOverview }> {
  const qs = month ? `?month=${encodeURIComponent(month)}` : "";
  return request(`/concierge/money/overview${qs}`, {}, cookie);
}

export async function getMoneyProviders(cookie: string): Promise<{ providers: BankProviderInfo[] }> {
  return request("/concierge/money/providers", {}, cookie);
}

export async function importMoneyCsv(
  cookie: string,
  csv: string,
  institution?: string,
): Promise<{ imported: number; skippedDuplicates: number; overview: MoneyOverview }> {
  return request("/concierge/money/import-csv", {
    method: "POST",
    body: JSON.stringify({ csv, institution }),
  }, cookie);
}

export async function connectReadOnlyBank(
  cookie: string,
  provider: "plaid" | "saltedge",
): Promise<{ provider: string; configured: boolean; connectUrl: string | null; linkToken: string | null; message: string }> {
  return request(`/concierge/money/connect/${provider}`, { method: "POST" }, cookie);
}

export async function dispatchBillReminders(cookie: string): Promise<{ sent: number }> {
  return request("/concierge/money/reminders/dispatch", { method: "POST" }, cookie);
}

export type StatementPreviewRow = {
  date: string;
  merchant: string;
  amountCents: number;
  currency: string;
  category: MoneyCategory;
  direction: "debit" | "credit";
};

export type StatementImportResult = {
  format: "csv" | "pdf" | "excel";
  imported: number;
  skippedDuplicates: number;
  preview: StatementPreviewRow[];
  overview: MoneyOverview;
};

export type SyncedEmailSummary = {
  messageId: string;
  from: string;
  subject: string;
  receivedAt: string | null;
  transactionCount: number;
};

export type MoneyEmailSyncStatus = {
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

export type MoneyEmailSyncRunResult = {
  scanned: number;
  matched: number;
  skippedAlreadyProcessed: number;
  imported: number;
  skippedDuplicates: number;
  emailsUsed: SyncedEmailSummary[];
  overview: MoneyOverview;
};

export async function importMoneyStatement(
  cookie: string,
  payload: {
    filename: string;
    mimeType?: string;
    base64?: string;
    text?: string;
    institution?: string;
    currency?: string;
  },
): Promise<StatementImportResult> {
  return request("/concierge/money/import-statement", {
    method: "POST",
    body: JSON.stringify(payload),
  }, cookie);
}

export async function getMoneyEmailSyncStatus(cookie: string): Promise<MoneyEmailSyncStatus> {
  return request("/concierge/money/email-sync", {}, cookie);
}

export async function setMoneyEmailSyncOptIn(cookie: string, enabled: boolean): Promise<{ enabled: boolean }> {
  return request("/concierge/money/email-sync/opt-in", {
    method: "POST",
    body: JSON.stringify({ enabled }),
  }, cookie);
}

export async function runMoneyEmailSync(cookie: string): Promise<MoneyEmailSyncRunResult> {
  return request("/concierge/money/email-sync/run", { method: "POST" }, cookie);
}

export async function deleteMoneyTransaction(
  cookie: string,
  transactionId: string,
): Promise<{ deleted: boolean; overview: MoneyOverview }> {
  return request(`/concierge/money/transactions/${encodeURIComponent(transactionId)}`, { method: "DELETE" }, cookie);
}
