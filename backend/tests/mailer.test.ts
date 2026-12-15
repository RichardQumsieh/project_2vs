import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { engagementEmailsEnabled, readMailConfig } from "../src/mail-config.js";
import { checkSmtp, classifySmtpError, sendMail, setMailLogger, setMailTransportForTests, mailEnabled } from "../src/mailer.js";
import { diagnoseMailConfig, parseAddress } from "../src/mail-config.js";
import { formatSmtpCheck } from "../src/scripts/smtp-check.js";
import { digestMail, escapeHtml, missYouMail, resetPasswordMail, updateMail, verifyEmailMail, welcomeMail } from "../src/email-templates.js";

afterEach(() => setMailTransportForTests(null));

describe("mail config", () => {
  it("is off until a host and a From address exist", () => {
    assert.equal(readMailConfig({}), null);
    assert.equal(readMailConfig({ SMTP_HOST: "smtp.gmail.com" }), null);
    assert.equal(readMailConfig({ MAIL_FROM: "Sophia <a@b.c>" }), null);
  });

  it("works for Gmail with an app password (465, implicit TLS)", () => {
    const config = readMailConfig({ SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "465", SMTP_SECURE: "true", SMTP_USER: "me@gmail.com", SMTP_PASS: "abcd efgh ijkl mnop", MAIL_FROM: "Sophia <me@gmail.com>", APP_PUBLIC_URL: "https://sophia.example.com/" });
    // Google shows app passwords in groups of four; the spaces are removed before login.
    assert.deepEqual(config, { host: "smtp.gmail.com", port: 465, secure: true, user: "me@gmail.com", pass: "abcdefghijklmnop", from: "Sophia <me@gmail.com>", appUrl: "https://sophia.example.com" });
  });

  it("works for Brevo (587, STARTTLS)", () => {
    const config = readMailConfig({ SMTP_HOST: "smtp-relay.brevo.com", SMTP_PORT: "587", SMTP_SECURE: "false", SMTP_USER: "login@smtp-brevo.com", SMTP_PASS: "xsmtpsib-1", MAIL_FROM: "Sophia <hello@example.com>", FRONTEND_ORIGIN: "https://web.example.com" });
    assert.equal(config?.port, 587);
    assert.equal(config?.secure, false);
    assert.equal(config?.appUrl, "https://web.example.com");
  });

  it("infers TLS from the port and treats blank values as unset", () => {
    assert.equal(readMailConfig({ SMTP_HOST: "h", MAIL_FROM: "a@b.c", SMTP_PORT: "465" })?.secure, true);
    assert.equal(readMailConfig({ SMTP_HOST: "h", MAIL_FROM: "a@b.c" })?.port, 587);
    assert.equal(readMailConfig({ SMTP_HOST: "h", MAIL_FROM: "a@b.c", SMTP_USER: "", SMTP_PASS: "" })?.user, undefined);
  });

  it("treats a username without a password as unconfigured", () => {
    assert.equal(readMailConfig({ SMTP_HOST: "h", MAIL_FROM: "a@b.c", SMTP_USER: "u" }), null);
  });

  it("keeps engagement emails off unless SOPHIA_ENGAGEMENT_EMAILS=on", () => {
    assert.equal(engagementEmailsEnabled({}), false);
    assert.equal(engagementEmailsEnabled({ SOPHIA_ENGAGEMENT_EMAILS: "off" }), false);
    assert.equal(engagementEmailsEnabled({ SOPHIA_ENGAGEMENT_EMAILS: "" }), false);
    assert.equal(engagementEmailsEnabled({ SOPHIA_ENGAGEMENT_EMAILS: "on" }), true);
  });
});

