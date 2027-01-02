/**
 * Sophia connected apps: per-user Google (Gmail + Google Calendar) and
 * Microsoft (Outlook mail + calendar) accounts.
 *
 * - OAuth 2.0 authorization code flow with PKCE (S256). The verifier travels
 *   inside the `state`, AES-256-GCM encrypted and authenticated with the server
 *   key, together with the user id, provider and a 10 minute expiry.
 * - Refresh and access tokens are AES-256-GCM encrypted at rest.
 * - Live provider calls (no mirror): list/read/draft/send mail, list/create/
 *   update events. Ids are prefixed ("google:" / "microsoft:") so Sophia can
 *   hand them back.
 * - These connectors do NOT use INTEGRATIONS_WRITE_ENABLED (that flag stays for
 *   the older web integrations). Consent is the person's own sign-in with the
 *   listed scopes, plus a confirm tap on the phone for every send / create.
 */

import { createHash, randomBytes } from "node:crypto";
import { decryptMemoryText, encryptMemoryText } from "./sophia-memory.js";
import { parseGmailMessageBody, parseOutlookMessageBody } from "./integrations/email-read.js";
import { isSchemaMissing } from "./sophia-errors.js";

export type ConnectorProvider = "google" | "microsoft";
export const CONNECTOR_PROVIDERS: ConnectorProvider[] = ["google", "microsoft"];

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Google scopes are split so Calendar can be verified on its own.
 * - Calendar: openid, email, calendar.events (sensitive: verification only).
 * - Gmail: openid, email, gmail.readonly, gmail.compose (restricted: verification + annual CASA).
 * Google reviews a Cloud project by every scope its clients request, so Gmail and
 * Calendar can only be verified separately when they use clients from different
 * Cloud projects. See docs/google-oauth-setup.md.
 */
export const GOOGLE_CALENDAR_CONNECTOR_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.events",
];
export const GOOGLE_GMAIL_CONNECTOR_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
];
/** Both together: used when Gmail and Calendar share one OAuth client and Gmail is enabled. */
export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/calendar.events",
];

/** Stored provider key for a Gmail grant issued by a Gmail-only OAuth client. */
export const GOOGLE_MAIL_STORE_KEY = "google_mail";
/** Connection targets the phone can start. "gmail" only exists when Gmail uses its own client. */
export type ConnectTarget = ConnectorProvider | "gmail";
export type Capability = "mail" | "calendar";
export const MICROSOFT_SCOPES = ["openid", "email", "offline_access", "User.Read", "Mail.ReadWrite", "Mail.Send", "Calendars.ReadWrite"];

export const APP_RETURN_URL = "com.sophia.messenger://connected-apps";
const STATE_TTL_MS = 10 * 60_000;

export type ProviderCredentials = { clientId: string; clientSecret: string };
export type ConnectorConfig = {
  enabled: boolean;
  redirectUri: string | null;
  tenant: string;
  google: ProviderCredentials | null;
  microsoft: ProviderCredentials | null;
  /** Optional Gmail-only client (GOOGLE_MAIL_CLIENT_ID/SECRET). Falls back to `google`. */
  googleMail?: ProviderCredentials | null;
  /** Optional Calendar-only client (GOOGLE_CALENDAR_CLIENT_ID/SECRET). Falls back to `google`. */
  googleCalendar?: ProviderCredentials | null;
  /** SOPHIA_GOOGLE_GMAIL_ENABLED. Off unless exactly "true": Gmail then isn't requested at all. */
  gmailEnabled?: boolean;
};

export function googleCalendarCredentials(config: ConnectorConfig): ProviderCredentials | null {
  return config.googleCalendar ?? config.google ?? null;
}
export function googleMailCredentials(config: ConnectorConfig): ProviderCredentials | null {
  return config.googleMail ?? config.google ?? null;
}
export function gmailConnectorEnabled(config: ConnectorConfig): boolean {
  return config.gmailEnabled === true && Boolean(googleMailCredentials(config));
}
/** True when Gmail and Calendar grants come from the same OAuth client (one stored Google account). */
export function googleClientsShared(config: ConnectorConfig): boolean {
  const cal = googleCalendarCredentials(config);
  const mail = googleMailCredentials(config);
  return Boolean(cal && mail && cal.clientId === mail.clientId);
}
/** Gmail gets its own row in Connected apps only when it uses a different client from Calendar. */
export function gmailIsSeparate(config: ConnectorConfig): boolean {
  return gmailConnectorEnabled(config) && !googleClientsShared(config) && Boolean(googleCalendarCredentials(config));
}
/** Scopes the "google" button asks for. */
export function googleConnectScopes(config: ConnectorConfig): string[] {
  if (!googleCalendarCredentials(config) && gmailConnectorEnabled(config)) return GOOGLE_GMAIL_CONNECTOR_SCOPES;
  if (gmailConnectorEnabled(config) && googleClientsShared(config)) return GOOGLE_SCOPES;
  return GOOGLE_CALENDAR_CONNECTOR_SCOPES;
}
export function isConnectTarget(value: unknown): value is ConnectTarget {
  return isProvider(value) || value === "gmail";
}
const familyOf = (target: ConnectTarget): ConnectorProvider => target === "microsoft" ? "microsoft" : "google";
function credentialsFor(target: ConnectTarget | typeof GOOGLE_MAIL_STORE_KEY, config: ConnectorConfig): ProviderCredentials | null {
  if (target === "microsoft") return config.microsoft;
  if (target === GOOGLE_MAIL_STORE_KEY || target === "gmail") return googleMailCredentials(config);
  // "google": the Calendar client, unless only a Gmail client exists.
  return googleCalendarCredentials(config) ?? googleMailCredentials(config);
}

