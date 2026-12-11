import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { SandboxError, SandboxInstance } from "../src/living-sandbox.js";
import { validateUiScreen, validateMiniAppDefinition } from "../src/living-ui-spec.js";
import { checkMiniApp, fallbackMiniApp, fallbackScreen, generateLiving, guessLivingKind } from "../src/living-generate.js";
import { generateThemeForUser } from "../src/theme-generate.js";
import { parseThemeVibe, vibeForPrompt, vibeSound } from "../src/theme-vibe.js";
import { acceptTheme } from "../src/theme-tokens.js";
import type { RateBucket } from "../src/rate-limit.js";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("living app: shared files", () => {
  it("backend and mobile copies of the spec, sandbox and vibe never drift", () => {
    assert.equal(read("../src/living-ui-spec.ts"), read("../../frontend/lib/living/ui-spec.ts"));
    assert.equal(read("../src/living-sandbox.ts"), read("../../frontend/lib/living/sandbox.ts"));
    assert.equal(read("../src/theme-vibe.ts"), read("../../frontend/lib/themes/vibe.ts"));
  });
});

describe("living app: sandbox and spec", () => {
  it("runs code but blocks prototype and global escapes", () => {
    const box = new SandboxInstance("function main(n) { return [1, 2, 3].map(x => x * n); }");
    assert.deepEqual(box.call("main", [2]), [2, 4, 6]);
    assert.throws(() => new SandboxInstance("function main() { return ({}).constructor; }").call("main"), SandboxError);
    assert.throws(() => new SandboxInstance("const x = process;"), SandboxError);
    assert.throws(() => new SandboxInstance("function main() { for (;;) {} }").call("main"), /too long/);
  });

  it("validates screens and mini-app definitions", () => {
    assert.equal(validateUiScreen({ root: { type: "text", value: "hi" } }).ok, true);
    assert.equal(validateUiScreen({ root: { type: "iframe", src: "x" } }).ok, false);
    assert.equal(validateMiniAppDefinition({ id: "ok", name: "Ok", source: "function render() { return 'x'; }" }).ok, true);
    // Apps over the 12 KB inline limit are allowed (they travel as encrypted attachments) up to 32k characters.
    assert.equal(validateMiniAppDefinition({ id: "ok", name: "Ok", source: "x".repeat(20_000) }).ok, true);
    assert.equal(validateMiniAppDefinition({ id: "ok", name: "Ok", source: "x".repeat(40_000) }).ok, false);
  });

  it("checkMiniApp rejects apps that cannot render", () => {
    assert.equal(checkMiniApp(fallbackMiniApp("groceries")).ok, true);
    const bad = checkMiniApp({ v: 1, id: "bad", name: "Bad", emoji: "x", source: "function render() { return { type: 'frame' }; }" });
    assert.equal(bad.ok, false);
    const loop = checkMiniApp({ v: 1, id: "loop", name: "Loop", emoji: "x", source: "function render() { while (true) {} }" });
    assert.equal(loop.ok, false);
  });
});

