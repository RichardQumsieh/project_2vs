import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import Fastify from "fastify";
import { Prisma } from "@prisma/client";
import { ModelStatusError, completeChat, publicModelProviderFailure } from "../src/model-provider.js";
import { effortFor, supportsReasoningEffort } from "../src/model-catalog.js";
import {
  SophiaModelError,
  apiKeyProblem,
  classifyUpstream,
  cleanApiKey,
  isSchemaMissing,
  redact,
} from "../src/sophia-errors.js";
import { completeAvatarTurn } from "../src/sophia-avatar.js";
import { buildDiagnostics, resetDiagnosticsCacheForTests } from "../src/sophia-diagnostics.js";
import { callSophiaModel, resetModelCacheForTests, type SophiaLogger } from "../src/sophia-model.js";

const KEY = "xai-TESTKEY1234567890abcdefghijklmnop";

function capture() {
  const lines: string[] = [];
  const log: SophiaLogger = {
    info: (fields, message) => lines.push(`${message} ${JSON.stringify(fields)}`),
    warn: (fields, message) => lines.push(`${message} ${JSON.stringify(fields)}`),
  };
  return { lines, log };
}

function json(status: number, body: unknown) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const okBody = (text: string) => ({ choices: [{ message: { content: text }, finish_reason: "stop" }] });

beforeEach(() => {
  resetModelCacheForTests();
  resetDiagnosticsCacheForTests();
});

describe("sophia error classification", () => {
  it("reads xAI's real error shapes", () => {
    // Observed against https://api.x.ai/v1 with a dummy key and with no header.
    assert.equal(classifyUpstream(400, '{"code":"invalid-argument","error":"Incorrect API key provided. You can obtain an API key from https://console.x.ai."}'), "model_auth_failed");
    assert.equal(classifyUpstream(401, '{"code":"unauthenticated:no-credentials","error":"No credentials presented."}'), "model_auth_failed");
    assert.equal(classifyUpstream(403, "forbidden"), "model_auth_failed");
    assert.equal(classifyUpstream(402, ""), "model_rate_limited_or_no_credits");
    assert.equal(classifyUpstream(429, ""), "model_rate_limited_or_no_credits");
    assert.equal(classifyUpstream(403, "Your team has no credits or has reached its spending limit"), "model_rate_limited_or_no_credits");
    assert.equal(classifyUpstream(404, ""), "model_not_found");
    assert.equal(classifyUpstream(400, "The model grok-9 does not exist"), "model_not_found");
    assert.equal(classifyUpstream(503, ""), "model_unreachable");
    assert.equal(classifyUpstream(422, "bad field"), "model_bad_response");
  });

  it("cleans a pasted key and flags one that cannot be a header", () => {
    assert.equal(cleanApiKey('  "xai-abc123"\r\n'), "xai-abc123");
    assert.equal(cleanApiKey("Bearer xai-abc123"), "xai-abc123");
    assert.equal(cleanApiKey("   "), undefined);
    assert.equal(apiKeyProblem(undefined), "missing");
    assert.equal(apiKeyProblem("xai abc"), "invalid");
    assert.equal(apiKeyProblem("xai-abc"), null);
  });

  it("redacts bearer tokens and long secrets", () => {
    const text = redact(`Authorization: Bearer ${KEY} key=${KEY}`);
    assert.equal(text.includes("TESTKEY"), false);
  });

  it("recognises a missing table and a stale Prisma client", () => {
    const missing = new Prisma.PrismaClientKnownRequestError("The table `public.SophiaMemory` does not exist", { code: "P2021", clientVersion: "test" });
    assert.equal(isSchemaMissing(missing), true);
    assert.equal(isSchemaMissing(new TypeError("Cannot read properties of undefined (reading 'findMany')")), true);
    assert.equal(isSchemaMissing(new Error("boom")), false);
  });

  it("maps provider failures to the public codes without leaking the body", () => {
    const auth = publicModelProviderFailure(new ModelStatusError(400, "Incorrect API key provided: xai-SECRET1234567890"));
    assert.equal(auth.code, "model_auth_failed");
    assert.equal(JSON.stringify(auth).includes("SECRET"), false);
    assert.equal(publicModelProviderFailure(new ModelStatusError(404)).code, "model_not_found");
    assert.equal(publicModelProviderFailure(new ModelStatusError(429)).code, "model_rate_limited_or_no_credits");
    assert.equal(publicModelProviderFailure(new Error("fetch failed")).code, "model_unreachable");
    assert.equal(publicModelProviderFailure(new SophiaModelError("config_missing_key", null)).code, "config_missing_key");
  });
});

