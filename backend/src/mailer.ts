import nodemailer from "nodemailer";
import { diagnoseMailConfig, isGmailHost, maskAddress, readMailConfig, type MailConfig, type MailConfigDiagnosis } from "./mail-config.js";

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
};

/**
 * Why a send failed, coarse enough to show people:
 *   - "config": the mail server refused our setup (bad login, sender rejected, TLS/port mismatch, unknown host).
 *               Retrying will not help until the owner fixes the server env.
 *   - "temporary": timeouts, connection drops, rate limits (421/45x). Retrying later can work.
 */
export type MailFailureKind = "config" | "temporary";

export type MailResult =
  | { ok: true }
  | { ok: false; reason: "not_configured" }
  | { ok: false; reason: "send_failed"; error?: string; kind?: MailFailureKind };

export type MailTransportLike = {
  sendMail(options: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
    headers?: Record<string, string>;
  }): Promise<unknown>;
  verify?: () => Promise<unknown>;
};

let override: { transport: MailTransportLike; config: MailConfig } | null = null;
let cached: { key: string; transport: MailTransportLike } | null = null;
let loggedOff = false;
let loggedWarnings = "";
let logger: (message: string) => void = (message) => console.warn(message);

/** Tests inject a fake transport and config. Pass null to go back to the environment. */
export function setMailTransportForTests(next: { transport: MailTransportLike; config: MailConfig } | null) {
  override = next;
  loggedOff = false;
  loggedWarnings = "";
}

export function setMailLogger(next: (message: string) => void) {
  logger = next;
}

export function currentMailConfig(): MailConfig | null {
  return override ? override.config : readMailConfig();
}

export function mailEnabled() {
  return currentMailConfig() !== null;
}

function transportFor(config: MailConfig): MailTransportLike {
  if (override) return override.transport;
  const key = JSON.stringify([config.host, config.port, config.secure, config.user, config.pass]);
  if (cached?.key === key) return cached.transport;
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    // On 587/25 insist on STARTTLS so credentials never go over plain text.
    ...(config.secure ? {} : { requireTLS: Boolean(config.user) }),
    tls: { servername: config.host, minVersion: "TLSv1.2" },
    ...(config.user ? { auth: { user: config.user, pass: config.pass } } : {}),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  }) as unknown as MailTransportLike;
  cached = { key, transport };
  return transport;
}

type SmtpErrorLike = { code?: unknown; responseCode?: unknown; command?: unknown; message?: unknown; response?: unknown };

export type SmtpFailure = {
  /** nodemailer code (EAUTH, ETIMEDOUT, ESOCKET, ...) or "error". */
  code: string;
  responseCode?: number;
  command?: string;
  kind: MailFailureKind;
  /** One-line fix for the owner. */
  hint: string;
  /** Server reply / error message with secrets and addresses removed. */
  detail: string;
};

function redact(text: string, config: MailConfig | null) {
  let out = text;
  if (config?.pass) {
    out = out.split(config.pass).join("[redacted]");
    // the pass with Google's spaces, in case it was echoed back as typed
    const spaced = config.pass.replace(/(.{4})(?=.)/g, "$1 ");
    out = out.split(spaced).join("[redacted]");
  }
  // email addresses -> masked
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => maskAddress(m));
  // base64 auth blobs that some servers echo back
  out = out.replace(/\b[A-Za-z0-9+/]{24,}={0,2}/g, "[redacted]");
  return out.replace(/\s+/g, " ").trim().slice(0, 300);
}

/** Turns a nodemailer error into a code, a category and an actionable hint. Never includes the password. */
export function classifySmtpError(error: unknown, config: MailConfig | null): SmtpFailure {
  const e = (error ?? {}) as SmtpErrorLike;
  const code = typeof e.code === "string" && e.code ? e.code : "error";
  const responseCode = typeof e.responseCode === "number" ? e.responseCode : undefined;
  const command = typeof e.command === "string" ? e.command : undefined;
  const message = typeof e.message === "string" ? e.message : String(error ?? "");
  const detail = redact(message, config);
  const lower = message.toLowerCase();
  const gmail = config ? isGmailHost(config.host) : false;
  const base = { code, ...(responseCode !== undefined ? { responseCode } : {}), ...(command ? { command } : {}), detail };

  if (code === "EAUTH" || responseCode === 535 || responseCode === 534 || /username and password not accepted|badcredentials|authentication failed|invalid login/.test(lower)) {
    return {
      ...base, kind: "config",
      hint: gmail
        ? "Gmail rejected the login. SMTP_USER must be the full Gmail address and SMTP_PASS a 16-letter app password from https://myaccount.google.com/apppasswords (2-Step Verification must be on). Your normal Gmail password does not work."
        : "The mail server rejected SMTP_USER / SMTP_PASS.",
    };
  }
  if (/wrong version number|ssl routines|unknown protocol|tls_validate_record_header/.test(lower)) {
    return { ...base, kind: "config", hint: "TLS mismatch: use port 465 with SMTP_SECURE=true, or 587 with SMTP_SECURE=false." };
  }
  if (code === "EDNS" || code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return { ...base, kind: code === "EAI_AGAIN" ? "temporary" : "config", hint: "SMTP_HOST " + (config?.host ?? "") + " could not be resolved. For Gmail use smtp.gmail.com." };
  }
  if (code === "EENVELOPE" || responseCode === 553 || responseCode === 550 || (responseCode === 501 && command === "MAIL FROM")) {
    return { ...base, kind: "config", hint: gmail ? "Gmail refused the sender or recipient. MAIL_FROM must use the same address as SMTP_USER." : "The server refused the sender or recipient address. Check MAIL_FROM." };
  }
  if (responseCode === 421 || responseCode === 450 || responseCode === 451 || responseCode === 452 || responseCode === 454 || /rate limit|too many|try again later|daily user sending limit|quota/.test(lower)) {
    return { ...base, kind: "temporary", hint: gmail ? "Gmail is rate limiting this account (about 500 mails/day). Wait and try again." : "The mail server is rate limiting or busy. Try again later." };
  }
  if (code === "ECONNREFUSED" || code === "ENETUNREACH" || code === "EHOSTUNREACH") {
    return { ...base, kind: "config", hint: "Could not connect to " + (config ? config.host + ":" + config.port : "the SMTP server") + ". Use port 465 (or 587); Google Cloud blocks port 25. Also check the VM firewall allows outbound traffic." };
  }
  if (code === "ETIMEDOUT" || code === "ECONNECTION" || code === "ESOCKET" || code === "ECONNRESET" || /timeout|timed out/.test(lower)) {
    return { ...base, kind: "temporary", hint: "The connection to " + (config ? config.host + ":" + config.port : "the SMTP server") + " timed out or dropped. Check outbound access to port " + (config?.port ?? 465) + " from the server (Google Cloud blocks 25, allows 465/587)." };
  }
  return { ...base, kind: "temporary", hint: "Unexpected SMTP error. Run the smtp-check script for details." };
}

