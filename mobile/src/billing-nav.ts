/**
 * Lightweight event bus so any screen (e.g. Sophia chat when hitting a paid-only
 * video gate or low-credit error) can open the Upgrade Prompt or Paywall cleanly.
 */

export type UpgradePromptReason = "video_paid_only" | "insufficient_credits" | "fair_use_exceeded";

type BillingNavListener = (event: { kind: "open_paywall" } | { kind: "open_topup" } | { kind: "prompt"; reason: UpgradePromptReason }) => void;

const listeners = new Set<BillingNavListener>();

export function subscribeBillingNav(listener: BillingNavListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function requestOpenPaywall() {
  for (const l of listeners) l({ kind: "open_paywall" });
}

export function requestOpenTopup() {
  for (const l of listeners) l({ kind: "open_topup" });
}

export function requestUpgradePrompt(reason: UpgradePromptReason) {
  for (const l of listeners) l({ kind: "prompt", reason });
}