describe("model catalog", () => {
  it("sends reasoning effort only to the Grok 4.3+ family", () => {
    assert.equal(supportsReasoningEffort("grok-4.7"), true);
    assert.equal(supportsReasoningEffort("grok-4.3"), true);
    assert.equal(supportsReasoningEffort("grok-4.20-0309-non-reasoning"), false);
    assert.equal(supportsReasoningEffort("grok-4"), false);
    assert.equal(effortFor({}, "grok-4.7"), "low");
    assert.equal(effortFor({ reasoningEffort: "off" }, "grok-4.7"), null);
    assert.equal(effortFor({ reasoningEffort: "xhigh" }, "grok-4.7"), "xhigh");
  });
});

describe("callSophiaModel", () => {
  it("builds the xAI request and returns the reply", async () => {
    const seen: { url: string; body: Record<string, unknown>; auth: string }[] = [];
    const { log } = capture();
    const result = await callSophiaModel({
      purpose: "test",
      log,
      config: {
        apiKey: KEY,
        baseUrl: "https://api.x.ai/v1",
        model: "grok-4.7",
        fetchImpl: (async (url: string, init: RequestInit) => {
          seen.push({ url, body: JSON.parse(String(init.body)), auth: String((init.headers as Record<string, string>).Authorization) });
          return json(200, okBody("{\"reply\":\"hi\"}"));
        }) as typeof fetch,
      },
      responseFormat: { type: "json_object" },
      messages: [{ role: "user", content: "hello" }],
    });
    assert.equal(result.text, "{\"reply\":\"hi\"}");
    assert.equal(seen[0]?.url, "https://api.x.ai/v1/chat/completions");
    assert.equal(seen[0]?.body.model, "grok-4.7");
    assert.equal(seen[0]?.body.reasoning_effort, "low");
    assert.deepEqual(seen[0]?.body.response_format, { type: "json_object" });
    assert.equal(seen[0]?.auth, `Bearer ${KEY}`);
  });

  it("falls back to another documented model when the configured one is 404, then remembers it", async () => {
    const models: unknown[] = [];
    const { lines, log } = capture();
    const config = {
      apiKey: KEY,
      baseUrl: "https://api.x.ai/v1",
      model: "grok-does-not-exist",
      fetchImpl: (async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as { model: string };
        models.push(body.model);
        return body.model === "grok-4.7" ? json(200, okBody("ok")) : json(404, { error: "model not found" });
      }) as typeof fetch,
    };
    const first = await callSophiaModel({ purpose: "test", log, config, messages: [{ role: "user", content: "x" }] });
    assert.equal(first.model, "grok-4.7");
    assert.deepEqual(models, ["grok-does-not-exist", "grok-4.7"]);
    await callSophiaModel({ purpose: "test", log, config, messages: [{ role: "user", content: "x" }] });
    assert.equal(models[2], "grok-4.7");
    assert.ok(lines.some((line) => line.includes("[sophia] model request failed") && line.includes('"upstreamStatus":404')));
  });

  it("retries without reasoning_effort when the provider rejects it", async () => {
    const efforts: unknown[] = [];
    const result = await callSophiaModel({
      purpose: "test",
      log: capture().log,
      config: {
        apiKey: KEY,
        model: "grok-4.7",
        fetchImpl: (async (_url: string, init: RequestInit) => {
          const body = JSON.parse(String(init.body)) as { reasoning_effort?: string };
          efforts.push(body.reasoning_effort);
          return body.reasoning_effort ? json(400, { error: "Unsupported field reasoning_effort" }) : json(200, okBody("fine"));
        }) as typeof fetch,
      },
      messages: [{ role: "user", content: "x" }],
    });
    assert.equal(result.text, "fine");
    assert.deepEqual(efforts, ["low", undefined]);
  });

  it("reports a wrong key as model_auth_failed and never logs the key", async () => {
    const { lines, log } = capture();
    await assert.rejects(
      callSophiaModel({
        purpose: "test",
        log,
        config: {
          apiKey: KEY,
          fetchImpl: (async () => json(400, `{"code":"invalid-argument","error":"Incorrect API key provided: ${KEY}"}`)) as typeof fetch,
        },
        messages: [{ role: "user", content: "x" }],
      }),
      (error: unknown) => error instanceof SophiaModelError && error.code === "model_auth_failed" && error.upstreamStatus === 400,
    );
    assert.ok(lines.length > 0);
    assert.equal(lines.join("\n").includes("TESTKEY"), false);
    assert.ok(lines.every((line) => line.startsWith("[sophia]")));
  });

  it("covers missing key, no credits, network failure and an empty reply", async () => {
    const base = { purpose: "test", log: capture().log, messages: [{ role: "user" as const, content: "x" }] };
    await assert.rejects(callSophiaModel({ ...base, config: {} }), (e: unknown) => e instanceof SophiaModelError && e.code === "config_missing_key");
    await assert.rejects(callSophiaModel({ ...base, config: { apiKey: "has space" } }), (e: unknown) => e instanceof SophiaModelError && e.code === "config_invalid_key");
    await assert.rejects(
      callSophiaModel({ ...base, config: { apiKey: KEY, fetchImpl: (async () => json(429, { error: "no credits" })) as typeof fetch } }),
      (e: unknown) => e instanceof SophiaModelError && e.code === "model_rate_limited_or_no_credits",
    );
    await assert.rejects(
      callSophiaModel({ ...base, config: { apiKey: KEY, fetchImpl: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch } }),
      (e: unknown) => e instanceof SophiaModelError && e.code === "model_unreachable",
    );
    await assert.rejects(
      callSophiaModel({ ...base, config: { apiKey: KEY, fetchImpl: (async () => json(200, { choices: [{ message: { content: "" }, finish_reason: "length" }] })) as typeof fetch } }),
      (e: unknown) => e instanceof SophiaModelError && e.code === "model_bad_response",
    );
  });
});

