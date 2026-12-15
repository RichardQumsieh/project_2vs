/**
 * SMTP self-check. Prints which variables the backend sees (never the password), the corrections
 * applied, then connects and logs in to the mail server and prints a clear reason on failure.
 *
 *   docker compose ... exec backend node dist/scripts/smtp-check.js                 # login only
 *   docker compose ... exec backend node dist/scripts/smtp-check.js you@gmail.com   # + send a test mail
 *   (dev container: npx tsx src/scripts/smtp-check.ts)
 *
 * Exit code: 0 works, 1 the server rejected or could not be reached, 2 not configured.
 */
import { checkSmtp, type SmtpCheckResult } from "../mailer.js";

export function formatSmtpCheck(result: SmtpCheckResult): string[] {
  const lines: string[] = [];
  const s = result.summary;
  const src = (key: keyof typeof s.sources) => (s.sources[key] ? " (from " + s.sources[key] + ")" : "");
  lines.push("[smtp] host     : " + (s.host ?? "(not set)") + src("host"));
  lines.push("[smtp] port     : " + (s.port ?? "(not set)") + (s.secure === undefined ? "" : s.secure ? " implicit TLS" : " STARTTLS") + src("port"));
  lines.push("[smtp] user     : " + (s.user ?? "(not set)") + src("user"));
  lines.push("[smtp] password : " + (s.passLength ? s.passLength + " characters" + (s.passLength === 16 ? " (looks like an app password)" : "") : "(not set)") + src("pass"));
  lines.push("[smtp] from     : " + (s.from ?? "(not set)") + src("from"));
  for (const warning of result.warnings) lines.push("[smtp] note     : " + warning);
  if (!result.configured) {
    for (const problem of result.problems) lines.push("[smtp] PROBLEM  : " + problem);
    lines.push("[smtp] RESULT   : NOT CONFIGURED. Add SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS and MAIL_FROM to /opt/sophia/.env, then recreate the backend.");
    return lines;
  }
  if (result.ok) {
    lines.push("[smtp] RESULT   : OK, logged in to " + s.host + ":" + s.port + (result.sentTestTo ? " and sent a test email to " + result.sentTestTo : ""));
    return lines;
  }
  const f = result.failure!;
  lines.push("[smtp] RESULT   : FAILED code=" + f.code + (f.responseCode !== undefined ? " response=" + f.responseCode : "") + (f.command ? " command=" + f.command : "") + " (" + f.kind + ")");
  lines.push("[smtp] FIX      : " + f.hint);
  if (f.detail) lines.push("[smtp] server   : " + f.detail);
  return lines;
}

const isMain = (() => {
  try {
    return typeof process.argv[1] === "string" && /smtp-check\.(js|ts)$/.test(process.argv[1]);
  } catch {
    return false;
  }
})();

if (isMain) {
  const sendTo = process.argv.slice(2).find((arg) => arg.includes("@")) ?? (process.env.SMTP_CHECK_TO || undefined);
  const result = await checkSmtp({ ...(sendTo ? { sendTo } : {}) });
  for (const line of formatSmtpCheck(result)) console.log(line);
  process.exit(result.ok ? 0 : result.configured ? 1 : 2);
}
