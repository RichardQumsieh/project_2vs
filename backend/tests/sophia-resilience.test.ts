import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { callSophiaCompletion, resetModelCacheForTests, type ChatMessage, type SophiaLogger } from "../src/sophia-model.js";
import { sanitizeChatMessages } from "../src/sophia-history.js";
import { SophiaModelError } from "../src/sophia-errors.js";

const KEY = "xai-TESTKEY1234567890abcdefghijklmnop";

function quietLog(): SophiaLogger {
  return { info: () => undefined, warn: () => undefined };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const okBody = (text: string) => ({ choices: [{ message: { content: text }, finish_reason: "stop" }] });

beforeEach(() => {
  resetModelCacheForTests();
});

describe("callSophiaCompletion transient retries", () => {
  it("retries transient 429 rate limits and succeeds on the next attempt", async () => {
    let calls = 0;
    const result = await callSophiaCompletion({
      purpose: "test",
      log: quietLog(),
      config: {
        apiKey: KEY,
        baseUrl: "https://api.x.ai/v1",
        model: "grok-4.7",
        retryBaseMs: 5,
        fetchImpl: (async () => {
          calls += 1;
          if (calls <= 2) return json(429, { error: "Rate limit exceeded, slow down" });
          return json(200, okBody("recovered"));
        }) as typeof fetch,
      },
      messages: [{ role: "user", content: "hi" }],
    });
    assert.equal(calls, 3);
    assert.equal(result.text, "recovered");
  });

  it("does not waste retries on a hard out-of-credits 429", async () => {
    let calls = 0;
    await assert.rejects(
      () => callSophiaCompletion({
        purpose: "test",
        log: quietLog(),
        config: {
          apiKey: KEY,
          baseUrl: "https://api.x.ai/v1",
          model: "grok-4.7",
          retryBaseMs: 5,
          fetchImpl: (async () => {
            calls += 1;
            return json(429, { error: "Your team has no credits remaining" });
          }) as typeof fetch,
        },
        messages: [{ role: "user", content: "hi" }],
      }),
      (e: unknown) => e instanceof SophiaModelError && e.code === "model_rate_limited_or_no_credits",
    );
    assert.equal(calls, 1);
  });

  it("retries transient transport errors and 500s and recovers", async () => {
    let calls = 0;
    const result = await callSophiaCompletion({
      purpose: "test",
      log: quietLog(),
      config: {
        apiKey: KEY,
        baseUrl: "https://api.x.ai/v1",
        model: "grok-4.7",
        retryBaseMs: 5,
        fetchImpl: (async () => {
          calls += 1;
          if (calls === 1) throw new Error("fetch failed: ECONNRESET");
          if (calls === 2) return json(500, { error: "internal error" });
          return json(200, okBody("back online"));
        }) as typeof fetch,
      },
      messages: [{ role: "user", content: "hi" }],
    });
    assert.equal(calls, 3);
    assert.equal(result.text, "back online");
  });

  it("retries once on an empty model reply and recovers", async () => {
    let calls = 0;
    const result = await callSophiaCompletion({
      purpose: "test",
      log: quietLog(),
      config: {
        apiKey: KEY,
        baseUrl: "https://api.x.ai/v1",
        model: "grok-4.7",
        retryBaseMs: 5,
        fetchImpl: (async () => {
          calls += 1;
          if (calls === 1) return json(200, okBody(""));
          return json(200, okBody("full answer"));
        }) as typeof fetch,
      },
      messages: [{ role: "user", content: "hi" }],
    });
    assert.equal(calls, 2);
    assert.equal(result.text, "full answer");
  });
});

describe("sanitizeChatMessages", () => {
  it("closes dangling tool_calls and drops orphaned tool messages", () => {
    const dirty: ChatMessage[] = [
      { role: "system", content: "sys" },
      { role: "tool", tool_call_id: "orphan_1", content: "{}" },
      { role: "user", content: "open chat" },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          { id: "c1", type: "function", function: { name: "open_chat", arguments: "{}" } },
          { id: "c2", type: "function", function: { name: "read_chat", arguments: "{}" } },
        ],
      },
      { role: "tool", tool_call_id: "c1", content: '{"ok":true}' },
      { role: "user", content: "next question" },
    ];
    const clean = sanitizeChatMessages(dirty);
    assert.equal(clean.length, 6);
    assert.equal(clean[0]!.role, "system");
    assert.equal(clean[1]!.role, "user");
    assert.equal(clean[2]!.role, "assistant");
    assert.equal((clean[2] as Extract<ChatMessage, { role: "assistant" }>).content, null);
    assert.equal(clean[3]!.role, "tool");
    assert.equal((clean[3] as Extract<ChatMessage, { role: "tool" }>).tool_call_id, "c1");
    assert.equal(clean[4]!.role, "tool");
    assert.equal((clean[4] as Extract<ChatMessage, { role: "tool" }>).tool_call_id, "c2");
    assert.equal(clean[5]!.role, "user");
  });
});
