/**
 * Inline connection prompts for interactive Sophia chat. A prompt is created only
 * when the model asks for an email or calendar tool and the actual account check
 * (or the tool itself) reports that the account is missing or needs reconnecting.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  accessToken,
  CONNECTOR_PROVIDERS,
  gmailConnectorEnabled,
  googleCalendarCredentials,
  googleMailCredentials,
  ConnectorError,
  isProvider,
  listAccounts,
  pickProvider,
  type AccountView,
  type ConnectorDeps,
  type ConnectorProvider,
} from "./sophia-connectors.js";

export type ConnectionCapability = "mail" | "calendar";
export type ConnectionProviderOption = { id: ConnectorProvider; action: "connect" | "reconnect" };

export type ConnectionPrompt = {
  id: string;
  capability: ConnectionCapability;
  reason: "not_connected" | "reconnect" | "unavailable";
  providers: ConnectionProviderOption[];
  unavailable: ConnectorProvider[];
  lang: "en" | "ar";
  state?: "active" | "continued" | "superseded";
};

export type StoredConnectionPrompt = ConnectionPrompt & {
  originalRequest: string;
  /** Hashes of the stored authorization when the prompt was made; never sent to the phone. */
  before: Partial<Record<ConnectorProvider, string | null>>;
};

const MAIL_TOOLS = new Set(["list_emails", "read_email", "draft_email", "send_email"]);
const CALENDAR_TOOLS = new Set(["list_events", "find_free_time", "create_event", "update_event"]);

export function connectionCapability(name: string): ConnectionCapability | null {
  if (MAIL_TOOLS.has(name)) return "mail";
  if (CALENDAR_TOOLS.has(name)) return "calendar";
  return null;
}

export type ConnectionNeed = { capability: ConnectionCapability; wanted: ConnectorProvider[]; reconnect: ConnectorProvider[] };

