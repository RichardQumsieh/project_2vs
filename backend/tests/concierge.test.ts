process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-must-be-at-least-32-characters-long";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "https://app.example.com";

import assert from "node:assert/strict";
import test from "node:test";
import type { PaymentProvider, ProviderChargeRequest } from "../src/concierge-payments.js";
const {
  ConciergeBookingService,
  DuffelFlightAdapter,
  FlightHandoffAdapter,
  OpenTableAdapter,
  BookingComAdapter,
  RideHandoffAdapter,
} = await import("../src/concierge-booking.js");
const {
  ConciergePaymentService,
  PaymentGuardrailError,
  StripePaymentProvider,
} = await import("../src/concierge-payments.js");
const {
  buildMoneyOverview,
  ConciergeMoneyService,
  parseBankStatementCsv,
  PlaidBankAdapter,
  SaltEdgeBankAdapter,
} = await import("../src/concierge-money.js");
const { TOOL_SPECS } = await import("../src/sophia-tools.js");

/** In-memory Prisma mock covering concierge tables for fast deterministic guardrail tests. */
function makeMockDb() {
  const bookings = new Map<string, any>();
  const guardrails = new Map<string, any>();
  const ledgers = new Map<string, any>();
  const audits: any[] = [];
  const bankConns = new Map<string, any>();
  const txs = new Map<string, any>();
  const billLogs = new Map<string, any>();
  const pushDevices: any[] = [];
  const notifPrefs = new Map<string, any>();
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}_${seq++}`;

  const db = {
    _audits: audits,
    _pushDevices: pushDevices,
    _notifPrefs: notifPrefs,
    conciergeBooking: {
      async findUnique({ where }: any) {
        if (where.id) return bookings.get(where.id) ?? null;
        if (where.idempotencyKey) {
          for (const b of bookings.values()) if (b.idempotencyKey === where.idempotencyKey) return b;
        }
        return null;
      },
      async create({ data }: any) {
        const row = { id: nextId("bk"), createdAt: new Date(), updatedAt: new Date(), approvedAt: null, confirmedAt: null, providerRef: null, confirmationCode: null, selectedOptionId: null, ...data };
        bookings.set(row.id, row);
        return row;
      },
      async update({ where, data }: any) {
        const cur = bookings.get(where.id);
        const next = { ...cur, ...data, updatedAt: new Date() };
        bookings.set(where.id, next);
        return next;
      },
      async findMany({ where }: any) {
        return [...bookings.values()].filter((b) => b.userId === where.userId);
      },
    },
    paymentGuardrail: {
      async findUnique({ where }: any) {
        return guardrails.get(where.userId) ?? null;
      },
      async upsert({ where, create, update }: any) {
        const cur = guardrails.get(where.userId);
        const next = cur ? { ...cur, ...update, updatedAt: new Date() } : { ...create, updatedAt: new Date() };
        guardrails.set(where.userId, next);
        return next;
      },
    },
    paymentLedgerEntry: {
      async findUnique({ where }: any) {
        if (where.id) return ledgers.get(where.id) ?? null;
        if (where.idempotencyKey) {
          for (const l of ledgers.values()) if (l.idempotencyKey === where.idempotencyKey) return l;
        }
        return null;
      },
      async create({ data }: any) {
        const row = { id: nextId("led"), createdAt: new Date(), updatedAt: new Date(), providerIntentId: null, checkoutUrl: null, confirmedByUserAt: null, receiptNumber: null, failureReason: null, ...data };
        ledgers.set(row.id, row);
        return row;
      },
      async update({ where, data }: any) {
        const cur = ledgers.get(where.id);
        const next = { ...cur, ...data, updatedAt: new Date() };
        ledgers.set(where.id, next);
        return next;
      },
      async aggregate({ where }: any) {
        let sum = 0;
        for (const l of ledgers.values()) {
          if (l.userId !== where.userId) continue;
          if (where.status?.in && !where.status.in.includes(l.status)) continue;
          if (where.createdAt?.gte && l.createdAt < where.createdAt.gte) continue;
          sum += l.amountCents;
        }
        return { _sum: { amountCents: sum } };
      },
      async findMany({ where }: any) {
        return [...ledgers.values()].filter((l) => l.userId === where.userId && (!where.status?.in || where.status.in.includes(l.status)));
      },
    },
    paymentAuditLog: {
      async create({ data }: any) {
        const row = { id: nextId("aud"), createdAt: new Date(), ledgerId: null, details: null, ...data };
        audits.push(row);
        return row;
      },
      async findMany({ where }: any) {
        return audits.filter((a) => a.userId === where.userId);
      },
    },
    bankConnection: {
      async findFirst({ where }: any) {
        for (const c of bankConns.values()) {
          if (c.userId === where.userId && c.provider === where.provider && c.institution === where.institution) return c;
        }
        return null;
      },
      async create({ data }: any) {
        const row = { id: nextId("bc"), createdAt: new Date(), updatedAt: new Date(), ...data };
        bankConns.set(row.id, row);
        return row;
      },
      async update({ where, data }: any) {
        const cur = bankConns.get(where.id);
        const next = { ...cur, ...data, updatedAt: new Date() };
        bankConns.set(where.id, next);
        return next;
      },
      async findMany({ where }: any) {
        return [...bankConns.values()].filter((c) => c.userId === where.userId);
      },
    },
    financeTransaction: {
      async create({ data }: any) {
        const key = `${data.userId}|${data.source}|${data.externalId}`;
        if (txs.has(key)) throw new Error("Unique constraint failed");
        const row = { id: nextId("tx"), createdAt: new Date(), ...data };
        txs.set(key, row);
        return row;
      },
      async findMany({ where }: any) {
        return [...txs.values()].filter((t) => t.userId === where.userId);
      },
    },
    notificationPreference: {
      async findUnique({ where }: any) {
        return notifPrefs.get(where.userId) ?? null;
      },
    },
    pushDevice: {
      async findMany({ where }: any) {
        return pushDevices.filter((d) => d.userId === where.userId && d.revokedAt === null);
      },
      async updateMany() {
        return { count: 0 };
      },
    },
    billReminderLog: {
      async findMany({ where }: any) {
        return [...billLogs.values()].filter((l) => l.userId === where.userId && where.reminderKey.in.includes(l.reminderKey));
      },
      async create({ data }: any) {
        const key = `${data.userId}|${data.reminderKey}`;
        if (billLogs.has(key)) throw new Error("Unique constraint failed");
        const row = { id: nextId("br"), sentAt: new Date(), ...data };
        billLogs.set(key, row);
        return row;
      },
    },
  };
  return db;
}

test("LLM tool surface has NO tool that can confirm or execute a payment or booking", () => {
  const names = Object.keys(TOOL_SPECS);
  assert.ok(names.includes("search_booking_options"));
  assert.ok(names.includes("propose_payment"));
  assert.ok(names.includes("money_overview"));
  assert.ok(names.includes("check_bill_reminders"));
  for (const name of names) {
    assert.doesNotMatch(name, /confirm_payment|charge_card|execute_payment|confirm_booking|book_now/i);
  }
});

test("Payments guardrail: NO charge without explicit user confirmation & valid token", async () => {
  const db = makeMockDb();
  let providerCalls = 0;
  const mockProvider: PaymentProvider = {
    isConfigured: () => true,
    async createHostedCharge(req: ProviderChargeRequest) {
      providerCalls += 1;
      return {
        ok: true,
        status: "awaiting_checkout",
        provider: "stripe_checkout",
        providerIntentId: `pi_${req.ledgerId}`,
        checkoutUrl: `https://checkout.stripe.com/c/pay/${req.ledgerId}`,
      };
    },
  };
  const service = new ConciergePaymentService(db as any, mockProvider, "https://app.example.com/done");

  const { proposal } = await service.proposePayment({
    userId: "u1",
    merchant: "Royal Jordanian",
    description: "Amman to Dubai ticket",
    amountCents: 18500,
    currency: "USD",
    idempotencyKey: "prop-1",
  });

  // Step 1 never calls Stripe
  assert.equal(proposal.status, "pending_confirmation");
  assert.equal(providerCalls, 0);
  assert.ok(proposal.confirmationToken && proposal.confirmationToken.length >= 32);

  // Reject userConfirmed=false
  await assert.rejects(
    () => service.confirmPayment({
      userId: "u1",
      ledgerId: proposal.id,
      confirmationToken: proposal.confirmationToken!,
      userConfirmed: false,
      idempotencyKey: "conf-1",
    }),
    (err: any) => err instanceof PaymentGuardrailError && err.code === "CONFIRMATION_REQUIRED",
  );
  assert.equal(providerCalls, 0);

  // Reject wrong confirmation token
  await assert.rejects(
    () => service.confirmPayment({
      userId: "u1",
      ledgerId: proposal.id,
      confirmationToken: "0".repeat(48),
      userConfirmed: true,
      idempotencyKey: "conf-2",
    }),
    (err: any) => err instanceof PaymentGuardrailError && err.code === "INVALID_CONFIRMATION_TOKEN",
  );
  assert.equal(providerCalls, 0);

  // Explicit user tap with valid token succeeds once
  const confirmed = await service.confirmPayment({
    userId: "u1",
    ledgerId: proposal.id,
    confirmationToken: proposal.confirmationToken!,
    userConfirmed: true,
    idempotencyKey: "conf-3",
    authMethod: "biometric",
  });
  assert.equal(confirmed.idempotentReplay, false);
  assert.equal(confirmed.receipt.status, "awaiting_checkout");
  assert.ok(confirmed.receipt.receiptNumber?.startsWith("SPH-"));
  assert.equal(providerCalls, 1);

  // Replay is strictly idempotent: does NOT call provider a second time
  const replay = await service.confirmPayment({
    userId: "u1",
    ledgerId: proposal.id,
    confirmationToken: proposal.confirmationToken!,
    userConfirmed: true,
    idempotencyKey: "conf-3",
  });
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.receipt.receiptNumber, confirmed.receipt.receiptNumber);
  assert.equal(providerCalls, 1);

  // Audit log recorded the full lifecycle
  const actions = db._audits.map((a) => a.action);
  assert.deepEqual(actions, ["proposal_created", "user_confirmed", "provider_intent_created"]);
});

