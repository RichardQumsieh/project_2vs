import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
  STUDIO_BRIDGE_DOC, applyStudioEdit, encodeStudioShare, missingStudioReferences, normalizeStudioPath, parseStudioBundle,
  parseStudioEdit, parseStudioShare, remoteStudioReferences, studioDiff, utf8Bytes, validateStudioFiles,
} from "../src/studio-spec.js";
import { STUDIO_SYSTEM, generateStudio, studioUserMessage } from "../src/studio-generate.js";
import { cameraMirrorTemplate } from "../src/studio-templates.js";
import type { RateBucket } from "../src/rate-limit.js";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const base = () => ({ userId: "u1", now: Date.now(), buckets: new Map<string, RateBucket>() });
const app = { "index.html": "<!doctype html><html><body><h1>Hi</h1><script src=\"app.js\"><\/script></body></html>", "app.js": "document.querySelector('h1').textContent = 'Hello';" };

describe("studio: shared spec", () => {
  it("backend and phone copies never drift", () => {
    assert.equal(read("../src/studio-spec.ts"), read("../../frontend/lib/studio/spec.ts"));
  });

  it("only allows safe relative text paths", () => {
    assert.equal(normalizeStudioPath("app.js"), "app.js");
    assert.equal(normalizeStudioPath("./game/levels.json"), "game/levels.json");
    for (const bad of ["../x.js", "/etc/passwd.txt", "a//b.js", "x.exe", "photo.png", "", "a b.js", "x".repeat(90) + ".js"]) assert.equal(normalizeStudioPath(bad), null, bad);
  });

  it("validates bundles: index.html, sizes and types", () => {
    assert.equal(validateStudioFiles(app).ok, true);
    assert.equal(validateStudioFiles({ "app.js": "x" }).ok, false);
    assert.equal(validateStudioFiles({ "index.html": "x", "big.js": "x".repeat(400_001) }).ok, false);
    assert.equal(validateStudioFiles({ "index.html": "x", "evil.sh": "rm -rf" }).ok, false);
    assert.equal(validateStudioFiles({ "index.html": 5 }).ok, false);
    assert.equal(utf8Bytes("é🙂"), 6);
  });

  it("applies whole-file writes, exact patches and deletes", () => {
    const edit = parseStudioEdit({ files: { "style.css": "h1{color:red}" }, patches: [{ path: "app.js", find: "'Hello'", replace: "'Hi there'" }], delete: ["nope.js", "index.html"] });
    assert.ok(edit.ok);
    const next = applyStudioEdit(app, edit.edit);
    assert.ok(next.ok);
    assert.match(next.files["app.js"]!, /Hi there/);
    assert.equal(next.files["style.css"], "h1{color:red}");
    assert.ok(next.files["index.html"], "index.html can never be deleted");
    const miss = applyStudioEdit(app, { patches: [{ path: "app.js", find: "not there", replace: "x" }] });
    assert.equal(miss.ok, false);
    const diff = studioDiff(app, next.files);
    assert.deepEqual(diff.added, ["style.css"]);
    assert.deepEqual(diff.changed, ["app.js"]);
    assert.ok(diff.changedBytes > 0 && diff.bytesAfter > diff.bytesBefore);
  });

  it("finds missing local files and blocked remote ones", () => {
    assert.deepEqual(missingStudioReferences({ "index.html": "<script src=\"a.js\"><\/script><link rel=\"stylesheet\" href=\"s.css\">", "a.js": "" }), ["s.css"]);
    assert.deepEqual(remoteStudioReferences({ "index.html": "<script src=\"https://cdn.example/x.js\"><\/script>" }), ["https://cdn.example/x.js"]);
  });

  it("round-trips a chat share card and rejects tampered ones", () => {
    const ref = { v: 1 as const, id: "hair-mirror", name: "Hair Mirror", emoji: "🪞", version: 3, bytes: 12000, file: { id: "123e4567-e89b-12d3-a456-426614174000", k: "k".repeat(44), n: "n".repeat(16), bytes: 12016 } };
    assert.deepEqual(parseStudioShare(encodeStudioShare(ref)), ref);
    assert.equal(parseStudioShare(encodeStudioShare({ ...ref, id: "../evil" })), null);
    assert.equal(parseStudioShare("PM1STU:{not json"), null);
    assert.ok(parseStudioBundle({ id: "hair-mirror", name: "Hair", files: app }).ok);
    assert.equal(parseStudioBundle({ id: "x", name: "X", files: { "a.exe": "" } }).ok, false);
  });
});