describe("agent chat provider calls", () => {
  it("uses the fallback model after a 404 and sends reasoning_effort", async () => {
    const seen: Array<{ model: string; effort?: string }> = [];
    const completion = await completeChat({
      messages: [{ role: "system", content: "s" }, { role: "user", content: "hi" }],
      config: {
        apiKey: KEY,
        baseUrl: "https://api.x.ai/v1",
        model: "grok-nope",
        sleep: async () => {},
        fetchImpl: (async (_url: string, init: RequestInit) => {
          const body = JSON.parse(String(init.body)) as { model: string; reasoning_effort?: string };
          seen.push({ model: body.model, effort: body.reasoning_effort });
          return body.model === "grok-4.7" ? json(200, { choices: [{ message: { content: "hello" } }] }) : json(404, { error: "no model" });
        }) as typeof fetch,
      },
    });
    assert.equal(completion.content, "hello");
    assert.deepEqual(seen, [{ model: "grok-nope", effort: undefined }, { model: "grok-4.7", effort: "low" }]);
  });

  it("surfaces the upstream status and a classified code on a bad key", async () => {
    await assert.rejects(
      completeChat({
        messages: [{ role: "user", content: "hi" }],
        config: {
          apiKey: KEY,
          baseUrl: "https://api.x.ai/v1",
          sleep: async () => {},
          fetchImpl: (async () => json(400, { error: "Incorrect API key provided" })) as typeof fetch,
        },
      }),
      (error: unknown) => error instanceof ModelStatusError && error.status === 400 && error.code === "model_auth_failed",
    );
  });
});

