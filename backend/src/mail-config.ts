/**
 * Mail settings come from the environment and nothing else. SMTP is provider-agnostic:
 *   Gmail  (app password): SMTP_HOST=smtp.gmail.com        SMTP_PORT=465 SMTP_SECURE=true
 *   Brevo  (free relay)  : SMTP_HOST=smtp-relay.brevo.com  SMTP_PORT=587 SMTP_SECURE=false
 * See docs/email-setup.md.
 *
 * The reader is forgiving on purpose, because a typo here silently breaks verification and
 * password-reset mail:
 *   - common aliases are accepted (SMTP_PASSWORD, MAIL_HOST, MAIL_USER, EMAIL_FROM, GMAIL_APP_PASSWORD, ...);
 *   - surrounding quotes are removed, and Gmail app passwords lose the spaces Google shows them with;
 *   - a login and password without a host means Gmail (smtp.gmail.com:465, implicit TLS);
 *   - the From address defaults to the login, and for Gmail it is pinned to the login address
 *     (Gmail rejects or rewrites any other sender);
 *   - port/TLS mismatches (465 without TLS, 587 with TLS) are corrected, and port 25, which Google Cloud
 *     blocks, is moved to 465 for Gmail.
 * Every correction is reported in "warnings" so the smtp-check script can show it.
 */
export type MailConfig = {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
  /** Public web origin used in links inside emails. */
  appUrl: string;
};

type Env = Record<string, string | undefined>;

export const SMTP_ENV_ALIASES = {
  host: ["SMTP_HOST", "SMTP_SERVER", "MAIL_HOST", "MAIL_SERVER", "EMAIL_HOST", "EMAIL_SERVER"],
  port: ["SMTP_PORT", "MAIL_PORT", "EMAIL_PORT"],
  secure: ["SMTP_SECURE", "SMTP_TLS", "SMTP_SSL", "MAIL_SECURE", "MAIL_ENCRYPTION", "EMAIL_SECURE", "EMAIL_USE_SSL"],
  user: ["SMTP_USER", "SMTP_USERNAME", "SMTP_LOGIN", "MAIL_USER", "MAIL_USERNAME", "EMAIL_USER", "EMAIL_USERNAME", "EMAIL_HOST_USER", "GMAIL_USER"],
  pass: ["SMTP_PASS", "SMTP_PASSWORD", "SMTP_APP_PASSWORD", "MAIL_PASS", "MAIL_PASSWORD", "EMAIL_PASS", "EMAIL_PASSWORD", "EMAIL_HOST_PASSWORD", "GMAIL_APP_PASSWORD", "GMAIL_PASS", "GMAIL_PASSWORD"],
  from: ["MAIL_FROM", "SMTP_FROM", "EMAIL_FROM", "MAIL_SENDER", "SMTP_SENDER", "MAIL_FROM_ADDRESS", "DEFAULT_FROM_EMAIL"],
} as const;

export type MailConfigDiagnosis = {
  config: MailConfig | null;
  /** Why the mailer is off (empty when config is set). */
  problems: string[];
  /** Corrections that were applied, safe to print (never contain the password). */
  warnings: string[];
  /** Which variable each setting came from, e.g. { pass: "SMTP_PASSWORD" }. */
  sources: Partial<Record<keyof typeof SMTP_ENV_ALIASES, string>>;
  /** Length of the password after cleanup, for "is it the 16-letter app password?" checks. */
  passLength: number;
};

function clean(value: string | undefined) {
  let trimmed = value?.trim();
  if (!trimmed) return undefined;
  // A value pasted with its quotes into a shell export or an env file.
  if (trimmed.length >= 2 && (trimmed[0] === '"' || trimmed[0] === "'") && trimmed.at(-1) === trimmed[0]) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed ? trimmed : undefined;
}

function pick(env: Env, names: readonly string[]): { value?: string; name?: string } {
  for (const name of names) {
    const value = clean(env[name]);
    if (value !== undefined) return { value, name };
  }
  return {};
}

function parseBool(value: string | undefined): boolean | undefined {
  const v = value?.toLowerCase();
  if (!v) return undefined;
  if (["true", "1", "yes", "on", "ssl", "tls", "implicit"].includes(v)) return true;
  if (["false", "0", "no", "off", "starttls", "none"].includes(v)) return false;
  return undefined;
}

export function isGmailHost(host: string) {
  return /(^|\.)(gmail|googlemail)\.com$/i.test(host) || /^smtp(-relay)?\.gmail\.com$/i.test(host);
}

function isGmailAddress(value: string | undefined) {
  return Boolean(value && /@(gmail|googlemail)\.com$/i.test(value.trim()));
}

/** "Sophia <a@b.c>" -> { name: "Sophia", address: "a@b.c" }; "a@b.c" -> { address: "a@b.c" }. */
export function parseAddress(value: string): { name?: string; address: string } {
  const match = value.match(/^\s*"?([^"<]*?)"?\s*<\s*([^>]+?)\s*>\s*$/);
  if (match) return { ...(match[1]?.trim() ? { name: match[1].trim() } : {}), address: match[2]!.trim() };
  return { address: value.trim() };
}

