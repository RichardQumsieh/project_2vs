import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { CRASH_REPORT_MAX_BYTES, parseCrashReport, scrubCrashText } from "../src/crash-telemetry.js";
import { telemetryRoutes } from "../src/routes/telemetry.js";

describe("crash report scrubbing", () => {
  it("removes emails, tokens, cookies, query strings and phone numbers", () => {
    const dirty = [
      "Login failed for richard@example.com",
      "Authorization: Bearer abc.def.ghi",
      "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123signature",
      "password=hunter2 token=xyz",
      "GET https://api.sophia-build.com/search?q=private+text&token=abc",
      "call +962 79 123 4567",
      "key 0123456789abcdef0123456789abcdef",
    ].join("\n");
    const clean = scrubCrashText(dirty);
    for (const secret of ["richard@example.com", "abc.def.ghi", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "hunter2", "xyz", "private+text", "123 4567", "0123456789abcdef0123456789abcdef"]) {
      assert.equal(clean.includes(secret), false, secret);
    }
    assert.ok(clean.includes("Login failed"));
  });

  it("keeps ordinary error text and code locations", () => {
    const text = "TypeError: Cannot read property 'x' of undefined\n    at AvatarRoom (index.android.bundle:1:2345)";
    assert.equal(scrubCrashText(text), text);
  });
});

describe("crash report validation", () => {
  it("rejects missing messages and non-objects", () => {
    assert.equal(parseCrashReport(null).ok, false);
    assert.equal(parseCrashReport([]).ok, false);
    assert.equal(parseCrashReport({ message: "   " }).ok, false);
  });

  it("normalises fields and caps lengths", () => {
    const parsed = parseCrashReport({
      kind: "weird",
      message: "render failed ".repeat(200),
      stack: "at frame ".repeat(3000),
      platform: "android",
      osVersion: "13<script>",
      appVersion: "1.0.0",
      occurredAt: "2027-01-01T06:00:00.000Z",
    });
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    assert.equal(parsed.report.kind, "unhandled");
    assert.equal(parsed.report.message.length, 500);
    assert.equal(parsed.report.stack?.length, 6000);
    assert.equal(parsed.report.osVersion, "13script");
    assert.equal(parsed.report.occurredAt, "2027-01-01T06:00:00.000Z");
  });
});

describe("POST /telemetry/crash", () => {
  async function build() {
    const app = Fastify({ logger: false });
    await app.register(telemetryRoutes);
    return app;
  }

  it("accepts a scrubbed report", async () => {
    const app = await build();
    const response = await app.inject({ method: "POST", url: "/telemetry/crash", payload: { kind: "render", message: "Boom for a@b.co", platform: "android" } });
    assert.equal(response.statusCode, 202);
    assert.deepEqual(response.json(), { ok: true });
    await app.close();
  });

  it("rejects invalid bodies", async () => {
    const app = await build();
    const response = await app.inject({ method: "POST", url: "/telemetry/crash", payload: { stack: "no message" } });
    assert.equal(response.statusCode, 400);
    await app.close();
  });

  it("rejects oversized bodies", async () => {
    const app = await build();
    const response = await app.inject({ method: "POST", url: "/telemetry/crash", payload: { message: "big", stack: "at frame ".repeat(CRASH_REPORT_MAX_BYTES) } });
    assert.equal(response.statusCode, 413);
    await app.close();
  });

  it("rate-limits one client after 10 reports in 10 minutes", async () => {
    const app = await build();
    let last = 0;
    for (let i = 0; i < 11; i++) {
      last = (await app.inject({ method: "POST", url: "/telemetry/crash", payload: { message: "loop " + i } })).statusCode;
    }
    assert.equal(last, 429);
    await app.close();
  });
});