describe("studio: generation", () => {
  it("the system prompt documents the bridge, especially the camera", () => {
    for (const needle of ["sophia.camera.start", "facing", "MediaStream", "sophia.camera.snapshot", "sophia.storage", "sophia.files", "sophia.photos.save", "sophia.net.fetch", "PermissionDenied"]) {
      assert.ok(STUDIO_SYSTEM.includes(needle), needle);
    }
    assert.ok(STUDIO_SYSTEM.includes(STUDIO_BRIDGE_DOC));
    assert.match(STUDIO_SYSTEM, /camera, mirror or photo app/);
  });

  it("without a model, app creation returns an honest 503 with no template fallback", async () => {
    const result = await generateStudio({ ...base(), prompt: "camera app so I can check my hair" });
    assert.ok(!result.ok && result.status === 503);
    assert.match(result.error, /cloud model/i);
  });

  it("without a model, edits are refused and nothing changes", async () => {
    const result = await generateStudio({ ...base(), prompt: "make it blue", files: app });
    assert.ok(!result.ok && result.status === 503);
  });

  it("accepts a mocked model app, repairing bad replies first", async () => {
    const good = JSON.stringify({ name: "Mirror", emoji: "🪞", description: "A mirror", reply: "Built it.", files: cameraMirrorTemplate().files });
    const replies = ["not json", JSON.stringify({ files: { "index.html": "<script src=\"missing.js\"><\/script>" } }), good];
    const repairs: (string | undefined)[] = [];
    const result = await generateStudio({ ...base(), prompt: "a camera mirror", complete: async ({ repair }) => { repairs.push(repair); return replies.shift() ?? ""; } });
    assert.ok(result.ok && result.source === "model" && result.name === "Mirror");
    assert.equal(repairs[0], undefined);
    assert.match(repairs[1]!, /JSON/);
    assert.match(repairs[2]!, /missing\.js/);
  });

  it("insists a camera request actually uses the camera and returns honest 502 if model refuses", async () => {
    const checklist = JSON.stringify({ name: "List", files: { "index.html": "<ul><li>hair ok?</li></ul>" } });
    const repairs: (string | undefined)[] = [];
    const result = await generateStudio({
      ...base(),
      prompt: "camera to check my hair",
      complete: async ({ repair }) => { repairs.push(repair); return checklist; },
    });
    assert.ok(!result.ok && result.status === 502);
    assert.equal(repairs.length, 3);
    assert.match(repairs[1] ?? "", /sophia\.camera\.start/);
  });

  it("edits the current app with patches and sends files plus chat history to the model", async () => {
    let seen = "";
    const result = await generateStudio({
      ...base(), prompt: "say hi there", files: app, name: "Hello",
      history: [{ role: "user", text: "make a hello app" }, { role: "assistant", text: "Done" }],
      complete: async ({ user }) => { seen = user; return JSON.stringify({ reply: "Changed the greeting.", patches: [{ path: "app.js", find: "'Hello'", replace: "'Hi there'" }] }); },
    });
    assert.ok(result.ok && result.mode === "edit");
    assert.deepEqual(result.edit, { patches: [{ path: "app.js", find: "'Hello'", replace: "'Hi there'" }] });
    assert.match(seen, /=== app\.js ===/);
    assert.match(seen, /User: make a hello app/);
    assert.match(seen, /EDIT REQUEST: say hi there/);
    assert.ok(studioUserMessage({ prompt: "x" }).startsWith("NEW APP REQUEST"));
  });

  it("refuses remote scripts with honest 502 and rejects oversized edit input", async () => {
    const remote = JSON.stringify({ files: { "index.html": '<script src="https://cdn.x/y.js"></' + 'script>' } });
    const result = await generateStudio({ ...base(), prompt: "a game", complete: async () => remote });
    assert.ok(!result.ok && result.status === 502);
    assert.match(result.error, /nothing was charged/i);
    const huge: Record<string, string> = { "index.html": "x" };
    for (let i = 0; i < 3; i++) huge["f" + i + ".js"] = "x".repeat(300_000);
    const tooBig = await generateStudio({ ...base(), prompt: "change it", files: huge, complete: async () => "{}" });
    assert.ok(!tooBig.ok && tooBig.status === 413);
  });

  it("rate limits per user", async () => {
    const shared = base();
    let last;
    for (let i = 0; i < 31; i++) last = await generateStudio({ ...shared, prompt: "app " + i });
    assert.ok(last && !last.ok && last.status === 429);
  });
});

