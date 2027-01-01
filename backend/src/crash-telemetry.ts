/**
 * Self-hosted crash reports from the mobile app.
 *
 * Reports are validated, scrubbed of personal data and secrets, and written to the
 * server log (one JSON line per report, tagged "client-crash"). Nothing is stored
 * in the database, so no schema change is needed. No user id, cookie, IP address
 * or device identifier is kept.
 */

export const CRASH_REPORT_MAX_BYTES = 16 * 1024;
export const CRASH_MESSAGE_MAX = 500;
export const CRASH_STACK_MAX = 6000;
export const CRASH_COMPONENT_STACK_MAX = 3000;

export type CrashKind = "render" | "fatal" | "unhandled";

export type CrashReport = {
  kind: CrashKind;
  message: string;
  stack: string | null;
  componentStack: string | null;
  platform: "android" | "ios" | "web" | "unknown";
  osVersion: string | null;
  appVersion: string | null;
  buildVersion: string | null;
  language: string | null;
  occurredAt: string | null;
};

const KINDS: readonly CrashKind[] = ["render", "fatal", "unhandled"];
const PLATFORMS = ["android", "ios", "web"] as const;

const SCRUBBERS: Array<[RegExp, string]> = [
  // Authorization headers and bearer tokens.
  [/\b(bearer|basic)\s+[a-z0-9._~+/=-]+/gi, "$1 [redacted]"],
  // JWTs.
  [/\beyJ[a-zA-Z0-9_-]{5,}\.[a-zA-Z0-9_-]{5,}\.[a-zA-Z0-9_-]{5,}\b/g, "[token]"],
  // key=value secrets: token=..., password: ..., cookie=...
  [/\b(token|access_token|refresh_token|id_token|password|passwd|pwd|secret|api[_-]?key|apikey|cookie|session|authorization|auth)\b\s*[=:]\s*[^\s,;&"']+/gi, "$1=[redacted]"],
  // Email addresses.
  [/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, "[email]"],
  // Query strings and fragments can carry tokens or search text.
  [/([a-z][a-z0-9+.-]*:\/\/[^\s?#"']+)[?#][^\s"']*/gi, "$1?[query]"],
  // Long hex or base64-looking blobs (keys, ciphertext, ids).
  [/\b[a-f0-9]{24,}\b/gi, "[hex]"],
  [/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, "[blob]"],
  // Phone numbers and other long digit runs (7+ digits, optional leading +).
  [/(?<![\w.])\+?\d[\d\s-]{5,}\d(?![\w.])/g, "[number]"],
];

export function scrubCrashText(input: string): string {
  let text = input;
  for (const [pattern, replacement] of SCRUBBERS) text = text.replace(pattern, replacement);
  // Drop control characters except newlines and tabs.
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return scrubCrashText(trimmed).slice(0, max);
}

function cleanShort(value: unknown, max: number): string | null {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/[^a-zA-Z0-9._+-]/g, "").slice(0, max);
  return cleaned || null;
}

export type CrashParseResult = { ok: true; report: CrashReport } | { ok: false; error: string };

export function parseCrashReport(body: unknown): CrashParseResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Send a JSON object." };
  const input = body as Record<string, unknown>;
  const message = cleanText(input.message, CRASH_MESSAGE_MAX);
  if (!message) return { ok: false, error: "A crash message is required." };
  const kind = typeof input.kind === "string" && (KINDS as readonly string[]).includes(input.kind) ? (input.kind as CrashKind) : "unhandled";
  const platform = typeof input.platform === "string" && (PLATFORMS as readonly string[]).includes(input.platform)
    ? (input.platform as CrashReport["platform"])
    : "unknown";
  let occurredAt: string | null = null;
  if (typeof input.occurredAt === "string") {
    const time = Date.parse(input.occurredAt);
    if (Number.isFinite(time)) occurredAt = new Date(time).toISOString();
  }
  return {
    ok: true,
    report: {
      kind,
      message,
      stack: cleanText(input.stack, CRASH_STACK_MAX),
      componentStack: cleanText(input.componentStack, CRASH_COMPONENT_STACK_MAX),
      platform,
      osVersion: cleanShort(input.osVersion, 20),
      appVersion: cleanShort(input.appVersion, 30),
      buildVersion: cleanShort(input.buildVersion, 20),
      language: cleanShort(input.language, 10),
      occurredAt,
    },
  };
}
