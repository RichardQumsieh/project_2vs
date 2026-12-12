/**
 * Branded, responsive HTML plus plain-text bodies. Warm and short. Nothing here ever takes
 * message content: Sophia chats are end-to-end encrypted and the server cannot read them.
 */
export type Rendered = { subject: string; html: string; text: string };

const BRAND = "#6D4AFF";
const INK = "#1B1630";
const MUTED = "#6B6785";
const WASH = "#F5F2FF";

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function firstName(name?: string | null) {
  const trimmed = name?.trim();
  if (!trimmed) return null;
  return trimmed.split(/\s+/)[0]!.slice(0, 40);
}

function hello(name?: string | null) {
  const first = firstName(name);
  return first ? "Hi " + first + "," : "Hi there,";
}

/** Only http(s) URLs may end up in an href. */
function safeUrl(url: string) {
  return /^https?:\/\//i.test(url) ? url : "#";
}

type Layout = {
  preheader: string;
  heading: string;
  paragraphs: string[];
  /** Big monospace one-time code. */
  code?: string;
  button?: { label: string; url: string };
  footerNote?: string;
  unsubscribeUrl?: string;
};

function layout(input: Layout) {
  const paragraphs = input.paragraphs
    .map((p) => '<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:' + INK + ';">' + p + "</p>")
    .join("");
  const code = input.code
    ? '<div style="margin:8px 0 24px;padding:18px 12px;background:' + WASH + ';border-radius:14px;text-align:center;font-family:SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;letter-spacing:8px;font-weight:700;color:' + INK + ';">' + escapeHtml(input.code) + "</div>"
    : "";
  const button = input.button
    ? '<p style="margin:8px 0 24px;"><a href="' + escapeHtml(safeUrl(input.button.url)) + '" style="display:inline-block;background:' + BRAND + ';color:#ffffff;text-decoration:none;font-weight:600;font-size:16px;padding:14px 26px;border-radius:999px;">' + escapeHtml(input.button.label) + "</a></p>"
    : "";
  const unsubscribe = input.unsubscribeUrl
    ? '<p style="margin:12px 0 0;font-size:12px;line-height:1.5;color:' + MUTED + ';">Not your thing? <a href="' + escapeHtml(safeUrl(input.unsubscribeUrl)) + '" style="color:' + MUTED + ';">Unsubscribe in one tap</a>. You can also change this any time in Sophia under You \u2192 Email &amp; recovery.</p>'
    : "";
  const note = input.footerNote
    ? '<p style="margin:0;font-size:12px;line-height:1.5;color:' + MUTED + ';">' + input.footerNote + "</p>"
    : "";
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="color-scheme" content="light"><title>' + escapeHtml(input.heading) + "</title></head>" +
    '<body style="margin:0;padding:0;background:#EEEAF8;">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;">' + escapeHtml(input.preheader) + "</div>" +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EEEAF8;"><tr><td align="center" style="padding:28px 14px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:24px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;">' +
    '<tr><td style="padding:30px 32px 6px;"><span style="font-family:Georgia,\'Times New Roman\',serif;font-size:26px;letter-spacing:-0.5px;color:' + BRAND + ';">Sophia</span></td></tr>' +
    '<tr><td style="padding:10px 32px 4px;"><h1 style="margin:0 0 16px;font-family:Georgia,\'Times New Roman\',serif;font-weight:400;font-size:28px;line-height:1.25;color:' + INK + ';">' + escapeHtml(input.heading) + "</h1>" +
    paragraphs + code + button + "</td></tr>" +
    '<tr><td style="padding:8px 32px 30px;border-top:1px solid #F0ECFA;">' +
    '<p style="margin:16px 0 8px;font-size:12px;line-height:1.5;color:' + MUTED + ';">Your chats stay end-to-end encrypted. Sophia\u2019s servers never read them, and this email never contains message content.</p>' +
    note + unsubscribe + "</td></tr></table></td></tr></table></body></html>"
  );
}

function plain(input: { heading: string; lines: string[]; code?: string; button?: { label: string; url: string }; unsubscribeUrl?: string }) {
  const parts = [input.heading, "", ...input.lines];
  if (input.code) parts.push("", input.code);
  if (input.button) parts.push("", input.button.label + ": " + input.button.url);
  parts.push("", "\u2014 Sophia", "Your chats stay end-to-end encrypted. This email never contains message content.");
  if (input.unsubscribeUrl) parts.push("", "Unsubscribe in one tap: " + input.unsubscribeUrl);
  return parts.join("\n");
}