describe("mailer", () => {
  const config = { host: "h", port: 587, secure: false, from: "Sophia <a@b.c>", appUrl: "https://app.example.com" };

  it("passes the From address, headers and both bodies to the transport", async () => {
    const calls: unknown[] = [];
    setMailTransportForTests({ config, transport: { sendMail: async (options) => { calls.push(options); } } });
    assert.equal(mailEnabled(), true);
    const result = await sendMail({ to: "x@y.z", subject: "S", text: "T", html: "<p>H</p>", headers: { "List-Unsubscribe": "<https://u>" } });
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(calls[0], { from: "Sophia <a@b.c>", to: "x@y.z", subject: "S", text: "T", html: "<p>H</p>", headers: { "List-Unsubscribe": "<https://u>" } });
  });

  it("reports failures without throwing or leaking the recipient", async () => {
    setMailTransportForTests({ config, transport: { sendMail: async () => { throw Object.assign(new Error("550 x@y.z rejected"), { code: "EENVELOPE" }); } } });
    const result = await sendMail({ to: "x@y.z", subject: "S", text: "T", html: "H" });
    assert.deepEqual(result, { ok: false, reason: "send_failed", error: "EENVELOPE", kind: "config" });
  });

  it("is off without SMTP and logs that once", async () => {
    const logs: string[] = [];
    const previous = { host: process.env.SMTP_HOST, from: process.env.MAIL_FROM };
    delete process.env.SMTP_HOST;
    delete process.env.MAIL_FROM;
    setMailLogger((message) => logs.push(message));
    setMailTransportForTests(null);
    try {
      assert.equal(mailEnabled(), false);
      assert.deepEqual(await sendMail({ to: "a@b.c", subject: "S", text: "T", html: "H" }), { ok: false, reason: "not_configured" });
      await sendMail({ to: "a@b.c", subject: "S", text: "T", html: "H" });
      assert.equal(logs.length, 1);
      assert.match(logs[0]!, /SMTP is not configured/);
    } finally {
      if (previous.host) process.env.SMTP_HOST = previous.host;
      if (previous.from) process.env.MAIL_FROM = previous.from;
      setMailLogger((message) => console.warn(message));
    }
  });
});

