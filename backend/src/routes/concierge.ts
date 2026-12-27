/**
 * Concierge HTTP routes: bookings, guarded payments & read-only Money Overview.
 *
 *   GET  /concierge/bookings
 *   POST /concierge/bookings/:id/approve
 *   POST /concierge/bookings/:id/cancel
 *
 *   GET  /concierge/payments/guardrails
 *   PUT  /concierge/payments/guardrails
 *   GET  /concierge/payments/ledger
 *   POST /concierge/payments/propose
 *   POST /concierge/payments/:id/confirm
 *   POST /concierge/payments/:id/cancel
 *
 *   GET  /concierge/money/overview
 *   GET  /concierge/money/providers
 *   POST /concierge/money/import-csv
 *   POST /concierge/money/connect/:provider
 *   POST /concierge/money/reminders/dispatch
 */

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { ConciergeBookingService } from "../concierge-booking.js";
import { ConciergeMoneyService } from "../concierge-money.js";
import { ConciergePaymentService, PaymentGuardrailError } from "../concierge-payments.js";

const approveBookingSchema = z.object({
  selectedOptionId: z.string().trim().min(1).max(80),
  userApproved: z.literal(true),
  idempotencyKey: z.string().trim().min(4).max(128),
});

const updateGuardrailsSchema = z.object({
  monthlyLimitCents: z.number().int().min(100).max(50_000_000),
  perTxCapCents: z.number().int().min(100).max(50_000_000).nullable().optional(),
  currency: z.string().trim().min(3).max(8).optional(),
  requireBiometric: z.boolean().optional(),
});

const proposePaymentSchema = z.object({
  merchant: z.string().trim().min(1).max(140),
  description: z.string().trim().min(1).max(280),
  amountCents: z.number().int().min(1).max(50_000_000),
  currency: z.string().trim().min(3).max(8).optional(),
  category: z.string().trim().min(1).max(32).optional(),
  bookingId: z.string().trim().max(80).optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

const confirmPaymentSchema = z.object({
  confirmationToken: z.string().trim().min(16).max(128),
  userConfirmed: z.literal(true),
  idempotencyKey: z.string().trim().min(4).max(128),
  authMethod: z.enum(["biometric", "device_passcode", "explicit_confirm"]).optional(),
});

const importCsvSchema = z.object({
  csv: z.string().min(10).max(500_000),
  institution: z.string().trim().min(1).max(120).optional(),
  currency: z.string().trim().min(3).max(8).optional(),
});

export type ConciergeRouteDeps = {
  bookings?: ConciergeBookingService;
  payments?: ConciergePaymentService;
  money?: ConciergeMoneyService;
};

export async function conciergeRoutes(app: FastifyInstance, deps: ConciergeRouteDeps = {}) {
  const bookings = deps.bookings ?? new ConciergeBookingService();
  const payments = deps.payments ?? new ConciergePaymentService();
  const money = deps.money ?? new ConciergeMoneyService();

  // ---- Bookings -----------------------------------------------------------
  app.get("/concierge/bookings", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const list = await bookings.listBookings(session.sub);
    return { bookings: list };
  });

  app.post("/concierge/bookings/:id/approve", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const parsed = approveBookingSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Explicit user approval, selectedOptionId, and idempotencyKey are required." });
    }
    const { id } = request.params as { id: string };
    try {
      return await bookings.approveBooking({
        userId: session.sub,
        bookingId: id,
        selectedOptionId: parsed.data.selectedOptionId,
        userApproved: parsed.data.userApproved,
        idempotencyKey: parsed.data.idempotencyKey,
      });
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : "Could not approve booking." });
    }
  });

  app.post("/concierge/bookings/:id/cancel", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    try {
      const booking = await bookings.cancelBooking(session.sub, id);
      return { booking };
    } catch (error) {
      return reply.code(404).send({ error: error instanceof Error ? error.message : "Booking not found." });
    }
  });

  // ---- Payments with Guardrails -------------------------------------------
  app.get("/concierge/payments/guardrails", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const guardrails = await payments.getGuardrails(session.sub);
    return { guardrails };
  });

  app.put("/concierge/payments/guardrails", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const parsed = updateGuardrailsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid spending guardrail settings." });
    }
    try {
      const guardrails = await payments.updateGuardrails(session.sub, parsed.data);
      return { guardrails };
    } catch (error) {
      const code = error instanceof PaymentGuardrailError ? error.code : "INVALID_GUARDRAIL";
      return reply.code(400).send({ code, error: error instanceof Error ? error.message : "Could not update guardrails." });
    }
  });

  app.get("/concierge/payments/ledger", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    return payments.listLedger(session.sub);
  });

  app.post("/concierge/payments/propose", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const parsed = proposePaymentSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid payment proposal." });
    }
    try {
      return await payments.proposePayment({
        userId: session.sub,
        ...parsed.data,
        actor: "user_tap",
      });
    } catch (error) {
      const code = error instanceof PaymentGuardrailError ? error.code : "PROPOSAL_FAILED";
      return reply.code(400).send({ code, error: error instanceof Error ? error.message : "Could not propose payment." });
    }
  });

  app.post("/concierge/payments/:id/confirm", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const parsed = confirmPaymentSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        code: "CONFIRMATION_REQUIRED",
        error: "Explicit user confirmation, confirmationToken, and idempotencyKey are required before charging.",
      });
    }
    const { id } = request.params as { id: string };
    try {
      return await payments.confirmPayment({
        userId: session.sub,
        ledgerId: id,
        confirmationToken: parsed.data.confirmationToken,
        userConfirmed: parsed.data.userConfirmed,
        idempotencyKey: parsed.data.idempotencyKey,
        authMethod: parsed.data.authMethod,
      });
    } catch (error) {
      const status = error instanceof PaymentGuardrailError && error.code === "NOT_FOUND" ? 404 : 400;
      const code = error instanceof PaymentGuardrailError ? error.code : "CONFIRM_FAILED";
      return reply.code(status).send({ code, error: error instanceof Error ? error.message : "Payment confirmation failed." });
    }
  });

  app.post("/concierge/payments/:id/cancel", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    try {
      const entry = await payments.cancelPayment(session.sub, id);
      return { entry };
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : "Could not cancel payment." });
    }
  });

  // ---- Money Overview (Read-Only) -----------------------------------------
  app.get("/concierge/money/overview", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const query = request.query as { month?: string };
    const overview = await money.getOverview(session.sub, query.month);
    return { overview };
  });

  app.get("/concierge/money/providers", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    return { providers: money.listProviders() };
  });

  app.post("/concierge/money/import-csv", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const parsed = importCsvSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Provide a valid CSV statement (Date, Description, Amount)." });
    }
    try {
      return await money.importCsv(session.sub, parsed.data.csv, {
        institution: parsed.data.institution,
        currency: parsed.data.currency,
      });
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : "CSV import failed." });
    }
  });

  app.post("/concierge/money/connect/:provider", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { provider } = request.params as { provider: string };
    if (provider !== "plaid" && provider !== "saltedge") {
      return reply.code(400).send({ error: "Supported read-only bank aggregators are plaid and saltedge." });
    }
    return money.createConnectSession(session.sub, provider);
  });

  app.post("/concierge/money/reminders/dispatch", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    return money.dispatchBillReminders(session.sub);
  });
}
