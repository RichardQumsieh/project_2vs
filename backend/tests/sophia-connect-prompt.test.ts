import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import type { ModelStep } from "../src/sophia-agent-loop.js";
import { CLOUD_SOPHIA_CONSENT_VERSION, CLOUD_SOPHIA_PURPOSE } from "../src/cloud-sophia-policy.js";
import type { ChatMessage } from "../src/sophia-model.js";
import { MemoryMediaStore } from "../src/sophia-media.js";
import type { ConnectorConfig } from "../src/sophia-connectors.js";

const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

type Row = Record<string, unknown> & { id?: string };

function matches(row: Row, where: Record<string, unknown> = {}): boolean {
  return Object.entries(where).every(([key, value]) => {
    const actual = row[key];
    if (value && typeof value === "object" && !(value instanceof Date)) {
      const condition = value as Record<string, unknown>;
      if ("gt" in condition) return typeof actual === "number" && actual > (condition.gt as number);
      if ("lt" in condition) return actual instanceof Date && actual < (condition.lt as Date);
      if ("in" in condition) return (condition.in as unknown[]).includes(actual);
      if ("notIn" in condition) return !(condition.notIn as unknown[]).includes(actual);
    }
    return actual === value;
  });
}

function table(rows: Row[] = [], defaults: () => Row = () => ({})) {
  const sort = (list: Row[], orderBy?: Record<string, "asc" | "desc">) => {
    if (!orderBy) return list;
    const [key, dir] = Object.entries(orderBy)[0]!;
    return [...list].sort((a, b) => {
      const av = a[key] instanceof Date ? (a[key] as Date).getTime() : a[key] as number;
      const bv = b[key] instanceof Date ? (b[key] as Date).getTime() : b[key] as number;
      return dir === "asc" ? av - bv : bv - av;
    });
  };
  return {
    rows,
    findFirst: async (args: { where?: Record<string, unknown>; orderBy?: Record<string, "asc" | "desc">; include?: unknown } = {}) => sort(rows.filter((row) => matches(row, args.where)), args.orderBy)[0] ?? null,
    findFirstOrThrow: async (args: { where?: Record<string, unknown> } = {}) => {
      const row = rows.find((entry) => matches(entry, args.where));
      if (!row) throw new Error("not found");
      return row;
    },
    findUnique: async (args: { where: Record<string, unknown> }) => rows.find((row) => matches(row, args.where)) ?? null,
    findMany: async (args: { where?: Record<string, unknown>; orderBy?: Record<string, "asc" | "desc">; take?: number; skip?: number } = {}) => {
      const list = sort(rows.filter((row) => matches(row, args.where)), args.orderBy);
      return list.slice(args.skip ?? 0, args.take ? (args.skip ?? 0) + args.take : undefined);
    },
    count: async (args: { where?: Record<string, unknown> } = {}) => rows.filter((row) => matches(row, args.where)).length,
    create: async (args: { data: Row }) => {
      const row = { id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...defaults(), ...args.data };
      rows.push(row);
      return row;
    },
    createMany: async (args: { data: Row[] }) => {
      for (const data of args.data) rows.push({ id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...defaults(), ...data });
      return { count: args.data.length };
    },
    update: async (args: { where: Record<string, unknown>; data: Row }) => {
      const row = rows.find((entry) => matches(entry, args.where));
      if (!row) throw new Error("not found");
      Object.assign(row, args.data, { updatedAt: new Date() });
      return row;
    },
    updateMany: async (args: { where: Record<string, unknown>; data: Row }) => {
      const list = rows.filter((entry) => matches(entry, args.where));
      for (const row of list) Object.assign(row, args.data);
      return { count: list.length };
    },
    upsert: async (args: { where: Record<string, unknown>; create: Row; update: Row }) => {
      const flat = Object.values(args.where)[0] && typeof Object.values(args.where)[0] === "object" ? Object.values(args.where)[0] as Record<string, unknown> : args.where;
      const row = rows.find((entry) => matches(entry, flat));
      if (row) { Object.assign(row, args.update); return row; }
      const created = { id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...args.create };
      rows.push(created);
      return created;
    },
    delete: async (args: { where: Record<string, unknown> }) => {
      const index = rows.findIndex((entry) => matches(entry, args.where));
      const [row] = rows.splice(index, 1);
      return row;
    },
    deleteMany: async (args: { where?: Record<string, unknown> } = {}) => {
      let count = 0;
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        if (matches(rows[index]!, args.where)) { rows.splice(index, 1); count += 1; }
      }
      return { count };
    },
  };
}