test("Payments guardrail: monthly spending limit & per-transaction cap enforced", async () => {
  const db = makeMockDb();
  let providerCalls = 0;
  const mockProvider: PaymentProvider = {
    isConfigured: () => true,
    async createHostedCharge(req) {
      providerCalls += 1;
      return {
        ok: true,
        status: "succeeded",
        provider: "stripe",
        providerIntentId: `pi_${req.ledgerId}`,
        checkoutUrl: null,
      };
    },
  };
  const service = new ConciergePaymentService(db as any, mockProvider, "https://app.example.com/done");

  await service.updateGuardrails("u2", {
    monthlyLimitCents: 10_000, // $100/mo
    perTxCapCents: 6_000, // $60/tx
    currency: "USD",
  });

  // Above per-tx cap ($75 > $60) -> blocked at proposal
  const overTx = await service.proposePayment({
    userId: "u2",
    merchant: "Boutique Hotel",
    description: "Deposit",
    amountCents: 7_500,
    idempotencyKey: "over-tx",
  });
  assert.equal(overTx.proposal.status, "rejected_limit");
  assert.match(overTx.blockedReason ?? "", /per-transaction cap/i);

  // Valid $60 payment -> confirmed
  const first = await service.proposePayment({
    userId: "u2",
    merchant: "Dinner Spot",
    description: "Dinner",
    amountCents: 6_000,
    idempotencyKey: "valid-1",
  });
  assert.equal(first.proposal.status, "pending_confirmation");
  await service.confirmPayment({
    userId: "u2",
    ledgerId: first.proposal.id,
    confirmationToken: first.proposal.confirmationToken!,
    userConfirmed: true,
    idempotencyKey: "valid-1-confirm",
  });
  assert.equal(providerCalls, 1);

  // Second $50 payment would exceed $100 monthly limit ($60 + $50 = $110) -> blocked
  const overMonth = await service.proposePayment({
    userId: "u2",
    merchant: "Cafe",
    description: "Catering",
    amountCents: 5_000,
    idempotencyKey: "over-month",
  });
  assert.equal(overMonth.proposal.status, "rejected_limit");
  assert.match(overMonth.blockedReason ?? "", /remaining monthly limit/i);
  assert.equal(providerCalls, 1);

  // Duplicate idempotencyKey on proposal returns the same ledger row
  const dup = await service.proposePayment({
    userId: "u2",
    merchant: "Dinner Spot",
    description: "Dinner",
    amountCents: 6_000,
    idempotencyKey: "valid-1",
  });
  assert.equal(dup.proposal.id, first.proposal.id);
});

