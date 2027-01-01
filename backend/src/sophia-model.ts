/**
 * One place that talks to the hosted model for non-streaming Sophia calls
 * (avatar turns, themes, the diagnostics ping).
 *
 * - Sends reasoning_effort for the Grok 4.3+ family so answers come back in
 *   seconds instead of timing out while the model reasons at its "high" default.
 * - Falls back to other documented model ids when the configured one is 404.
 * - Drops optional request fields the provider rejects and retries once.
 * - Retries transient upstream failures (429 rate limits, 408/5xx, network
 *   glitches, and empty replies) with exponential backoff + jitter and
 *   Retry-After support so multi-step agent turns don't fail unnecessarily.
 * - Turns every failure into a SophiaModelError with a specific code, and logs
 *   the redacted upstream status and body with a [sophia] tag.
 */

import { DEFAULT_MODEL, FALLBACK_MODELS, effortFor } from "./model-catalog.js";
import { chatCompletionsUrl, readModelText, type ModelClientConfig } from "./model-provider.js";
import { meterUsage, tokensFromPayload } from "./usage-meter.js";
import {
  SophiaModelError,
  classifyUpstream,
  configErrorCode,
  redact,
  type SophiaErrorCode, logSafeUpstream } from "./sophia-errors.js";

export type SophiaLogger = {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
};

export const consoleLogger: SophiaLogger = {
  info: (fields, message) => console.info(message, JSON.stringify(fields)),
  warn: (fields, message) => console.warn(message, JSON.stringify(fields)),
};

export type ResponseFormat = { type: "json_object" } | { type: "json_schema"; json_schema: unknown } | null;

/** OpenAI-compatible multimodal content (text plus images as data: or https URLs). */
export type ChatContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } };

/** OpenAI-compatible chat message, including native tool calls and tool results. */
export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | ChatContentPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: ChatToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type ChatToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

/** OpenAI-compatible function tool definition. */
export type ChatTool = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type SophiaModelRequest = {
  config: ModelClientConfig & { reasoningEffort?: string; retryBaseMs?: number };
  messages: ChatMessage[];
  /** Native function calling. When set, an empty text reply with tool calls is a valid answer. */
  tools?: ChatTool[];
  responseFormat?: ResponseFormat;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** Override max transient retries (defaults to 3; 0 disables retries). */
  maxRetries?: number;
  log?: SophiaLogger;
  /** Short label for log lines, such as "avatar" or "theme". */
  purpose: string;
};

export type SophiaModelResult = { text: string; model: string };
export type SophiaCompletionResult = { text: string; toolCalls: ChatToolCall[]; model: string; finishReason: string; inputTokens?: number; outputTokens?: number };

/** Text-only call (themes, avatar JSON, diagnostics). */
export async function callSophiaModel(input: SophiaModelRequest): Promise<SophiaModelResult> {
  const result = await callSophiaCompletion({ ...input, tools: undefined });
  return { text: result.text, model: result.model };
}

function readToolCalls(value: unknown): ChatToolCall[] {
  if (!Array.isArray(value)) return [];
  const calls: ChatToolCall[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const fn = (entry as { function?: { name?: unknown; arguments?: unknown } }).function;
    const name = typeof fn?.name === "string" ? fn.name : "";
    if (!name) continue;
    const rawArgs = fn?.arguments;
    const args = typeof rawArgs === "string" ? rawArgs : rawArgs && typeof rawArgs === "object" ? JSON.stringify(rawArgs) : "{}";
    const id = typeof (entry as { id?: unknown }).id === "string" && (entry as { id: string }).id
      ? (entry as { id: string }).id
      : `call_${calls.length}_${Date.now().toString(36)}`;
    calls.push({ id, type: "function", function: { name, arguments: args } });
  }
  return calls;
}

const workingModels = new Map<string, string>();

function modelCandidates(configured: string, cacheKey: string) {
  const cached = workingModels.get(cacheKey);
  const list = [cached, configured, ...FALLBACK_MODELS].filter((value): value is string => Boolean(value));
  return [...new Set(list)];
}

export function resetModelCacheForTests() {
  workingModels.clear();
}

function fieldRejected(body: string, field: RegExp) {
  return field.test(body);
}

/** True when a 429 is a hard billing/credit exhaustion rather than a transient rate limit. */
function isHardQuotaError(body: string): boolean {
  return /no credits|out of credits|insufficient.*(credit|balance|funds)|spending limit|billing|account.*suspended/i.test(body);
}

function retryDelayMs(retryIndex: number, baseMs: number, retryAfterHeader?: string | null): number {
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader.trim());
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(8_000, Math.max(200, Math.round(seconds * 1000)));
    }
    const when = Date.parse(retryAfterHeader);
    if (Number.isFinite(when)) {
      const delta = when - Date.now();
      if (delta > 0) return Math.min(8_000, Math.max(200, delta));
    }
  }
  const exp = baseMs * Math.pow(2, retryIndex);
  const jitter = Math.round(exp * 0.25 * Math.random());
  return Math.min(8_000, exp + jitter);
}

