/**
 * Server tool handlers for Sophia/Oscar's concierge abilities:
 * - search_booking_options (proposes 2-4 option cards; NEVER confirms without user tap)
 * - propose_payment (prepares a guarded payment sheet; NEVER charges without user tap)
 * - money_overview (read-only spending, subscriptions & upcoming bills)
 * - check_bill_reminders (lists upcoming bills & dispatches due bill notifications)
 */

import { ConciergeBookingService, type BookingCategory } from "./concierge-booking.js";
import { ConciergeMoneyService } from "./concierge-money.js";
import { ConciergePaymentService, PaymentGuardrailError } from "./concierge-payments.js";
import type { ToolOutcome } from "./sophia-agent-loop.js";

const bookingService = new ConciergeBookingService();
const paymentService = new ConciergePaymentService();
const moneyService = new ConciergeMoneyService();

export async function executeConciergeServerTool(
  name: string,
  args: Record<string, unknown>,
  userId: string,
  conversationId?: string,
): Promise<ToolOutcome | null> {
  if (name === "search_booking_options") {
    try {
      const booking = await bookingService.proposeOptions({
        userId,
        conversationId,
        search: {
          category: String(args.category) as BookingCategory,
          query: String(args.query || ""),
          location: typeof args.location === "string" ? args.location : undefined,
          origin: typeof args.origin === "string" ? args.origin : undefined,
          destination: typeof args.destination === "string" ? args.destination : undefined,
          date: typeof args.date === "string" ? args.date : undefined,
          returnDate: typeof args.return_date === "string" ? args.return_date : undefined,
          time: typeof args.time === "string" ? args.time : undefined,
          partySize: typeof args.party_size === "number" ? args.party_size : undefined,
          currency: typeof args.currency === "string" ? args.currency : undefined,
        },
      });
      return {
        ok: true,
        summary: `Found ${booking.options.length} ${booking.category} options awaiting your tap approval.`,
        data: {
          booking_id: booking.id,
          category: booking.category,
          mode: booking.mode,
          status: booking.status,
          options: booking.options.map((o) => ({
            id: o.id,
            title: o.title,
            provider: o.providerLabel,
            price: o.priceLabel,
            time: o.timeLabel,
            rating: o.rating,
            terms: o.terms,
          })),
        },
        effect: { type: "booking_options", booking: booking as unknown as Record<string, unknown> },
      };
    } catch (error) {
      return {
        ok: false,
        summary: "Could not load booking options.",
        error: error instanceof Error ? error.message : "Booking search failed.",
      };
    }
  }

  if (name === "propose_payment") {
    try {
      const amountCents = Math.round(Number(args.amount) * 100);
      const result = await paymentService.proposePayment({
        userId,
        merchant: String(args.merchant || ""),
        description: String(args.description || ""),
        amountCents,
        currency: typeof args.currency === "string" ? args.currency : "USD",
        category: typeof args.category === "string" ? args.category : "other",
        bookingId: typeof args.booking_id === "string" ? args.booking_id : undefined,
        actor: "character_tool",
      });
      if (result.blockedReason) {
        return {
          ok: false,
          summary: `Payment blocked by your spending guardrail: ${result.blockedReason}`,
          error: result.blockedReason,
          data: {
            status: result.proposal.status,
            guardrails: result.guardrails,
          },
        };
      }
      return {
        ok: true,
        summary: `Prepared confirmation sheet for ${result.proposal.currency} ${(result.proposal.amountCents / 100).toFixed(2)} to ${result.proposal.merchant}. Nothing has been charged yet.`,
        data: {
          ledger_id: result.proposal.id,
          status: result.proposal.status,
          merchant: result.proposal.merchant,
          amount: (result.proposal.amountCents / 100).toFixed(2),
          currency: result.proposal.currency,
          month_remaining: (result.guardrails.monthRemainingCents / 100).toFixed(2),
        },
        effect: {
          type: "payment_proposal",
          proposal: result.proposal as unknown as Record<string, unknown>,
          guardrails: result.guardrails as unknown as Record<string, unknown>,
        },
      };
    } catch (error) {
      const msg = error instanceof PaymentGuardrailError || error instanceof Error
        ? error.message
        : "Could not prepare payment.";
      return { ok: false, summary: "Payment proposal failed.", error: msg };
    }
  }

  if (name === "money_overview") {
    try {
      const month = typeof args.month === "string" ? args.month : undefined;
      const overview = await moneyService.getOverview(userId, month);
      return {
        ok: true,
        summary: `Money overview for ${overview.selectedMonth}: ${overview.currency} ${(overview.monthTotalCents / 100).toFixed(2)} across ${overview.categories.length} categories, ${overview.subscriptions.length} recurring charges (${overview.forgottenCount} possibly forgotten).`,
        data: {
          month: overview.selectedMonth,
          currency: overview.currency,
          month_total: (overview.monthTotalCents / 100).toFixed(2),
          previous_month_total: (overview.previousMonthTotalCents / 100).toFixed(2),
          month_delta_pct: overview.monthDeltaPct,
          top_categories: overview.categories.slice(0, 5).map((c) => ({
            category: c.category,
            amount: (c.totalCents / 100).toFixed(2),
            share_pct: c.sharePct,
          })),
          subscriptions: overview.subscriptions.slice(0, 8).map((s) => ({
            merchant: s.merchant,
            cadence: s.cadence,
            amount: (s.averageAmountCents / 100).toFixed(2),
            possibly_forgotten: s.possiblyForgotten,
            reason: s.forgottenReason,
          })),
          upcoming_bills: overview.upcomingBills.slice(0, 6).map((b) => ({
            merchant: b.merchant,
            amount: (b.amountCents / 100).toFixed(2),
            days_until_due: b.daysUntilDue,
          })),
          transaction_count: overview.transactionCount,
        },
        effect: {
          type: "money_summary",
          summary: {
            selectedMonth: overview.selectedMonth,
            currency: overview.currency,
            monthTotalCents: overview.monthTotalCents,
            monthDeltaPct: overview.monthDeltaPct,
            topCategory: overview.categories[0] ?? null,
            subscriptionCount: overview.subscriptions.length,
            forgottenCount: overview.forgottenCount,
            upcomingBillsCount: overview.upcomingBills.length,
            transactionCount: overview.transactionCount,
          },
        },
      };
    } catch (error) {
      return {
        ok: false,
        summary: "Could not load money overview.",
        error: error instanceof Error ? error.message : "Money overview error.",
      };
    }
  }

  if (name === "check_bill_reminders") {
    try {
      const sendPush = Boolean(args.send_notifications);
      const overview = await moneyService.getOverview(userId);
      if (sendPush) {
        const dispatched = await moneyService.dispatchBillReminders(userId);
        return {
          ok: true,
          summary: dispatched.sent > 0
            ? `Sent ${dispatched.sent} bill reminder notification${dispatched.sent > 1 ? "s" : ""}.`
            : "No new bill reminders due in the next 3 days.",
          data: {
            sent: dispatched.sent,
            upcoming_bills: overview.upcomingBills,
          },
        };
      }
      return {
        ok: true,
        summary: `Found ${overview.upcomingBills.length} upcoming bill${overview.upcomingBills.length === 1 ? "" : "s"} in the next 14 days.`,
        data: { upcoming_bills: overview.upcomingBills },
      };
    } catch (error) {
      return {
        ok: false,
        summary: "Could not check upcoming bills.",
        error: error instanceof Error ? error.message : "Bill reminder error.",
      };
    }
  }

  return null;
}