export function parseRawToolArgs(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function requestedProvider(name: string, args: Record<string, unknown>): ConnectorProvider | undefined {
  const id = name === "read_email" || name === "update_event" ? args.id
    : name === "send_email" || name === "draft_email" ? args.reply_to_id : undefined;
  if (typeof id === "string") {
    const prefix = id.split(":")[0];
    if (isProvider(prefix)) return prefix;
  }
  return isProvider(args.provider) ? args.provider : undefined;
}

/** The phone's own calendar can still answer this request without a connected account. */
export function deviceCanAnswer(name: string, args: Record<string, unknown>, deviceCalendar: boolean): boolean {
  if (connectionCapability(name) !== "calendar") return false;
  if (name === "update_event") return typeof args.id === "string" && args.id.startsWith("device:");
  if (name === "create_event" && args.target === "device") return true;
  if (!deviceCalendar) return false;
  if (name === "list_events" || name === "find_free_time") return true;
  if (name === "create_event") return args.target !== "account" && !isProvider(args.provider);
  return false;
}

function availableProviders(deps: ConnectorDeps): ConnectorProvider[] {
  const cfg = deps.config;
  if (!cfg.enabled || !cfg.redirectUri) return [];
  return CONNECTOR_PROVIDERS.filter((provider) =>
    provider === "google"
      ? Boolean(googleCalendarCredentials(cfg) || (gmailConnectorEnabled(cfg) && googleMailCredentials(cfg)))
      : Boolean(cfg[provider]),
  );
}

/**
 * Checks the real connection for a tool the model requested.
 * Returns null when the tool can proceed (or failed for an unrelated reason).
 */
export async function findConnectionNeed(
  deps: ConnectorDeps,
  userId: string,
  name: string,
  args: Record<string, unknown>,
  options: { deviceCalendar?: boolean; failed?: "not_connected" | "reconnect" } = {},
): Promise<ConnectionNeed | null> {
  const capability = connectionCapability(name);
  if (!capability) return null;
  if (!options.failed && deviceCanAnswer(name, args, options.deviceCalendar === true)) return null;
  const wanted = requestedProvider(name, args);
  const accounts = await listAccounts(deps, userId);
  let provider: ConnectorProvider | undefined;
  try {
    provider = await pickProvider(deps, userId, wanted, capability);
  } catch (error) {
    if (!(error instanceof ConnectorError)) throw error;
  }

  if (provider) {
    try {
      await accessToken(deps, userId, provider, capability);
      if (!options.failed) return null;
    } catch (error) {
      if (!(error instanceof ConnectorError) || (error.code !== "not_connected" && error.code !== "reconnect")) {
        // Unrelated provider outage: let the tool report its own honest error.
        if (!options.failed) {
          if (error instanceof ConnectorError) {
            if (error.code === "not_configured" && accounts.length === 0) return { capability, wanted: [], reconnect: [] };
            return null;
          }
          throw error;
        }
      }
    }
    const account = accounts.find((entry) => entry.provider === provider);
    const reconnect = options.failed === "reconnect" || (account !== undefined && accounts.some((entry) => entry.provider === provider));
    if (wanted) return { capability, wanted: [wanted], reconnect: reconnect ? [wanted] : [] };
    if (reconnect) return { capability, wanted: [], reconnect: [provider] };
    return { capability, wanted: [], reconnect: [] };
  }

  // An account exists but the person didn't grant the permission this tool needs.
  const limited = accounts
    .filter((account) => (!wanted || account.provider === wanted) && !account[capability])
    .map((account) => account.provider);
  return { capability, wanted: wanted ? [wanted] : [], reconnect: limited };
}

async function authorizationSnapshot(deps: ConnectorDeps, userId: string, provider: ConnectorProvider): Promise<string | null> {
  try {
    const table = deps.db.sophiaConnectedAccount;
    if (!table) return null;
    // Google can have a second row ("google_mail") when Gmail uses its own OAuth client.
    const rows = provider === "google" && typeof table.findMany === "function"
      ? (await table.findMany({ where: { userId } })).filter((row) => row.provider === "google" || row.provider === "google_mail").sort((a, b) => a.provider.localeCompare(b.provider))
      : [await table.findFirst({ where: { userId, provider } })].filter((row) => row !== null);
    if (rows.length === 0) return null;
    return createHash("sha256").update(JSON.stringify(rows.map((row) => [row.id, row.accessCiphertext, row.refreshCiphertext, row.status, row.scopes]))).digest("hex");
  } catch (error) {
    if (deps.db.sophiaConnectedAccount && (error as { code?: string })?.code !== "P2021") throw error;
    return null;
  }
}

export function mergeConnectionNeeds(a: ConnectionNeed, b: ConnectionNeed): ConnectionNeed {
  if (a.capability !== b.capability) return a;
  return {
    capability: a.capability,
    wanted: a.wanted.length === 0 || b.wanted.length === 0 ? [] : [...new Set([...a.wanted, ...b.wanted])],
    reconnect: [...new Set([...a.reconnect, ...b.reconnect])],
  };
}

export async function buildConnectionPrompt(
  deps: ConnectorDeps,
  userId: string,
  need: ConnectionNeed,
  originalRequest: string,
  lang: "en" | "ar",
  completed: string[] = [],
): Promise<{ stored: StoredConnectionPrompt; reply: string }> {
  const accounts = await listAccounts(deps, userId);
  const available = availableProviders(deps);
  const candidates = need.wanted.length > 0 ? need.wanted : CONNECTOR_PROVIDERS;
  const all: ConnectionProviderOption[] = candidates.map((id) => {
    const account = accounts.find((entry) => entry.provider === id);
    const reconnect = need.reconnect.includes(id) || Boolean(account && (account.status !== "connected" || !account[need.capability]));
    return { id, action: reconnect ? "reconnect" : "connect" };
  });
  all.sort((a, b) => Number(b.action === "reconnect") - Number(a.action === "reconnect"));
  const providers = all.filter((option) => available.includes(option.id));
  const unavailable = all.filter((option) => !available.includes(option.id)).map((option) => option.id);
  const reason: ConnectionPrompt["reason"] = providers.length === 0 ? "unavailable"
    : all.some((option) => option.action === "reconnect") ? "reconnect" : "not_connected";

  const before: StoredConnectionPrompt["before"] = {};
  for (const option of providers) before[option.id] = await authorizationSnapshot(deps, userId, option.id);

  const name = (id: ConnectorProvider) => id === "google" ? "Google" : "Outlook";
  const list = (ids: ConnectorProvider[], ar: boolean) => ids.map(name).join(ar ? " أو " : " or ");
  const reconnected = all.filter((option) => option.action === "reconnect").map((option) => option.id);
  const mail = need.capability === "mail";
  let reply: string;
  if (lang === "ar") {
    const what = mail ? "بريدك الإلكتروني" : "تقويمك";
    if (reason === "unavailable") {
      reply = `لم أتمكن من الوصول إلى ${what}: تسجيل الدخول عبر ${list(candidates, true)} غير متاح على هذا الخادم حاليًا.`;
    } else {
      if (reconnected.length > 0) reply = `لم أتمكن من الوصول إلى ${what} لأن صلاحية الوصول إلى ${list(reconnected, true)} انتهت أو لم تعد كافية.`;
      else if (need.wanted.length > 0) reply = `لم أتمكن من الوصول إلى ${what} لأن ${list(need.wanted, true)} غير متصل.`;
      else reply = `لم أتمكن من الوصول إلى ${what} لأنه لا يوجد حساب ${mail ? "بريد إلكتروني" : "تقويم"} متصل.`;
      const choices = providers.map((option) => `${option.action === "reconnect" ? "إعادة ربط" : "ربط"} ${name(option.id)}`);
      reply += ` اختر ${choices.join(" أو ")} وسأتابع طلبك تلقائيًا.`;
    }
  } else {
    const what = mail ? "your email" : "your calendar";
    if (reason === "unavailable") {
      reply = `I couldn't access ${what}: ${list(candidates, false)} sign-in isn't available on this server right now.`;
    } else {
      if (reconnected.length > 0) reply = `I couldn't access ${what} because ${list(reconnected, false)} access expired or is no longer sufficient.`;
      else if (need.wanted.length > 0) reply = `I couldn't access ${what} because ${list(need.wanted, false)} isn't connected.`;
      else reply = `I couldn't access ${what} because no ${mail ? "email" : "calendar"} account is connected.`;
      const choices = providers.map((option) => `${option.action === "reconnect" ? "reconnect" : "connect"} ${name(option.id)}`).join(" or ");
      reply += ` ${choices.charAt(0).toUpperCase()}${choices.slice(1)} and I'll continue your request automatically.`;
    }
  }
  if (!mail && reason !== "unavailable") {
    reply += lang === "ar" ? " يمكنك أيضًا السماح باستخدام تقويم الهاتف من التطبيقات المتصلة." : "";
  }
  if (completed.length > 0) {
    const done = completed.slice(-3).join("; ");
    reply += lang === "ar" ? ` ما تم إنجازه قبل ذلك: ${done}.` : ` Already completed: ${done}.`;
  }

  return {
    stored: { id: randomUUID(), capability: need.capability, reason, providers, unavailable, lang, originalRequest, before },
    reply,
  };
}

export function publicConnectionPrompt(stored: StoredConnectionPrompt, state: ConnectionPrompt["state"] = "active"): ConnectionPrompt {
  return {
    id: stored.id,
    capability: stored.capability,
    reason: stored.reason,
    providers: stored.providers,
    unavailable: stored.unavailable,
    lang: stored.lang,
    state,
  };
}

/** True only when the server now holds a usable authorization that changed since the prompt. */
export async function connectionReadyToResume(deps: ConnectorDeps, userId: string, stored: StoredConnectionPrompt, provider: ConnectorProvider): Promise<boolean> {
  if (!stored.providers.some((option) => option.id === provider)) return false;
  const account: AccountView | undefined = (await listAccounts(deps, userId)).find((entry) => entry.provider === provider);
  if (!account || account.status !== "connected" || !account[stored.capability]) return false;
  const now = await authorizationSnapshot(deps, userId, provider);
  return now !== null && now !== (stored.before[provider] ?? null);
}
