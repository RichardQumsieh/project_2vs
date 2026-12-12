import nodemailer from "nodemailer";
import { readMailConfig, type MailConfig } from "./mail-config.js";

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
};

export type MailResult =
  | { ok: true }
  | { ok: false; reason: "not_configured" | "send_failed"; error?: string };

export type MailTransportLike = {
  sendMail(options: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
    headers?: Record<string, string>;
  }): Promise<unknown>;
};

let override: { transport: MailTransportLike; config: MailConfig } | null = null;
let cached: { key: string; transport: MailTransportLike } | null = null;
let loggedOff = false;
let logger: (message: string) => void = (message) => console.warn(message);

/** Tests inject a fake transport and config. Pass null to go back to the environment. */
export function setMailTransportForTests(next: { transport: MailTransportLike; config: MailConfig } | null) {
  override = next;
  loggedOff = false;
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
    ...(config.user ? { auth: { user: config.user, pass: config.pass } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  }) as unknown as MailTransportLike;
  cached = { key, transport };
  return transport;
}

/**
 * Sends one message. Never throws: a missing or broken mail setup returns { ok: false } so callers
 * can degrade. The "mail is off" notice is logged once per process.
 */
export async function sendMail(message: MailMessage): Promise<MailResult> {
  const config = currentMailConfig();
  if (!config) {
    if (!loggedOff) {
      loggedOff = true;
      logger("[mail] SMTP is not configured (SMTP_HOST / MAIL_FROM unset): email features are off. See docs/email-setup.md.");
    }
    return { ok: false, reason: "not_configured" };
  }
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
    // Do not log the recipient or the body: only the failure class.
    const code = typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : "error";
    return { ok: false, reason: "send_failed", error: code };
  }
}
