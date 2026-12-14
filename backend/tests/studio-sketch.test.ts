import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { STUDIO_BRIDGE_DOC, STUDIO_RUNTIME_LIBS, missingStudioReferences, remoteStudioReferences, validateStudioFiles } from "../src/studio-spec.js";
import {
  SKETCH_DEFAULT_PROMPT, SKETCH_IMAGE_MAX_CHARS, SKETCH_SYSTEM, ensureSketchWiring, generateSketch3d, pickSketchShape, sketchFallbackApp, sketchScript,
  sketchUserMessage, validateSketchImage, type SketchCompletion,
} from "../src/studio-sketch.js";
import type { RateBucket } from "../src/rate-limit.js";

const IMAGE = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==";
const base = () => ({ userId: "u1", now: Date.now(), buckets: new Map<string, RateBucket>() });
const sceneReply = JSON.stringify({
  name: "Spinning Globe", emoji: "🌍", description: "A globe.", reply: "Here it is!",
  files: {
    "index.html": "<!doctype html><html><body><script src=\"sophia:three\"><\/script><script src=\"sophia:orbit\"><\/script><script src=\"sketch.js\"><\/script><script src=\"app.js\"><\/script></body></html>",
    "app.js": "const scene = new THREE.Scene(); const m = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16));",
  },
});

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("sketch to 3D: spec and runtime contract", () => {
  it("server and phone copies of the offline scenes never drift", () => {
    assert.equal(read("../src/studio-sketch-scenes.ts"), read("../../frontend/lib/studio/sketch-scenes.ts"));
  });

  it("documents the bundled three.js and touch orbit libs", () => {
    assert.deepEqual([...STUDIO_RUNTIME_LIBS], ["three", "orbit"]);
    assert.match(STUDIO_BRIDGE_DOC, /sophia:three/);
    assert.match(STUDIO_BRIDGE_DOC, /SophiaOrbit\.attach/);
    assert.match(SKETCH_SYSTEM, /window\.SKETCH/);
  });

  it("sophia: runtime refs are neither missing files nor remote loads", () => {
    const files = { "index.html": "<script src=\"sophia:three\"><\/script><script src=\"sophia:orbit\"><\/script>" };
    assert.deepEqual(missingStudioReferences(files), []);
    assert.deepEqual(remoteStudioReferences(files), []);
  });

  it("validates sketch images", () => {
    assert.equal(validateSketchImage(IMAGE).ok, true);
    assert.equal(validateSketchImage("data:image/png;base64,iVBORw0KGgo=").ok, true);
    assert.equal(validateSketchImage("").ok, false);
    assert.equal(validateSketchImage(42).ok, false);
    assert.equal(validateSketchImage("data:text/html;base64,PGgxPg==").ok, false);
    assert.equal(validateSketchImage("https://example.com/x.png").ok, false);
    assert.equal(validateSketchImage("data:image/jpeg;base64,AAA\"<\/script>").ok, false);
    assert.equal(validateSketchImage("data:image/jpeg;base64," + "A".repeat(SKETCH_IMAGE_MAX_CHARS)).ok, false);
  });

  it("embeds the sketch as a classic script", () => {
    assert.equal(sketchScript(IMAGE), "window.SKETCH = " + JSON.stringify(IMAGE) + ";\n");
  });

  it("picks a ready-made scene from the prompt", () => {
    assert.equal(pickSketchShape("make it 3d and rotationable globe"), "globe");
    assert.equal(pickSketchShape("A planet with rings"), "globe");
    assert.equal(pickSketchShape("dice that spins"), "cube");
    assert.equal(pickSketchShape("make it 3d and rotationable"), "cutout");
  });

  it("wires missing runtime scripts before the app's own code", () => {
    const wired = ensureSketchWiring({ "index.html": "<html><body><script src=\"app.js\"><\/script></body></html>", "app.js": "x" });
    const html = wired["index.html"]!;
    assert.ok(html.indexOf("sophia:three") < html.indexOf("sophia:orbit"));
    assert.ok(html.indexOf("sketch.js") < html.indexOf("app.js"));
    const bare = ensureSketchWiring({ "index.html": "<p>hi</p>" })["index.html"]!;
    assert.match(bare, /sophia:three/);
    const already = "<script src=\"sophia:three\"><\/script><script src=\"sophia:orbit\"><\/script><script src=\"sketch.js\"><\/script>";
    assert.equal(ensureSketchWiring({ "index.html": already })["index.html"], already);
  });

  it("every fallback scene is a valid, offline, self-contained Studio bundle", () => {
    for (const prompt of ["globe", "cube", "a cat"]) {
      const made = sketchFallbackApp(prompt, IMAGE);
      assert.equal(validateStudioFiles(made.files).ok, true, prompt);
      assert.deepEqual(missingStudioReferences(made.files), [], prompt);
      assert.deepEqual(remoteStudioReferences(made.files), [], prompt);
      assert.match(made.files["index.html"]!, /sophia:three[\s\S]*sophia:orbit[\s\S]*sketch\.js[\s\S]*app\.js/);
      assert.match(made.files["app.js"]!, /autoRotate: true/);
      assert.match(made.files["app.js"]!, /requestAnimationFrame/);
      assert.ok(made.files["sketch.js"]!.includes(IMAGE));
      assert.doesNotThrow(() => new Function(made.files["app.js"]!), prompt);
    }
    assert.equal(sketchFallbackApp("earth", IMAGE).emoji, "🌍");
  });

  it("tells the model whether it can see the sketch", () => {
    assert.match(sketchUserMessage("spin it", "sketch"), /attached image/);
    assert.match(sketchUserMessage("spin it", "unseen"), /can't see/);
    assert.match(sketchUserMessage("spin it", "prompt-only"), /no sketch/);
  });
});

describe("sketch to 3D: generation", () => {
  it("never fails without a model: offline scene from the sketch", async () => {
    const result = await generateSketch3d({ ...base(), prompt: "make it 3d and rotationable globe", image: IMAGE, config: {} });
    assert.ok(result.ok);
    assert.equal(result.source, "mock");
    assert.equal(result.name, "Sketch Globe");
    assert.ok(result.edit.files?.["sketch.js"]);
  });

  it("defaults the prompt and rejects bad images", async () => {
    const seen: string[] = [];
    const complete: SketchCompletion = async ({ user }) => { seen.push(user); return sceneReply; };
    const result = await generateSketch3d({ ...base(), image: IMAGE, complete });
    assert.ok(result.ok);
    assert.ok(seen[0]!.includes(SKETCH_DEFAULT_PROMPT));
    const bad = await generateSketch3d({ ...base(), image: "nope", complete });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.status, 400);
  });

  it("sends the sketch to the model and adds sketch.js itself", async () => {
    const images: (string | null)[] = [];
    const complete: SketchCompletion = async ({ image }) => { images.push(image); return sceneReply; };
    const result = await generateSketch3d({ ...base(), prompt: "globe", image: IMAGE, complete });
    assert.ok(result.ok);
    assert.equal(result.source, "model");
    assert.equal(result.name, "Spinning Globe");
    assert.deepEqual(images, [IMAGE]);
    assert.equal(result.edit.files?.["sketch.js"], sketchScript(IMAGE));
    assert.deepEqual(result.warnings, []);
  });

  it("vision fails once: the image is retried, then the scene is built with no warning", async () => {
    const images: (string | null)[] = [];
    let n = 0;
    const complete: SketchCompletion = async ({ image }) => {
      images.push(image);
      n += 1;
      if (n === 1) throw new Error("model_unreachable: timeout");
      return sceneReply;
    };
    const result = await generateSketch3d({ ...base(), prompt: "globe", image: IMAGE, complete });
    assert.ok(result.ok);
    assert.equal(result.source, "model");
    assert.deepEqual(images, [IMAGE, IMAGE]);
    assert.deepEqual(result.warnings, []);
    assert.equal(result.notice, null);
  });

  it("asks for repairs, then falls back to a ready-made scene", async () => {
    const repairs: (string | undefined)[] = [];
    const complete: SketchCompletion = async ({ repair }) => {
      repairs.push(repair);
      return JSON.stringify({ files: { "index.html": "<script src=\"https://cdn.example.com/three.js\"><\/script><script src=\"app.js\"><\/script>", "app.js": "new THREE.Scene()" } });
    };
    const result = await generateSketch3d({ ...base(), prompt: "dice", image: IMAGE, complete });
    assert.ok(result.ok);
    assert.equal(result.source, "fallback");
    assert.equal(result.name, "Sketch Cube");
    assert.equal(repairs.length, 3);
    assert.match(repairs[1] ?? "", /remote/);
  });

  it("rejects scenes that don't use three.js and survives total model failure", async () => {
    const noThree = await generateSketch3d({ ...base(), image: IMAGE, complete: async () => JSON.stringify({ files: { "index.html": "<p>flat</p>" } }) });
    assert.ok(noThree.ok);
    assert.equal(noThree.source, "fallback");
    const broken = await generateSketch3d({ ...base(), image: IMAGE, complete: async () => { throw new Error("down"); } });
    assert.ok(broken.ok);
    assert.equal(broken.source, "fallback");
  });

  it("rate limits per user", async () => {
    const shared = base();
    let last;
    for (let i = 0; i < 21; i += 1) last = await generateSketch3d({ ...shared, image: IMAGE, config: {} });
    assert.equal(last?.ok, false);
    if (last && !last.ok) assert.equal(last.status, 429);
  });

  it("route: auth, strict body, offline scene", async () => {
    process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
    process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
    process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
    process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
    const { studioRoutes } = await import("../src/routes/studio.js");
    const server = Fastify();
    await server.register(studioRoutes, {
      requireUser: (async (request: { headers: Record<string, unknown> }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
        if (request.headers["x-test-user"] !== "u1") { reply.code(401).send({ error: "Sign in" }); return null; }
        return { sub: "u1" };
      }) as never,
      modelConfig: {},
    });
    const user = { "x-test-user": "u1" };
    assert.equal((await server.inject({ method: "POST", url: "/studio/sketch3d", payload: { image: IMAGE } })).statusCode, 401);
    assert.equal((await server.inject({ method: "POST", url: "/studio/sketch3d", headers: user, payload: { prompt: "x" } })).statusCode, 400);
    assert.equal((await server.inject({ method: "POST", url: "/studio/sketch3d", headers: user, payload: { image: IMAGE, evil: 1 } })).statusCode, 400);
    assert.equal((await server.inject({ method: "POST", url: "/studio/sketch3d", headers: user, payload: { image: "data:text/plain;base64,aGk=" } })).statusCode, 400);
    const ok = await server.inject({ method: "POST", url: "/studio/sketch3d", headers: user, payload: { image: IMAGE, prompt: "make it 3d and rotationable" } });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().name, "Sketch in 3D");
    assert.equal(ok.json().source, "mock");
    await server.close();
  });
});
