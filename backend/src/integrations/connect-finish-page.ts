/**
 * Landing page for the connected-apps OAuth callback.
 *
 * A bare 302 from https:// to a custom scheme (com.sophia.messenger://) is often
 * refused by Chrome Custom Tabs on Android when the redirect chain carries no
 * user gesture (for example when Google/Microsoft reuse an existing session and
 * consent). The tab then stays on an error page and the app never hears back,
 * even though the token exchange already succeeded. This page instead renders a
 * finished state and offers a real link (a tap is a user gesture) back to the app,
 * while still trying the automatic hop for browsers that allow it.
 */
import { randomBytes } from "node:crypto";

export const ALLOWED_APP_RETURN_SCHEMES = ["com.sophia.messenger:", "sophia:"];
export const DEFAULT_APP_RETURN_URL = "com.sophia.messenger://connected-apps";

/** Only the app's own schemes may be used as the return target. */
export function safeAppReturnUrl(candidate: string | null | undefined): string {
  if (!candidate) return DEFAULT_APP_RETURN_URL;
  try {
    const url = new URL(candidate);
    if (!ALLOWED_APP_RETURN_SCHEMES.includes(url.protocol.toLowerCase())) return DEFAULT_APP_RETURN_URL;
    if (url.username || url.password) return DEFAULT_APP_RETURN_URL;
    return candidate;
  } catch {
    return DEFAULT_APP_RETURN_URL;
  }
}

export function appReturnLink(base: string, params: Record<string, string>): string {
  const url = new URL(safeAppReturnUrl(base));
  for (const [key, value] of Object.entries(params)) {
    // Status values only: never tokens, codes or state.
    if (!/^[a-z_]+$/.test(key)) continue;
    url.searchParams.set(key, value.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 48));
  }
  return url.toString();
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

function scriptJson(value: string): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

type Copy = {
  lang: "en" | "ar";
  dir: "ltr" | "rtl";
  okTitle: string;
  okBody: (provider: string) => string;
  errTitle: string;
  deniedBody: (provider: string) => string;
  errBody: (provider: string) => string;
  expiredBody: string;
  button: string;
  hint: string;
};

const EN: Copy = {
  lang: "en",
  dir: "ltr",
  okTitle: "Connected",
  okBody: (p) => `${p} is now connected to Sophia.`,
  errTitle: "Not connected",
  deniedBody: (p) => `${p} sign-in was cancelled or not approved.`,
  errBody: (p) => `Sophia couldn't finish connecting ${p}.`,
  expiredBody: "This sign-in session expired. Start again from Sophia.",
  button: "Return to Sophia",
  hint: "Tap the button if Sophia doesn't open by itself.",
};

const AR: Copy = {
  lang: "ar",
  dir: "rtl",
  okTitle: "تم الربط",
  okBody: (p) => `تم ربط ${p} بـ Sophia بنجاح.`,
  errTitle: "لم يتم الربط",
  deniedBody: (p) => `تم إلغاء تسجيل الدخول إلى ${p} أو لم تتم الموافقة عليه.`,
  errBody: (p) => `لم تتمكن Sophia من إكمال ربط ${p}.`,
  expiredBody: "انتهت صلاحية جلسة تسجيل الدخول. ابدأ مرة أخرى من Sophia.",
  button: "العودة إلى Sophia",
  hint: "اضغط الزر إذا لم يفتح تطبيق Sophia تلقائيًا.",
};

export function pickFinishLanguage(acceptLanguage: string | undefined): "en" | "ar" {
  if (!acceptLanguage) return "en";
  const first = acceptLanguage.split(",")[0]?.trim().toLowerCase() ?? "";
  return first.startsWith("ar") ? "ar" : "en";
}

export type FinishPageInput = {
  link: string;
  ok: boolean;
  provider?: string | null;
  reason?: string | null;
  acceptLanguage?: string;
};

