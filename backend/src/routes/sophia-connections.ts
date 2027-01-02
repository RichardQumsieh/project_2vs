/**
 * Sophia connected apps routes.
 *
 *   GET    /sophia/connections                         providers and connected accounts
 *   POST   /sophia/connections/:provider/start         { url } to open in the in-app auth session
 *   GET    /sophia/connections/callback                OAuth redirect; shows a finish page that returns to the app
 *   DELETE /sophia/connections/:provider               disconnect (and revoke at Google)
 *   GET    /sophia/connections/calendar/events         ?from&to, every connected calendar
 *   POST   /sophia/connections/calendar/events         create (the phone confirmed first)
 *   PATCH  /sophia/connections/calendar/events/:id     update (the phone confirmed first)
 *   POST   /sophia/connections/mail/send               send (the phone confirmed first)
 */

import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { tryRecordAccountActivity } from "../account-activity-store.js";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { isSchemaMissing } from "../sophia-errors.js";
import { appReturnLink, renderConnectFinishPage } from "../integrations/connect-finish-page.js";
import { env } from "../env.js";
import {
  APP_RETURN_URL,
  buildAuthorizeUrl,
  CONNECTOR_PROVIDERS,
  ConnectorError,
  createConnectState,
  createEvent,
  disconnect,
  exchangeCode,
  isProvider,
  isConnectTarget,
  gmailIsSeparate,
  gmailConnectorEnabled,
  googleClientsShared,
  googleCalendarCredentials,
  googleMailCredentials,
  googleConnectScopes,
  GOOGLE_MAIL_STORE_KEY,
  listAccountsWithStatus,
  listEvents,
  parseConnectState,
  pkcePair,
  providerLabel,
  saveAccount,
  sendEmail,
  updateEvent,
  type ConnectorConfig,
  type ConnectorDeps,
  type FetchLike,
} from "../sophia-connectors.js";

export function liveConnectorConfig(): ConnectorConfig {
  const origin = env.API_PUBLIC_ORIGIN?.replace(/\/$/, "");
  return {
    enabled: env.SOPHIA_CONNECTED_APPS_ENABLED,
    redirectUri: env.SOPHIA_OAUTH_REDIRECT_URL ?? (origin ? `${origin}/sophia/connections/callback` : null),
    tenant: env.MS_OAUTH_TENANT,
    google: env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET ? { clientId: env.GOOGLE_OAUTH_CLIENT_ID, clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET } : null,
    microsoft: env.MS_OAUTH_CLIENT_ID && env.MS_OAUTH_CLIENT_SECRET ? { clientId: env.MS_OAUTH_CLIENT_ID, clientSecret: env.MS_OAUTH_CLIENT_SECRET } : null,
    googleCalendar: env.GOOGLE_CALENDAR_CLIENT_ID && env.GOOGLE_CALENDAR_CLIENT_SECRET
      ? { clientId: env.GOOGLE_CALENDAR_CLIENT_ID, clientSecret: env.GOOGLE_CALENDAR_CLIENT_SECRET }
      : null,
    googleMail: env.GOOGLE_MAIL_CLIENT_ID && env.GOOGLE_MAIL_CLIENT_SECRET
      ? { clientId: env.GOOGLE_MAIL_CLIENT_ID, clientSecret: env.GOOGLE_MAIL_CLIENT_SECRET }
      : null,
    gmailEnabled: env.SOPHIA_GOOGLE_GMAIL_ENABLED,
  };
}

export function connectorDeps(db: unknown, key: string, config: ConnectorConfig, fetchImpl?: FetchLike): ConnectorDeps {
  return { db: db as ConnectorDeps["db"], key, config, fetch: fetchImpl };
}

export function connectable(config: ConnectorConfig) {
  if (!config.enabled || !config.redirectUri) return [];
  return CONNECTOR_PROVIDERS.filter((provider) =>
    provider === "google"
      ? Boolean(googleCalendarCredentials(config) || (gmailConnectorEnabled(config) && googleMailCredentials(config)))
      : Boolean(config[provider]),
  );
}

/** Label of the "google" row, which depends on whether Gmail is requested together with Calendar. */
export function googleRowLabel(config: ConnectorConfig): string {
  if (!googleCalendarCredentials(config) && gmailConnectorEnabled(config)) return "Gmail";
  if (gmailConnectorEnabled(config) && googleClientsShared(config)) return "Google (Gmail and Calendar)";
  return "Google Calendar";
}

