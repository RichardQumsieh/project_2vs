import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, describe, it } from "node:test";
import Fastify from "fastify";
import {
  compareForAdminInbox,
  slaState,
  supportAdminIds,
  ticketReference,
  validateMessage,
  validateScreenshot,
} from "../src/support.js";
import { FAQ_CATEGORIES, FAQ_ENTRIES, SUPPORT_EMAIL, faqForLanguage } from "../src/support-faq.js";

type Mod = typeof import("../src/routes/support.js");
let supportRoutes: Mod["supportRoutes"];
let runSupportDigest: Mod["runSupportDigest"];

before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({ supportRoutes, runSupportDigest } = await import("../src/routes/support.js"));
});

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");

describe("support rules", () => {
  it("counts down the 72 hours only while the ticket waits on the admin", () => {
    const start = new Date("2027-01-01T00:00:00Z");
    const later = new Date("2027-01-02T00:00:00Z");
    const open = slaState({ status: "open", lastUserMessageAt: start }, later);
    assert.equal(open.remainingMs, 48 * 3600_000);
    assert.equal(open.overdue, false);
    const overdue = slaState({ status: "open", lastUserMessageAt: start }, new Date("2027-01-04T01:00:00Z"));
    assert.equal(overdue.overdue, true);
    assert.equal(slaState({ status: "awaiting_user", lastUserMessageAt: start }, later).remainingMs, null);
  });

  it("sorts open tickets by least time left, then awaiting, then resolved", () => {
    const d = (h: number) => new Date(Date.UTC(2027, 0, 1, h));
    const rows = [
      { id: "resolved", status: "resolved", lastUserMessageAt: d(0), updatedAt: d(9) },
      { id: "new", status: "open", lastUserMessageAt: d(5), updatedAt: d(5) },
      { id: "awaiting", status: "awaiting_user", lastUserMessageAt: d(1), updatedAt: d(6) },
      { id: "oldest", status: "open", lastUserMessageAt: d(1), updatedAt: d(1) },
    ];
    assert.deepEqual(rows.sort(compareForAdminInbox).map((row) => row.id), ["oldest", "new", "awaiting", "resolved"]);
  });

  it("validates messages and screenshots by their bytes", () => {
    assert.equal(validateMessage("short").ok, false);
    assert.equal(validateMessage("  My songs will not play.  ").ok, true);
    assert.equal(validateMessage("x".repeat(4001)).ok, false);
    const png = validateScreenshot(PNG);
    assert.equal(png.ok && png.value?.mime, "image/png");
    assert.equal(validateScreenshot(Buffer.from("<svg onload=alert(1)>").toString("base64")).ok, false);
    assert.equal(validateScreenshot("not base64!!").ok, false);
    assert.equal(validateScreenshot(undefined).ok, true);
  });

  it("parses admin allowlists and formats references", () => {
    assert.deepEqual([...supportAdminIds("abc123, def456", "def456 ghi789")], ["abc123", "def456", "ghi789"]);
    assert.equal(ticketReference(7), "S-0007");
  });
});