export class ConnectorError extends Error {
  constructor(
    public code: "not_connected" | "not_configured" | "reconnect" | "provider_error" | "invalid" | "schema_missing",
    message: string,
    public detail?: string,
  ) {
    super(message);
    this.name = "ConnectorError";
  }
}

export const providerLabel = (provider: ConnectorProvider) => provider === "google" ? "Google" : "Microsoft";

export function isProvider(value: unknown): value is ConnectorProvider {
  return value === "google" || value === "microsoft";
}

// ------------------------------------------------------------ OAuth/PKCE ---

export function pkcePair() {
  const verifier = randomBytes(48).toString("base64url");
  return { verifier, challenge: pkceChallenge(verifier) };
}

export function pkceChallenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

export type ConnectState = { userId: string; provider: ConnectTarget; verifier: string; exp: number; nonce: string };

export function createConnectState(input: { userId: string; provider: ConnectTarget; verifier: string; now?: number }, keyHex: string) {
  const payload: ConnectState = {
    userId: input.userId,
    provider: input.provider,
    verifier: input.verifier,
    exp: (input.now ?? Date.now()) + STATE_TTL_MS,
    nonce: randomBytes(9).toString("base64url"),
  };
  return encryptMemoryText(JSON.stringify(payload), keyHex);
}

/** Null when tampered, expired or malformed. */
export function parseConnectState(state: string, keyHex: string, now = Date.now()): ConnectState | null {
  if (typeof state !== "string" || state.length > 2_000) return null;
  try {
    const value = JSON.parse(decryptMemoryText(state, keyHex)) as Partial<ConnectState>;
    if (typeof value.userId !== "string" || !value.userId || !isConnectTarget(value.provider) || typeof value.verifier !== "string"
      || value.verifier.length < 43 || typeof value.exp !== "number" || value.exp <= now) return null;
    return value as ConnectState;
  } catch {
    return null;
  }
}

function authorizeEndpoint(provider: ConnectTarget, tenant: string) {
  return provider !== "microsoft" ? "https://accounts.google.com/o/oauth2/v2/auth" : `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`;
}

function tokenEndpoint(provider: ConnectTarget | typeof GOOGLE_MAIL_STORE_KEY, tenant: string) {
  return provider !== "microsoft" ? "https://oauth2.googleapis.com/token" : `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`;
}

export function buildAuthorizeUrl(provider: ConnectTarget, config: ConnectorConfig, state: string, challenge: string) {
  const creds = credentialsFor(provider, config);
  const gmailOff = (provider === "gmail" || (provider === "google" && !googleCalendarCredentials(config))) && !gmailConnectorEnabled(config);
  if (!config.enabled || !creds || !config.redirectUri || gmailOff) throw new ConnectorError("not_configured", `${providerLabel(familyOf(provider))} sign-in isn't set up on this server.`);
  const url = new URL(authorizeEndpoint(provider, config.tenant));
  url.searchParams.set("client_id", creds.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  const scopes = provider === "microsoft" ? MICROSOFT_SCOPES
    : provider === "gmail" ? GOOGLE_GMAIL_CONNECTOR_SCOPES
    : googleConnectScopes(config);
  url.searchParams.set("scope", scopes.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (provider !== "microsoft") {
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("include_granted_scopes", "true");
  } else {
    url.searchParams.set("response_mode", "query");
    url.searchParams.set("prompt", "select_account");
  }
  return url.toString();
}

export type TokenSet = { accessToken: string; refreshToken: string | null; expiresAt: Date; scopes: string[]; email: string | null };

function emailFromIdToken(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
    const email = payload.email ?? payload.preferred_username ?? payload.upn;
    return typeof email === "string" && email.includes("@") ? email.slice(0, 200) : null;
  } catch {
    return null;
  }
}

async function tokenRequest(provider: ConnectTarget | typeof GOOGLE_MAIL_STORE_KEY, config: ConnectorConfig, params: Record<string, string>, fetchImpl: FetchLike): Promise<TokenSet> {
  const creds = credentialsFor(provider, config);
  if (!creds) throw new ConnectorError("not_configured", `${providerLabel(provider === "microsoft" ? "microsoft" : "google")} sign-in isn't set up on this server.`);
  const body = new URLSearchParams({ client_id: creds.clientId, client_secret: creds.clientSecret, ...params });
  if (provider === "microsoft") body.set("scope", MICROSOFT_SCOPES.join(" "));
  const response = await fetchImpl(tokenEndpoint(provider, config.tenant), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: body.toString(),
  });
  const json = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok || typeof json.access_token !== "string") {
    const providerCode = typeof json.error === "string" ? json.error.trim().slice(0, 60) : String(response.status);
    if (json.error === "invalid_grant") throw new ConnectorError("reconnect", `${providerLabel(provider === "microsoft" ? "microsoft" : "google")} access expired or was removed. Reconnect it in Settings > Connected apps.`, "invalid_grant");
    throw new ConnectorError("provider_error", `${providerLabel(provider === "microsoft" ? "microsoft" : "google")} sign-in failed (${providerCode}).`, providerCode);
  }
  const expiresIn = typeof json.expires_in === "number" ? json.expires_in : Number(json.expires_in ?? 3600) || 3600;
  return {
    accessToken: json.access_token,
    refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : null,
    expiresAt: new Date(Date.now() + Math.max(60, expiresIn - 60) * 1000),
    scopes: typeof json.scope === "string" ? json.scope.split(/\s+/).filter(Boolean) : [],
    email: emailFromIdToken(json.id_token),
  };
}

export function exchangeCode(provider: ConnectTarget, config: ConnectorConfig, code: string, verifier: string, fetchImpl: FetchLike = fetch) {
  return tokenRequest(provider, config, { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: config.redirectUri ?? "" }, fetchImpl);
}

