import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import {
  accessToken,
  buildAuthorizeUrl,
  createConnectState,
  disconnect,
  listAccounts,
  listEmails,
  listEvents,
  parseConnectState,
  saveAccount,
  ConnectorError,
  type ConnectorConfig,
  type ConnectorDeps,
} from "../src/sophia-connectors.js";

const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const BASE: ConnectorConfig = {
  enabled: true,
  redirectUri: "https://api.example.com/sophia/connections/callback",
  tenant: "common",
  google: { clientId: "gid", clientSecret: "gsecret" },
  microsoft: null,
};
const CAL = "https://www.googleapis.com/auth/calendar.events";
const READ = "https://www.googleapis.com/auth/gmail.readonly";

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
const scopeOf = (target: "google" | "gmail" | "microsoft", config: ConnectorConfig) =>
  new URL(buildAuthorizeUrl(target, config, "S", "C")).searchParams.get("scope")!;
const clientOf = (target: "google" | "gmail", config: ConnectorConfig) =>
  new URL(buildAuthorizeUrl(target, config, "S", "C")).searchParams.get("client_id");

describe("Google scope split", () => {
  it("asks only for Calendar by default, even with a Gmail client configured", () => {
    assert.equal(scopeOf("google", BASE), `openid email ${CAL}`);
    const withMail = { ...BASE, googleMail: { clientId: "mail", clientSecret: "s" } };
    assert.equal(scopeOf("google", withMail), `openid email ${CAL}`);
    assert.throws(() => buildAuthorizeUrl("gmail", withMail, "S", "C"), (e: unknown) => e instanceof ConnectorError && e.code === "not_configured");
  });

  it("asks for Gmail and Calendar together when Gmail is enabled on the same client", () => {
    const cfg = { ...BASE, gmailEnabled: true };
    const scope = scopeOf("google", cfg);
    assert.match(scope, /gmail\.readonly/);
    assert.match(scope, /gmail\.compose/);
    assert.match(scope, /calendar\.events/);
  });

  it("keeps Gmail and Calendar apart when they use different clients", () => {
    const cfg: ConnectorConfig = {
      ...BASE,
      gmailEnabled: true,
      googleCalendar: { clientId: "cal-client", clientSecret: "c" },
      googleMail: { clientId: "mail-client", clientSecret: "m" },
    };
    assert.equal(scopeOf("google", cfg), `openid email ${CAL}`);
    assert.equal(clientOf("google", cfg), "cal-client");
    assert.equal(scopeOf("gmail", cfg), `openid email ${READ} https://www.googleapis.com/auth/gmail.compose`);
    assert.equal(clientOf("gmail", cfg), "mail-client");
    const state = createConnectState({ userId: "u1", provider: "gmail", verifier: "v".repeat(50) }, KEY);
    assert.equal(parseConnectState(state, KEY)?.provider, "gmail");
  });

  it("stores a separate Gmail grant apart and uses each client to refresh", async () => {
    const cfg: ConnectorConfig = {
      ...BASE,
      gmailEnabled: true,
      googleCalendar: { clientId: "cal-client", clientSecret: "c" },
      googleMail: { clientId: "mail-client", clientSecret: "m" },
    };
    const table = accountsTable();
    const refreshClients: string[] = [];
    const calls: string[] = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      calls.push(url);
      if (url.includes("oauth2.googleapis.com/token")) {
        refreshClients.push(new URLSearchParams(String(init?.body)).get("client_id")!);
        return json({ access_token: "fresh", expires_in: 3600 });
      }
      if (url.includes("gmail.googleapis.com")) return json({ messages: [] });
      if (url.includes("calendar/v3")) return json({ items: [] });
      if (url.includes("/revoke")) return json({});
      return json({}, 404);
    };
    const deps: ConnectorDeps = { db: { sophiaConnectedAccount: table as never }, key: KEY, config: cfg, fetch: fetchImpl };
    const past = new Date(Date.now() - 60_000);
    await saveAccount(deps, "u1", "google", { accessToken: "cal", refreshToken: "cal-r", expiresAt: past, scopes: ["openid", "email", CAL], email: "me@example.com" });
    await saveAccount(deps, "u1", "gmail", { accessToken: "mail", refreshToken: "mail-r", expiresAt: past, scopes: ["openid", "email", READ], email: "me@example.com" });
    assert.deepEqual(table.rows.map((row) => row.provider).sort(), ["google", "google_mail"]);
    const accounts = await listAccounts(deps, "u1");
    assert.equal(accounts.length, 2);
    assert.deepEqual(accounts.map((a) => [a.provider, a.storeKey, a.mail, a.calendar]).sort(), [["google", "google", false, true], ["google", "google_mail", true, false]].sort());

    await listEmails(deps, "u1", {});
    await listEvents(deps, "u1", "2027-01-01T00:00:00Z", "2027-01-02T00:00:00Z");
    assert.deepEqual(refreshClients.sort(), ["cal-client", "mail-client"]);

    const off = await disconnect(deps, "u1", "gmail");
    assert.equal(off.removed, true);
    assert.deepEqual(table.rows.map((row) => row.provider), ["google"]);
    await accessToken(deps, "u1", "google", "calendar");
  });

  it("lists Gmail as its own row and connects it through the callback", async () => {
    process.env.DATABASE_URL ??= "postgresql://x:x@127.0.0.1:5/x";
    process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
    process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
    process.env.TOTP_ENCRYPTION_KEY ??= KEY;
    process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
    const { sophiaConnectionsRoutes } = await import("../src/routes/sophia-connections.js");
    const cfg: ConnectorConfig = {
      ...BASE,
      gmailEnabled: true,
      googleCalendar: { clientId: "cal-client", clientSecret: "c" },
      googleMail: { clientId: "mail-client", clientSecret: "m" },
    };
    const table = accountsTable();
    const tokenClients: string[] = [];
    const app = Fastify({ logger: false });
    await app.register(sophiaConnectionsRoutes, {
      requireUser: async () => ({ sub: "u1", username: "richard", sessionId: "s", expiresAt: new Date(Date.now() + 60_000) }) as never,
      db: { sophiaConnectedAccount: table },
      config: cfg,
      fetch: async (url, init) => {
        if (url.includes("oauth2.googleapis.com/token")) {
          tokenClients.push(new URLSearchParams(String(init?.body)).get("client_id")!);
          return json({ access_token: "acc", refresh_token: "ref", expires_in: 3600, scope: `openid email ${READ}` });
        }
        return json({}, 404);
      },
      encryptionKey: KEY,
    });
    let list = (await app.inject({ method: "GET", url: "/sophia/connections" })).json();
    assert.deepEqual(list.providers.map((p: { id: string; label: string }) => [p.id, p.label]), [["google", "Google Calendar"], ["gmail", "Gmail"], ["microsoft", "Microsoft (Outlook mail and calendar)"]]);
    const start = (await app.inject({ method: "POST", url: "/sophia/connections/gmail/start" })).json();
    const state = new URL(start.url).searchParams.get("state")!;
    const cb = await app.inject({ method: "GET", url: `/sophia/connections/callback?code=abc&state=${encodeURIComponent(state)}` });
    assert.equal(cb.statusCode, 200);
    assert.deepEqual(tokenClients, ["mail-client"]);
    assert.deepEqual(table.rows.map((row) => row.provider), ["google_mail"]);
    list = (await app.inject({ method: "GET", url: "/sophia/connections" })).json();
    assert.equal(list.providers.find((p: { id: string }) => p.id === "gmail").connected, true);
    assert.equal(list.providers.find((p: { id: string }) => p.id === "google").connected, false);
    await app.close();
  });

  it("labels the Google row Calendar-only while Gmail is off", async () => {
    const { sophiaConnectionsRoutes } = await import("../src/routes/sophia-connections.js");
    const app = Fastify({ logger: false });
    await app.register(sophiaConnectionsRoutes, {
      requireUser: async () => ({ sub: "u1", username: "richard", sessionId: "s", expiresAt: new Date(Date.now() + 60_000) }) as never,
      db: { sophiaConnectedAccount: accountsTable() },
      config: BASE,
      encryptionKey: KEY,
    });
    const list = (await app.inject({ method: "GET", url: "/sophia/connections" })).json();
    assert.equal(list.providers[0].label, "Google Calendar");
    assert.equal(list.providers.length, 2);
    await app.close();
  });
});