describe("avatar turn failures", () => {
  it("says the key is missing instead of silently reacting", async () => {
    const turn = await completeAvatarTurn({ userText: "hello", memory: [], consent: true, config: {}, log: capture().log });
    assert.equal(turn.mode, "rules");
    assert.equal(turn.reason, "unconfigured");
    assert.equal(turn.failure?.code, "config_missing_key");
  });

  it("reports no credits with a specific code and still answers", async () => {
    const turn = await completeAvatarTurn({
      userText: "hello",
      memory: [],
      consent: true,
      log: capture().log,
      config: { apiKey: KEY, baseUrl: "https://api.x.ai/v1", fetchImpl: (async () => json(402, { error: "credits" })) as typeof fetch },
    });
    assert.equal(turn.mode, "rules");
    assert.equal(turn.reason, "model_error");
    assert.equal(turn.failure?.code, "model_rate_limited_or_no_credits");
    assert.ok(turn.reply.length > 0);
  });

  it("uses the model reply when it is valid JSON", async () => {
    const turn = await completeAvatarTurn({
      userText: "hi",
      memory: [],
      consent: true,
      log: capture().log,
      config: { apiKey: KEY, baseUrl: "https://api.x.ai/v1", fetchImpl: (async () => json(200, okBody('{"reply":"Hello Ada","actions":[{"clip":"wave"}]}'))) as typeof fetch },
    });
    assert.equal(turn.mode, "model");
    assert.equal(turn.reply, "Hello Ada");
    assert.equal(turn.failure, null);
  });
});

async function avatarApp(db: unknown, modelConfig: object = {}) {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  const { sophiaAvatarRoutes } = await import("../src/routes/sophia-avatar.js");
  const app = Fastify({ logger: false });
  await app.register(sophiaAvatarRoutes, {
    requireUser: async () => ({ sub: "user-1", username: "ada", sessionId: "s", expiresAt: new Date(Date.now() + 60_000) }),
    db: db as never,
    modelConfig,
  });
  return app;
}

const p2021 = () => new Prisma.PrismaClientKnownRequestError("The table `public.SophiaMemory` does not exist in the current database.", { code: "P2021", clientVersion: "test" });
const consentRow = async () => ({ userId: "user-1", purposeText: "x", versionId: "old", grantedAt: new Date(), withdrawnAt: null });