export function refreshAccess(provider: ConnectTarget | typeof GOOGLE_MAIL_STORE_KEY, config: ConnectorConfig, refreshToken: string, fetchImpl: FetchLike = fetch) {
  return tokenRequest(provider, config, { grant_type: "refresh_token", refresh_token: refreshToken }, fetchImpl);
}

// ----------------------------------------------------------------- store ---

type AccountRow = {
  id: string;
  userId: string;
  provider: string;
  accountEmail: string | null;
  scopes: string[];
  refreshCiphertext: string;
  accessCiphertext: string | null;
  accessExpiresAt: Date | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
};

type AccountDelegate = {
  findMany(args: unknown): Promise<AccountRow[]>;
  findFirst(args: unknown): Promise<AccountRow | null>;
  upsert(args: unknown): Promise<AccountRow>;
  update(args: unknown): Promise<AccountRow>;
  deleteMany(args: unknown): Promise<{ count: number }>;
};

export type ConnectorDeps = { db: { sophiaConnectedAccount?: AccountDelegate }; key: string; config: ConnectorConfig; fetch?: FetchLike };

export type AccountView = {
  provider: ConnectorProvider;
  email: string | null;
  status: string;
  scopes: string[];
  connectedAt: string;
  mail: boolean;
  calendar: boolean;
  /** Database key: "google", "microsoft" or "google_mail" (Gmail on its own OAuth client). */
  storeKey: string;
};

function delegate(deps: ConnectorDeps): AccountDelegate {
  const table = deps.db.sophiaConnectedAccount;
  if (!table) throw new ConnectorError("not_configured", "Connected apps need the latest server database (run npx prisma db push).");
  return table;
}

function viewOf(row: AccountRow): AccountView {
  const scopes = row.scopes ?? [];
  const has = (needle: RegExp) => scopes.length === 0 || scopes.some((scope) => needle.test(scope));
  const mailOnly = row.provider === GOOGLE_MAIL_STORE_KEY;
  return {
    provider: (mailOnly ? "google" : row.provider) as ConnectorProvider,
    storeKey: row.provider,
    email: row.accountEmail,
    status: row.status,
    scopes,
    connectedAt: row.createdAt.toISOString(),
    mail: mailOnly ? true : has(/gmail|mail\./i),
    calendar: mailOnly ? false : has(/calendar/i),
  };
}

/** Connected accounts plus whether the SophiaConnectedAccount table exists. */
export async function listAccountsWithStatus(deps: ConnectorDeps, userId: string): Promise<{ accounts: AccountView[]; schemaReady: boolean }> {
  try {
    const table = deps.db.sophiaConnectedAccount;
    if (!table) return { accounts: [], schemaReady: false };
    const rows = await table.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
    return { accounts: rows.map(viewOf), schemaReady: true };
  } catch (error) {
    if (isSchemaMissing(error)) return { accounts: [], schemaReady: false };
    throw error;
  }
}

/** Connected accounts; [] when the table doesn't exist yet (never throws for that). */
export async function listAccounts(deps: ConnectorDeps, userId: string): Promise<AccountView[]> {
  return (await listAccountsWithStatus(deps, userId)).accounts;
}

export async function saveAccount(deps: ConnectorDeps, userId: string, target: ConnectTarget, tokens: TokenSet) {
  const table = delegate(deps);
  // A Gmail grant from its own OAuth client is stored apart, so it never overwrites the Calendar grant.
  const provider: string = target === "gmail"
    ? (googleClientsShared(deps.config) ? "google" : GOOGLE_MAIL_STORE_KEY)
    : target === "google" && !googleCalendarCredentials(deps.config) && gmailConnectorEnabled(deps.config)
      ? GOOGLE_MAIL_STORE_KEY
      : target;
  const label = providerLabel(target === "microsoft" ? "microsoft" : "google");
  try {
    let refreshCiphertext = tokens.refreshToken ? encryptMemoryText(tokens.refreshToken, deps.key) : null;
    if (!refreshCiphertext) {
      const existing = await table.findFirst({ where: { userId, provider } });
      refreshCiphertext = existing?.refreshCiphertext ?? null;
    }
    if (!refreshCiphertext) {
      throw new ConnectorError(
        "provider_error",
        `${label} didn't return offline access. Remove Sophia from your account permissions and connect again.`,
        "no_refresh_token",
      );
    }
    const data = {
      accountEmail: tokens.email,
      scopes: tokens.scopes,
      refreshCiphertext,
      accessCiphertext: encryptMemoryText(tokens.accessToken, deps.key),
      accessExpiresAt: tokens.expiresAt,
      status: "connected",
    };
    return viewOf(await table.upsert({ where: { userId_provider: { userId, provider } }, create: { userId, provider, ...data }, update: data }));
  } catch (error) {
    if (error instanceof ConnectorError) throw error;
    if (isSchemaMissing(error)) {
      throw new ConnectorError(
        "schema_missing",
        "Connected apps need a database update on the server (run npx prisma db push).",
        "schema_missing",
      );
    }
    throw error;
  }
}

export async function disconnect(deps: ConnectorDeps, userId: string, target: ConnectTarget) {
  const table = delegate(deps);
  if (target === "gmail") {
    const separate = await table.findFirst({ where: { userId, provider: GOOGLE_MAIL_STORE_KEY } });
    if (separate) return removeRow(deps, table, userId, GOOGLE_MAIL_STORE_KEY, separate);
    // Shared client: Gmail and Calendar live in one Google grant, so disconnecting removes both.
    target = "google";
  }
  const provider: string = target;
  const row = await table.findFirst({ where: { userId, provider } });
  if (!row) {
    // "google" with only a Gmail-only client configured.
    const mailOnly = target === "google" ? await table.findFirst({ where: { userId, provider: GOOGLE_MAIL_STORE_KEY } }) : null;
    if (mailOnly) return removeRow(deps, table, userId, GOOGLE_MAIL_STORE_KEY, mailOnly);
    return { removed: false, revoked: false };
  }
  const result = await removeRow(deps, table, userId, provider, row);
  if (target === "google" && !gmailIsSeparate(deps.config)) {
    const mailOnly = await table.findFirst({ where: { userId, provider: GOOGLE_MAIL_STORE_KEY } });
    if (mailOnly) await removeRow(deps, table, userId, GOOGLE_MAIL_STORE_KEY, mailOnly);
  }
  return result;
}