describe("living app: generation", () => {
  const base = () => ({ userId: "u1", now: Date.now(), buckets: new Map<string, RateBucket>() });

  it("guesses what to build", () => {
    assert.equal(guessLivingKind("a bill splitter for tonight"), "miniapp");
    assert.equal(guessLivingKind("rainy night in Amman vibe"), "theme");
    assert.equal(guessLivingKind("a dashboard of my week"), "screen");
  });

  it("works without a model (mock) for screens and mini-apps", async () => {
    const screen = await generateLiving({ ...base(), prompt: "my week", kind: "screen" });
    assert.ok(screen.ok && screen.kind === "screen" && screen.source === "mock");
    const app = await generateLiving({ ...base(), prompt: "packing list", kind: "miniapp" });
    assert.ok(app.ok && app.kind === "miniapp" && checkMiniApp(app.app).ok);
    assert.ok(validateUiScreen(fallbackScreen("x")).ok);
  });

  it("repairs invalid model output and accepts a valid screen", async () => {
    const replies = ["not json at all", JSON.stringify({ v: 1, title: "Week", root: { type: "stack", children: [{ type: "text", value: "Mon" }, { type: "chart", kind: "bar", data: [{ label: "Mon", value: 2 }] }] } })];
    const repairs: (string | undefined)[] = [];
    const result = await generateLiving({ ...base(), prompt: "week", kind: "screen", complete: async ({ repair }) => { repairs.push(repair); return replies.shift() ?? ""; } });
    assert.ok(result.ok && result.kind === "screen" && result.source === "model");
    assert.equal(repairs[0], undefined);
    assert.ok(repairs[1]);
  });

  it("never returns a model mini-app that escapes or fails to run", async () => {
    const evil = JSON.stringify({ id: "evil", name: "Evil", emoji: "😈", source: "function render() { return globalThis; }" });
    const result = await generateLiving({ ...base(), prompt: "evil app", kind: "miniapp", complete: async () => evil });
    assert.ok(result.ok && result.kind === "miniapp");
    assert.equal(result.source, "fallback");
    assert.ok(!result.app.source.includes("globalThis"));
  });

  it("accepts a valid model mini-app and namespaces its id", async () => {
    const good = JSON.stringify({ id: "Dice Roller", name: "Dice", emoji: "🎲", source: "function init() { return { n: 1 }; } function on(e, s) { return { n: 1 + Math.floor(Math.random() * 6) }; } function render(s) { return { type: 'stack', children: [ { type: 'text', value: 'Rolled ' + s.n }, { type: 'button', label: 'Roll', action: { type: 'event', name: 'roll' } } ] }; }" });
    const result = await generateLiving({ ...base(), prompt: "dice app", kind: "miniapp", complete: async () => good });
    assert.ok(result.ok && result.kind === "miniapp" && result.source === "model");
    assert.equal(result.app.id, "sophia-dice-roller");
    assert.equal(result.app.author, "sophia");
  });

  it("rate limits per user", async () => {
    const shared = base();
    let last;
    for (let i = 0; i < 26; i++) last = await generateLiving({ ...shared, prompt: "screen " + i, kind: "screen" });
    assert.ok(last && !last.ok && last.status === 429);
  });
});

describe("theme vibe", () => {
  it("derives motion and sound from the request", async () => {
    const rainy = vibeForPrompt("rainy night in Amman");
    assert.equal(rainy.motion, "calm");
    assert.equal(rainy.sound, "rain");
    assert.ok(vibeSound(rainy).rate < 1);
    assert.equal(parseThemeVibe({ motion: "warp", speed: 99, sound: "x" })?.speed, 1.6);
    const theme = await generateThemeForUser({ userId: "v1", prompt: "arcade party", now: Date.now(), buckets: new Map() });
    assert.ok(theme.ok);
    if (theme.ok) {
      assert.equal(theme.theme.vibe?.sound, "arcade");
      assert.ok(acceptTheme(theme.theme).ok, "a theme with a vibe still validates");
    }
  });
});

describe("living routes", () => {
  it("requires sign-in, validates input and returns a checked artifact", async () => {
    process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
    process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
    process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
    process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
    const { livingRoutes } = await import("../src/routes/living.js");
    const app = Fastify();
    await app.register(livingRoutes, {
      requireUser: (async (request: { headers: Record<string, unknown> }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
        if (request.headers["x-test-user"] !== "u1") { reply.code(401).send({ error: "Sign in" }); return null; }
        return { sub: "u1" };
      }) as never,
      modelConfig: {},
    });
    const anon = await app.inject({ method: "POST", url: "/living/generate", payload: { prompt: "a poll" } });
    assert.equal(anon.statusCode, 401);
    const bad = await app.inject({ method: "POST", url: "/living/generate", headers: { "x-test-user": "u1" }, payload: { prompt: "x", kind: "nope" } });
    assert.equal(bad.statusCode, 400);
    const ok = await app.inject({ method: "POST", url: "/living/generate", headers: { "x-test-user": "u1" }, payload: { prompt: "a packing checklist app", kind: "auto" } });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().kind, "miniapp");
    const check = await app.inject({ method: "POST", url: "/living/validate", headers: { "x-test-user": "u1" }, payload: { app: { id: "x", name: "X", source: "function render() { return globalThis; }" } } });
    assert.equal(check.statusCode, 422);
    await app.close();
  });
});