export function spacedCode(code: string) {
  return code.length === 6 ? code.slice(0, 3) + " " + code.slice(3) : code;
}

export function verifyEmailMail(input: { name?: string | null; code: string; minutes: number }): Rendered {
  const intro = "Enter this code in Sophia to confirm your email. It works for " + input.minutes + " minutes and only once.";
  return {
    subject: "Your Sophia verification code: " + spacedCode(input.code),
    html: layout({
      preheader: "Your code is " + spacedCode(input.code),
      heading: "Confirm your email",
      paragraphs: [escapeHtml(hello(input.name)), escapeHtml(intro)],
      code: spacedCode(input.code),
      footerNote: "If you didn\u2019t ask for this, you can ignore it. Nobody can use the code without your account.",
    }),
    text: plain({ heading: "Confirm your email", lines: [hello(input.name), intro, "If you didn\u2019t ask for this, you can ignore it."], code: spacedCode(input.code) }),
  };
}

export function resetPasswordMail(input: { name?: string | null; code: string; minutes: number; link?: string }): Rendered {
  const intro = "Use this code in Sophia to choose a new password. It expires in " + input.minutes + " minutes and works once.";
  const second = "You will also need your authenticator code (or a recovery code) if two-step verification is on.";
  const history = "Heads up: after a reset, older encrypted history on this device may need your history recovery code to open.";
  return {
    subject: "Reset your Sophia password: " + spacedCode(input.code),
    html: layout({
      preheader: "Your reset code is " + spacedCode(input.code),
      heading: "Reset your password",
      paragraphs: [escapeHtml(hello(input.name)), escapeHtml(intro), escapeHtml(second), escapeHtml(history)],
      code: spacedCode(input.code),
      ...(input.link ? { button: { label: "Open the reset page", url: input.link } } : {}),
      footerNote: "Didn\u2019t ask for this? Ignore this email: your password stays as it is.",
    }),
    text: plain({
      heading: "Reset your password",
      lines: [hello(input.name), intro, second, history, "Didn\u2019t ask for this? Ignore this email: your password stays as it is."],
      code: spacedCode(input.code),
      ...(input.link ? { button: { label: "Open the reset page", url: input.link } } : {}),
    }),
  };
}

export function passwordChangedMail(input: { name?: string | null; whenLabel: string }): Rendered {
  const line = "Your Sophia password was changed on " + input.whenLabel + ". Other devices were signed out.";
  const warn = "If this wasn\u2019t you, use a recovery code to reset your password right away, then review your devices.";
  return {
    subject: "Your Sophia password was changed",
    html: layout({ preheader: "Other devices were signed out.", heading: "Password changed", paragraphs: [escapeHtml(hello(input.name)), escapeHtml(line), escapeHtml(warn)] }),
    text: plain({ heading: "Password changed", lines: [hello(input.name), line, warn] }),
  };
}

export function emailChangedMail(input: { name?: string | null; newEmailMasked: string }): Rendered {
  const line = "The email on your Sophia account was changed to " + input.newEmailMasked + ".";
  const warn = "If this wasn\u2019t you, reset your password with a recovery code and check your devices.";
  return {
    subject: "Your Sophia email was changed",
    html: layout({ preheader: line, heading: "Email changed", paragraphs: [escapeHtml(hello(input.name)), escapeHtml(line), escapeHtml(warn)] }),
    text: plain({ heading: "Email changed", lines: [hello(input.name), line, warn] }),
  };
}

export function maskEmail(email: string) {
  const [local = "", domain = ""] = email.split("@");
  return (local.slice(0, 1) || "*") + "***@" + domain;
}

export function welcomeMail(input: { name?: string | null; appUrl: string; unsubscribeUrl: string }): Rendered {
  const lines = [
    "Your email is confirmed. Welcome to Sophia.",
    "Your chats are end-to-end encrypted, and Sophia is here for the rest: planning your day, negotiating on your behalf, and keeping promises on record.",
    "That\u2019s it. We\u2019ll only write when it\u2019s useful, and you can change that any time.",
  ];
  return {
    subject: "Welcome to Sophia",
    html: layout({
      preheader: "Your email is confirmed.",
      heading: "You\u2019re all set",
      paragraphs: [escapeHtml(hello(input.name)), ...lines.map(escapeHtml)],
      button: { label: "Open Sophia", url: input.appUrl },
      unsubscribeUrl: input.unsubscribeUrl,
    }),
    text: plain({ heading: "You\u2019re all set", lines: [hello(input.name), ...lines], button: { label: "Open Sophia", url: input.appUrl }, unsubscribeUrl: input.unsubscribeUrl }),
  };
}