describe("FAQ content", () => {
  it("covers every requested category in English and Arabic", () => {
    const ids = FAQ_CATEGORIES.map((category) => category.id);
    assert.deepEqual(ids, ["account", "billing", "creation", "voice", "translation", "routines", "daily_you", "privacy", "safety", "updates"]);
    for (const id of ids) assert.ok(FAQ_ENTRIES.some((entry) => entry.category === id), id);
    for (const entry of FAQ_ENTRIES) {
      assert.ok(entry.question.en && entry.question.ar && entry.answer.en && entry.answer.ar, entry.id);
      assert.match(entry.question.ar + entry.answer.ar, /[\u0600-\u06FF]/, entry.id);
    }
  });

  it("uses the public support email and never the mistyped one", () => {
    assert.equal(SUPPORT_EMAIL, "sophia.app.team@gmail.com");
    const wrong = ["sophia", "team", "app"].join(".");
    for (const file of ["../src/support-faq.ts", "../../mobile/src/support-faq.ts", "../../mobile/src/i18n-support.ts"]) {
      assert.equal(readFileSync(new URL(file, import.meta.url), "utf8").includes(wrong), false, file);
    }
    assert.ok(faqForLanguage("en").entries.some((entry) => entry.answer.includes(SUPPORT_EMAIL)));
  });

  it("keeps the app copy of the FAQ identical to the server copy", () => {
    const strip = (text: string) => text.replace(/^\/\*\* Help center FAQ\. Keep identical[^\n]*\n/, "").trim();
    const backend = strip(readFileSync(new URL("../src/support-faq.ts", import.meta.url), "utf8"));
    const mobile = strip(readFileSync(new URL("../../mobile/src/support-faq.ts", import.meta.url), "utf8"));
    assert.equal(mobile, backend);
  });
});

// ---- in-memory database ----
type Row = Record<string, any>;

function memoryDb() {
  const tickets: Row[] = [];
  const messages: Row[] = [];
  const settings = new Map<string, string>();
  const users: Record<string, Row> = {
    alice1: { id: "alice1", username: "alice", displayName: "Alice", email: "alice@example.com", createdAt: new Date("2026-01-01"), lastActiveAt: null },
    admin01: { id: "admin01", username: "richard", displayName: "Richard", email: "admin@example.com", createdAt: new Date("2026-01-01"), lastActiveAt: null },
    bob123: { id: "bob123", username: "bob", displayName: null, email: "bob@example.com", createdAt: new Date("2026-01-01"), lastActiveAt: null },
  };
  let seq = 0;
  let clock = 0;
  const stamp = () => new Date(Date.UTC(2027, 0, 1, 0, 0, clock++));
  const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, value]) => {
    if (value && typeof value === "object" && !(value instanceof Date)) {
      if ("gte" in value) return row[key] >= value.gte;
      if ("lt" in value) return row[key] < value.lt;
      if ("not" in value) return row[key] !== value.not;
      if ("in" in value) return value.in.includes(row[key]);
    }
    return row[key] === value;
  });
  const withInclude = (ticket: Row, include?: Row) => {
    const out = { ...ticket };
    if (include?.messages) {
      let list = messages.filter((message) => message.ticketId === ticket.id).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      if (include.messages.orderBy?.createdAt === "desc") list = list.reverse();
      if (include.messages.take) list = list.slice(0, include.messages.take);
      out.messages = list.map((message) => ({ ...message }));
    }
    if (include?.user) out.user = { ...users[ticket.userId] };
    return out;
  };
  const db = {
    supportTicket: {
      count: async ({ where }: Row = {}) => tickets.filter((ticket) => matches(ticket, where)).length,
      create: async ({ data, include }: Row) => {
        const { messages: nested, ...rest } = data;
        const ticket = { id: "t" + (++seq), number: seq, sourceReportId: null, lastAdminReplyAt: null, resolvedAt: null, userReadAt: null, updatedAt: stamp(), createdAt: stamp(), lastUserMessageAt: stamp(), ...rest };
        tickets.push(ticket);
        for (const message of nested?.create ? [nested.create] : []) messages.push({ id: "m" + (++seq), ticketId: ticket.id, screenshotMime: null, screenshotBytes: null, ...message });
        return withInclude(ticket, include);
      },
      findMany: async ({ where, include }: Row) => tickets.filter((ticket) => matches(ticket, where)).map((ticket) => withInclude(ticket, include)),
      findFirst: async ({ where, include }: Row) => { const ticket = tickets.find((item) => matches(item, where)); return ticket ? withInclude(ticket, include) : null; },
      findUnique: async ({ where, include }: Row) => { const ticket = tickets.find((item) => item.id === where.id); return ticket ? withInclude(ticket, include) : null; },
      update: async ({ where, data, include }: Row) => {
        const ticket = tickets.find((item) => item.id === where.id)!;
        Object.assign(ticket, data, { updatedAt: stamp() });
        return withInclude(ticket, include);
      },
      groupBy: async () => {
        const map = new Map<string, number>();
        for (const ticket of tickets) map.set(ticket.status, (map.get(ticket.status) ?? 0) + 1);
        return [...map].map(([status, count]) => ({ status, _count: { _all: count } }));
      },
    },
    supportMessage: {
      count: async ({ where }: Row = {}) => messages.filter((message) => matches(message, where)).length,
      create: async ({ data }: Row) => { const message = { id: "m" + (++seq), screenshotMime: null, screenshotBytes: null, createdAt: stamp(), ...data }; messages.push(message); return message; },
      findUnique: async ({ where }: Row) => { const message = messages.find((item) => item.id === where.id); return message ? { ...message, ticket: { userId: tickets.find((ticket) => ticket.id === message.ticketId)!.userId } } : null; },
    },
    userUsageAccount: { findUnique: async () => ({ tier: "free", balanceCredits: 500 }) },
    user: { findMany: async ({ where }: Row) => Object.values(users).filter((user) => matches(user, where)) },
    appSetting: {
      findUnique: async ({ where }: Row) => settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null,
      upsert: async ({ where, create, update }: Row) => { settings.set(where.key, settings.has(where.key) ? update.value : create.value); },
    },
    pushDevice: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
  };
  return { db: db as any, tickets, messages };
}