async function removeRow(deps: ConnectorDeps, table: AccountDelegate, userId: string, provider: string, row: AccountRow) {
  let revoked = false;
  if (provider !== "microsoft") {
    try {
      const token = decryptMemoryText(row.refreshCiphertext, deps.key);
      const response = await (deps.fetch ?? fetch)(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
      revoked = response.ok;
    } catch {
      revoked = false;
    }
  }
  await table.deleteMany({ where: { userId, provider } });
  return { removed: true, revoked };
}

/**
 * Finds the stored grant for a provider. Google may have two rows when Gmail uses its own
 * OAuth client: "google" (Calendar, or a legacy grant with both) and "google_mail" (Gmail).
 */
async function findAccountRow(deps: ConnectorDeps, userId: string, provider: ConnectorProvider, capability?: Capability): Promise<AccountRow | null> {
  const table = deps.db.sophiaConnectedAccount!;
  if (provider !== "google") return table.findFirst({ where: { userId, provider } });
  // Two point lookups rather than findMany: some callers' stores return partial rows from findMany.
  const main = await table.findFirst({ where: { userId, provider: "google" } });
  const mailOnly = await table.findFirst({ where: { userId, provider: GOOGLE_MAIL_STORE_KEY } });
  if (capability === "calendar") return main;
  if (capability === "mail") {
    const mainHasMail = main ? viewOf(main).mail : false;
    if (main && mainHasMail && main.status === "connected") return main;
    if (mailOnly) return mailOnly;
    return main;
  }
  return main ?? mailOnly;
}

/** A fresh access token, refreshing (and rotating) when needed. */
export async function accessToken(deps: ConnectorDeps, userId: string, provider: ConnectorProvider, capability?: Capability) {
  let row: AccountRow | null;
  try {
    row = deps.db.sophiaConnectedAccount ? await findAccountRow(deps, userId, provider, capability) : null;
  } catch (error) {
    if (!isSchemaMissing(error)) throw error;
    row = null;
  }
  if (!row) throw new ConnectorError("not_connected", `${providerLabel(provider)} isn't connected. Connect it in Settings > Connected apps.`);
  if (row.status !== "connected") throw new ConnectorError("reconnect", `${providerLabel(provider)} needs to be reconnected in Settings > Connected apps.`);
  if (row.accessCiphertext && row.accessExpiresAt && row.accessExpiresAt.getTime() > Date.now() + 30_000) {
    return decryptMemoryText(row.accessCiphertext, deps.key);
  }
  try {
    const tokens = await refreshAccess(row.provider as ConnectTarget | typeof GOOGLE_MAIL_STORE_KEY, deps.config, decryptMemoryText(row.refreshCiphertext, deps.key), deps.fetch);
    await delegate(deps).update({
      where: { id: row.id },
      data: {
        accessCiphertext: encryptMemoryText(tokens.accessToken, deps.key),
        accessExpiresAt: tokens.expiresAt,
        ...(tokens.refreshToken ? { refreshCiphertext: encryptMemoryText(tokens.refreshToken, deps.key) } : {}),
      },
    });
    return tokens.accessToken;
  } catch (error) {
    if (error instanceof ConnectorError && error.code === "reconnect") {
      await delegate(deps).update({ where: { id: row.id }, data: { status: "reconnect" } }).catch(() => undefined);
    }
    throw error;
  }
}

/** Which provider to use: the one asked for, else the first connected one with the capability. */
export async function pickProvider(deps: ConnectorDeps, userId: string, wanted: unknown, capability: "mail" | "calendar"): Promise<ConnectorProvider> {
  const accounts = (await listAccounts(deps, userId)).filter((account) => account[capability]);
  if (isProvider(wanted)) {
    if (!accounts.some((account) => account.provider === wanted)) throw new ConnectorError("not_connected", `${providerLabel(wanted)} ${capability} isn't connected. Connect it in Settings > Connected apps.`);
    return wanted;
  }
  const first = accounts.find((account) => account.status === "connected") ?? accounts[0];
  if (!first) throw new ConnectorError("not_connected", `No ${capability === "mail" ? "email" : "calendar"} account is connected. Connect Google or Microsoft in Settings > Connected apps.`);
  return first.provider;
}

// ------------------------------------------------------------- providers ---

async function api(deps: ConnectorDeps, token: string, url: string, init: RequestInit = {}) {
  const response = await (deps.fetch ?? fetch)(url, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers as Record<string, string> | undefined) } });
  if (response.status === 401 || response.status === 403) throw new ConnectorError("reconnect", "The account refused access. Reconnect it in Settings > Connected apps.");
  if (!response.ok) throw new ConnectorError("provider_error", `The provider answered HTTP ${response.status}.`);
  if (response.status === 202 || response.status === 204) return {};
  return response.json().catch(() => ({})) as Promise<Record<string, unknown>>;
}

export type MailSummary = { id: string; provider: ConnectorProvider; from: string; subject: string; date: string | null; snippet: string; unread: boolean };
export type EventView = { id: string; provider: string; title: string; start: string; end: string; allDay: boolean; location: string | null; attendees: string[]; link: string | null };