test("StripePaymentProvider sends Idempotency-Key and handles unconfigured key honestly", async () => {
  const unconfigured = new StripePaymentProvider(undefined);
  assert.equal(unconfigured.isConfigured(), false);
  const res = await unconfigured.createHostedCharge({
    ledgerId: "l1",
    userId: "u1",
    merchant: "Test",
    description: "Item",
    amountCents: 1000,
    currency: "USD",
    idempotencyKey: "idem-1",
    returnUrl: "https://app.example.com/done",
  });
  assert.equal(res.ok, false);
  assert.match(res.error ?? "", /STRIPE_SECRET_KEY/);

  let seenIdem: string | null = null;
  const mockFetch = (async (_url: any, init: any) => {
    seenIdem = init.headers["Idempotency-Key"];
    return new Response(JSON.stringify({ id: "cs_test_123", url: "https://checkout.stripe.com/c/pay/cs_test_123", payment_intent: "pi_test_123" }), { status: 200 });
  }) as typeof fetch;

  const configured = new StripePaymentProvider("sk_test_fake", mockFetch);
  const ok = await configured.createHostedCharge({
    ledgerId: "l1",
    userId: "u1",
    merchant: "Petra Tours",
    description: "Day pass",
    amountCents: 5000,
    currency: "USD",
    idempotencyKey: "idem-stripe-1",
    returnUrl: "https://app.example.com/done",
  });
  assert.equal(ok.ok, true);
  assert.equal(seenIdem, "idem-stripe-1");
  assert.equal(ok.checkoutUrl, "https://checkout.stripe.com/c/pay/cs_test_123");
});

