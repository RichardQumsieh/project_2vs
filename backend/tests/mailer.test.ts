import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { engagementEmailsEnabled, readMailConfig } from "../src/mail-config.js";
import { sendMail, setMailLogger, setMailTransportForTests, mailEnabled } from "../src/mailer.js";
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
    assert.deepEqual(config, { host: "smtp.gmail.com", port: 465, secure: true, user: "me@gmail.com", pass: "abcd efgh ijkl mnop", from: "Sophia <me@gmail.com>", appUrl: "https://sophia.example.com" });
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
    assert.deepEqual(result, { ok: false, reason: "send_failed", error: "EENVELOPE" });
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