export function renderConnectFinishPage(input: FinishPageInput): { html: string; csp: string } {
  const nonce = randomBytes(16).toString("base64");
  const copy = pickFinishLanguage(input.acceptLanguage) === "ar" ? AR : EN;
  const provider = input.provider === "microsoft" ? "Microsoft" : input.provider === "google" ? "Google" : "Sophia";
  const title = input.ok ? copy.okTitle : copy.errTitle;
  const body = input.ok
    ? copy.okBody(provider)
    : input.reason === "denied"
      ? copy.deniedBody(provider)
      : input.reason === "expired" && !input.provider
        ? copy.expiredBody
        : copy.errBody(provider);
  const link = escapeHtml(input.link);
  const icon = input.ok
    ? '<svg viewBox="0 0 24 24" width="40" height="40" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    : '<svg viewBox="0 0 24 24" width="40" height="40" aria-hidden="true"><path d="M12 7v6.5M12 17h.01" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>';
  const html = `<!doctype html>
<html lang="${copy.lang}" dir="${copy.dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} · Sophia</title>
<style nonce="${nonce}">
:root{--bg:#F7F6F2;--card:rgba(255,255,255,.72);--ink:#1B1A22;--muted:#5E5B6B;--line:rgba(27,26,34,.08);--accent:#6D55A5;--accent2:#8E76C9;--bad:#B4544A;--orb1:rgba(142,118,201,.38);--orb2:rgba(109,85,165,.22)}
@media (prefers-color-scheme:dark){:root{--bg:#070914;--card:rgba(22,22,36,.62);--ink:#F2F0F7;--muted:#A7A3B8;--line:rgba(255,255,255,.09);--accent:#8E76C9;--accent2:#B3A1E6;--bad:#E08A80;--orb1:rgba(142,118,201,.30);--orb2:rgba(80,64,140,.34)}}
*{box-sizing:border-box}html,body{margin:0;min-height:100%}
body{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans Arabic",Arial,sans-serif;-webkit-font-smoothing:antialiased}
.card{position:relative;overflow:hidden;width:100%;max-width:380px;padding:36px 28px 28px;border-radius:28px;background:var(--card);border:1px solid var(--line);box-shadow:0 24px 60px rgba(10,8,30,.18);backdrop-filter:blur(22px) saturate(140%);-webkit-backdrop-filter:blur(22px) saturate(140%);text-align:center}
.orb{position:absolute;border-radius:50%;filter:blur(28px);pointer-events:none}
.orb.a{width:180px;height:180px;top:-60px;inset-inline-end:-50px;background:var(--orb1)}
.orb.b{width:150px;height:150px;bottom:-70px;inset-inline-start:-40px;background:var(--orb2)}
.badge{position:relative;width:76px;height:76px;margin:0 auto 20px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:linear-gradient(145deg,var(--accent2),var(--accent));box-shadow:0 10px 30px rgba(109,85,165,.35)}
.badge.bad{background:linear-gradient(145deg,#D08A80,var(--bad));box-shadow:0 10px 30px rgba(180,84,74,.3)}
.brand{position:relative;font-size:12px;letter-spacing:.22em;text-transform:uppercase;color:var(--muted);margin-bottom:10px}
h1{position:relative;margin:0 0 10px;font-size:26px;font-weight:650;letter-spacing:-.01em}
p{position:relative;margin:0 0 26px;font-size:16px;line-height:1.55;color:var(--muted)}
.btn{position:relative;display:block;padding:15px 20px;border-radius:16px;background:var(--accent);color:#fff;font-size:16px;font-weight:600;text-decoration:none;transition:opacity .2s ease}
.btn:active{opacity:.82}
.hint{position:relative;margin:16px 0 0;font-size:13px;color:var(--muted)}
</style>
</head>
<body>
<main class="card" role="status" aria-live="polite">
<span class="orb a"></span><span class="orb b"></span>
<div class="badge${input.ok ? "" : " bad"}">${icon}</div>
<div class="brand">Sophia</div>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(body)}</p>
<a class="btn" id="return" href="${link}" rel="noreferrer">${escapeHtml(copy.button)}</a>
<p class="hint" id="hint">${escapeHtml(copy.hint)}</p>
</main>
<script nonce="${nonce}">
(function(){
  var target=${scriptJson(input.link)};
  try{ window.location.href=target; }catch(e){}
})();
</script>
</body>
</html>`;
  const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`;
  return { html, csp };
}