test("Bookings: proposes 2-4 option cards, requires explicit tap approval, and Duffel creates hold order", async () => {
  const db = makeMockDb();
  let duffelOrderType: string | null = null;
  const mockDuffelFetch = (async (url: any, init: any) => {
    if (String(url).includes("offer_requests")) {
      return new Response(JSON.stringify({
        data: {
          offers: [
            {
              id: "off_12345678",
              total_amount: "320.00",
              total_currency: "USD",
              owner: { name: "Royal Jordanian" },
              slices: [{ segments: [{ departing_at: "2027-01-10T08:15:00Z", arriving_at: "2027-01-10T12:25:00Z" }] }],
              conditions: { refund_before_departure: { allowed: true } },
            },
            {
              id: "off_87654321",
              total_amount: "295.00",
              total_currency: "USD",
              owner: { name: "Emirates" },
              slices: [{ segments: [{ departing_at: "2027-01-10T14:00:00Z", arriving_at: "2027-01-10T18:10:00Z" }] }],
            },
          ],
        },
      }), { status: 200 });
    }
    const parsed = JSON.parse(init.body);
    duffelOrderType = parsed.data.type;
    return new Response(JSON.stringify({ data: { id: "ord_1", booking_reference: "RJ99AA" } }), { status: 200 });
  }) as typeof fetch;

  const service = new ConciergeBookingService(db as any, {
    flight: new DuffelFlightAdapter("duffel_test_token", mockDuffelFetch),
    flightFallback: new FlightHandoffAdapter(),
    restaurant: new OpenTableAdapter(),
    hotel: new BookingComAdapter(),
    ride: new RideHandoffAdapter(),
  });

  // Flights via Duffel
  const flightProp = await service.proposeOptions({
    userId: "u1",
    search: { category: "flight", query: "Amman to Dubai", origin: "AMM", destination: "DXB", date: "2027-01-10" },
  });
  assert.equal(flightProp.status, "proposed");
  assert.equal(flightProp.options.length, 2);
  assert.equal(flightProp.options[0]!.mode, "api");

  // Reject unapproved confirmation
  await assert.rejects(() => service.approveBooking({
    userId: "u1",
    bookingId: flightProp.id,
    selectedOptionId: flightProp.options[0]!.id,
    userApproved: false,
    idempotencyKey: "bk-1",
  }));

  // Approve explicitly -> creates Duffel hold order
  const approved = await service.approveBooking({
    userId: "u1",
    bookingId: flightProp.id,
    selectedOptionId: flightProp.options[0]!.id,
    userApproved: true,
    idempotencyKey: "bk-1",
  });
  assert.equal(approved.booking.status, "confirmed");
  assert.equal(approved.booking.confirmationCode, "RJ99AA");
  assert.equal(duffelOrderType, "hold");

  // Rides via Careem/Uber handoff
  const rideProp = await service.proposeOptions({
    userId: "u1",
    search: { category: "ride", query: "Queen Alia Airport", destination: "Queen Alia Airport" },
  });
  assert.ok(rideProp.options.length >= 2 && rideProp.options.length <= 4);
  assert.ok(rideProp.options.some((o) => o.provider === "careem"));
  assert.ok(rideProp.options.some((o) => o.provider === "uber"));
});