describe("studio routes", () => {
  it("requires sign-in, validates input and returns a checked app", async () => {
    process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
    process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
    process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
    process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
    const { studioRoutes } = await import("../src/routes/studio.js");
    const { MemoryUsageLedgerStore } = await import("../src/usage-ledger.js");
    const server = Fastify();
    const ledger = new MemoryUsageLedgerStore();
    const goodMirror = JSON.stringify({ name: "Hair Mirror", emoji: "🪞", description: "Live mirror", reply: "Built it.", files: cameraMirrorTemplate().files });
    await server.register(studioRoutes, {
      requireUser: (async (request: { headers: Record<string, unknown> }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
        if (request.headers["x-test-user"] !== "u1") { reply.code(401).send({ error: "Sign in" }); return null; }
        return { sub: "u1" };
      }) as never,
      modelConfig: {},
      ledger,
      complete: async () => ({ text: goodMirror, inputTokens: 800, outputTokens: 1200 }),
    });
    const anon = await server.inject({ method: "POST", url: "/studio/generate", payload: { prompt: "a mirror" } });
    assert.equal(anon.statusCode, 401);
    const bad = await server.inject({ method: "POST", url: "/studio/generate", headers: { "x-test-user": "u1" }, payload: { prompt: "x" } });
    assert.equal(bad.statusCode, 400);
    const extra = await server.inject({ method: "POST", url: "/studio/generate", headers: { "x-test-user": "u1" }, payload: { prompt: "a mirror", evil: true } });
    assert.equal(extra.statusCode, 400);

    const before = await ledger.getOrCreateAccount("u1", new Date());
    const ok = await server.inject({ method: "POST", url: "/studio/generate", headers: { "x-test-user": "u1" }, payload: { prompt: "a selfie mirror for my hair" } });
    assert.equal(ok.statusCode, 200);
    const body = ok.json();
    assert.equal(body.name, "Hair Mirror");
    assert.ok(body.creditsCharged > 0, "charges token-based credits on success");
    const after = await ledger.getOrCreateAccount("u1", new Date());
    assert.equal(after.reservedCredits, 0, "releases reservation after settle");
    assert.equal(before.balanceCredits - after.balanceCredits, body.creditsCharged);
    await server.close();
  });

  it("refunds 100% of credits on generation failure and returns 402 when balance is too low", async () => {
    const { studioRoutes } = await import("../src/routes/studio.js");
    const { MemoryUsageLedgerStore } = await import("../src/usage-ledger.js");
    const ledger = new MemoryUsageLedgerStore();
    const server = Fastify();
    await server.register(studioRoutes, {
      requireUser: (async () => ({ sub: "u-fail" })) as never,
      modelConfig: {},
      ledger,
      complete: async () => "not valid json",
    });
    const before = await ledger.getOrCreateAccount("u-fail", new Date());
    const failed = await server.inject({ method: "POST", url: "/studio/generate", payload: { prompt: "a budget tracker" } });
    assert.equal(failed.statusCode, 502);
    const after = await ledger.getOrCreateAccount("u-fail", new Date());
    assert.equal(after.balanceCredits, before.balanceCredits, "0 credits charged on failure");
    assert.equal(after.reservedCredits, 0, "no stuck reserved credits");

    // Exhaust balance and verify 402 blocks model calls
    let modelCalled = false;
    const poorLedger = new MemoryUsageLedgerStore();
    const acc = await poorLedger.getOrCreateAccount("u-poor", new Date());
    const drain = await poorLedger.reserve({ userId: "u-poor", kind: "chat", referenceId: "drain", estimatedCredits: acc.balanceCredits, now: new Date() });
    assert.ok(drain.ok);
    await poorLedger.settle({ reservationId: drain.reservation.id, actualCredits: acc.balanceCredits, status: "settled", summary: "drain", now: new Date() });

    const server2 = Fastify();
    await server2.register(studioRoutes, {
      requireUser: (async () => ({ sub: "u-poor" })) as never,
      modelConfig: {},
      ledger: poorLedger,
      complete: async () => { modelCalled = true; return "{}"; },
    });
    const denied = await server2.inject({ method: "POST", url: "/studio/generate", payload: { prompt: "a timer app" } });
    assert.equal(denied.statusCode, 402);
    assert.equal(denied.json().code, "insufficient_credits");
    assert.equal(modelCalled, false, "model is never called when credits are insufficient");

    await server.close();
    await server2.close();
  });
});