/** a.person@gmail.com -> a.***@gmail.com. Safe for logs. */
export function maskAddress(value: string | undefined) {
  if (!value) return "(none)";
  const [local, domain] = value.split("@");
  if (!domain) return local!.slice(0, 2) + "***";
  return local!.slice(0, 2) + "***@" + domain;
}

export function diagnoseMailConfig(env: Env = process.env): MailConfigDiagnosis {
  const problems: string[] = [];
  const warnings: string[] = [];
  const sources: MailConfigDiagnosis["sources"] = {};
  const host0 = pick(env, SMTP_ENV_ALIASES.host);
  const port0 = pick(env, SMTP_ENV_ALIASES.port);
  const secure0 = pick(env, SMTP_ENV_ALIASES.secure);
  const user0 = pick(env, SMTP_ENV_ALIASES.user);
  const pass0 = pick(env, SMTP_ENV_ALIASES.pass);
  const from0 = pick(env, SMTP_ENV_ALIASES.from);
  for (const [key, found] of Object.entries({ host: host0, port: port0, secure: secure0, user: user0, pass: pass0, from: from0 })) {
    if (found.name) sources[key as keyof typeof SMTP_ENV_ALIASES] = found.name;
  }

  let host = host0.value;
  const user = user0.value;
  let pass = pass0.value;

  if (!host && !user && !pass && !from0.value) {
    return { config: null, problems: ["SMTP_HOST, SMTP_USER and SMTP_PASS are not set in the backend container"], warnings, sources, passLength: 0 };
  }
  if (!host) {
    if (user && pass) {
      host = "smtp.gmail.com";
      warnings.push("SMTP_HOST is not set: using smtp.gmail.com");
    } else {
      problems.push("SMTP_HOST is not set");
    }
  }
  if (Boolean(user) !== Boolean(pass)) problems.push(user ? "SMTP_USER is set but SMTP_PASS is empty" : "SMTP_PASS is set but SMTP_USER is empty");

  const gmail = Boolean(host && isGmailHost(host)) || (!host && isGmailAddress(user));
  if (pass && gmail && /\s/.test(pass)) {
    pass = pass.replace(/\s+/g, "");
    warnings.push("removed spaces from the Gmail app password");
  }
  if (pass && gmail && !/^[a-z]{16}$/i.test(pass)) {
    warnings.push("SMTP_PASS is " + pass.length + " characters; a Gmail app password is exactly 16 letters (your normal Gmail password will not work)");
  }
  if (user && gmail && !user.includes("@")) warnings.push("SMTP_USER should be the full Gmail address (name@gmail.com)");

  // From: default to the login; Gmail only sends as the signed-in account.
  let from = from0.value;
  if (!from) {
    if (user && user.includes("@")) {
      from = "Sophia <" + user + ">";
      warnings.push("MAIL_FROM is not set: sending as the SMTP_USER address");
    } else {
      problems.push("MAIL_FROM is not set (and SMTP_USER is not an email address to fall back to)");
    }
  } else if (gmail && user && user.includes("@")) {
    const parsed = parseAddress(from);
    if (parsed.address.toLowerCase() !== user.toLowerCase()) {
      from = (parsed.name ?? "Sophia") + " <" + user + ">";
      warnings.push("MAIL_FROM address differs from the Gmail login: sending as the login address instead");
    }
  }

  // Port and TLS.
  const secureRaw = secure0.value;
  const secureWanted = parseBool(secureRaw);
  if (secureRaw && secureWanted === undefined) warnings.push("SMTP_SECURE=" + secureRaw + " is not true/false: ignored");
  const portParsed = Number.parseInt(port0.value ?? "", 10);
  let port: number;
  if (Number.isInteger(portParsed) && portParsed > 0 && portParsed < 65536) {
    port = portParsed;
  } else {
    if (port0.value) warnings.push("SMTP_PORT=" + port0.value + " is not a port number: ignored");
    port = gmail ? 465 : secureWanted === true ? 465 : 587;
  }
  if (port === 25 && gmail) {
    port = 465;
    warnings.push("port 25 is blocked on Google Cloud: using 465");
  }
  let secure: boolean;
  if (port === 465) {
    if (secureWanted === false) warnings.push("port 465 needs TLS from the start: ignoring SMTP_SECURE=false");
    secure = true;
  } else if (port === 587 || port === 25 || port === 2525) {
    if (secureWanted === true) warnings.push("port " + port + " uses STARTTLS: ignoring SMTP_SECURE=true");
    secure = false;
  } else {
    secure = secureWanted ?? false;
  }

  const passLength = pass?.length ?? 0;
  if (problems.length || !host || !from) return { config: null, problems, warnings, sources, passLength };
  const appUrl = (clean(env.APP_PUBLIC_URL) ?? clean(env.FRONTEND_ORIGIN) ?? "").replace(/\/+$/, "");
  const config: MailConfig = { host, port, secure, ...(user ? { user, pass } : {}), from, appUrl };
  return { config, problems, warnings, sources, passLength };
}

export function readMailConfig(env: Env = process.env): MailConfig | null {
  return diagnoseMailConfig(env).config;
}

/** Owner switch for everything that is not a security email. Default off. */
export function engagementEmailsEnabled(env: Env = process.env) {
  const value = clean(env.SOPHIA_ENGAGEMENT_EMAILS)?.toLowerCase();
  return value === "on" || value === "true";
}