describe("avatar route never 500s on a missing table", () => {
  it("answers without memory when the sophia_memory table is missing", async () => {
    const app = await avatarApp({
      sophiaMemory: { findMany: async () => { throw p2021(); }, createMany: async () => { throw p2021(); } },
      cloudSophiaConsent: { findFirst: async () => null },
    });
    const res = await app.inject({ method: "POST", url: "/sophia/avatar/turn", headers: { "content-type": "application/json" }, payload: { text: "I like jazz" } });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.ok(body.reply);
    assert.equal(body.memoryAvailable, false);
    assert.equal(body.learned, 0);
    await app.close();
  });

  it("answers when the Prisma client is stale and has no sophiaMemory delegate", async () => {
    const app = await avatarApp({ cloudSophiaConsent: { findFirst: async () => null } });
    const res = await app.inject({ method: "POST", url: "/sophia/avatar/turn", headers: { "content-type": "application/json" }, payload: { text: "hello" } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().memoryAvailable, false);
    await app.close();
  });

  it("returns a db_schema_missing JSON body when the consent table is missing", async () => {
    const app = await avatarApp({
      sophiaMemory: { findMany: async () => [] },
      cloudSophiaConsent: { findFirst: async () => { throw p2021(); } },
    });
    const res = await app.inject({ method: "POST", url: "/sophia/avatar/turn", headers: { "content-type": "application/json" }, payload: { text: "hello" } });
    assert.equal(res.statusCode, 503);
    assert.equal(res.json().code, "db_schema_missing");
    assert.match(res.json().error, /prisma db push/);
    await app.close();
  });

  it("returns db_schema_missing for the memory list and sophia_internal for anything else", async () => {
    const missing = await avatarApp({ sophiaMemory: { findMany: async () => { throw p2021(); } } });
    const list = await missing.inject({ method: "GET", url: "/sophia/memory" });
    assert.equal(list.statusCode, 503);
    assert.equal(list.json().code, "db_schema_missing");
    await missing.close();

    const broken = await avatarApp({ sophiaMemory: { findMany: async () => { throw new Error("connection reset"); } } });
    const failed = await broken.inject({ method: "GET", url: "/sophia/memory" });
    assert.equal(failed.statusCode, 500);
    assert.equal(failed.json().code, "sophia_internal");
    assert.equal(JSON.stringify(failed.json()).includes("connection reset"), false);
    await broken.close();
  });

  it("surfaces a model failure as failure.code in the 200 reply", async () => {
    const { CLOUD_SOPHIA_PURPOSE, CLOUD_SOPHIA_CONSENT_VERSION } = await import("../src/cloud-sophia-policy.js");
    const app = await avatarApp(
      {
        sophiaMemory: { findMany: async () => [], createMany: async () => ({ count: 0 }) },
        cloudSophiaConsent: { findFirst: async () => ({ ...(await consentRow()), purposeText: CLOUD_SOPHIA_PURPOSE, versionId: CLOUD_SOPHIA_CONSENT_VERSION }) },
      },
      { apiKey: KEY, baseUrl: "https://api.x.ai/v1", fetchImpl: (async () => json(400, { error: "Incorrect API key provided" })) as typeof fetch },
    );
    const res = await app.inject({ method: "POST", url: "/sophia/avatar/turn", headers: { "content-type": "application/json" }, payload: { text: "hello" } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().mode, "rules");
    assert.equal(res.json().failure.code, "model_auth_failed");
    assert.equal(JSON.stringify(res.json()).includes("TESTKEY"), false);
    await app.close();
  });
});

describe("diagnostics", () => {
  const fullTables = ["SophiaMemory", "CloudSophiaConsent", "SophiaConversation", "SophiaMessage", "SophiaMedia", "SophiaStudioState", "SophiaAgentPreference", "ThemeRecord", "NotificationPreference", "NotificationState"];
  const delegates = {
    sophiaMemory: {}, cloudSophiaConsent: {}, sophiaConversation: {}, sophiaMessage: {}, sophiaMedia: {}, sophiaStudioState: {}, sophiaAgentPreference: {}, themeRecord: {}, notificationPreference: {}, notificationState: {},
  };

  it("is clean when the key, tables and live ping are fine, and caches the ping for 60s", async () => {
    let calls = 0;
    const db = { ...delegates, $queryRaw: async () => fullTables.map((table_name) => ({ table_name })) };
    const config = {
      apiKey: KEY,
      baseUrl: "https://api.x.ai/v1",
      model: "grok-4.7",
      fetchImpl: (async () => { calls += 1; return json(200, okBody("OK")); }) as typeof fetch,
    };
    const first = await buildDiagnostics({ config, db: db as never, log: capture().log, ping: true });
    const second = await buildDiagnostics({ config, db: db as never, log: capture().log, ping: true });
    assert.equal(first.ok, true);
    assert.equal(first.key.present, true);
    assert.equal(first.model.baseUrlHost, "api.x.ai");
    assert.equal(first.database.missing.length, 0);
    assert.equal("skipped" in first.ping, false);
    assert.equal(calls, 1);
    assert.equal((second.ping as { cached: boolean }).cached, true);
    assert.equal(JSON.stringify(first).includes("TESTKEY"), false);
  });

  it("names the missing tables and the fix, and reports a bad key from the live ping", async () => {
    const db = { ...delegates, $queryRaw: async () => [{ table_name: "ThemeRecord" }] };
    const report = await buildDiagnostics({
      config: { apiKey: KEY, fetchImpl: (async () => json(400, { error: "Incorrect API key provided" })) as typeof fetch },
      db: db as never,
      log: capture().log,
      ping: true,
    });
    assert.equal(report.ok, false);
    assert.ok(report.database.missing.includes("SophiaMemory"));
    const codes = report.problems.map((problem) => problem.code);
    assert.ok(codes.includes("db_schema_missing"));
    assert.ok(codes.includes("model_auth_failed"));
    assert.ok(report.fixes.some((fix) => /prisma db push/.test(fix)));
  });

  it("skips the ping and says config_missing_key when there is no key", async () => {
    const db = { ...delegates, $queryRaw: async () => fullTables.map((table_name) => ({ table_name })) };
    const report = await buildDiagnostics({ config: {}, db: db as never, log: capture().log, ping: true });
    assert.equal(report.key.present, false);
    assert.deepEqual(report.ping, { skipped: true, reason: "no usable key" });
    assert.equal(report.problems[0]?.code, "config_missing_key");
  });
});