export type SophiaConnectionsOptions = {
  requireUser?: typeof requireUser;
  db?: unknown;
  config?: ConnectorConfig;
  fetch?: FetchLike;
  encryptionKey?: string;
  returnUrl?: string;
};

const eventSchema = z.object({
  provider: z.enum(["google", "microsoft"]).optional(),
  title: z.string().trim().min(1).max(250).optional(),
  start: z.string().max(40).optional(),
  end: z.string().max(40).optional(),
  timeZone: z.string().max(60).optional(),
  location: z.string().max(250).optional(),
  description: z.string().max(4000).optional(),
  attendees: z.array(z.string().max(200)).max(30).optional(),
  allDay: z.boolean().optional(),
}).strict();

const mailSchema = z.object({
  provider: z.enum(["google", "microsoft"]).optional(),
  to: z.array(z.string().max(200)).min(1).max(20),
  cc: z.array(z.string().max(200)).max(20).optional(),
  subject: z.string().max(250),
  body: z.string().max(20_000),
  replyToId: z.string().max(450).optional(),
}).strict();

function connectorFailure(reply: FastifyReply, error: unknown) {
  if (error instanceof ConnectorError) {
    const status = error.code === "invalid" ? 400 : error.code === "not_connected" || error.code === "reconnect" ? 409 : error.code === "not_configured" || error.code === "schema_missing" ? 503 : 502;
    return reply.code(status).send({ error: error.message, code: error.code });
  }
  throw error;
}

