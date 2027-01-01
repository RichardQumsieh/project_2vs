import { describe, expect, it } from "vitest";
import { createContentSecurityPolicy, frontendDocumentSecurityHeaders, frontendHstsHeaderValue } from "./security-policy";

describe("createContentSecurityPolicy", () => {
  it("uses a nonce and does not allow inline scripts", () => {
    const policy = createContentSecurityPolicy("test-nonce", {
      development: false,
      apiUrl: "https://api.example.test/v1",
    });

    expect(policy).toContain("script-src 'self' 'nonce-test-nonce' 'strict-dynamic'");
    expect(policy).toContain("script-src-attr 'none'");
    expect(policy).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).toContain("https://api.example.test");
    expect(policy).toContain("wss://api.example.test");
  });

  it("allows only the development eval and reload requirements", () => {
    const policy = createContentSecurityPolicy("dev-nonce", {
      development: true,
    });

    expect(policy).toContain("'unsafe-eval'");
    expect(policy).toContain("ws://localhost:3000");
    expect(policy).toContain("https://accounts.google.com");
    expect(policy).toContain("https://www.googleapis.com");
    expect(policy).toContain("https://*.backblazeb2.com");
    expect(policy).toContain(
      "frame-src https://accounts.google.com https://www.youtube-nocookie.com",
    );
  });

  it("sends HSTS only when the document is served over HTTPS", () => {
    const httpsHeaders = frontendDocumentSecurityHeaders("https:");
    expect(httpsHeaders["Strict-Transport-Security"]).toBe(frontendHstsHeaderValue);
    expect(httpsHeaders["X-Content-Type-Options"]).toBe("nosniff");
    expect(httpsHeaders["X-Frame-Options"]).toBe("DENY");
    expect(httpsHeaders["Permissions-Policy"]).toContain("camera=(self)");

    const httpHeaders = frontendDocumentSecurityHeaders("http:");
    expect(httpHeaders["Strict-Transport-Security"]).toBeUndefined();
  });

  it("rejects malformed API origins rather than widening the policy", () => {
    expect(() =>
      createContentSecurityPolicy("nonce", {
        development: false,
        apiUrl: "not a URL",
      }),
    ).toThrow();
  });
});

describe("image content security policy", () => {
  it("allows images only from the site itself and the exact configured API origin", () => {
    const policy = createContentSecurityPolicy("test-nonce", {
      development: false,
      apiUrl: "https://api.example.test/v1",
    });
    const image = policy.split("; ").find((part) => part.startsWith("img-src "));
    expect(image).toBe("img-src 'self' data: blob: https://api.example.test");
  });
});
