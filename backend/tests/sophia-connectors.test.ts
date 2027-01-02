import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import {
  accessToken,
  buildAuthorizeUrl,
  buildRfc822,
  createConnectState,
  googleEventBody,
  graphEventBody,
  listAccounts,
  listEmails,
  parseConnectState,
  pickProvider,
  pkceChallenge,
  pkcePair,
  saveAccount,
  validateOutgoing,
  ConnectorError,
  type ConnectorConfig,
  type ConnectorDeps,
} from "../src/sophia-connectors.js";
import { parseToolArguments, CLIENT_TOOL_NAMES, SERVER_TOOL_NAMES } from "../src/sophia-tools.js";

const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const CONFIG: ConnectorConfig = {
  enabled: true,
  redirectUri: "https://api.example.com/sophia/connections/callback",
  tenant: "common",
  google: { clientId: "gid", clientSecret: "gsecret" },
  microsoft: { clientId: "mid", clientSecret: "msecret" },
};

type Row = Record<string, unknown>;
function accountsTable(rows: Row[] = []) {
  const match = (row: Row, where: Row = {}) => Object.entries(where).every(([key, value]) => row[key] === value);
  return {
    rows,
    findMany: async (args: { where?: Row }) => rows.filter((row) => match(row, args.where)),
    findFirst: async (args: { where?: Row }) => rows.find((row) => match(row, args.where)) ?? null,
    upsert: async (args: { where: { userId_provider: Row }; create: Row; update: Row }) => {
      const row = rows.find((entry) => match(entry, args.where.userId_provider));
      if (row) return Object.assign(row, args.update);
      const created = { id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), status: "connected", ...args.create };
      rows.push(created);
      return created;
    },
    update: async (args: { where: Row; data: Row }) => Object.assign(rows.find((row) => match(row, args.where))!, args.data),
    deleteMany: async (args: { where: Row }) => {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i -= 1) if (match(rows[i]!, args.where)) rows.splice(i, 1);
      return { count: before - rows.length };
    },
  };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const idToken = (email: string) => `x.${Buffer.from(JSON.stringify({ email })).toString("base64url")}.y`;

