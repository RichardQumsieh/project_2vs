/**
 * One place that talks to the hosted model for non-streaming Sophia calls
 * (avatar turns, themes, the diagnostics ping).
 *
 * - Sends reasoning_effort for the Grok 4.3+ family so answers come back in
 *   seconds instead of timing out while the model reasons at its "high" default.
 * - Falls back to other documented model ids when the configured one is 404.
 * - Drops optional request fields the provider rejects and retries once.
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
  type SophiaErrorCode,
} from "./sophia-errors.js";

export type SophiaLogger = {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
};

export const consoleLogger: SophiaLogger = {
  info: (fields, message) => console.info(message, JSON.stringify(fields)),
  warn: (fields, message) => console.warn(message, JSON.stringify(fields)),
};

export type ResponseFormat = { type: "json_object" } | { type: "json_schema"; json_schema: unknown } | null;

/** OpenAI-compatible chat message, including native tool calls and tool results. */
/** OpenAI-compatible multimodal content (text plus images as data: or https URLs). */
export type ChatContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } };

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
  config: ModelClientConfig & { reasoningEffort?: string };
  messages: ChatMessage[];
  /** Native function calling. When set, an empty text reply with tool calls is a valid answer. */
  tools?: ChatTool[];
  responseFormat?: ResponseFormat;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  log?: SophiaLogger;
  /** Short label for log lines, such as "avatar" or "theme". */
  purpose: string;
};

export type SophiaModelResult = { text: string; model: string };
export type SophiaCompletionResult = { text: string; toolCalls: ChatToolCall[]; model: string; finishReason: string };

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

/** One completion with optional native tool calls, model fallback and specific error codes. */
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
  let lastError: SophiaModelError | null = null;

  for (const model of modelCandidates(configured, cacheKey)) {
    let format: ResponseFormat = input.responseFormat ?? null;
    let useEffort = effortFor(config, model);
    let transientRetried = false;
    for (let attempt = 0; attempt < 5; attempt += 1) {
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
          signal: AbortSignal.timeout(input.timeoutMs ?? config.timeoutMs ?? 30_000),
        });
      } catch (error) {
        const name = error instanceof Error ? error.name : "Error";
        const detail = error instanceof Error ? `${name}: ${error.message}` : "network error";
        const cause = error instanceof Error && error.cause instanceof Error ? ` cause=${error.cause.message}` : "";
        log.warn(
          { purpose: input.purpose, model, transport: redact(detail + cause) },
          "[sophia] model request did not complete",
        );
        throw new SophiaModelError("model_unreachable", null, detail + cause);
      }

      if (response.ok) {
        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          throw new SophiaModelError("model_bad_response", response.status, "response was not JSON");
        }
        const choice = (payload as { choices?: { message?: { content?: unknown; tool_calls?: unknown }; finish_reason?: unknown }[] })?.choices?.[0];
        const text = readModelText(choice?.message?.content).trim();
        const toolCalls = input.tools ? readToolCalls(choice?.message?.tool_calls) : [];
        if (!text && toolCalls.length === 0) {
          log.warn(
            { purpose: input.purpose, model, finishReason: String(choice?.finish_reason ?? "none") },
            "[sophia] model returned an empty reply",
          );
          throw new SophiaModelError("model_bad_response", response.status, `empty content finish_reason=${String(choice?.finish_reason ?? "none")}`);
        }
        workingModels.set(cacheKey, model);
        meterUsage({ feature: "ai:" + input.purpose, kind: "ai", ...tokensFromPayload(payload, JSON.stringify(input.messages).length, text.length + JSON.stringify(toolCalls).length) });
        return { text, toolCalls, model, finishReason: String(choice?.finish_reason ?? "stop") };
      }

      const upstream = redact(await response.text().catch(() => ""), 400);
      const code: SophiaErrorCode = classifyUpstream(response.status, upstream);
      log.warn(
        { purpose: input.purpose, model, upstreamStatus: response.status, upstreamBody: upstream, code },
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
      if ((response.status === 502 || response.status === 503 || response.status === 504) && !transientRetried) {
        transientRetried = true;
        await new Promise((resolve) => setTimeout(resolve, 300));
        continue;
      }
      if (code === "model_not_found") break; // try the next model id
      throw lastError;
    }
    if (lastError && lastError.code !== "model_not_found") throw lastError;
  }
  throw lastError ?? new SophiaModelError("model_unreachable", null);
}
