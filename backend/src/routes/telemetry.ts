import type { FastifyInstance } from "fastify";
import { CRASH_REPORT_MAX_BYTES, parseCrashReport } from "../crash-telemetry.js";
import { consumeRateLimit, pruneRateLimits, type RateBucket } from "../rate-limit.js";

const PER_IP_LIMIT = 10;
const PER_IP_WINDOW_MS = 10 * 60_000;
const GLOBAL_LIMIT = 300;
const GLOBAL_WINDOW_MS = 60 * 60_000;

/**
 * POST /telemetry/crash: anonymous crash reports from the app.
 * Rate-limited per IP and globally, capped at 16 KB, scrubbed before logging.
 */
export async function telemetryRoutes(app: FastifyInstance) {
  const perIp = new Map<string, RateBucket>();
  const globalBucket = new Map<string, RateBucket>();

  app.post("/telemetry/crash", { bodyLimit: CRASH_REPORT_MAX_BYTES }, async (request, reply) => {
    const now = Date.now();
    pruneRateLimits(perIp, PER_IP_WINDOW_MS, now);
    const ipDecision = consumeRateLimit(perIp, request.ip, PER_IP_LIMIT, PER_IP_WINDOW_MS, now);
    const globalDecision = ipDecision.ok ? consumeRateLimit(globalBucket, "all", GLOBAL_LIMIT, GLOBAL_WINDOW_MS, now) : ipDecision;
    if (!ipDecision.ok || !globalDecision.ok) {
      const retry = Math.ceil(Math.max(ipDecision.retryAfterMs, globalDecision.retryAfterMs) / 1000);
      return reply.code(429).header("Retry-After", String(retry)).send({ error: "Too many crash reports." });
    }
    const parsed = parseCrashReport(request.body);
    if (!parsed.ok) return reply.code(400).send({ error: parsed.error });
    request.log.warn({ clientCrash: parsed.report }, "client-crash");
    return reply.code(202).send({ ok: true });
  });
}