export function missYouMail(input: { name?: string | null; stage: 7 | 21; appUrl: string; unsubscribeUrl: string }): Rendered {
  const lines = input.stage === 7
    ? ["It\u2019s been a little while. No pressure: Sophia is just a tap away whenever something needs sorting out.", "Your chats are exactly where you left them."]
    : ["It\u2019s been a few weeks, so this is our last nudge. Sophia will be here whenever you want her.", "Your chats are exactly where you left them."];
  const heading = input.stage === 7 ? "We\u2019ve missed you" : "One last hello";
  return {
    subject: input.stage === 7 ? "Sophia misses you" : "A last hello from Sophia",
    html: layout({
      preheader: lines[0]!,
      heading,
      paragraphs: [escapeHtml(hello(input.name)), ...lines.map(escapeHtml)],
      button: { label: "Pop back in", url: input.appUrl },
      unsubscribeUrl: input.unsubscribeUrl,
    }),
    text: plain({ heading, lines: [hello(input.name), ...lines], button: { label: "Pop back in", url: input.appUrl }, unsubscribeUrl: input.unsubscribeUrl }),
  };
}

export type DigestItem = { label: string; count: number };

export function digestSummary(items: DigestItem[]) {
  return items.map((item) => item.count + " " + item.label).join(", ");
}

export function digestMail(input: { name?: string | null; items: DigestItem[]; appUrl: string; unsubscribeUrl: string }): Rendered {
  const summary = digestSummary(input.items);
  const intro = "Here\u2019s what\u2019s waiting for you in Sophia this week:";
  const list = input.items.map((item) => item.count + " " + item.label);
  const htmlList = '<ul style="margin:0 0 16px;padding-left:20px;font-size:16px;line-height:1.8;color:' + INK + ';">' + list.map((line) => "<li>" + escapeHtml(line) + "</li>").join("") + "</ul>";
  const html = layout({
    preheader: summary,
    heading: "Your week in Sophia",
    paragraphs: [escapeHtml(hello(input.name)), escapeHtml(intro), "@@LIST@@"],
    button: { label: "Take a look", url: input.appUrl },
    footerNote: "Only counts are shown here. The details stay inside the app.",
    unsubscribeUrl: input.unsubscribeUrl,
  }).replace(/<p[^>]*>@@LIST@@<\/p>/, () => htmlList);
  return {
    subject: "Your week in Sophia: " + summary,
    html,
    text: plain({ heading: "Your week in Sophia", lines: [hello(input.name), intro, ...list.map((line) => "- " + line), "", "Only counts are shown here. The details stay inside the app."], button: { label: "Take a look", url: input.appUrl }, unsubscribeUrl: input.unsubscribeUrl }),
  };
}

export function updateMail(input: { name?: string | null; version: string; notes: string[]; url: string; unsubscribeUrl: string }): Rendered {
  const notes = input.notes.map((note) => note.trim()).filter(Boolean).slice(0, 6);
  const intro = "Sophia " + input.version + " is ready to install.";
  const htmlNotes = notes.length
    ? '<ul style="margin:0 0 16px;padding-left:20px;font-size:16px;line-height:1.7;color:' + INK + ';">' + notes.map((note) => "<li>" + escapeHtml(note.slice(0, 200)) + "</li>").join("") + "</ul>"
    : "";
  const html = layout({
    preheader: notes[0] ?? intro,
    heading: "A new Sophia is here",
    paragraphs: [escapeHtml(hello(input.name)), escapeHtml(intro), "@@LIST@@"],
    button: { label: "Get the update", url: input.url },
    unsubscribeUrl: input.unsubscribeUrl,
  }).replace(/<p[^>]*>@@LIST@@<\/p>/, () => htmlNotes);
  return {
    subject: "Sophia " + input.version + " is available",
    html,
    text: plain({ heading: "A new Sophia is here", lines: [hello(input.name), intro, ...notes.map((note) => "- " + note.slice(0, 200))], button: { label: "Get the update", url: input.url }, unsubscribeUrl: input.unsubscribeUrl }),
  };
}