async function build(options: { user?: string | null; complete?: any; configured?: boolean } = {}) {
  const memory = memoryDb();
  const pushes: any[] = [];
  const app = Fastify();
  let current = options.user === undefined ? "alice1" : options.user;
  await app.register(supportRoutes, {
    db: memory.db,
    adminIds: new Set(["admin01"]),
    notify: async (input) => { pushes.push(input); },
    requireUser: (async (_request: unknown, reply: any) => {
      if (!current) { reply.code(401).send({ error: "Unauthorized" }); return null; }
      return { sub: current, username: current };
    }) as any,
    modelConfig: () => ({ apiKey: options.configured === false ? undefined : "k", baseUrl: "https://api.x.ai/v1" }),
    complete: options.complete ?? (async () => ({ content: "Hi Alice, thanks for writing. Please update Sophia from You, then Check for updates.", mode: "real" })),
  });
  return { app, memory, pushes, as: (user: string | null) => { current = user; } };
}

describe("support tickets API", () => {
  it("creates a ticket with context, stores the screenshot, and notifies admins", async () => {
    const { app, memory, pushes } = await build();
    const response = await app.inject({ method: "POST", url: "/support/tickets", payload: { category: "updates", message: "The update button does nothing on my phone.", screenshot: PNG, language: "ar", appVersion: "1.0.0", appBuild: "84", device: "Pixel 8", platform: "android" } });
    assert.equal(response.statusCode, 201);
    const ticket = response.json().ticket;
    assert.equal(ticket.reference, "S-0001");
    assert.equal(ticket.status, "open");
    assert.equal(ticket.language, "ar");
    assert.equal(ticket.messages[0].hasScreenshot, true);
    assert.equal(memory.tickets[0].device, "Pixel 8");
    assert.equal(memory.tickets[0].type, "support");
    assert.deepEqual(pushes[0].userIds, ["admin01"]);
    assert.equal(pushes[0].kind, "support_admin");
  });

  it("rejects bad categories, short messages and fake images", async () => {
    const { app } = await build();
    assert.equal((await app.inject({ method: "POST", url: "/support/tickets", payload: { category: "nope", message: "Something is broken here." } })).statusCode, 400);
    assert.equal((await app.inject({ method: "POST", url: "/support/tickets", payload: { category: "voice", message: "hi" } })).statusCode, 400);
    assert.equal((await app.inject({ method: "POST", url: "/support/tickets", payload: { category: "voice", message: "Voice does not work.", screenshot: Buffer.from("GIF89a").toString("base64") } })).statusCode, 400);
    const signedOut = await build({ user: null });
    assert.equal((await signedOut.app.inject({ method: "POST", url: "/support/tickets", payload: { category: "voice", message: "Voice does not work." } })).statusCode, 401);
  });

  it("limits how many tickets one user can open per day", async () => {
    const { app } = await build();
    for (let i = 0; i < 5; i++) assert.equal((await app.inject({ method: "POST", url: "/support/tickets", payload: { category: "other", message: "Question number " + i + " about the app." } })).statusCode, 201);
    const limited = await app.inject({ method: "POST", url: "/support/tickets", payload: { category: "other", message: "One more question about the app." } });
    assert.equal(limited.statusCode, 429);
    assert.equal(limited.json().code, "ticket_limit");
  });

  it("keeps tickets private to their owner", async () => {
    const { app, as } = await build();
    const created = (await app.inject({ method: "POST", url: "/support/tickets", payload: { category: "account", message: "I cannot sign in with Google." } })).json().ticket;
    as("bob123");
    assert.equal((await app.inject({ method: "GET", url: "/support/tickets/" + created.id })).statusCode, 404);
    assert.equal((await app.inject({ method: "POST", url: "/support/tickets/" + created.id + "/messages", payload: { message: "hello" } })).statusCode, 404);
    assert.deepEqual((await app.inject({ method: "GET", url: "/support/tickets" })).json().tickets, []);
  });

  it("runs the admin reply flow: reply, user sees it, user replies, resolve, reopen", async () => {
    const { app, as, pushes } = await build();
    const created = (await app.inject({ method: "POST", url: "/support/tickets", payload: { category: "voice", message: "Hands-free stops listening.", language: "en" } })).json().ticket;
    as("admin01");
    const list = (await app.inject({ method: "GET", url: "/admin/support/tickets" })).json();
    assert.equal(list.tickets[0].reference, "S-0001");
    assert.ok(list.tickets[0].sla.remainingMs > 0);
    const replied = await app.inject({ method: "POST", url: "/admin/support/tickets/" + created.id + "/reply", payload: { message: "Thanks! Please allow microphone access and try again." } });
    assert.equal(replied.statusCode, 200);
    assert.equal(replied.json().ticket.status, "awaiting_user");
    assert.equal(replied.json().ticket.user.email, "alice@example.com");
    const replyPush = pushes.find((push) => push.kind === "support_reply");
    assert.deepEqual(replyPush.userIds, ["alice1"]);

    as("alice1");
    const mine = (await app.inject({ method: "GET", url: "/support/tickets" })).json().tickets[0];
    assert.equal(mine.unread, true);
    const thread = (await app.inject({ method: "GET", url: "/support/tickets/" + created.id })).json().ticket;
    assert.equal(thread.messages.length, 2);
    assert.equal((await app.inject({ method: "GET", url: "/support/tickets" })).json().tickets[0].unread, false);
    const userReply = await app.inject({ method: "POST", url: "/support/tickets/" + created.id + "/messages", payload: { message: "It is allowed but still stops." } });
    assert.equal(userReply.json().ticket.status, "open");

    as("admin01");
    assert.equal((await app.inject({ method: "POST", url: "/admin/support/tickets/" + created.id + "/status", payload: { action: "resolve" } })).json().ticket.status, "resolved");
    assert.equal((await app.inject({ method: "POST", url: "/admin/support/tickets/" + created.id + "/status", payload: { action: "reopen" } })).json().ticket.status, "open");
  });

  it("hides the admin inbox from non-admins", async () => {
    const { app } = await build();
    assert.equal((await app.inject({ method: "GET", url: "/admin/support/tickets" })).statusCode, 404);
    assert.equal((await app.inject({ method: "GET", url: "/admin/support/me" })).json().admin, false);
    assert.equal((await app.inject({ method: "POST", url: "/admin/support/tickets/x/draft", payload: {} })).statusCode, 404);
  });

  it("drafts a grounded reply in the user's language and never sends it", async () => {
    const calls: any[] = [];
    const { app, as, memory } = await build({ complete: async (input: any) => { calls.push(input); return { content: "مرحبًا، شكرًا لتواصلك معنا.", mode: "real" }; } });
    const created = (await app.inject({ method: "POST", url: "/support/tickets", payload: { category: "billing", message: "هل تم خصم رصيد بعد فشل الفيديو؟", language: "ar" } })).json().ticket;
    as("admin01");
    const response = await app.inject({ method: "POST", url: "/admin/support/tickets/" + created.id + "/draft", payload: {} });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().sent, false);
    assert.equal(response.json().language, "ar");
    const prompt = calls[0].messages.map((message: any) => message.content).join("\n");
    assert.match(prompt, /Arabic/);
    assert.match(prompt, /failed or is canceled charges nothing|الإنشاء الذي يفشل/);
    assert.match(prompt, /هل تم خصم رصيد/);
    assert.equal(memory.messages.length, 1);
  });

  it("returns an honest error when the AI is not configured or fails", async () => {
    const off = await build({ configured: false });
    const created = (await off.app.inject({ method: "POST", url: "/support/tickets", payload: { category: "other", message: "A question about something." } })).json().ticket;
    off.as("admin01");
    assert.equal((await off.app.inject({ method: "POST", url: "/admin/support/tickets/" + created.id + "/draft", payload: {} })).statusCode, 503);
    const failing = await build({ complete: async () => { throw new Error("upstream"); } });
    const second = (await failing.app.inject({ method: "POST", url: "/support/tickets", payload: { category: "other", message: "A question about something." } })).json().ticket;
    failing.as("admin01");
    assert.equal((await failing.app.inject({ method: "POST", url: "/admin/support/tickets/" + second.id + "/draft", payload: {} })).statusCode, 502);
  });

  it("serves screenshots only to the owner and admins", async () => {
    const { app, as, memory } = await build();
    await app.inject({ method: "POST", url: "/support/tickets", payload: { category: "updates", message: "Screenshot attached for the update bug.", screenshot: PNG } });
    const id = memory.messages[0].id;
    const own = await app.inject({ method: "GET", url: "/support/messages/" + id + "/screenshot" });
    assert.equal(own.statusCode, 200);
    assert.equal(own.headers["content-type"], "image/png");
    as("bob123");
    assert.equal((await app.inject({ method: "GET", url: "/support/messages/" + id + "/screenshot" })).statusCode, 404);
    as("admin01");
    assert.equal((await app.inject({ method: "GET", url: "/support/messages/" + id + "/screenshot" })).statusCode, 200);
  });
});

describe("support digest", () => {
  it("is skipped without SMTP, and sends once a day to admins when SMTP is configured", async () => {
    const { app, memory } = await build();
    await app.inject({ method: "POST", url: "/support/tickets", payload: { category: "other", message: "A question about something." } });
    assert.equal((await runSupportDigest({ db: memory.db, adminIds: new Set(["admin01"]), mailOn: () => false })).skipped, "smtp not configured");
    const sent: any[] = [];
    const first = await runSupportDigest({ db: memory.db, adminIds: new Set(["admin01"]), mailOn: () => true, send: async (message) => { sent.push(message); return { ok: true }; }, inboxUrl: "https://example.com/admin/support" });
    assert.equal(first.sent, 1);
    assert.match(sent[0].text, /S-0001/);
    assert.equal(sent[0].to, "admin@example.com");
    const second = await runSupportDigest({ db: memory.db, adminIds: new Set(["admin01"]), mailOn: () => true, send: async (message) => { sent.push(message); return { ok: true }; } });
    assert.equal(second.skipped, "already sent today");
  });
});
