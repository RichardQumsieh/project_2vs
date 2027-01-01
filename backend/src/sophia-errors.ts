/**
 * Specific, safe error codes for everything Sophia does with the hosted model
 * or the database. Messages never contain keys, headers, or raw upstream bodies.
 */

import { Prisma } from "@prisma/client";

export const SOPHIA_ERROR_CODES = [
  "config_missing_key",
  "config_invalid_key",
  "model_auth_failed",
  "model_not_found",
  "model_rate_limited_or_no_credits",
  "model_unreachable",
  "model_bad_response",
  "db_schema_missing",
  "sophia_internal",
] as const;

export type SophiaErrorCode = (typeof SOPHIA_ERROR_CODES)[number];

const MESSAGES: Record<SophiaErrorCode, string> = {
  config_missing_key:
    "Sophia's model key is not set on the server. Add SOPHIA_MODEL_API_KEY to backend/.env (or the root .env when you use Docker) and restart the API.",
  config_invalid_key:
    "SOPHIA_MODEL_API_KEY has spaces, quotes, or unusual characters. Paste the bare key from console.x.ai with nothing around it and restart the API.",
  model_auth_failed:
    "xAI rejected the server's API key. Create a new key at console.x.ai, set SOPHIA_MODEL_API_KEY, and restart the API.",
  model_not_found:
    "The configured model or API address was not found. Check SOPHIA_MODEL_NAME (for example grok-4.7) and SOPHIA_MODEL_BASE_URL.",
  model_rate_limited_or_no_credits:
    "xAI says this key is out of credits, over its spending limit, or sending too fast. Check billing and limits for the team that owns the key at console.x.ai.",
  model_unreachable:
    "The server could not reach xAI or the model took too long. Check the server's internet access and try again.",
  model_bad_response:
    "The model answered in a shape Sophia could not read. Try again; if it keeps happening, check SOPHIA_MODEL_NAME.",
  db_schema_missing:
    "Sophia's database tables are missing or out of date. In the backend folder run npx prisma db push, then restart the API.",
  sophia_internal: "Sophia hit an unexpected problem on the server. Check the API log lines tagged [sophia].",
};

export function sophiaErrorMessage(code: SophiaErrorCode): string {
  return MESSAGES[code];
}

/** HTTP status the API uses when it has to fail a request with this code. */
export function sophiaErrorStatus(code: SophiaErrorCode): number {
  switch (code) {
    case "config_missing_key":
    case "config_invalid_key":
      return 503;
    case "db_schema_missing":
      return 503;
    case "model_auth_failed":
    case "model_not_found":
    case "model_rate_limited_or_no_credits":
    case "model_unreachable":
    case "model_bad_response":
      return 502;
    default:
      return 500;
  }
}

export function sophiaErrorBody(code: SophiaErrorCode) {
  return { error: MESSAGES[code], code };
}

export class SophiaModelError extends Error {
  readonly code: SophiaErrorCode;
  readonly upstreamStatus: number | null;
  /** Redacted and clipped upstream text, for logs only. Never sent to clients. */
  readonly upstreamBody: string;
  constructor(code: SophiaErrorCode, upstreamStatus: number | null, upstreamBody = "") {
    super(`${code}${upstreamStatus ? ` (upstream ${upstreamStatus})` : ""}`);
    this.name = "SophiaModelError";
    this.code = code;
    this.upstreamStatus = upstreamStatus;
    this.upstreamBody = redact(upstreamBody);
  }
}

/**
 * Provider error bodies can echo the prompt (user text). For logs keep only the machine-readable
 * error type/code from a JSON body, never free text. Non-JSON bodies are reduced to their length.
 */
export function logSafeUpstream(text: string): string {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const codes: string[] = [];
    const visit = (value: unknown, depth: number) => {
      if (!value || typeof value !== "object" || depth > 3) return;
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if ((key === "type" || key === "code" || key === "status") && (typeof child === "string" || typeof child === "number")) {
          const token = String(child);
          if (/^[a-z0-9_.-]{1,48}$/i.test(token)) codes.push(`${key}=${token}`);
        } else if (child && typeof child === "object") {
          visit(child, depth + 1);
        }
      }
    };
    visit(parsed, 0);
    return codes.length ? codes.slice(0, 4).join(" ") : `json body ${trimmed.length} chars (omitted)`;
  } catch {
    return `non-json body ${trimmed.length} chars (omitted)`;
  }
}

/** Remove anything that looks like a credential, then clip. */
export function redact(text: string, max = 300): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\bxai-[A-Za-z0-9_-]{8,}/g, "xai-[redacted]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "sk-[redacted]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * Map an upstream HTTP status and body to a Sophia code.
 * xAI answers a wrong key with 400 "Incorrect API key provided", not 401, and
 * a missing header with 401, so the body matters as much as the status.
 */
export function classifyUpstream(status: number, body: string): SophiaErrorCode {
  const text = body.toLowerCase();
  if (status === 401 || status === 403) {
    if (/credit|billing|spending limit|quota|blocked|suspended/.test(text) && status === 403) {
      return "model_rate_limited_or_no_credits";
    }
    return "model_auth_failed";
  }
  if (status === 402 || status === 429) return "model_rate_limited_or_no_credits";
  if (/incorrect api key|invalid api key|api key.*(invalid|incorrect|not valid)|unauthenticated|no credentials/.test(text)) {
    return "model_auth_failed";
  }
  if (/credits|spending limit|billing|exhausted|quota/.test(text) && status < 500) {
    return "model_rate_limited_or_no_credits";
  }
  if (status === 404 || (status < 500 && /model.*(not found|does not exist|not available|unknown)|no such model/.test(text))) {
    return "model_not_found";
  }
  if (status >= 500 || status === 408) return "model_unreachable";
  return "model_bad_response";
}

/** A key that cannot go into an HTTP header would crash fetch with a TypeError. */
export function apiKeyProblem(key: string | undefined): "missing" | "invalid" | null {
  if (!key) return "missing";
  if (!/^[\x21-\x7e]+$/.test(key)) return "invalid";
  return null;
}

export function configErrorCode(key: string | undefined): SophiaErrorCode | null {
  const problem = apiKeyProblem(key);
  if (problem === "missing") return "config_missing_key";
  if (problem === "invalid") return "config_invalid_key";
  return null;
}

/** Strip whitespace, quotes and a pasted "Bearer " prefix from an env value. */
export function cleanApiKey(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  let key = value.trim();
  if (/^bearer\s+/i.test(key)) key = key.replace(/^bearer\s+/i, "").trim();
  key = key.replace(/^["']+|["']+$/g, "").trim();
  return key || undefined;
}

export function isSchemaMissing(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === "P2021" || error.code === "P2022";
  }
  const text = error instanceof Error ? error.message : "";
  return /does not exist in the current database|The table .* does not exist|column .* does not exist|relation ".*" does not exist/i.test(text)
    // A client generated before the schema grew has no delegate for the new model.
    || /Cannot read propert(?:y|ies) of undefined \(reading '(?:findMany|findFirst|findUnique|createMany|deleteMany|create|count)'\)/.test(text);
}

export function describeError(error: unknown): string {
  if (error instanceof SophiaModelError) return `${error.code}${error.upstreamStatus ? ` upstream=${error.upstreamStatus}` : ""} ${logSafeUpstream(error.upstreamBody)}`.trim();
  if (error instanceof Error) return redact(`${error.name}: ${error.message}`);
  return "unknown error";
}
