/**
 * Mail settings come from the environment and nothing else. SMTP is provider-agnostic:
 *   Gmail  (app password): SMTP_HOST=smtp.gmail.com        SMTP_PORT=465 SMTP_SECURE=true
 *   Brevo  (free relay)  : SMTP_HOST=smtp-relay.brevo.com  SMTP_PORT=587 SMTP_SECURE=false
 * See docs/email-setup.md. Unset SMTP_HOST (or MAIL_FROM) turns the mailer off.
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

function clean(value: string | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function readMailConfig(env: Env = process.env): MailConfig | null {
  const host = clean(env.SMTP_HOST);
  const from = clean(env.MAIL_FROM);
  if (!host || !from) return null;
  const secureRaw = clean(env.SMTP_SECURE)?.toLowerCase();
  const portRaw = Number.parseInt(clean(env.SMTP_PORT) ?? "", 10);
  const port = Number.isInteger(portRaw) && portRaw > 0 && portRaw < 65536
    ? portRaw
    : secureRaw === "true" ? 465 : 587;
  // Port 465 is implicit TLS. Everything else upgrades with STARTTLS unless told otherwise.
  const secure = secureRaw === "true" ? true : secureRaw === "false" ? false : port === 465;
  const user = clean(env.SMTP_USER);
  const pass = clean(env.SMTP_PASS);
  // A username without a password (or the reverse) is a half-finished setup: treat as off.
  if (Boolean(user) !== Boolean(pass)) return null;
  const appUrl = (clean(env.APP_PUBLIC_URL) ?? clean(env.FRONTEND_ORIGIN) ?? "").replace(/\/+$/, "");
  return { host, port, secure, ...(user ? { user, pass } : {}), from, appUrl };
}

/** Owner switch for everything that is not a security email. Default off. */
export function engagementEmailsEnabled(env: Env = process.env) {
  const value = clean(env.SOPHIA_ENGAGEMENT_EMAILS)?.toLowerCase();
  return value === "on" || value === "true";
}