test("Money Overview: CSV import, category spend, forgotten subscriptions & deduplicated bill reminders", async () => {
  const csv = [
    "Date,Description,Amount,Currency",
    "2026-09-29,Netflix.com,-15.99,USD",
    "2026-10-29,Netflix.com,-15.99,USD",
    "2026-11-29,Netflix.com,-15.99,USD",
    "2026-12-05,Carrefour Amman,-84.50,USD",
    "2026-12-12,Careem Ride,-12.00,USD",
    "2026-12-20,Zain Telecom Fiber,-45.00,USD",
  ].join("\n");

  const parsed = parseBankStatementCsv(csv, "USD");
  assert.equal(parsed.length, 6);
  assert.equal(parsed[0]!.category, "subscriptions");
  assert.equal(parsed[3]!.category, "groceries");
  assert.equal(parsed[4]!.category, "transport");
  assert.equal(parsed[5]!.category, "utilities");

  const db = makeMockDb();
  db._pushDevices.push({ userId: "u3", platform: "android", token: "ExponentPushToken[abc]", revokedAt: null, keys: null });
  db._notifPrefs.set("u3", { userId: "u3", hidePreviews: true });

  const money = new ConciergeMoneyService(db as any, {
    plaid: new PlaidBankAdapter(undefined, undefined),
    saltedge: new SaltEdgeBankAdapter(undefined, undefined),
  });

  const imp = await money.importCsv("u3", csv, { institution: "Arab Bank" });
  assert.equal(imp.imported, 6);
  assert.equal(imp.skippedDuplicates, 0);

  // Re-importing same CSV skips all 6 duplicates
  const imp2 = await money.importCsv("u3", csv, { institution: "Arab Bank" });
  assert.equal(imp2.imported, 0);
  assert.equal(imp2.skippedDuplicates, 6);

  // Overview on Dec 27, 2026: Netflix charged Nov 29 -> next due Dec 29 (2 days away!)
  const now = new Date("2026-12-27T10:00:00Z");
  const overview = await money.getOverview("u3", "2026-12", now);
  assert.equal(overview.monthTotalCents, 8450 + 1200 + 4500);
  assert.equal(overview.categories[0]!.category, "groceries");
  assert.equal(overview.subscriptions.length, 1);
  assert.equal(overview.subscriptions[0]!.possiblyForgotten, true);
  assert.equal(overview.upcomingBills.length, 1);
  assert.equal(overview.upcomingBills[0]!.daysUntilDue, 2);

  // Bill reminder dispatch sends Expo push with hidePreviews respected & deduplicates second call
  const sentPayloads: any[] = [];
  const mockPushFetch = (async (_url: any, init: any) => {
    sentPayloads.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ data: [{ status: "ok" }] }), { status: 200 });
  }) as typeof fetch;

  const firstPush = await money.dispatchBillReminders("u3", { now, fetchImpl: mockPushFetch });
  assert.equal(firstPush.sent, 1);
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0][0].title, "Upcoming bill reminder"); // hidePreviews respected

  const secondPush = await money.dispatchBillReminders("u3", { now, fetchImpl: mockPushFetch });
  assert.equal(secondPush.sent, 0);
  assert.equal(sentPayloads.length, 1);

  // Pure function sanity check
  const direct = buildMoneyOverview([], { now });
  assert.equal(direct.monthTotalCents, 0);
  assert.equal(direct.forgottenCount, 0);
});
