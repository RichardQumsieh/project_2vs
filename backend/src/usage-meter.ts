import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Per-user consumption metering (informational, before billing). Each request runs inside a small
 * context; getSession() stamps the signed-in user on it, and model calls, searches, uploads and sent
 * messages add to a per-user, per-day, per-feature counter. Only metadata is counted (never message
 * content: chats are end-to-end encrypted). Metering is fire-and-forget: it can never fail or slow
 * the request it rides on.
 */

export type UsageContext = { userId?: string };
export const usageContext = new AsyncLocalStorage<UsageContext>();

export function setUsageUser(userId: string) {
  const store = usageContext.getStore();
  if (store && !store.userId) store.userId = userId;
}

export function currentUsageUser() {
  return usageContext.getStore()?.userId;
}

export const USAGE_KINDS = ["ai", "search", "upload", "message", "media"] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

export type UsageEvent = {
  feature: string;
  kind: UsageKind;
  calls?: number;
  inputTokens?: number;
  outputTokens?: number;
  /** True when the provider didn't report tokens and they were estimated from characters. */
  estimated?: boolean;
  bytes?: number;
  /** Defaults to the signed-in user of the current request. */
  userId?: string;
};

export type UsageRecord = {
  userId: string;
  day: string;
  feature: string;
  kind: UsageKind;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCalls: number;
  bytes: number;
};

export type UsageSink = (record: UsageRecord) => Promise<void>;

/** UTC day bucket, e.g. 2026-12-11. */
export function usageDay(date: Date) {
  return date.toISOString().slice(0, 10);
}

/** About 4 characters per token for English-like text and JSON. */
export function estimateTokens(chars: number) {
  return Number.isFinite(chars) && chars > 0 ? Math.ceil(chars / 4) : 0;
}

const FEATURE = /^[a-z0-9][a-z0-9:_-]{0,47}$/;

function count(value: number | undefined) {
  return Number.isFinite(value) && (value as number) > 0 ? Math.round(value as number) : 0;
}

export function normalizeUsageEvent(event: UsageEvent, userId: string | undefined, now: Date): UsageRecord | null {
  if (!userId) return null;
  const feature = String(event.feature ?? "").toLowerCase().replace(/[^a-z0-9:_-]+/g, "-").slice(0, 48);
  if (!FEATURE.test(feature) || !USAGE_KINDS.includes(event.kind)) return null;
  const calls = event.calls === undefined ? 1 : count(event.calls);
  const record: UsageRecord = {
    userId,
    day: usageDay(now),
    feature,
    kind: event.kind,
    calls,
    inputTokens: count(event.inputTokens),
    outputTokens: count(event.outputTokens),
    estimatedCalls: event.estimated ? calls : 0,
    bytes: count(event.bytes),
  };
  if (!record.calls && !record.inputTokens && !record.outputTokens && !record.bytes) return null;
  return record;
}

async function prismaSink(record: UsageRecord) {
  const { prisma } = await import("./db.js");
  const { userId, day, feature, kind, ...amounts } = record;
  await prisma.usageDaily.upsert({
    where: { userId_day_feature: { userId, day, feature } },
    create: { userId, day, feature, kind, ...amounts, bytes: BigInt(amounts.bytes) },
    update: {
      calls: { increment: amounts.calls },
      inputTokens: { increment: amounts.inputTokens },
      outputTokens: { increment: amounts.outputTokens },
      estimatedCalls: { increment: amounts.estimatedCalls },
      bytes: { increment: BigInt(amounts.bytes) },
    },
  });
}

let sink: UsageSink = prismaSink;
let clock: () => Date = () => new Date();

/** Tests swap the database writer and clock. */
export function setUsageSinkForTests(next: UsageSink | null, now?: () => Date) {
  sink = next ?? prismaSink;
  clock = now ?? (() => new Date());
}

/** Record consumption. Never throws, never awaits the database on the caller's path. */
export function meterUsage(event: UsageEvent): void {
  try {
    if (process.env.SOPHIA_USAGE_METERING === "off") return;
    const record = normalizeUsageEvent(event, event.userId ?? currentUsageUser(), clock());
    if (!record) return;
    void Promise.resolve()
      .then(() => sink(record))
      .catch((error: unknown) => {
        console.warn("[usage] metering failed", error instanceof Error ? error.message.slice(0, 200) : "unknown error");
      });
  } catch (error) {
    console.warn("[usage] metering failed", error instanceof Error ? error.message.slice(0, 200) : "unknown error");
  }
}

/** Tokens from an OpenAI-compatible usage object, or an estimate from the text sizes. */
export function tokensFromPayload(payload: unknown, promptChars: number, replyChars: number) {
  const usage = payload && typeof payload === "object" ? (payload as { usage?: Record<string, unknown> }).usage : undefined;
  const prompt = Number(usage?.prompt_tokens ?? usage?.input_tokens);
  const completion = Number(usage?.completion_tokens ?? usage?.output_tokens);
  if (usage && Number.isFinite(prompt) && prompt >= 0 && Number.isFinite(completion) && completion >= 0) {
    return { inputTokens: prompt, outputTokens: completion, estimated: false };
  }
  return { inputTokens: estimateTokens(promptChars), outputTokens: estimateTokens(replyChars), estimated: true };
}