function fakeDb() {
  const themeRecord = table();
  const themeApplication = table();
  const appFindFirst = themeApplication.findFirst;
  themeApplication.findFirst = async (args) => {
    const row = await appFindFirst(args);
    return row ? { ...row, theme: themeRecord.rows.find((theme) => theme.id === row.themeId) } : null;
  };
  return {
    sophiaConversation: table([], () => ({ summarizedSeq: 0, lastSeq: 0, summaryCiphertext: null })),
    sophiaMessage: table(),
    sophiaMemory: table(),
    sophiaMedia: table([], () => ({ progress: 0, saved: false, providerRequestId: null, mime: null, bytes: null, durationSeconds: null, error: null })),
    sophiaStudioState: table(),
    themeRecord,
    themeApplication,
    cloudSophiaConsent: {
      findFirst: async () => ({ userId: "user-1", withdrawnAt: null, versionId: CLOUD_SOPHIA_CONSENT_VERSION, purposeText: CLOUD_SOPHIA_PURPOSE }),
    },
  };
}


type Call = { name: string; args?: Record<string, unknown> };
let counter = 0;
const tool = (...calls: Call[]): ModelStep => ({
  text: "",
  toolCalls: calls.map((c) => ({ id: "call-" + (++counter), type: "function" as const, function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } })),
});
const finish = (reply: string): ModelStep => ({ text: JSON.stringify({ reply }), toolCalls: [] });
const CONFIG: ConnectorConfig = {
  enabled: true,
  redirectUri: "https://api.example.com/sophia/connections/callback",
  tenant: "common",
  google: { clientId: "gid", clientSecret: "gsecret" },
  microsoft: { clientId: "mid", clientSecret: "msecret" },
};
const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function setup(steps: ModelStep[], config: ConnectorConfig = CONFIG) {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= KEY;
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  const { sophiaChatRoutes } = await import("../src/routes/sophia-chat.js");
  const connectors = await import("../src/sophia-connectors.js");
  const db = { ...fakeDb(), sophiaConnectedAccount: table() };
  const queue = [...steps];
  const seen: ChatMessage[][] = [];
  const settled: Array<{ status: string; actualCredits: number }> = [];
  const providerCalls: string[] = [];
  const provider = { mailStatus: 200, refreshExpired: false };
  const fetchImpl = async (url: string) => {
    providerCalls.push(url);
    if (url.includes("oauth2.googleapis.com/token") || url.includes("login.microsoftonline.com")) {
      if (provider.refreshExpired) return jsonResponse({ error: "invalid_grant" }, 400);
      return jsonResponse({ access_token: "refreshed-" + randomUUID(), expires_in: 3600, token_type: "Bearer" });
    }
    if (url.includes("gmail.googleapis.com") || url.includes("graph.microsoft.com/v1.0/me/messages")) {
      if (provider.mailStatus !== 200) return jsonResponse({ error: "unauthorized" }, provider.mailStatus);
      return jsonResponse({ messages: [], value: [] });
    }
    return jsonResponse({ value: [], items: [] });
  };
  let user = "user-1";
  const ledger = {
    reserve: async () => ({ ok: true, reservation: { id: "res-" + settled.length } }),
    settle: async (input: { status: string; actualCredits: number }) => { settled.push({ status: input.status, actualCredits: input.actualCredits }); return { ok: true }; },
  };
  const app = Fastify({ logger: false });
  await app.register(sophiaChatRoutes, {
    requireUser: async () => ({ sub: user, username: "richard", sessionId: "s", expiresAt: new Date(Date.now() + 60_000) }) as never,
    db: db as never,
    complete: async (messages) => {
      seen.push(JSON.parse(JSON.stringify(messages)) as ChatMessage[]);
      const next = queue.shift();
      if (!next) throw new Error("No scripted model step left");
      return next;
    },
    modelConfig: { apiKey: "", baseUrl: "https://api.x.ai/v1" },
    mediaProvider: null,
    mediaStore: new MemoryMediaStore(),
    encryptionKey: KEY,
    search: { provider: "off" },
    crisisClassifier: null,
    connectors: { config, fetch: fetchImpl },
    ledger: ledger as never,
  });
  const connect = async (id: "google" | "microsoft", scopes = id === "google" ? connectors.GOOGLE_SCOPES : connectors.MICROSOFT_SCOPES) =>
    connectors.saveAccount({ db: db as never, key: KEY, config }, "user-1", id, {
      accessToken: "access-" + randomUUID(),
      refreshToken: "refresh-" + randomUUID(),
      expiresAt: new Date(Date.now() + 3_600_000),
      scopes,
      email: id + "@example.com",
    });
  const post = async (url: string, payload: unknown) => {
    const res = await app.inject({ method: "POST", url, headers: { "content-type": "application/json" }, payload: payload as Record<string, unknown> });
    return { status: res.statusCode, body: res.json(), raw: res.body };
  };
  const turn = (text: string, appState: Record<string, unknown> = {}) => post("/sophia/chat/turn", { text, appState });
  const resume = (blocked: any, id: "google" | "microsoft" = "google", extra: Record<string, unknown> = {}) =>
    post("/sophia/chat/connect-resume", { conversationId: blocked.conversationId, promptId: blocked.connection.id, provider: id, ...extra });
  const history = async (conversationId: string) => {
    const res = await app.inject({ method: "GET", url: "/sophia/conversations/" + conversationId + "/messages" });
    return res.json();
  };
  return { app, db, queue, seen, settled, provider, providerCalls, connect, turn, resume, history, post, setUser: (id: string) => { user = id; } };
}