describe("templates", () => {
  it("escapes user-controlled text", () => {
    assert.equal(escapeHtml("<b>\"x\" & 'y'</b>"), "&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;");
    const mail = welcomeMail({ name: "<script>alert(1)<\/script> Eve", appUrl: "https://app.example.com", unsubscribeUrl: "https://api.example.com/u?t=1" });
    assert.ok(!mail.html.includes("<script>"));
    assert.match(mail.html, /Hi &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  });

  it("refuses non-http links in buttons", () => {
    const mail = updateMail({ name: "A", version: "1", notes: [], url: "javascript:alert(1)", unsubscribeUrl: "https://x/u" });
    assert.ok(!mail.html.includes("javascript:"));
  });

  it("renders html and plain text for every kind, with a viewport tag and the encryption promise", () => {
    const unsubscribeUrl = "https://api.example.com/email/unsubscribe?t=abc";
    const all = [
      verifyEmailMail({ name: "Alex", code: "123456", minutes: 15 }),
      resetPasswordMail({ name: "Alex", code: "123456", minutes: 15, link: "https://app.example.com/reset-password?token=t" }),
      welcomeMail({ name: "Alex", appUrl: "https://app.example.com", unsubscribeUrl }),
      missYouMail({ name: "Alex", stage: 7, appUrl: "https://app.example.com", unsubscribeUrl }),
      missYouMail({ name: "Alex", stage: 21, appUrl: "https://app.example.com", unsubscribeUrl }),
      digestMail({ name: "Alex", items: [{ count: 2, label: "deals waiting" }], appUrl: "https://app.example.com", unsubscribeUrl }),
      updateMail({ name: "Alex", version: "1.2.0", notes: ["One", "Two"], url: "https://get.example.com", unsubscribeUrl }),
    ];
    for (const mail of all) {
      assert.ok(mail.subject.length > 3);
      assert.match(mail.html, /name="viewport"/);
      assert.match(mail.html, /end-to-end encrypted/);
      assert.match(mail.text, /end-to-end encrypted/);
      assert.ok(mail.text.length > 40 && !/<[a-z]+/i.test(mail.text));
    }
    for (const mail of all.slice(2)) {
      assert.match(mail.html, /Unsubscribe in one tap/);
      assert.ok(mail.text.includes(unsubscribeUrl));
    }
    // Security mail has no marketing footer.
    assert.ok(!all[0]!.html.includes("Unsubscribe"));
  });
});

describe("mail config: forgiving Gmail setup", () => {
  const gmail = { host: "smtp.gmail.com", port: 465, secure: true, user: "me@gmail.com", pass: "abcdefghijklmnop", from: "Sophia <me@gmail.com>", appUrl: "" };

  it("defaults to smtp.gmail.com:465 TLS and the login as sender when only user and password are set", () => {
    const d = diagnoseMailConfig({ SMTP_USER: "me@gmail.com", SMTP_PASS: "abcd efgh ijkl mnop" });
    assert.deepEqual(d.config, gmail);
    assert.ok(d.warnings.some((w) => /smtp\.gmail\.com/.test(w)));
    assert.ok(d.warnings.some((w) => /MAIL_FROM is not set/.test(w)));
  });

  it("accepts common aliases and quoted values", () => {
    const d = diagnoseMailConfig({ MAIL_HOST: "smtp.gmail.com", MAIL_PORT: "465", MAIL_USERNAME: "me@gmail.com", SMTP_PASSWORD: '"abcd efgh ijkl mnop"', EMAIL_FROM: "'Sophia <me@gmail.com>'" });
    assert.deepEqual(d.config, gmail);
    assert.deepEqual(d.sources, { host: "MAIL_HOST", port: "MAIL_PORT", user: "MAIL_USERNAME", pass: "SMTP_PASSWORD", from: "EMAIL_FROM" });
    assert.equal(diagnoseMailConfig({ SMTP_HOST: "smtp.gmail.com", EMAIL_USER: "me@gmail.com", GMAIL_APP_PASSWORD: "abcdefghijklmnop" }).config?.pass, "abcdefghijklmnop");
  });

  it("pins the Gmail sender to the login address but keeps the display name", () => {
    const d = diagnoseMailConfig({ SMTP_HOST: "smtp.gmail.com", SMTP_USER: "me@gmail.com", SMTP_PASS: "abcdefghijklmnop", MAIL_FROM: "Sophia App <noreply@sophia-build.com>" });
    assert.equal(d.config?.from, "Sophia App <me@gmail.com>");
    // Other providers keep the configured sender.
    assert.equal(readMailConfig({ SMTP_HOST: "smtp-relay.brevo.com", SMTP_USER: "x@smtp-brevo.com", SMTP_PASS: "k", MAIL_FROM: "Sophia <hi@d.com>" })?.from, "Sophia <hi@d.com>");
  });

  it("fixes port/TLS mismatches and moves Gmail off port 25", () => {
    const base = { SMTP_HOST: "smtp.gmail.com", SMTP_USER: "me@gmail.com", SMTP_PASS: "abcdefghijklmnop" };
    assert.deepEqual([readMailConfig({ ...base, SMTP_PORT: "465", SMTP_SECURE: "false" })?.port, readMailConfig({ ...base, SMTP_PORT: "465", SMTP_SECURE: "false" })?.secure], [465, true]);
    assert.deepEqual([readMailConfig({ ...base, SMTP_PORT: "587", SMTP_SECURE: "true" })?.port, readMailConfig({ ...base, SMTP_PORT: "587", SMTP_SECURE: "true" })?.secure], [587, false]);
    assert.equal(readMailConfig({ ...base, SMTP_PORT: "25" })?.port, 465);
    assert.equal(readMailConfig({ ...base, SMTP_SECURE: "yes" })?.secure, true);
    assert.equal(readMailConfig({ ...base, SMTP_PORT: "abc" })?.port, 465);
  });

  it("warns when the Gmail password is not a 16-letter app password and explains what is missing", () => {
    assert.ok(diagnoseMailConfig({ SMTP_USER: "me@gmail.com", SMTP_PASS: "MyNormalPassword1!" }).warnings.some((w) => /16 letters/.test(w)));
    assert.deepEqual(diagnoseMailConfig({ SMTP_HOST: "smtp.gmail.com", SMTP_USER: "me@gmail.com" }).problems, ["SMTP_USER is set but SMTP_PASS is empty", "MAIL_FROM is not set (and SMTP_USER is not an email address to fall back to)"].slice(0, 1));
    assert.equal(diagnoseMailConfig({}).config, null);
  });

  it("parses display-name addresses", () => {
    assert.deepEqual(parseAddress("Sophia <a@b.c>"), { name: "Sophia", address: "a@b.c" });
    assert.deepEqual(parseAddress('"Sophia App" <a@b.c>'), { name: "Sophia App", address: "a@b.c" });
    assert.deepEqual(parseAddress("a@b.c"), { address: "a@b.c" });
  });
});

describe("SMTP errors are classified and logged without secrets", () => {
  const config = { host: "smtp.gmail.com", port: 465, secure: true, user: "me@gmail.com", pass: "abcdefghijklmnop", from: "Sophia <me@gmail.com>", appUrl: "" };

  it("maps nodemailer errors to a kind and a hint", () => {
    const auth = classifySmtpError(Object.assign(new Error("Invalid login: 535-5.7.8 Username and Password not accepted"), { code: "EAUTH", responseCode: 535, command: "AUTH PLAIN" }), config);
    assert.equal(auth.kind, "config");
    assert.match(auth.hint, /app password/);
    assert.equal(classifySmtpError(Object.assign(new Error("Connection timeout"), { code: "ETIMEDOUT" }), config).kind, "temporary");
    assert.equal(classifySmtpError(Object.assign(new Error("4.7.0 Try again later"), { code: "EMESSAGE", responseCode: 421 }), config).kind, "temporary");
    assert.match(classifySmtpError(Object.assign(new Error("ssl3_get_record:wrong version number"), { code: "ESOCKET" }), config).hint, /465/);
    assert.equal(classifySmtpError(Object.assign(new Error("getaddrinfo ENOTFOUND smtp.gmial.com"), { code: "EDNS" }), config).kind, "config");
    assert.match(classifySmtpError(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }), config).hint, /port 25/);
  });

  it("logs the code, kind and hint but never the password or full addresses", async () => {
    const logs: string[] = [];
    setMailLogger((message) => logs.push(message));
    setMailTransportForTests({ config, transport: { sendMail: async () => { throw Object.assign(new Error("535 auth abcdefghijklmnop for me@gmail.com rejected"), { code: "EAUTH", responseCode: 535, command: "AUTH PLAIN" }); } } });
    try {
      const result = await sendMail({ to: "friend@example.com", subject: "S", text: "T", html: "H" });
      assert.deepEqual(result, { ok: false, reason: "send_failed", error: "EAUTH", kind: "config" });
      assert.equal(logs.length, 1);
      assert.match(logs[0]!, /\[smtp\] send failed code=EAUTH response=535 command=AUTH PLAIN kind=config/);
      assert.doesNotMatch(logs[0]!, /abcdefghijklmnop/);
      assert.doesNotMatch(logs[0]!, /friend@example\.com|me@gmail\.com/);
    } finally {
      setMailLogger((message) => console.warn(message));
    }
  });

  it("smtp-check reports OK, a failure with a fix, or not configured", async () => {
    const env = { SMTP_USER: "me@gmail.com", SMTP_PASS: "abcd efgh ijkl mnop" };
    const sent: unknown[] = [];
    const ok = await checkSmtp({ env, sendTo: "me@gmail.com", transport: { verify: async () => true, sendMail: async (m) => { sent.push(m); } } });
    assert.equal(ok.ok, true);
    assert.equal(ok.summary.passLength, 16);
    assert.equal(sent.length, 1);
    const okText = formatSmtpCheck(ok).join("\n");
    assert.match(okText, /RESULT   : OK/);
    assert.doesNotMatch(okText, /abcd ?efgh/);

    const bad = await checkSmtp({ env, transport: { verify: async () => { throw Object.assign(new Error("535 BadCredentials"), { code: "EAUTH", responseCode: 535 }); }, sendMail: async () => undefined } });
    assert.equal(bad.ok, false);
    assert.equal(bad.failure?.code, "EAUTH");
    assert.match(formatSmtpCheck(bad).join("\n"), /FAILED code=EAUTH[\s\S]*FIX/);

    const off = await checkSmtp({ env: {} });
    assert.equal(off.configured, false);
    assert.match(formatSmtpCheck(off).join("\n"), /NOT CONFIGURED/);
  });
});
