/**
 * Read-only report on whether Sophia can work on this server.
 * Booleans, names and host names only. Never the key, headers, or user data.
 */

import type { PrismaClient } from "@prisma/client";
import { callSophiaModel, type SophiaLogger } from "./sophia-model.js";
import type { ModelClientConfig } from "./model-provider.js";
import {
  SophiaModelError,
  apiKeyProblem,
  configErrorCode,
  sophiaErrorMessage,
  type SophiaErrorCode,
} from "./sophia-errors.js";

export const SOPHIA_TABLES = [
  { table: "SophiaMemory", delegate: "sophiaMemory", purpose: "what Sophia remembers about you" },
  { table: "CloudSophiaConsent", delegate: "cloudSophiaConsent", purpose: "the cloud Sophia opt-in" },
  { table: "SophiaConversation", delegate: "sophiaConversation", purpose: "saved Sophia chats" },
  { table: "SophiaMessage", delegate: "sophiaMessage", purpose: "Sophia chat history" },
  { table: "SophiaMedia", delegate: "sophiaMedia", purpose: "images and videos Sophia made" },
  { table: "SophiaStudioState", delegate: "sophiaStudioState", purpose: "the Avatar Studio scene" },
  { table: "SophiaAgentPreference", delegate: "sophiaAgentPreference", purpose: "agent settings" },
  { table: "ThemeRecord", delegate: "themeRecord", purpose: "saved themes" },
  { table: "NotificationPreference", delegate: "notificationPreference", purpose: "notification settings" },
  { table: "NotificationState", delegate: "notificationState", purpose: "notification state" },
] as const;

export type PingResult = {
  ok: boolean;
  code: SophiaErrorCode | null;
  upstreamStatus: number | null;
  latencyMs: number;
  model: string | null;
  checkedAt: string;
};

export type SophiaDiagnostics = {
  ok: boolean;
  key: { present: boolean; looksValid: boolean };
  model: { name: string; baseUrlHost: string; reasoningEffort: string };
  database: {
    reachable: boolean;
    tables: Array<{ table: string; present: boolean; clientHasDelegate: boolean }>;
    missing: string[];
  };
  ping: (PingResult & { cached: boolean }) | { skipped: true; reason: string };
  problems: Array<{ code: SophiaErrorCode; message: string }>;
  fixes: string[];
};

const PING_TTL_MS = 60_000;
let cachedPing: { key: string; at: number; result: PingResult } | null = null;

export function resetDiagnosticsCacheForTests() {
  cachedPing = null;
}

function hostOf(baseUrl: string | undefined) {
  try {
    return new URL(baseUrl || "https://api.x.ai/v1").host;
  } catch {
    return "invalid-url";
  }
}

export async function pingModel(
  config: ModelClientConfig & { reasoningEffort?: string },
  log: SophiaLogger,
  now = Date.now(),
): Promise<PingResult & { cached: boolean }> {
  const key = `${config.baseUrl}|${config.model}|${config.apiKey ? config.apiKey.length : 0}|${config.apiKey?.slice(-4) ?? ""}`;
  if (cachedPing && cachedPing.key === key && now - cachedPing.at < PING_TTL_MS) {
    return { ...cachedPing.result, cached: true };
  }
  const started = Date.now();
  let result: PingResult;
  try {
    const reply = await callSophiaModel({
      purpose: "diagnostics",
      config,
      log,
      temperature: 0,
      maxTokens: 8,
      timeoutMs: 15_000,
      messages: [{ role: "user", content: "Reply with the single word OK." }],
    });
    result = { ok: true, code: null, upstreamStatus: 200, latencyMs: Date.now() - started, model: reply.model, checkedAt: new Date().toISOString() };
  } catch (error) {
    const code: SophiaErrorCode = error instanceof SophiaModelError ? error.code : "sophia_internal";
    result = {
      ok: false,
      code,
      upstreamStatus: error instanceof SophiaModelError ? error.upstreamStatus : null,
      latencyMs: Date.now() - started,
      model: null,
      checkedAt: new Date().toISOString(),
    };
  }
  cachedPing = { key, at: now, result };
  return { ...result, cached: false };
}

export async function inspectTables(db: PrismaClient) {
  let reachable = true;
  let present = new Set<string>();
  try {
    const rows = await db.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()`;
    present = new Set(rows.map((row) => row.table_name));
  } catch {
    reachable = false;
  }
  const tables = SOPHIA_TABLES.map((entry) => ({
    table: entry.table,
    present: present.has(entry.table),
    clientHasDelegate: Boolean((db as unknown as Record<string, unknown>)[entry.delegate]),
  }));
  return { reachable, tables, missing: tables.filter((entry) => reachable && (!entry.present || !entry.clientHasDelegate)).map((entry) => entry.table) };
}

export async function buildDiagnostics(input: {
  config: ModelClientConfig & { reasoningEffort?: string };
  db: PrismaClient;
  log: SophiaLogger;
  ping: boolean;
}): Promise<SophiaDiagnostics> {
  const { config } = input;
  const problems: SophiaDiagnostics["problems"] = [];
  const fixes: string[] = [];
  const keyCode = configErrorCode(config.apiKey);
  if (keyCode) {
    problems.push({ code: keyCode, message: sophiaErrorMessage(keyCode) });
    fixes.push("Set SOPHIA_MODEL_API_KEY in backend/.env (Docker: backend/.env or the repo-root .env), then restart the API.");
  }
  const database = await inspectTables(input.db);
  if (!database.reachable) {
    fixes.push("The API could not read the database. Check DATABASE_URL and that Postgres is running.");
  }
  if (database.missing.length > 0) {
    problems.push({ code: "db_schema_missing", message: `${sophiaErrorMessage("db_schema_missing")} Missing: ${database.missing.join(", ")}.` });
    fixes.push("In the backend folder run: npx prisma db push (this also regenerates the Prisma client). Then restart the API.");
  }
  let ping: SophiaDiagnostics["ping"];
  if (!input.ping) {
    ping = { skipped: true, reason: "ping=0" };
  } else if (apiKeyProblem(config.apiKey)) {
    ping = { skipped: true, reason: "no usable key" };
  } else {
    const result = await pingModel(config, input.log);
    ping = result;
    if (!result.ok && result.code) {
      problems.push({ code: result.code, message: sophiaErrorMessage(result.code) });
      if (result.code === "model_auth_failed") fixes.push("Create a fresh key at console.x.ai and paste it as SOPHIA_MODEL_API_KEY.");
      if (result.code === "model_rate_limited_or_no_credits") fixes.push("Open console.x.ai > Billing and check credits and spending limits for the team that owns this key.");
      if (result.code === "model_not_found") fixes.push("Set SOPHIA_MODEL_NAME=grok-4.7 (or leave it empty) and SOPHIA_MODEL_BASE_URL empty or https://api.x.ai/v1.");
      if (result.code === "model_unreachable") fixes.push("From the API host, check internet access to api.x.ai (firewall, DNS, proxy).");
    }
  }
  return {
    ok: problems.length === 0 && database.reachable,
    key: { present: Boolean(config.apiKey), looksValid: apiKeyProblem(config.apiKey) === null },
    model: {
      name: config.model || "grok-4.7",
      baseUrlHost: hostOf(config.baseUrl),
      reasoningEffort: config.reasoningEffort ?? "low",
    },
    database,
    ping,
    problems,
    fixes: [...new Set(fixes)],
  };
}