function splitId(id: string): { provider: ConnectorProvider; raw: string } {
  const [prefix, ...rest] = id.split(":");
  const raw = rest.join(":");
  if (!isProvider(prefix) || !raw || raw.length > 400) throw new ConnectorError("invalid", "That id isn't one Sophia gave you; list again first.");
  return { provider: prefix, raw };
}

const header = (headers: unknown, name: string) => Array.isArray(headers)
  ? String((headers as Array<{ name?: string; value?: string }>).find((entry) => entry.name?.toLowerCase() === name.toLowerCase())?.value ?? "")
  : "";

export async function listEmails(deps: ConnectorDeps, userId: string, input: { query?: string; max?: number; unreadOnly?: boolean; provider?: unknown }): Promise<MailSummary[]> {
  const provider = await pickProvider(deps, userId, input.provider, "mail");
  const token = await accessToken(deps, userId, provider, "mail");
  const max = Math.max(1, Math.min(20, input.max ?? 8));
  if (provider === "google") {
    const url = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
    url.searchParams.set("maxResults", String(max));
    const q = [input.query ?? "", input.unreadOnly ? "is:unread" : ""].join(" ").trim();
    url.searchParams.set("q", q || "in:inbox");
    const list = await api(deps, token, url.toString());
    const ids = Array.isArray(list.messages) ? (list.messages as Array<{ id?: string }>).map((entry) => entry.id).filter((id): id is string => typeof id === "string") : [];
    const out: MailSummary[] = [];
    for (const id of ids.slice(0, max)) {
      const message = await api(deps, token, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`);
      const headers = (message.payload as { headers?: unknown } | undefined)?.headers;
      const date = header(headers, "Date");
      out.push({
        id: `google:${id}`,
        provider,
        from: header(headers, "From").slice(0, 200),
        subject: header(headers, "Subject").slice(0, 300) || "(no subject)",
        date: date && Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : null,
        snippet: String(message.snippet ?? "").slice(0, 300),
        unread: Array.isArray(message.labelIds) && (message.labelIds as string[]).includes("UNREAD"),
      });
    }
    return out;
  }
  const url = new URL("https://graph.microsoft.com/v1.0/me/messages");
  url.searchParams.set("$top", String(max));
  url.searchParams.set("$select", "id,subject,from,receivedDateTime,bodyPreview,isRead");
  if (input.query?.trim()) url.searchParams.set("$search", `"${input.query.replace(/"/g, "").slice(0, 200)}"`);
  else url.searchParams.set("$orderby", "receivedDateTime desc");
  if (input.unreadOnly && !input.query?.trim()) url.searchParams.set("$filter", "isRead eq false");
  const list = await api(deps, token, url.toString());
  return (Array.isArray(list.value) ? list.value as Array<Record<string, unknown>> : []).map((row) => {
    const from = (row.from as { emailAddress?: { name?: string; address?: string } } | undefined)?.emailAddress;
    return {
      id: `microsoft:${String(row.id)}`,
      provider,
      from: [from?.name, from?.address ? `<${from.address}>` : ""].filter(Boolean).join(" ").slice(0, 200),
      subject: String(row.subject ?? "(no subject)").slice(0, 300),
      date: typeof row.receivedDateTime === "string" ? row.receivedDateTime : null,
      snippet: String(row.bodyPreview ?? "").slice(0, 300),
      unread: row.isRead === false,
    };
  });
}

export async function readEmail(deps: ConnectorDeps, userId: string, id: string) {
  const { provider, raw } = splitId(id);
  const token = await accessToken(deps, userId, provider, "mail");
  if (provider === "google") {
    const message = await api(deps, token, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(raw)}?format=full`);
    const headers = (message.payload as { headers?: unknown } | undefined)?.headers;
    const body = parseGmailMessageBody(message);
    return { id, from: header(headers, "From"), to: header(headers, "To"), subject: header(headers, "Subject"), date: header(headers, "Date"), messageId: header(headers, "Message-ID"), threadId: String(message.threadId ?? ""), text: (body?.text ?? "").slice(0, 8_000), truncated: Boolean(body?.truncated) || (body?.text.length ?? 0) > 8_000 };
  }
  const message = await api(deps, token, `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(raw)}?$select=subject,from,toRecipients,receivedDateTime,body`, { headers: { Prefer: 'outlook.body-content-type="text"' } });
  const body = parseOutlookMessageBody(message);
  const from = (message.from as { emailAddress?: { address?: string; name?: string } } | undefined)?.emailAddress;
  const to = Array.isArray(message.toRecipients) ? (message.toRecipients as Array<{ emailAddress?: { address?: string } }>).map((entry) => entry.emailAddress?.address).filter(Boolean).join(", ") : "";
  return { id, from: [from?.name, from?.address].filter(Boolean).join(" "), to, subject: String(message.subject ?? ""), date: String(message.receivedDateTime ?? ""), messageId: "", threadId: "", text: (body?.text ?? "").slice(0, 8_000), truncated: Boolean(body?.truncated) };
}


export type MailAttachment = {
  filename: string;
  mimeType: string;
  bytes: Buffer;
};

export type MailWithAttachments = {
  id: string;
  provider: ConnectorProvider;
  from: string;
  to: string;
  subject: string;
  date: string;
  messageId: string;
  text: string;
  attachments: MailAttachment[];
};

const MAX_STATEMENT_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_STATEMENT_ATTACHMENTS = 3;

function isStatementAttachment(filename: string, mimeType: string): boolean {
  const lower = filename.toLowerCase();
  const mime = mimeType.toLowerCase();
  return (
    lower.endsWith(".pdf") ||
    lower.endsWith(".xlsx") ||
    lower.endsWith(".xls") ||
    lower.endsWith(".csv") ||
    mime.includes("pdf") ||
    mime.includes("spreadsheetml") ||
    mime.includes("ms-excel") ||
    mime.includes("text/csv")
  );
}

function collectGmailAttachmentMeta(
  part: unknown,
  out: Array<{ filename: string; mimeType: string; attachmentId?: string; data?: string; size?: number }>,
): void {
  if (!part || typeof part !== "object") return;
  const p = part as {
    filename?: string;
    mimeType?: string;
    body?: { attachmentId?: string; data?: string; size?: number };
    parts?: unknown[];
  };
  if (p.filename && p.mimeType && isStatementAttachment(p.filename, p.mimeType)) {
    out.push({
      filename: p.filename,
      mimeType: p.mimeType,
      attachmentId: p.body?.attachmentId,
      data: p.body?.data,
      size: p.body?.size,
    });
  }
  if (Array.isArray(p.parts)) {
    for (const child of p.parts) collectGmailAttachmentMeta(child, out);
  }
}

/**
 * Read-only email reader with statement attachments (PDF/Excel/CSV).
 * Uses only the existing gmail.readonly / Mail.Read OAuth scopes already granted.
 */
export async function readEmailWithAttachments(
  deps: ConnectorDeps,
  userId: string,
  id: string,
): Promise<MailWithAttachments> {
  const { provider, raw } = splitId(id);
  const token = await accessToken(deps, userId, provider, "mail");
  if (provider === "google") {
    const message = await api(deps, token, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(raw)}?format=full`);
    const headers = (message.payload as { headers?: unknown } | undefined)?.headers;
    const body = parseGmailMessageBody(message);
    const meta: Array<{ filename: string; mimeType: string; attachmentId?: string; data?: string; size?: number }> = [];
    collectGmailAttachmentMeta(message.payload, meta);
    const attachments: MailAttachment[] = [];
    for (const item of meta.slice(0, MAX_STATEMENT_ATTACHMENTS)) {
      if (item.size && item.size > MAX_STATEMENT_ATTACHMENT_BYTES) continue;
      try {
        let rawB64 = item.data ?? "";
        if (!rawB64 && item.attachmentId) {
          const att = await api(
            deps,
            token,
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(raw)}/attachments/${encodeURIComponent(item.attachmentId)}`,
          );
          rawB64 = typeof att.data === "string" ? att.data : "";
        }
        if (!rawB64) continue;
        const normalized = rawB64.replace(/-/g, "+").replace(/_/g, "/");
        const bytes = Buffer.from(normalized, "base64");
        if (bytes.length > 0 && bytes.length <= MAX_STATEMENT_ATTACHMENT_BYTES) {
          attachments.push({ filename: item.filename, mimeType: item.mimeType, bytes });
        }
      } catch {
        // Skip unreadable attachment without failing the email sync.
      }
    }
    return {
      id,
      provider,
      from: header(headers, "From"),
      to: header(headers, "To"),
      subject: header(headers, "Subject"),
      date: header(headers, "Date"),
      messageId: header(headers, "Message-ID"),
      text: (body?.text ?? "").slice(0, 12_000),
      attachments,
    };
  }
  const message = await api(
    deps,
    token,
    `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(raw)}?$select=subject,from,toRecipients,receivedDateTime,body,hasAttachments`,
    { headers: { Prefer: 'outlook.body-content-type="text"' } },
  );
  const body = parseOutlookMessageBody(message);
  const from = (message.from as { emailAddress?: { address?: string; name?: string } } | undefined)?.emailAddress;
  const to = Array.isArray(message.toRecipients)
    ? (message.toRecipients as Array<{ emailAddress?: { address?: string } }>).map((entry) => entry.emailAddress?.address).filter(Boolean).join(", ")
    : "";
  const attachments: MailAttachment[] = [];
  if (message.hasAttachments) {
    try {
      const list = await api(
        deps,
        token,
        `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(raw)}/attachments?$select=id,name,contentType,size,contentBytes`,
      );
      const rows = Array.isArray(list.value) ? (list.value as Array<Record<string, unknown>>) : [];
      for (const row of rows) {
        if (attachments.length >= MAX_STATEMENT_ATTACHMENTS) break;
        const filename = String(row.name ?? "");
        const mimeType = String(row.contentType ?? "");
        const size = typeof row.size === "number" ? row.size : 0;
        if (!filename || !isStatementAttachment(filename, mimeType)) continue;
        if (size > MAX_STATEMENT_ATTACHMENT_BYTES) continue;
        const contentBytes = typeof row.contentBytes === "string" ? row.contentBytes : "";
        if (!contentBytes) continue;
        const bytes = Buffer.from(contentBytes, "base64");
        if (bytes.length > 0 && bytes.length <= MAX_STATEMENT_ATTACHMENT_BYTES) {
          attachments.push({ filename, mimeType, bytes });
        }
      }
    } catch {
      // Skip attachment fetch failures gracefully.
    }
  }
  return {
    id,
    provider,
    from: [from?.name, from?.address].filter(Boolean).join(" "),
    to,
    subject: String(message.subject ?? ""),
    date: String(message.receivedDateTime ?? ""),
    messageId: "",
    text: (body?.text ?? "").slice(0, 12_000),
    attachments,
  };
}

export type OutgoingMail = { to: string[]; cc?: string[]; subject: string; body: string; replyToId?: string; provider?: unknown };

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

export function validateOutgoing(mail: OutgoingMail) {
  const to = mail.to.map((entry) => entry.trim()).filter(Boolean);
  const cc = (mail.cc ?? []).map((entry) => entry.trim()).filter(Boolean);
  if (to.length === 0 || to.length + cc.length > 20 || ![...to, ...cc].every((entry) => EMAIL.test(entry))) throw new ConnectorError("invalid", "Use real email addresses (max 20 recipients).");
  const subject = mail.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 250);
  return { to, cc, subject, body: mail.body.slice(0, 20_000) };
}

function encodeHeader(value: string) {
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

/** RFC 822 message for Gmail (no header injection: CR/LF stripped). */
export function buildRfc822(mail: { to: string[]; cc: string[]; subject: string; body: string; inReplyTo?: string; threadSubject?: string }) {
  const clean = (value: string) => value.replace(/[\r\n]+/g, " ");
  const lines = [
    `To: ${mail.to.map(clean).join(", ")}`,
    ...(mail.cc.length ? [`Cc: ${mail.cc.map(clean).join(", ")}`] : []),
    `Subject: ${encodeHeader(clean(mail.subject))}`,
    ...(mail.inReplyTo ? [`In-Reply-To: ${clean(mail.inReplyTo)}`, `References: ${clean(mail.inReplyTo)}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(mail.body, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n"),
  ];
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}

async function gmailReplyContext(deps: ConnectorDeps, token: string, replyToId: string | undefined) {
  if (!replyToId) return {};
  const { provider, raw } = splitId(replyToId);
  if (provider !== "google") return {};
  const message = await api(deps, token, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(raw)}?format=metadata&metadataHeaders=Message-ID`);
  return { inReplyTo: header((message.payload as { headers?: unknown } | undefined)?.headers, "Message-ID") || undefined, threadId: typeof message.threadId === "string" ? message.threadId : undefined };
}

function graphMessage(mail: ReturnType<typeof validateOutgoing>) {
  return {
    subject: mail.subject,
    body: { contentType: "Text", content: mail.body },
    toRecipients: mail.to.map((address) => ({ emailAddress: { address } })),
    ccRecipients: mail.cc.map((address) => ({ emailAddress: { address } })),
  };
}

export async function draftEmail(deps: ConnectorDeps, userId: string, input: OutgoingMail) {
  const mail = validateOutgoing(input);
  const provider = input.replyToId ? splitId(input.replyToId).provider : await pickProvider(deps, userId, input.provider, "mail");
  const token = await accessToken(deps, userId, provider, "mail");
  if (provider === "google") {
    const reply = await gmailReplyContext(deps, token, input.replyToId);
    const draft = await api(deps, token, "https://gmail.googleapis.com/gmail/v1/users/me/drafts", { method: "POST", body: JSON.stringify({ message: { raw: buildRfc822({ ...mail, inReplyTo: reply.inReplyTo }), ...(reply.threadId ? { threadId: reply.threadId } : {}) } }) });
    return { provider, id: `google:${String(draft.id ?? "")}` };
  }
  const created = await api(deps, token, "https://graph.microsoft.com/v1.0/me/messages", { method: "POST", body: JSON.stringify(graphMessage(mail)) });
  return { provider, id: `microsoft:${String(created.id ?? "")}` };
}

export async function sendEmail(deps: ConnectorDeps, userId: string, input: OutgoingMail) {
  const mail = validateOutgoing(input);
  const provider = input.replyToId ? splitId(input.replyToId).provider : await pickProvider(deps, userId, input.provider, "mail");
  const token = await accessToken(deps, userId, provider, "mail");
  if (provider === "google") {
    const reply = await gmailReplyContext(deps, token, input.replyToId);
    const sent = await api(deps, token, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", body: JSON.stringify({ raw: buildRfc822({ ...mail, inReplyTo: reply.inReplyTo }), ...(reply.threadId ? { threadId: reply.threadId } : {}) }) });
    return { provider, id: `google:${String(sent.id ?? "")}` };
  }
  await api(deps, token, "https://graph.microsoft.com/v1.0/me/sendMail", { method: "POST", body: JSON.stringify({ message: graphMessage(mail), saveToSentItems: true }) });
  return { provider, id: null };
}

// ------------------------------------------------------------- calendar ---

export type EventInput = { title?: string; start?: string; end?: string; timeZone?: string; location?: string; description?: string; attendees?: string[]; allDay?: boolean };

function validTime(value: string | undefined, name: string) {
  if (!value || !Number.isFinite(Date.parse(value))) throw new ConnectorError("invalid", `${name} must be an ISO date-time.`);
  return value;
}

function zone(value: string | undefined) {
  return value && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$|^UTC$/.test(value) ? value : "UTC";
}

/** Local wall time ("2026-12-06T15:00:00") for a provider that takes dateTime + timeZone. */
function wallTime(iso: string, timeZone: string) {
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(iso)) return iso.slice(0, 19);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}`;
}

export function googleEventBody(input: EventInput) {
  const timeZone = zone(input.timeZone);
  const body: Record<string, unknown> = {};
  if (input.title !== undefined) body.summary = input.title.slice(0, 250);
  if (input.description !== undefined) body.description = input.description.slice(0, 4_000);
  if (input.location !== undefined) body.location = input.location.slice(0, 250);
  if (input.start) body.start = input.allDay ? { date: input.start.slice(0, 10) } : { dateTime: wallTime(validTime(input.start, "start"), timeZone), timeZone };
  if (input.end) body.end = input.allDay ? { date: input.end.slice(0, 10) } : { dateTime: wallTime(validTime(input.end, "end"), timeZone), timeZone };
  if (input.attendees) body.attendees = input.attendees.filter((entry) => EMAIL.test(entry)).slice(0, 30).map((email) => ({ email }));
  return body;
}

export function graphEventBody(input: EventInput) {
  const timeZone = zone(input.timeZone);
  const body: Record<string, unknown> = {};
  if (input.title !== undefined) body.subject = input.title.slice(0, 250);
  if (input.description !== undefined) body.body = { contentType: "Text", content: input.description.slice(0, 4_000) };
  if (input.location !== undefined) body.location = { displayName: input.location.slice(0, 250) };
  if (input.start) body.start = { dateTime: wallTime(validTime(input.start, "start"), timeZone), timeZone };
  if (input.end) body.end = { dateTime: wallTime(validTime(input.end, "end"), timeZone), timeZone };
  if (input.allDay !== undefined) body.isAllDay = input.allDay;
  if (input.attendees) body.attendees = input.attendees.filter((entry) => EMAIL.test(entry)).slice(0, 30).map((address) => ({ emailAddress: { address }, type: "required" }));
  return body;
}

function googleEventView(row: Record<string, unknown>): EventView {
  const start = row.start as { dateTime?: string; date?: string } | undefined;
  const end = row.end as { dateTime?: string; date?: string } | undefined;
  return {
    id: `google:${String(row.id)}`,
    provider: "google",
    title: String(row.summary ?? "(busy)").slice(0, 250),
    start: start?.dateTime ?? start?.date ?? "",
    end: end?.dateTime ?? end?.date ?? "",
    allDay: Boolean(start?.date && !start.dateTime),
    location: typeof row.location === "string" ? row.location : null,
    attendees: Array.isArray(row.attendees) ? (row.attendees as Array<{ email?: string }>).map((entry) => entry.email ?? "").filter(Boolean).slice(0, 20) : [],
    link: typeof row.htmlLink === "string" ? row.htmlLink : null,
  };
}

function graphEventView(row: Record<string, unknown>): EventView {
  const start = row.start as { dateTime?: string } | undefined;
  const end = row.end as { dateTime?: string } | undefined;
  const utc = (value?: string) => value ? (/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value.slice(0, 19)}Z`) : "";
  return {
    id: `microsoft:${String(row.id)}`,
    provider: "microsoft",
    title: String(row.subject ?? "(busy)").slice(0, 250),
    start: utc(start?.dateTime),
    end: utc(end?.dateTime),
    allDay: row.isAllDay === true,
    location: (row.location as { displayName?: string } | undefined)?.displayName || null,
    attendees: Array.isArray(row.attendees) ? (row.attendees as Array<{ emailAddress?: { address?: string } }>).map((entry) => entry.emailAddress?.address ?? "").filter(Boolean).slice(0, 20) : [],
    link: typeof row.webLink === "string" ? row.webLink : null,
  };
}

/** Events from every connected calendar between from and to. Failures per account are reported, not thrown. */
export async function listEvents(deps: ConnectorDeps, userId: string, from: string, to: string) {
  validTime(from, "from");
  validTime(to, "to");
  const accounts = (await listAccounts(deps, userId)).filter((account) => account.calendar);
  const events: EventView[] = [];
  const errors: Array<{ provider: string; error: string }> = [];
  for (const account of accounts) {
    try {
      const token = await accessToken(deps, userId, account.provider, "calendar");
      if (account.provider === "google") {
        const url = new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events");
        url.searchParams.set("timeMin", new Date(from).toISOString());
        url.searchParams.set("timeMax", new Date(to).toISOString());
        url.searchParams.set("singleEvents", "true");
        url.searchParams.set("orderBy", "startTime");
        url.searchParams.set("maxResults", "100");
        const list = await api(deps, token, url.toString());
        events.push(...(Array.isArray(list.items) ? list.items as Array<Record<string, unknown>> : []).filter((row) => row.status !== "cancelled").map(googleEventView));
      } else {
        const url = new URL("https://graph.microsoft.com/v1.0/me/calendarView");
        url.searchParams.set("startDateTime", new Date(from).toISOString());
        url.searchParams.set("endDateTime", new Date(to).toISOString());
        url.searchParams.set("$top", "100");
        url.searchParams.set("$orderby", "start/dateTime");
        url.searchParams.set("$select", "id,subject,start,end,isAllDay,location,attendees,webLink,isCancelled");
        const list = await api(deps, token, url.toString(), { headers: { Prefer: 'outlook.timezone="UTC"' } });
        events.push(...(Array.isArray(list.value) ? list.value as Array<Record<string, unknown>> : []).filter((row) => row.isCancelled !== true).map(graphEventView));
      }
    } catch (error) {
      errors.push({ provider: account.provider, error: error instanceof Error ? error.message : "failed" });
    }
  }
  events.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return { accounts: accounts.map((account) => account.provider), events, errors };
}

export async function createEvent(deps: ConnectorDeps, userId: string, input: EventInput & { provider?: unknown }) {
  if (!input.title?.trim()) throw new ConnectorError("invalid", "An event needs a title.");
  validTime(input.start, "start");
  validTime(input.end, "end");
  if (Date.parse(input.end!) <= Date.parse(input.start!)) throw new ConnectorError("invalid", "The end must be after the start.");
  const provider = await pickProvider(deps, userId, input.provider, "calendar");
  const token = await accessToken(deps, userId, provider, "calendar");
  if (provider === "google") {
    const invite = input.attendees?.length ? "?sendUpdates=all" : "";
    return googleEventView(await api(deps, token, `https://www.googleapis.com/calendar/v3/calendars/primary/events${invite}`, { method: "POST", body: JSON.stringify(googleEventBody(input)) }));
  }
  return graphEventView(await api(deps, token, "https://graph.microsoft.com/v1.0/me/events", { method: "POST", body: JSON.stringify(graphEventBody(input)) }));
}

export async function updateEvent(deps: ConnectorDeps, userId: string, id: string, input: EventInput) {
  const { provider, raw } = splitId(id);
  const token = await accessToken(deps, userId, provider, "calendar");
  if (provider === "google") {
    return googleEventView(await api(deps, token, `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(raw)}?sendUpdates=all`, { method: "PATCH", body: JSON.stringify(googleEventBody(input)) }));
  }
  return graphEventView(await api(deps, token, `https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(raw)}`, { method: "PATCH", body: JSON.stringify(graphEventBody(input)) }));
}
