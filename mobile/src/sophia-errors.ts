/**
 * Friendly, specific wording for the error codes the API sends back.
 * Codes come from backend/src/sophia-errors.ts. No keys or server details here.
 */

/** Shown when the phone is newer than the API (its Sophia routes answer 404). */
export const SERVER_OUT_OF_DATE = "Your server is out of date: pull the latest code, run npx prisma db push, restart";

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
  route_missing: SERVER_OUT_OF_DATE,
};

export function friendlyCodeMessage(code: string | null | undefined, fallback?: string): string | null {
  if (code && BY_CODE[code]) return BY_CODE[code]!;
  return fallback ?? null;
}

/** HTTP reason phrases and placeholders that must never reach the person on their own. */
const BARE = /^(Request failed \(\d+\)|Not Found|Internal Server Error|Bad Request|Forbidden|Unauthorized|Bad Gateway|Service Unavailable|Gateway Timeout|Too Many Requests|Payload Too Large|Unprocessable Entity|Request Timeout|Method Not Allowed|Download failed \(\d+\))$/i;

type ErrorLike = { message?: unknown; status?: unknown; code?: unknown };

/** One line for a failed Sophia request, from an ApiError or any Error. */
export function friendlySophiaError(error: unknown): string {
  const like = (error && typeof error === "object" ? error : {}) as ErrorLike;
  const code = typeof like.code === "string" ? like.code : null;
  const known = friendlyCodeMessage(code);
  if (known) return known;
  const status = typeof like.status === "number" ? like.status : null;
  const message = typeof like.message === "string" ? like.message : "";
  if (status === 0) return message || "Sophia's server can't be reached. Check your connection and the API address.";
  if (status === 400 || status === 422) return "Sophia couldn't use that request. Try rephrasing it.";
  if (status === 401) return "You've been signed out. Sign in again to talk to Sophia.";
  if (status === 403) return "The server refused this request. Sign in again, or check FRONTEND_ORIGIN on the API.";
  if (status === 404) {
    // A real route saying "that chat was not found" keeps its own sentence; a bare 404 means the route is missing.
    if (message && !BARE.test(message)) return message;
    return SERVER_OUT_OF_DATE;
  }
  if (status === 408) return "Sophia took too long to answer. Try again.";
  if (status === 413) return "That's too much for Sophia in one go. Try something shorter.";
  if (status === 429) return "That's a lot of messages at once. Give Sophia a few seconds.";
  if (status === 502 || status === 503 || status === 504) return "Sophia's server is restarting or overloaded. Try again in a moment.";
  if (status !== null && status >= 500) {
    return "The Sophia server hit an error. Open /sophia/diagnostics on your API to see what is wrong.";
  }
  if (message && !BARE.test(message)) return message;
  return "Sophia could not reply. Please try again.";
}

/** The API answered 404 because the route itself does not exist (server older than the app). */
export function isRouteMissing(error: unknown) {
  const like = (error && typeof error === "object" ? error : {}) as ErrorLike;
  if (like.code === "route_missing") return true;
  return like.status === 404 && (typeof like.message !== "string" || BARE.test(like.message) || /^Route \S+ not found$/i.test(like.message));
}

/**
 * True for the web framework's own 404 (no such route on this server), as
 * opposed to a route that exists answering "that chat/media was not found".
 * Fastify answers `{ message: "Route POST:/x not found", error: "Not Found", statusCode: 404 }`;
 * newer Sophia servers answer `{ code: "route_missing" }`.
 */
export function isMissingRoute(status: number, data: unknown) {
  if (status !== 404) return false;
  if (data === null || data === undefined || typeof data === "string") return true;
  if (typeof data !== "object") return false;
  const record = data as { error?: unknown; message?: unknown; code?: unknown };
  if (record.code === "route_missing") return true;
  if (typeof record.message === "string" && /^Route \S+ not found$/i.test(record.message)) return true;
  return record.error === "Not Found" && record.code === undefined;
}

