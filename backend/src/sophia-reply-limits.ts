/**
 * Output budgets for Sophia's replies.
 *
 * The agent chat used to allow 1400 tokens and the older avatar route 900,
 * which cut multi-part answers short (and the JSON wrapper around the reply
 * spends part of that budget too). Text chat now gets room for a complete,
 * structured answer; spoken replies get less, but still enough to cover every
 * point. A configured SOPHIA max above these floors is respected.
 */

/** Text chat (voice muted): full, structured answers. */
export const TEXT_REPLY_MAX_TOKENS = 4000;
/** Spoken replies: concise, but enough to cover every point. */
export const VOICE_REPLY_MAX_TOKENS = 2200;
/** Older /sophia/avatar/turn route (no voice flag): same room as text chat. */
export const AVATAR_REPLY_MAX_TOKENS = 4000;

/** How many times a reply cut off by the output limit may be continued. */
export const MAX_REPLY_CONTINUATIONS = 2;

export function replyTokenBudget(configured: number | undefined, voice: boolean): number {
  return Math.max(configured ?? 0, voice ? VOICE_REPLY_MAX_TOKENS : TEXT_REPLY_MAX_TOKENS);
}

/** The phone sends voiceMuted in appState; voice is on unless it says muted. */
export function isSpokenReply(appState: { voiceMuted?: boolean | null } | null | undefined): boolean {
  return appState?.voiceMuted !== true;
}

export function hitOutputLimit(finishReason: string | undefined | null): boolean {
  return finishReason === "length" || finishReason === "max_tokens";
}
