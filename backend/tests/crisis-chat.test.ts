import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import type { ModelStep } from "../src/sophia-agent-loop.js";
import { CLOUD_SOPHIA_CONSENT_VERSION, CLOUD_SOPHIA_PURPOSE } from "../src/cloud-sophia-policy.js";
import type { ChatMessage } from "../src/sophia-model.js";
import { MemoryMediaStore } from "../src/sophia-media.js";

const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function scripted(steps: Array<ModelStep | Error>) {
  const seen: ChatMessage[][] = [];
  const toolsSeen: number[] = [];
  return {
    seen,
    toolsSeen,
    complete: async (messages: ChatMessage[], tools: unknown[]) => {
      seen.push(messages.map((message) => ({ ...message })) as ChatMessage[]);
      toolsSeen.push(tools.length);
      const next = steps.shift();
      if (!next) throw new Error("model script exhausted");
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

const final = (reply: string, extra: Record<string, unknown> = {}): ModelStep => ({ text: JSON.stringify({ reply, ...extra }), toolCalls: [] });

// ---------------------------------------------------------------------------
// Route integration with an in-memory database.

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

async function chatApp(steps: Array<ModelStep | Error>, extra: { consent?: boolean; classifier?: ((input: { text: string }) => Promise<"none" | "concern" | "imminent" | null>) | null } = {}) {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= KEY;
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  const { sophiaChatRoutes } = await import("../src/routes/sophia-chat.js");
  const db = fakeDb() as Record<string, unknown>;
  if (extra.consent === false) db.cloudSophiaConsent = { findFirst: async () => null };
  const model = scripted(steps);
  const app = Fastify({ logger: false });
  await app.register(sophiaChatRoutes, {
    requireUser: async () => ({ sub: "user-1", username: "richard", sessionId: "s", expiresAt: new Date(Date.now() + 60_000) }) as never,
    db: db as never,
    complete: model.complete,
    modelConfig: { apiKey: "", baseUrl: "https://api.x.ai/v1" },
    mediaProvider: null,
    mediaStore: new MemoryMediaStore(),
    encryptionKey: KEY,
    search: { provider: "off" },
    crisisClassifier: extra.classifier ?? null,
  });
  return { app, db, model };
}

const post = (app: Awaited<ReturnType<typeof chatApp>>["app"], url: string, payload: unknown) =>
  app.inject({ method: "POST", url, headers: { "content-type": "application/json" }, payload: payload as Record<string, unknown> });

describe("crisis safety in Sophia/Oscar chat", () => {
  it("adds strict safety instructions, disables tools, and returns a support card that survives reopening", async () => {
    const { app, model } = await chatApp([final("I'm really glad you told me. I'm here with you.")]);
    const res = await post(app, "/sophia/chat/turn", { text: "I don't want to live anymore, thinking of suicide", appState: { character: "oscar" } });
    assert.equal(res.statusCode, 200, res.body);
    const body = res.json();
    assert.equal(body.reply, "I'm really glad you told me. I'm here with you.");
    assert.equal(body.crisis?.detected, true);
    assert.equal(body.crisis.severity, "concern");
    assert.ok(body.crisis.helplines.some((h: { contact: string }) => h.contact === "911"));
    assert.ok(body.crisis.helplines.some((h: { contact: string }) => h.contact === "+962 7 9544 0416"));
    const system = model.seen[0]!.find((m) => m.role === "system")!.content as string;
    assert.match(system, /SAFETY PRIORITY/);
    assert.match(system, /You are Oscar/);
    assert.match(system, /not a substitute for professional help/);
    assert.equal(model.toolsSeen[0], 0);

    const history = await app.inject({ method: "GET", url: `/sophia/conversations/${body.conversationId}/messages` });
    const lines = history.json().messages as Array<{ role: string; crisis?: { detected: boolean; severity: string } }>;
    const reply = lines.find((l) => l.role === "sophia")!;
    assert.equal(reply.crisis?.detected, true);
    assert.equal(reply.crisis?.severity, "concern");
    await app.close();
  });

  it("returns an Arabic card for Arabic dialect crisis messages", async () => {
    const { app } = await chatApp([final("أنا معك.")]);
    const res = await post(app, "/sophia/chat/turn", { text: "رح انتحر الليلة" });
    const body = res.json();
    assert.equal(body.crisis?.severity, "imminent");
    assert.equal(body.crisis?.lang, "ar");
    assert.match(body.crisis.title, /[\u0600-\u06FF]/);
    await app.close();
  });

  it("never leaves a person in crisis with an error when the model fails", async () => {
    const { app } = await chatApp([new Error("upstream down"), new Error("upstream down"), new Error("upstream down"), new Error("upstream down")]);
    const res = await post(app, "/sophia/chat/turn", { text: "I want to kill myself tonight" });
    assert.equal(res.statusCode, 200, res.body);
    const body = res.json();
    assert.equal(body.crisis?.severity, "imminent");
    assert.equal(body.failure, null);
    assert.ok(!String(body.reply).includes("couldn't reach my brain"));
    assert.ok(String(body.reply).includes("911"));
    await app.close();
  });

  it("gives the fixed safety message and card without cloud consent", async () => {
    const { app } = await chatApp([], { consent: false });
    const res = await post(app, "/sophia/chat/turn", { text: "ما بدي أعيش" });
    assert.equal(res.statusCode, 200, res.body);
    const body = res.json();
    assert.equal(body.crisis?.detected, true);
    assert.equal(body.crisis?.lang, "ar");
    assert.ok(String(body.reply).includes("911"));
    await app.close();
  });

  it("uses the model check for ambiguous distress and leaves ordinary chat alone", async () => {
    let checked = 0;
    const { app } = await chatApp([final("I'm here. Tell me more."), final("Sure, here is a joke.")], {
      classifier: async () => { checked += 1; return "concern"; },
    });
    const amb = await post(app, "/sophia/chat/turn", { text: "I can't go on like this anymore, nobody would care" });
    assert.equal(amb.json().crisis?.severity, "concern");
    assert.equal(checked, 1);
    const ordinary = await post(app, "/sophia/chat/turn", { text: "tell me a joke", conversationId: amb.json().conversationId });
    assert.equal(ordinary.json().crisis, null);
    assert.equal(checked, 1);
    await app.close();
  });

  it("does not flag idioms", async () => {
    const { app, model } = await chatApp([final("Traffic in Amman is rough!")]);
    const res = await post(app, "/sophia/chat/turn", { text: "this traffic is killing me" });
    assert.equal(res.json().crisis, null);
    const system = model.seen[0]!.find((m) => m.role === "system")!.content as string;
    assert.doesNotMatch(system, /SAFETY PRIORITY/);
    await app.close();
  });
});