describe("OAuth state and PKCE", () => {
  it("makes an RFC 7636 S256 pair", () => {
    const { verifier, challenge } = pkcePair();
    assert.ok(verifier.length >= 43 && verifier.length <= 128);
    assert.equal(challenge, pkceChallenge(verifier));
    assert.equal(challenge.length, 43);
    assert.match(challenge, /^[A-Za-z0-9_-]+$/);
    assert.notEqual(pkcePair().verifier, verifier);
  });

  it("round-trips an encrypted state and rejects tampering, expiry and the wrong key", () => {
    const state = createConnectState({ userId: "u1", provider: "google", verifier: "v".repeat(50), now: 1_000 }, KEY);
    assert.equal(state.includes("v".repeat(10)), false, "the verifier is not readable in the URL");
    assert.equal(parseConnectState(state, KEY, 2_000)?.userId, "u1");
    assert.equal(parseConnectState(state, KEY, 1_000 + 11 * 60_000), null);
    assert.equal(parseConnectState(`${state.slice(0, -2)}AA`, KEY, 2_000), null);
    assert.equal(parseConnectState(state, KEY.replace("0", "f"), 2_000), null);
    assert.equal(parseConnectState("garbage", KEY), null);
  });

  it("builds authorize URLs with PKCE, offline access and the scopes", () => {
    const google = new URL(buildAuthorizeUrl("google", CONFIG, "S", "C"));
    assert.equal(google.origin + google.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
    assert.equal(google.searchParams.get("code_challenge_method"), "S256");
    assert.equal(google.searchParams.get("code_challenge"), "C");
    assert.equal(google.searchParams.get("access_type"), "offline");
    // Default: Calendar only (Gmail stays off until SOPHIA_GOOGLE_GMAIL_ENABLED=true).
    assert.equal(google.searchParams.get("scope"), "openid email https://www.googleapis.com/auth/calendar.events");
    assert.equal(google.searchParams.get("redirect_uri"), CONFIG.redirectUri);
    const ms = new URL(buildAuthorizeUrl("microsoft", CONFIG, "S", "C"));
    assert.equal(ms.hostname, "login.microsoftonline.com");
    assert.match(ms.searchParams.get("scope")!, /offline_access.*Mail\.Send.*Calendars\.ReadWrite/);
    assert.throws(() => buildAuthorizeUrl("google", { ...CONFIG, google: null }, "S", "C"), ConnectorError);
    assert.throws(() => buildAuthorizeUrl("google", { ...CONFIG, redirectUri: null }, "S", "C"), ConnectorError);
  });
});

describe("token storage", () => {
  it("encrypts tokens at rest, refreshes when expired and rotates refresh tokens", async () => {
    const table = accountsTable();
    const calls: string[] = [];
    const deps: ConnectorDeps = {
      db: { sophiaConnectedAccount: table as never },
      key: KEY,
      config: CONFIG,
      fetch: async (url, init) => {
        calls.push(`${url} ${String(init?.body ?? "")}`);
        return json({ access_token: "fresh-access", refresh_token: "rotated-refresh", expires_in: 3600 });
      },
    };
    await saveAccount(deps, "u1", "microsoft", { accessToken: "old-access", refreshToken: "secret-refresh", expiresAt: new Date(Date.now() - 1000), scopes: ["Mail.Send"], email: "a@b.com" });
    const stored = JSON.stringify(table.rows);
    assert.equal(stored.includes("secret-refresh"), false);
    assert.equal(stored.includes("old-access"), false);
    assert.equal(await accessToken(deps, "u1", "microsoft"), "fresh-access");
    assert.match(calls[0]!, /grant_type=refresh_token/);
    assert.match(calls[0]!, /refresh_token=secret-refresh/);
    assert.equal(JSON.stringify(table.rows).includes("rotated-refresh"), false);
    // Cached now: no second refresh.
    assert.equal(await accessToken(deps, "u1", "microsoft"), "fresh-access");
    assert.equal(calls.length, 1);
  });

  it("marks the account for reconnect on invalid_grant and explains not-connected", async () => {
    const table = accountsTable();
    const deps: ConnectorDeps = { db: { sophiaConnectedAccount: table as never }, key: KEY, config: CONFIG, fetch: async () => json({ error: "invalid_grant" }, 400) };
    await saveAccount(deps, "u1", "google", { accessToken: "a", refreshToken: "r", expiresAt: new Date(0), scopes: [], email: null });
    await assert.rejects(accessToken(deps, "u1", "google"), (error: unknown) => error instanceof ConnectorError && error.code === "reconnect");
    assert.equal(table.rows[0]!.status, "reconnect");
    await assert.rejects(pickProvider(deps, "u2", undefined, "mail"), (error: unknown) => error instanceof ConnectorError && error.code === "not_connected" && /Settings > Connected apps/.test(error.message));
  });

  it("treats a missing table as no accounts instead of crashing", async () => {
    assert.deepEqual(await listAccounts({ db: {}, key: KEY, config: CONFIG }, "u1"), []);
    const missing = { findMany: async () => { throw new Error('The table `public.SophiaConnectedAccount` does not exist in the current database.'); } };
    assert.deepEqual(await listAccounts({ db: { sophiaConnectedAccount: missing as never }, key: KEY, config: CONFIG }, "u1"), []);
  });
});

describe("mail and calendar", () => {
  it("lists Gmail messages with metadata", async () => {
    const table = accountsTable();
    const deps: ConnectorDeps = {
      db: { sophiaConnectedAccount: table as never }, key: KEY, config: CONFIG,
      fetch: async (url) => {
        if (url.includes("/messages?")) return json({ messages: [{ id: "m1" }] });
        return json({ id: "m1", snippet: "Lunch?", labelIds: ["UNREAD"], payload: { headers: [{ name: "From", value: "Ada <ada@x.com>" }, { name: "Subject", value: "Hi" }, { name: "Date", value: "Sat, 05 Dec 2026 10:00:00 +0000" }] } });
      },
    };
    await saveAccount(deps, "u1", "google", { accessToken: "a", refreshToken: "r", expiresAt: new Date(Date.now() + 3_600_000), scopes: ["https://www.googleapis.com/auth/gmail.readonly"], email: "me@x.com" });
    const mails = await listEmails(deps, "u1", { unreadOnly: true });
    assert.deepEqual(mails[0], { id: "google:m1", provider: "google", from: "Ada <ada@x.com>", subject: "Hi", date: "2026-12-05T10:00:00.000Z", snippet: "Lunch?", unread: true });
  });

  it("builds a safe RFC 822 message and validates recipients", () => {
    const raw = Buffer.from(buildRfc822({ to: ["a@x.com"], cc: [], subject: "Hi\r\nBcc: evil@x.com", body: "مرحبا" }), "base64url").toString("utf8");
    assert.doesNotMatch(raw, /\r\nBcc:/);
    assert.match(raw, /Subject: Hi Bcc: evil@x.com/);
    assert.match(raw, /charset=UTF-8/);
    assert.throws(() => validateOutgoing({ to: ["not-an-email"], subject: "x", body: "y" }), ConnectorError);
  });

  it("maps events to Google and Graph bodies in the person's time zone", () => {
    const google = googleEventBody({ title: "Coffee", start: "2026-12-06T12:00:00Z", end: "2026-12-06T13:00:00Z", timeZone: "Asia/Amman", attendees: ["a@x.com", "bad"] });
    assert.deepEqual(google.start, { dateTime: "2026-12-06T15:00:00", timeZone: "Asia/Amman" });
    assert.deepEqual(google.attendees, [{ email: "a@x.com" }]);
    const graph = graphEventBody({ title: "Coffee", start: "2026-12-06T15:00:00", end: "2026-12-06T16:00:00", timeZone: "Asia/Amman" });
    assert.deepEqual(graph.start, { dateTime: "2026-12-06T15:00:00", timeZone: "Asia/Amman" });
  });

  it("registers mail tools on the server and confirm-gated tools on the phone", () => {
    for (const name of ["list_emails", "read_email", "draft_email"] as const) assert.ok(SERVER_TOOL_NAMES.includes(name));
    for (const name of ["send_email", "create_event", "update_event", "list_events", "find_free_time"] as const) assert.ok(CLIENT_TOOL_NAMES.includes(name));
    assert.equal(parseToolArguments("send_email", JSON.stringify({ to: ["ada@x.com"], subject: "Hi", body: "Hello" })).ok, true);
    assert.equal(parseToolArguments("send_email", JSON.stringify({ to: ["nope"], subject: "Hi", body: "Hello" })).ok, false);
    assert.equal(parseToolArguments("create_event", JSON.stringify({ title: "Gym", start: "2026-12-06T17:00:00+03:00", end: "2026-12-06T18:00:00+03:00" })).ok, true);
    assert.equal(parseToolArguments("find_free_time", JSON.stringify({ from: "2026-12-06T12:00:00+03:00", to: "2026-12-06T18:00:00+03:00", day_start: "9am" })).ok, false);
  });
});

describe("connections routes", () => {
  async function routeApp(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>) {
    process.env.DATABASE_URL ??= "postgresql://x:x@127.0.0.1:5/x";
    process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
    process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
    process.env.TOTP_ENCRYPTION_KEY ??= KEY;
    process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
    const { sophiaConnectionsRoutes } = await import("../src/routes/sophia-connections.js");
    const table = accountsTable();
    const app = Fastify({ logger: false });
    await app.register(sophiaConnectionsRoutes, {
      requireUser: async () => ({ sub: "u1", username: "richard", sessionId: "s", expiresAt: new Date(Date.now() + 60_000) }) as never,
      db: { sophiaConnectedAccount: table },
      config: CONFIG,
      fetch: fetchImpl,
      encryptionKey: KEY,
    });
    return { app, table };
  }

  it("starts, completes the callback with PKCE, deep-links back and disconnects", async () => {
    const tokenBodies: string[] = [];
    const { app, table } = await routeApp(async (url, init) => {
      if (url.includes("oauth2.googleapis.com/token")) { tokenBodies.push(String(init?.body)); return json({ access_token: "acc", refresh_token: "ref", expires_in: 3600, scope: "email https://www.googleapis.com/auth/gmail.readonly", id_token: idToken("me@gmail.com") }); }
      if (url.includes("/revoke")) return json({});
      return json({}, 404);
    });
    const list = (await app.inject({ method: "GET", url: "/sophia/connections" })).json();
    assert.equal(list.providers[0].configured, true);
    assert.equal(list.providers[0].connected, false);
    const start = (await app.inject({ method: "POST", url: "/sophia/connections/google/start" })).json();
    const authorize = new URL(start.url);
    const state = authorize.searchParams.get("state")!;
    const challenge = authorize.searchParams.get("code_challenge")!;
    const callback = await app.inject({ method: "GET", url: `/sophia/connections/callback?code=abc&state=${encodeURIComponent(state)}` });
    assert.equal(callback.statusCode, 200);
    assert.match(String(callback.headers["content-type"]), /text\/html/);
    assert.equal(callback.headers.location, undefined);
    assert.ok(callback.body.includes('href="com.sophia.messenger://connected-apps?provider=google&amp;status=connected"'));
    assert.ok(callback.body.includes("Connected"));
    assert.equal(callback.body.includes("refresh_token"), false);
    assert.equal(callback.body.includes(state), false);
    const verifier = new URLSearchParams(tokenBodies[0]!).get("code_verifier")!;
    assert.equal(pkceChallenge(verifier), challenge);
    assert.equal(table.rows[0]!.accountEmail, "me@gmail.com");
    assert.equal(JSON.stringify(table.rows).includes("\"ref\""), false);
    const bad = await app.inject({ method: "GET", url: "/sophia/connections/callback?code=abc&state=forged" });
    assert.equal(bad.statusCode, 200);
    assert.ok(bad.body.includes('href="com.sophia.messenger://connected-apps?status=error&amp;reason=expired"'));
    assert.ok(bad.body.includes("Not connected"));
    const off = (await app.inject({ method: "DELETE", url: "/sophia/connections/google" })).json();
    assert.deepEqual(off, { removed: true, revoked: true });
    assert.equal(table.rows.length, 0);
    const send = await app.inject({ method: "POST", url: "/sophia/connections/mail/send", payload: { to: ["a@x.com"], subject: "s", body: "b" } });
    assert.equal(send.statusCode, 409);
    assert.equal(send.json().code, "not_connected");
    await app.close();
  });
});

describe("Connected apps diagnostics and resilience", () => {
  it("preserves existing refresh token on reconnect when provider omits refresh_token", async () => {
    const table = accountsTable();
    const deps: ConnectorDeps = { db: { sophiaConnectedAccount: table }, key: KEY, config: CONFIG };
    await saveAccount(deps, "u1", "google", {
      accessToken: "acc1",
      refreshToken: "ref1",
      expiresAt: new Date(Date.now() + 3600_000),
      scopes: ["openid"],
      email: "user@example.com",
    });
    const updated = await saveAccount(deps, "u1", "google", {
      accessToken: "acc2",
      refreshToken: null,
      expiresAt: new Date(Date.now() + 3600_000),
      scopes: ["openid"],
      email: "user@example.com",
    });
    assert.equal(updated.email, "user@example.com");
    assert.equal(table.rows.length, 1);
  });

  it("reports schema_missing clearly on saveAccount and GET /sophia/connections", async () => {
    const missing = {
      findMany: async () => { throw new Error('The table `public.SophiaConnectedAccount` does not exist in the current database.'); },
      findFirst: async () => { throw new Error('The table `public.SophiaConnectedAccount` does not exist in the current database.'); },
      upsert: async () => { throw new Error('The table `public.SophiaConnectedAccount` does not exist in the current database.'); },
      update: async () => { throw new Error('The table `public.SophiaConnectedAccount` does not exist in the current database.'); },
      deleteMany: async () => ({ count: 0 }),
    };
    const deps: ConnectorDeps = { db: { sophiaConnectedAccount: missing }, key: KEY, config: CONFIG };
    await assert.rejects(
      () => saveAccount(deps, "u1", "google", {
        accessToken: "acc",
        refreshToken: "ref",
        expiresAt: new Date(Date.now() + 3600_000),
        scopes: [],
        email: null,
      }),
      (err: unknown) => err instanceof ConnectorError && err.code === "schema_missing",
    );

    const { sophiaConnectionsRoutes } = await import("../src/routes/sophia-connections.js");
    const app = Fastify();
    await app.register(sophiaConnectionsRoutes, {
      requireUser: async () => ({ sub: "u1", username: "richard" }) as never,
      db: { sophiaConnectedAccount: missing },
      config: CONFIG,
      encryptionKey: KEY,
    });
    const res = await app.inject({ method: "GET", url: "/sophia/connections" });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.schemaReady, false);
    assert.equal(body.redirectUri, CONFIG.redirectUri);
  });

  it("propagates OAuth provider error details on callback redirect", async () => {
    const { sophiaConnectionsRoutes } = await import("../src/routes/sophia-connections.js");
    const app = Fastify();
    await app.register(sophiaConnectionsRoutes, {
      requireUser: async () => ({ sub: "u1", username: "richard" }) as never,
      db: { sophiaConnectedAccount: accountsTable() },
      config: CONFIG,
      encryptionKey: KEY,
      fetch: async () => json({ error: "invalid_client" }, 401),
    });
    const state = createConnectState({ userId: "u1", provider: "google", verifier: "v".repeat(50) }, KEY);
    const res = await app.inject({
      method: "GET",
      url: `/sophia/connections/callback?code=abc&state=${encodeURIComponent(state)}`,
    });
    assert.equal(res.statusCode, 200);
    const href = /href="([^"]+)"/.exec(res.body)![1]!.replace(/&amp;/g, "&");
    const location = new URL(href);
    assert.equal(location.protocol, "com.sophia.messenger:");
    assert.equal(location.searchParams.get("status"), "error");
    assert.equal(location.searchParams.get("reason"), "provider_error");
    assert.equal(location.searchParams.get("detail"), "invalid_client");
  });
});