export async function sophiaConnectionsRoutes(app: FastifyInstance, opts: SophiaConnectionsOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const config = () => opts.config ?? liveConnectorConfig();
  const deps = () => connectorDeps(opts.db ?? prisma, opts.encryptionKey ?? env.TOTP_ENCRYPTION_KEY, config(), opts.fetch);
  const returnUrl = opts.returnUrl ?? APP_RETURN_URL;

  app.get("/sophia/connections", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const { accounts, schemaReady } = await listAccountsWithStatus(deps(), session.sub);
    const cfg = config();
    const ready = connectable(cfg);
    return {
      enabled: cfg.enabled,
      schemaReady,
      redirectUri: cfg.redirectUri,
      providers: CONNECTOR_PROVIDERS.flatMap((provider) => {
        const separateGmail = provider === "google" && gmailIsSeparate(cfg);
        const account = (provider === "google"
          ? accounts.find((entry) => entry.storeKey === "google")
            ?? (gmailIsSeparate(cfg) ? null : accounts.find((entry) => entry.storeKey === GOOGLE_MAIL_STORE_KEY) ?? null)
          : accounts.find((entry) => entry.provider === provider) ?? null);
        const row = {
          id: provider as string,
          label: provider === "google" ? googleRowLabel(cfg) : "Microsoft (Outlook mail and calendar)",
          configured: ready.includes(provider),
          connected: Boolean(account),
          status: account?.status ?? null,
          email: account?.email ?? null,
          scopes: account?.scopes ?? [],
          connectedAt: account?.connectedAt ?? null,
        };
        if (!separateGmail) return [row];
        const mail = accounts.find((entry) => entry.storeKey === GOOGLE_MAIL_STORE_KEY) ?? null;
        return [row, {
          id: "gmail",
          label: "Gmail",
          configured: cfg.enabled && Boolean(cfg.redirectUri),
          connected: Boolean(mail),
          status: mail?.status ?? null,
          email: mail?.email ?? null,
          scopes: mail?.scopes ?? [],
          connectedAt: mail?.connectedAt ?? null,
        }];
      }),
    };
  });

  app.post("/sophia/connections/:provider/start", { config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const provider = (request.params as { provider?: string }).provider;
    if (!isConnectTarget(provider)) return reply.code(404).send({ error: "Unknown provider." });
    try {
      const { verifier, challenge } = pkcePair();
      const state = createConnectState({ userId: session.sub, provider, verifier }, deps().key);
      return { url: buildAuthorizeUrl(provider, config(), state, challenge), returnUrl };
    } catch (error) {
      return connectorFailure(reply, error);
    }
  });

  app.get("/sophia/connections/callback", { config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (request, reply) => {
    const query = request.query as { code?: string; state?: string; error?: string };
    // Finish on an HTML page instead of a bare 302 to the custom scheme: Chrome
    // Custom Tabs can refuse a server redirect to an app scheme without a user
    // gesture, which left the tab stuck even though the connection succeeded.
    const back = (params: Record<string, string>) => {
      const link = appReturnLink(returnUrl, params);
      const { html, csp } = renderConnectFinishPage({
        link,
        ok: params.status === "connected",
        provider: params.provider ?? null,
        reason: params.reason ?? null,
        acceptLanguage: typeof request.headers["accept-language"] === "string" ? request.headers["accept-language"] : undefined,
      });
      reply.header("Cache-Control", "no-store");
      reply.header("Content-Security-Policy", csp);
      reply.header("Referrer-Policy", "no-referrer");
      return reply.type("text/html; charset=utf-8").code(200).send(html);
    };
    const state = typeof query.state === "string" ? parseConnectState(query.state, deps().key) : null;
    if (!state) return back({ status: "error", reason: "expired" });
    if (query.error || typeof query.code !== "string" || !query.code) {
      const safeDetail = typeof query.error === "string" ? query.error.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 48) : "missing_code";
      return back({
        provider: state.provider,
        status: "error",
        reason: query.error === "access_denied" ? "denied" : "provider_error",
        ...(safeDetail ? { detail: safeDetail } : {}),
      });
    }
    try {
      const tokens = await exchangeCode(state.provider, config(), query.code.slice(0, 2_000), state.verifier, opts.fetch);
      const account = await saveAccount(deps(), state.userId, state.provider, tokens);
      await tryRecordAccountActivity({
        ownerUserId: state.userId,
        actorUserId: state.userId,
        actorLabel: "Sophia",
        action: "SETTING_CHANGED",
        summary: `Connected ${state.provider === "gmail" ? "Gmail" : providerLabel(state.provider)}${account.email ? ` (${account.email})` : ""} for Sophia`,
        subjectKind: "setting",
        subjectId: "sophia-connections",
      }).catch(() => undefined);
      return back({ provider: state.provider, status: "connected" });
    } catch (error) {
      const reason = error instanceof ConnectorError
        ? error.code
        : isSchemaMissing(error)
          ? "schema_missing"
          : "failed";
      const safeDetail = error instanceof ConnectorError && error.detail
        ? error.detail.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 48)
        : undefined;
      request.log.warn({ provider: state.provider, code: reason, detail: safeDetail }, "[sophia] connect failed");
      return back({
        provider: state.provider,
        status: "error",
        reason,
        ...(safeDetail ? { detail: safeDetail } : {}),
      });
    }
  });

  app.delete("/sophia/connections/:provider", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const provider = (request.params as { provider?: string }).provider;
    if (!isConnectTarget(provider)) return reply.code(404).send({ error: "Unknown provider." });
    try {
      return await disconnect(deps(), session.sub, provider);
    } catch (error) {
      return connectorFailure(reply, error);
    }
  });

  app.get("/sophia/connections/calendar/events", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const query = request.query as { from?: string; to?: string };
    try {
      return await listEvents(deps(), session.sub, String(query.from ?? ""), String(query.to ?? ""));
    } catch (error) {
      return connectorFailure(reply, error);
    }
  });

  app.post("/sophia/connections/calendar/events", { bodyLimit: 16 * 1024, config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = eventSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "That event is invalid.", code: "invalid" });
    try {
      return { event: await createEvent(deps(), session.sub, parsed.data) };
    } catch (error) {
      return connectorFailure(reply, error);
    }
  });

  app.patch("/sophia/connections/calendar/events/:id", { bodyLimit: 16 * 1024, config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = eventSchema.omit({ provider: true }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "That change is invalid.", code: "invalid" });
    try {
      return { event: await updateEvent(deps(), session.sub, decodeURIComponent((request.params as { id: string }).id), parsed.data) };
    } catch (error) {
      return connectorFailure(reply, error);
    }
  });

  app.post("/sophia/connections/mail/send", { bodyLimit: 48 * 1024, config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = mailSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "That email is invalid.", code: "invalid" });
    try {
      const sent = await sendEmail(deps(), session.sub, parsed.data);
      await tryRecordAccountActivity({
        ownerUserId: session.sub,
        actorUserId: session.sub,
        actorLabel: session.username,
        action: "AGENT_ACTION",
        summary: `Sophia sent an email to ${parsed.data.to.length} recipient${parsed.data.to.length === 1 ? "" : "s"} after confirmation`,
        subjectKind: "agent",
        subjectId: "send_email",
      }).catch(() => undefined);
      return { sent: true, ...sent };
    } catch (error) {
      return connectorFailure(reply, error);
    }
  });
}
