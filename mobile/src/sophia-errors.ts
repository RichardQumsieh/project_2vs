/**
 * Friendly, specific wording for the error codes the API sends back.
 * Codes come from backend/src/sophia-errors.ts. No keys or server details here.
 */

const BY_CODE: Record<string, string> = {
  config_missing_key: "Sophia's AI isn't connected yet. The server has no model key.",
  config_invalid_key: "The server's AI key looks malformed. It needs to be pasted again without spaces or quotes.",
  model_auth_failed: "The AI provider rejected the server's key. A new key is needed.",
  model_not_found: "The AI model the server asks for doesn't exist. Its model name needs fixing.",
  model_rate_limited_or_no_credits: "The AI account is out of credits or over its limit. Billing needs a look.",
  model_unreachable: "The server couldn't reach the AI provider just now. Try again in a moment.",
  model_bad_response: "The AI answered in a way Sophia couldn't read. Try again.",
  db_schema_missing: "Sophia's database isn't set up yet. The server needs npx prisma db push.",
  sophia_internal: "Something went wrong on the server. Check the API log lines tagged [sophia].",
};

export function friendlyCodeMessage(code: string | null | undefined, fallback?: string): string | null {
  if (code && BY_CODE[code]) return BY_CODE[code]!;
  return fallback ?? null;
}

type ErrorLike = { message?: unknown; status?: unknown; code?: unknown };

/** One line for a failed Sophia request, from an ApiError or any Error. */
export function friendlySophiaError(error: unknown): string {
  const like = (error && typeof error === "object" ? error : {}) as ErrorLike;
  const code = typeof like.code === "string" ? like.code : null;
  const known = friendlyCodeMessage(code);
  if (known) return known;
  const status = typeof like.status === "number" ? like.status : null;
  const message = typeof like.message === "string" ? like.message : "";
  if (status === 401) return "You've been signed out. Sign in again to talk to Sophia.";
  if (status === 429) return "That's a lot of messages at once. Give Sophia a few seconds.";
  if (status !== null && status >= 500) {
    return "The Sophia server hit an error. Open /sophia/diagnostics on your API to see what is wrong.";
  }
  if (message && !/^Request failed \(\d+\)$/.test(message) && message !== "Internal Server Error") return message;
  return "Sophia could not reply. Please try again.";
}
