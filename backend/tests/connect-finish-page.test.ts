import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { appReturnLink, pickFinishLanguage, renderConnectFinishPage, safeAppReturnUrl } from "../src/integrations/connect-finish-page.js";
import { createConnectState } from "../src/sophia-connectors.js";

describe("Connected apps finish page", () => {
  it("only allows the app's own schemes as the return target", () => {
    assert.equal(safeAppReturnUrl("com.sophia.messenger://connected-apps"), "com.sophia.messenger://connected-apps");
    assert.equal(safeAppReturnUrl("sophia://connected-apps"), "sophia://connected-apps");
    assert.equal(safeAppReturnUrl("https://evil.example/phish"), "com.sophia.messenger://connected-apps");
    assert.equal(safeAppReturnUrl("javascript:alert(1)"), "com.sophia.messenger://connected-apps");
    assert.equal(safeAppReturnUrl("intent://x#Intent;end"), "com.sophia.messenger://connected-apps");
    assert.equal(safeAppReturnUrl(null), "com.sophia.messenger://connected-apps");
  });

  it("builds a status-only deep link and strips unsafe characters", () => {
    const link = appReturnLink("https://evil.example", { provider: "google", status: "error", reason: "provider_error", detail: "bad\"><script>" });
    const url = new URL(link);
    assert.equal(url.protocol, "com.sophia.messenger:");
    assert.equal(url.searchParams.get("detail"), "badscript");
  });

  it("renders a nonce CSP page with a tappable return link and an automatic attempt", () => {
    const link = appReturnLink("com.sophia.messenger://connected-apps", { provider: "microsoft", status: "connected" });
    const { html, csp } = renderConnectFinishPage({ link, ok: true, provider: "microsoft" });
    const nonce = /script-src 'nonce-([^']+)'/.exec(csp)![1]!;
    assert.ok(html.includes(`<script nonce="${nonce}">`));
    assert.ok(html.includes(`<style nonce="${nonce}">`));
    assert.ok(csp.includes("default-src 'none'"));
    assert.ok(html.includes("Return to Sophia"));
    assert.ok(html.includes("Microsoft is now connected"));
    assert.ok(html.includes("window.location.href=target"));
    assert.ok(html.includes("prefers-color-scheme:dark"));
  });

  it("escapes markup and speaks Arabic when the browser asks for it", () => {
    assert.equal(pickFinishLanguage("ar-JO,ar;q=0.9,en;q=0.8"), "ar");
    assert.equal(pickFinishLanguage("en-US"), "en");
    const { html } = renderConnectFinishPage({ link: "com.sophia.messenger://connected-apps?status=error&reason=denied", ok: false, provider: "google", reason: "denied", acceptLanguage: "ar" });
    assert.ok(html.includes('dir="rtl"'));
    assert.ok(html.includes("العودة إلى Sophia"));
    const evil = renderConnectFinishPage({ link: 'com.sophia.messenger://connected-apps?x="><script>alert(1)</script>', ok: true }).html;
    assert.equal(evil.includes("<script>alert(1)"), false);
  });

  it("serves the finish page from the callback route with security headers", async () => {
    process.env.DATABASE_URL ??= "postgresql://x:x@127.0.0.1:5/x";
    process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
    process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
    process.env.TOTP_ENCRYPTION_KEY ??= "a".repeat(64);
    process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
    const { sophiaConnectionsRoutes } = await import("../src/routes/sophia-connections.js");
    const app = Fastify();
    await app.register(sophiaConnectionsRoutes, {
      requireUser: async () => ({ sub: "u1", username: "richard" }) as never,
      db: {},
      encryptionKey: "a".repeat(64),
      returnUrl: "https://evil.example/",
    });
    const state = createConnectState({ userId: "u1", provider: "google", verifier: "v".repeat(50) }, "a".repeat(64));
    const res = await app.inject({ method: "GET", url: `/sophia/connections/callback?error=access_denied&state=${encodeURIComponent(state)}`, headers: { "accept-language": "ar" } });
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers["content-type"]), /text\/html/);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.match(String(res.headers["content-security-policy"]), /nonce-/);
    assert.equal(res.body.includes("evil.example"), false);
    assert.ok(res.body.includes("com.sophia.messenger://connected-apps?provider=google&amp;status=error&amp;reason=denied&amp;detail=access_denied"));
    assert.ok(res.body.includes('dir="rtl"'));
    await app.close();
  });
});