function sleep(ms: number) {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

/** One completion with optional native tool calls, model fallback, transient retries and specific error codes. */
export async function callSophiaCompletion(input: SophiaModelRequest): Promise<SophiaCompletionResult> {
  const log = input.log ?? consoleLogger;
  const config = input.config;
  const keyProblem = configErrorCode(config.apiKey);
  if (keyProblem) throw new SophiaModelError(keyProblem, null);
  let url: string;
  try {
    url = chatCompletionsUrl(config.baseUrl || "https://api.x.ai/v1");
  } catch {
    throw new SophiaModelError("model_not_found", null, "SOPHIA_MODEL_BASE_URL is not a valid https URL");
  }
  const fetchImpl = config.fetchImpl ?? fetch;
  const configured = config.model || DEFAULT_MODEL;
  const cacheKey = `${url}|${configured}`;
  const maxTransientRetries = input.maxRetries ?? 3;
  const baseBackoffMs = config.retryBaseMs ?? (config.fetchImpl ? 10 : 450);
  let lastError: SophiaModelError | null = null;

  for (const model of modelCandidates(configured, cacheKey)) {
    let format: ResponseFormat = input.responseFormat ?? null;
    let useEffort = effortFor(config, model);
    let transientRetries = 0;
    let emptyRetried = false;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const startedAt = Date.now();
      const body: Record<string, unknown> = {
        model,
        temperature: input.temperature ?? 0.4,
        max_tokens: input.maxTokens ?? config.maxOutputTokens ?? 700,
        stream: false,
        messages: input.messages,
      };
      if (format) body.response_format = format;
      if (input.tools && input.tools.length > 0) {
        body.tools = input.tools;
        body.tool_choice = "auto";
      }
      if (useEffort) body.reasoning_effort = useEffort;

      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "POST",
          redirect: "error",
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(input.timeoutMs ?? config.timeoutMs ?? 60_000),
        });
      } catch (error) {
        const name = error instanceof Error ? error.name : "Error";
        const detail = error instanceof Error ? `${name}: ${error.message}` : "network error";
        const cause = error instanceof Error && error.cause instanceof Error ? ` cause=${error.cause.message}` : "";
        const elapsedMs = Date.now() - startedAt;
        const canRetry = transientRetries < maxTransientRetries;
        const delayMs = canRetry ? retryDelayMs(transientRetries, baseBackoffMs) : 0;
        log.warn(
          { purpose: input.purpose, model, attempt, elapsedMs, retryable: canRetry, delayMs, transport: redact(detail + cause) },
          "[sophia] model request did not complete",
        );
        lastError = new SophiaModelError("model_unreachable", null, detail + cause);
        if (canRetry) {
          transientRetries += 1;
          await sleep(delayMs);
          continue;
        }
        throw lastError;
      }

      if (response.ok) {
        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          const canRetry = transientRetries < maxTransientRetries;
          log.warn({ purpose: input.purpose, model, attempt, status: response.status, retryable: canRetry }, "[sophia] model response was not JSON");
          lastError = new SophiaModelError("model_bad_response", response.status, "response was not JSON");
          if (canRetry) {
            transientRetries += 1;
            await sleep(retryDelayMs(transientRetries - 1, baseBackoffMs));
            continue;
          }
          throw lastError;
        }
        const choice = (payload as { choices?: { message?: { content?: unknown; tool_calls?: unknown }; finish_reason?: unknown }[] })?.choices?.[0];
        const text = readModelText(choice?.message?.content).trim();
        const toolCalls = input.tools ? readToolCalls(choice?.message?.tool_calls) : [];
        if (!text && toolCalls.length === 0) {
          const finishReason = String(choice?.finish_reason ?? "none");
          const canRetry = !emptyRetried && maxTransientRetries > 0;
          log.warn(
            { purpose: input.purpose, model, attempt, finishReason, retryable: canRetry },
            "[sophia] model returned an empty reply",
          );
          if (canRetry) {
            emptyRetried = true;
            await sleep(retryDelayMs(0, baseBackoffMs));
            continue;
          }
          throw new SophiaModelError("model_bad_response", response.status, `empty content finish_reason=${finishReason}`);
        }
        workingModels.set(cacheKey, model);
        const usage = tokensFromPayload(payload, JSON.stringify(input.messages).length, text.length + JSON.stringify(toolCalls).length);
        meterUsage({ feature: "ai:" + input.purpose, kind: "ai", ...usage });
        return { text, toolCalls, model, finishReason: String(choice?.finish_reason ?? "stop"), inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
      }

      const upstream = redact(await response.text().catch(() => ""), 400);
      const code: SophiaErrorCode = classifyUpstream(response.status, upstream);
      const elapsedMs = Date.now() - startedAt;
      const isTransientStatus =
        response.status === 408 ||
        response.status === 500 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504 ||
        (response.status === 429 && !isHardQuotaError(upstream));
      const canRetry = isTransientStatus && transientRetries < maxTransientRetries;
      const delayMs = canRetry ? retryDelayMs(transientRetries, baseBackoffMs, response.headers?.get?.("retry-after")) : 0;

      log.warn(
        { purpose: input.purpose, model, attempt, elapsedMs, upstreamStatus: response.status, upstreamBody: logSafeUpstream(upstream), code, retryable: canRetry, delayMs },
        "[sophia] model request failed",
      );
      lastError = new SophiaModelError(code, response.status, upstream);

      if ((response.status === 400 || response.status === 422) && useEffort && fieldRejected(upstream, /reasoning/i)) {
        useEffort = null;
        continue;
      }
      if ((response.status === 400 || response.status === 422) && format && input.tools && fieldRejected(upstream, /response_format|json/i)) {
        format = null;
        continue;
      }
      if ((response.status === 400 || response.status === 422) && format && fieldRejected(upstream, /response_format|json_schema|schema/i)) {
        format = format.type === "json_schema" ? { type: "json_object" } : null;
        continue;
      }
      if (canRetry) {
        transientRetries += 1;
        await sleep(delayMs);
        continue;
      }
      if (code === "model_not_found") break; // try the next model id
      throw lastError;
    }
    if (lastError && lastError.code !== "model_not_found") throw lastError;
  }
  throw lastError ?? new SophiaModelError("model_unreachable", null);
}