describe("inline email and calendar connection prompts", () => {
  it("offers Google and Outlook when the model asks for email, charges nothing, and keeps the card in history", async () => {
    const t = await setup([tool({ name: "list_emails" })]);
    const res = await t.turn("Read my emails");
    assert.equal(res.status, 200, res.raw);
    assert.equal(res.body.status, "final");
    assert.equal(res.body.connection.capability, "mail");
    assert.deepEqual(res.body.connection.providers, [{ id: "google", action: "connect" }, { id: "microsoft", action: "connect" }]);
    assert.match(res.body.reply, /no email account is connected/);
    assert.equal(t.seen.length, 1);
    assert.deepEqual(t.settled, [{ status: "refunded", actualCredits: 0 }]);
    assert.equal(res.raw.includes('"before"'), false);
    const history = await t.history(res.body.conversationId);
    const saved = history.messages.find((m: any) => m.connection);
    assert.equal(saved.connection.id, res.body.connection.id);
    assert.equal(saved.connection.state, "active");
    assert.equal(JSON.stringify(history).includes('"before"'), false);
    await t.app.close();
  });

  it("answers in Arabic during voice and studio turns", async () => {
    const t = await setup([tool({ name: "list_emails", args: { unread_only: true } })]);
    const res = await t.turn("اقرأ رسائلي", { language: "ar", chatOnly: false, voiceMuted: false });
    assert.equal(res.status, 200, res.raw);
    assert.equal(res.body.connection.lang, "ar");
    assert.match(res.body.reply, /بريدك الإلكتروني/);
    assert.match(String(t.seen[0]![0]!.content), /call the matching tool right away/);
    await t.app.close();
  });

  it("decides from tool requests, not from words in the user's message", async () => {
    const t = await setup([finish("Here is a short note you can use."), tool({ name: "list_emails", args: { query: "receipt" } })]);
    const writing = await t.turn("Write an email inviting my friends to dinner");
    assert.equal(writing.body.connection, undefined);
    assert.equal(t.settled[0]!.status, "settled");
    const other = await t.turn("Did Ada send the receipt yesterday?");
    assert.equal(other.body.connection.capability, "mail");
    await t.app.close();
  });

  it("reruns the original request once after connecting and rejects early, foreign, and duplicate resumes", async () => {
    const t = await setup([tool({ name: "list_emails", args: { query: "invoice" } }), tool({ name: "list_emails", args: { query: "invoice" } }), finish("You have no invoices.")]);
    const blocked = (await t.turn("Search my email for invoices")).body;

    const early = await t.resume(blocked, "microsoft");
    assert.equal(early.status, 409);
    assert.equal(early.body.code, "connection_incomplete");

    t.setUser("user-2");
    assert.equal((await t.resume(blocked)).status, 404);
    t.setUser("user-1");

    await t.connect("microsoft");
    const [a, b] = await Promise.all([t.resume(blocked, "microsoft"), t.resume(blocked, "microsoft")]);
    const results = [a, b].sort((x, y) => x.status - y.status);
    assert.equal(results[0]!.status, 200, results[0]!.raw);
    assert.equal(results[0]!.body.reply, "You have no invoices.");
    assert.equal(results[1]!.status, 409);

    const resumedMessages = t.seen[1]!;
    const last = resumedMessages[resumedMessages.length - 1]!;
    assert.equal(last.role, "user");
    assert.match(String(last.content), /^Search my email for invoices/);
    assert.match(String(last.content), /connected Outlook/);
    assert.equal(t.settled.at(-1)!.status, "settled");

    const history = await t.history(blocked.conversationId);
    assert.equal(history.messages.filter((m: any) => m.role === "user").length, 1);
    assert.equal(history.messages.find((m: any) => m.connection).connection.state, "continued");
    await t.app.close();
  });

  it("does not rerun an old request after the person sent a newer message", async () => {
    const t = await setup([tool({ name: "list_emails" }), finish("Hello.")]);
    const blocked = (await t.turn("Check my inbox")).body;
    await t.post("/sophia/chat/turn", { conversationId: blocked.conversationId, text: "Never mind, hello" });
    await t.connect("google");
    const res = await t.resume(blocked);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "prompt_closed");
    const history = await t.history(blocked.conversationId);
    assert.equal(history.messages.find((m: any) => m.connection).connection.state, "superseded");
    await t.app.close();
  });

  it("asks to reconnect when the refresh token expired", async () => {
    const t = await setup([tool({ name: "list_emails" }), tool({ name: "list_emails" }), finish("Your inbox is empty.")]);
    await t.connect("google");
    t.db.sophiaConnectedAccount.rows[0]!.accessExpiresAt = new Date(Date.now() - 1000);
    t.provider.refreshExpired = true;
    const blocked = await t.turn("Summarize my emails");
    assert.equal(blocked.status, 200, blocked.raw);
    assert.equal(blocked.body.connection.reason, "reconnect");
    assert.deepEqual(blocked.body.connection.providers[0], { id: "google", action: "reconnect" });
    assert.match(blocked.body.reply, /Reconnect Google/);
    assert.deepEqual(t.settled, [{ status: "refunded", actualCredits: 0 }]);
    assert.equal((await t.resume(blocked.body)).status, 409);
    t.provider.refreshExpired = false;
    await t.connect("google");
    const resumed = await t.resume(blocked.body);
    assert.equal(resumed.status, 200, resumed.raw);
    assert.equal(resumed.body.reply, "Your inbox is empty.");
    await t.app.close();
  });

  it("requires a new authorization when the provider itself rejected access", async () => {
    const t = await setup([tool({ name: "list_emails", args: { provider: "microsoft" } }), finish("Outlook is connected.")]);
    await t.connect("microsoft");
    t.provider.mailStatus = 401;
    const blocked = (await t.turn("Check my Outlook")).body;
    assert.deepEqual(blocked.connection.providers, [{ id: "microsoft", action: "reconnect" }]);
    assert.equal((await t.resume(blocked, "google")).status, 400);
    assert.equal((await t.resume(blocked, "microsoft")).body.code, "connection_incomplete");
    t.provider.mailStatus = 200;
    await t.connect("microsoft");
    assert.equal((await t.resume(blocked, "microsoft")).status, 200);
    await t.app.close();
  });

  it("shows the card before sending to the phone, including incomplete send requests", async () => {
    const email = { to: ["ada@example.com"], subject: "Hello", body: "See you tomorrow." };
    const t = await setup([tool({ name: "send_email", args: email }), tool({ name: "send_email", args: email }), tool({ name: "send_email", args: {} })]);
    const blocked = (await t.turn("Email Ada that I'll see her tomorrow")).body;
    assert.equal(blocked.status, "final");
    assert.deepEqual(blocked.pending, []);
    assert.equal(blocked.connection.capability, "mail");
    assert.equal(t.settled[0]!.actualCredits, 0);

    await t.connect("google");
    const resumed = (await t.resume(blocked)).body;
    assert.equal(resumed.status, "awaiting_client");
    assert.equal(resumed.pending[0].name, "send_email");

    t.db.sophiaConnectedAccount.rows.length = 0;
    const incomplete = (await t.turn("Send an email")).body;
    assert.equal(incomplete.connection.capability, "mail");
    await t.app.close();
  });

  it("shows the card if the account disappears before the phone sends", async () => {
    const t = await setup([tool({ name: "send_email", args: { to: ["ada@example.com"], subject: "Hello", body: "Hi" } })]);
    await t.connect("google");
    const first = (await t.turn("Send Ada a hello email")).body;
    assert.equal(first.status, "awaiting_client");
    t.db.sophiaConnectedAccount.rows.length = 0;
    const res = await t.post("/sophia/chat/tool-results", {
      conversationId: first.conversationId,
      results: [{ id: first.pending[0].id, ok: false, summary: "The email was not sent", data: { status: "failed", not_connected: true } }],
    });
    assert.equal(res.status, 200, res.raw);
    assert.equal(res.body.connection.capability, "mail");
    assert.equal(t.settled.at(-1)!.status, "refunded");
    await t.app.close();
  });

  it("uses the same card for calendar requests while preserving the phone calendar", async () => {
    const range = { from: "2027-01-02T00:00:00+03:00", to: "2027-01-03T00:00:00+03:00" };
    const t = await setup([
      tool({ name: "list_events", args: range }),
      tool({ name: "list_events", args: range }),
      tool({ name: "find_free_time", args: range }),
    ]);
    const blocked = (await t.turn("What's on tomorrow?")).body;
    assert.equal(blocked.connection.capability, "calendar");
    assert.equal(t.settled[0]!.status, "refunded");

    const device = (await t.turn("What's on tomorrow?", { deviceCalendar: true })).body;
    assert.equal(device.status, "awaiting_client");
    assert.equal(device.connection, undefined);

    await t.connect("google");
    const resumed = (await t.resume(blocked)).body;
    assert.equal(resumed.status, "awaiting_client");
    assert.equal(resumed.pending[0].name, "find_free_time");
    await t.app.close();
  });

  it("does not run further actions in the same step after being blocked, and merges both providers", async () => {
    const t = await setup([tool(
      { name: "list_emails", args: { provider: "google" } },
      { name: "list_emails", args: { provider: "microsoft" } },
      { name: "remember", args: { kind: "fact", text: "Likes tea" } },
    )]);
    const blocked = (await t.turn("Check both of my inboxes")).body;
    assert.deepEqual(blocked.connection.providers.map((p: any) => p.id), ["google", "microsoft"]);
    assert.equal(t.db.sophiaMemory.rows.length, 0);
    await t.app.close();
  });

  it("says honestly when the server cannot connect accounts", async () => {
    const t = await setup([tool({ name: "list_emails" })], { ...CONFIG, enabled: false });
    const res = (await t.turn("Read my emails")).body;
    assert.equal(res.connection.reason, "unavailable");
    assert.deepEqual(res.connection.providers, []);
    assert.match(res.reply, /isn't available on this server/);
    assert.equal(t.settled[0]!.status, "refunded");
    await t.app.close();
  });

  it("reads email normally and charges normally when an account is connected", async () => {
    const t = await setup([tool({ name: "list_emails" }), finish("Your inbox is empty.")]);
    await t.connect("google");
    const res = (await t.turn("Read my emails")).body;
    assert.equal(res.reply, "Your inbox is empty.");
    assert.equal(res.connection, undefined);
    assert.equal(t.settled[0]!.status, "settled");
    await t.app.close();
  });
});
