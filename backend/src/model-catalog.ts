/** Documented xAI chat model ids and request rules. */

export const DEFAULT_MODEL = "grok-4.7";
/** Documented chat model ids, newest first. Used only after a 404 on the configured model. */
export const FALLBACK_MODELS = ["grok-4.7", "grok-4.3", "grok-4.20-0309-non-reasoning"] as const;

/** grok-4.3, 4.5, 4.6 and 4.7 accept reasoning_effort. Older models answer 400. */
export function supportsReasoningEffort(model: string) {
  return /^grok-4\.(3|5|6|7)(?!\d)/.test(model);
}

export function effortFor(config: { reasoningEffort?: string }, model: string): string | null {
  if (!supportsReasoningEffort(model)) return null;
  const raw = (config.reasoningEffort ?? "low").toLowerCase();
  if (raw === "off" || raw === "none" || raw === "") return null;
  return ["low", "medium", "high", "xhigh"].includes(raw) ? raw : "low";
}