function logConfigWarningsOnce(diagnosis: MailConfigDiagnosis) {
  if (override || !diagnosis.warnings.length) return;
  const key = diagnosis.warnings.join("|");
  if (key === loggedWarnings) return;
  loggedWarnings = key;
  logger("[smtp] config adjusted: " + diagnosis.warnings.join("; "));
}

/**
 * Sends one message. Never throws: a missing or broken mail setup returns { ok: false } so callers
 * can degrade. The "mail is off" notice is logged once per process; every send failure is logged
 * with its SMTP code and a hint (never the password, the body or the full recipient).
 */
export async function sendMail(message: MailMessage): Promise<MailResult> {
  const diagnosis = override ? null : diagnoseMailConfig();
  const config = override ? override.config : diagnosis!.config;
  if (!config) {
    if (!loggedOff) {
      loggedOff = true;
      const why = diagnosis?.problems.join("; ") || "SMTP_HOST / MAIL_FROM unset";
      logger("[smtp] [mail] SMTP is not configured (" + why + "): email features are off. See docs/email-setup.md.");
    }
    return { ok: false, reason: "not_configured" };
  }
  if (diagnosis) logConfigWarningsOnce(diagnosis);
  try {
    await transportFor(config).sendMail({
      from: config.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      ...(message.headers ? { headers: message.headers } : {}),
    });
    return { ok: true };
  } catch (error) {
    const failure = classifySmtpError(error, config);
    // A failed login can leave a broken pooled connection behind: rebuild next time.
    cached = null;
    logger(
      "[smtp] send failed code=" + failure.code +
      (failure.responseCode !== undefined ? " response=" + failure.responseCode : "") +
      (failure.command ? " command=" + failure.command : "") +
      " kind=" + failure.kind +
      " host=" + config.host + ":" + config.port + (config.secure ? " tls" : " starttls") +
      " user=" + maskAddress(config.user) +
      " to=" + maskAddress(message.to) +
      " | " + failure.hint + " | " + failure.detail,
    );
    return { ok: false, reason: "send_failed", error: failure.code, kind: failure.kind };
  }
}

export type SmtpCheckResult = {
  ok: boolean;
  configured: boolean;
  summary: { host?: string; port?: number; secure?: boolean; user?: string; from?: string; passLength: number; sources: MailConfigDiagnosis["sources"] };
  problems: string[];
  warnings: string[];
  failure?: SmtpFailure;
  sentTestTo?: string;
};

/** Connects and logs in (and optionally sends one test mail). Safe to print: no secrets. */
export async function checkSmtp(options: { sendTo?: string; env?: Record<string, string | undefined>; transport?: MailTransportLike } = {}): Promise<SmtpCheckResult> {
  const diagnosis = diagnoseMailConfig(options.env ?? process.env);
  const config = diagnosis.config;
  const summary = {
    ...(config ? { host: config.host, port: config.port, secure: config.secure, user: maskAddress(config.user), from: config.from.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => maskAddress(m)) } : {}),
    passLength: diagnosis.passLength,
    sources: diagnosis.sources,
  };
  if (!config) return { ok: false, configured: false, summary, problems: diagnosis.problems, warnings: diagnosis.warnings };
  const transport = options.transport ?? transportFor(config);
  try {
    if (transport.verify) await transport.verify();
    let sentTestTo: string | undefined;
    if (options.sendTo) {
      await transport.sendMail({
        from: config.from,
        to: options.sendTo,
        subject: "Sophia SMTP test",
        text: "This is a test email from your Sophia server. SMTP works.",
        html: "<p>This is a test email from your Sophia server. SMTP works.</p>",
      });
      sentTestTo = maskAddress(options.sendTo);
    }
    return { ok: true, configured: true, summary, problems: [], warnings: diagnosis.warnings, ...(sentTestTo ? { sentTestTo } : {}) };
  } catch (error) {
    cached = null;
    return { ok: false, configured: true, summary, problems: [], warnings: diagnosis.warnings, failure: classifySmtpError(error, config) };
  }
}
