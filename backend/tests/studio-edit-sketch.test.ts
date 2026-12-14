import assert from "node:assert/strict";
import { describe, it } from "node:test";
import vm from "node:vm";
import { SophiaModelError } from "../src/sophia-errors.js";
import { SKETCH_EDIT_NOTES, diffEdit, generateStudio, modelView, remoteSceneLoads, type StudioCompletion } from "../src/studio-generate.js";
import { EARTH_COUNTRIES, EARTH_DOC, EARTH_LAND, earthGlobeFiles, earthScript, ensureEarthWiring, wantsEarth, withEarth } from "../src/studio-earth.js";
import { sketchFallbackApp } from "../src/studio-sketch.js";
import { applyStudioEdit, isSketch3dFiles, isSketch3dShare, missingStudioReferences, remoteStudioReferences, validateStudioFiles, type StudioFiles } from "../src/studio-spec.js";
import type { RateBucket } from "../src/rate-limit.js";

// A realistic 33 KB sketch, like the one in the bug report.
const IMAGE = "data:image/jpeg;base64," + "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=".repeat(1000);
const base = () => ({ userId: "u1", now: Date.now(), buckets: new Map<string, RateBucket>() });
const sketchApp = (): StudioFiles => sketchFallbackApp("globe", IMAGE).files;
const ASK = "I need to see a globe with countries and continents, not my sketch";

const goodScene = JSON.stringify({
  reply: "Here is the Earth.",
  files: { "app.js": "const scene = new THREE.Scene(); const tex = SophiaEarth.texture(THREE); new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.MeshBasicMaterial({ map: tex }));" },
});

describe("studio edit of a Sketch → 3D app: the failing request", () => {
  it("the app in the bug report is a 33 KB sketch app and the model is NOT sent the sketch bytes", async () => {
    const files = sketchApp();
    assert.ok(isSketch3dFiles(files));
    assert.ok(files["sketch.js"]!.length > 30_000);
    let seen = "";
    const result = await generateStudio({ ...base(), prompt: ASK, files, name: "Sketch Globe", complete: async ({ user }) => { seen = user; return goodScene; } });
    assert.ok(result.ok && result.source === "model");
    assert.ok(!seen.includes("QUJDREVG"), "base64 of the sketch must not be in the prompt");
    assert.match(seen, /=== sketch\.js ===/);
    assert.match(seen, /omitted here/);
    assert.ok(seen.length < 12_000, "prompt stays small, was " + seen.length);
    assert.match(seen, /=== app\.js ===/);
  });

  it("tells the model there is no network, where the sketch is, and how to draw continents", async () => {
    let system = "";
    await generateStudio({ ...base(), prompt: ASK, files: sketchApp(), complete: async (input) => { system = input.system; return goodScene; } });
    assert.ok(system.includes(SKETCH_EDIT_NOTES));
    assert.match(SKETCH_EDIT_NOTES, /NO NETWORK/);
    assert.ok(system.includes(EARTH_DOC));
    assert.match(EARTH_DOC, /SophiaEarth\.texture/);
    let plain = "";
    await generateStudio({ ...base(), prompt: "make the sketch glow", files: sketchApp(), complete: async (input) => { plain = input.system; return JSON.stringify({ patches: [{ path: "app.js", find: "scene.add(globe);", replace: "scene.add(globe); globe.scale.setScalar(1.1);" }] }); } });
    assert.ok(plain.includes(SKETCH_EDIT_NOTES));
    assert.ok(!plain.includes(EARTH_DOC), "the earth library is only offered for globe/map requests");
  });

  it("a good reply is returned as a small edit: earth.js added and wired, the sketch image untouched", async () => {
    const files = sketchApp();
    const result = await generateStudio({ ...base(), prompt: ASK, files, complete: async () => goodScene });
    assert.ok(result.ok);
    assert.ok(!result.edit.files!["sketch.js"], "the sketch never travels back");
    assert.ok(result.edit.files!["earth.js"]);
    assert.match(result.edit.files!["index.html"]!, /src="earth\.js"/);
    const applied = applyStudioEdit(files, result.edit);
    assert.ok(applied.ok);
    assert.ok(isSketch3dFiles(applied.files), "still a sketch3d app after the edit");
    assert.equal(applied.files["sketch.js"], files["sketch.js"]);
    assert.deepEqual(missingStudioReferences(applied.files), []);
    assert.deepEqual(remoteStudioReferences(applied.files), []);
  });

  it("keeps the sketch3d marker even if the model rewrites sketch.js, deletes it, or drops the runtime scripts", async () => {
    const files = sketchApp();
    const reply = JSON.stringify({
      reply: "Rewrote it.",
      files: { "sketch.js": "window.SKETCH = null;", "index.html": "<!doctype html><html><body><div id=\"stage\"></div><script src=\"app.js\"><\/script></body></html>", "app.js": "new THREE.Scene();" },
      delete: ["sketch.js"],
    });
    const result = await generateStudio({ ...base(), prompt: "make it blue", files, complete: async () => reply });
    assert.ok(result.ok && result.source === "model");
    const applied = applyStudioEdit(files, result.edit);
    assert.ok(applied.ok);
    assert.equal(applied.files["sketch.js"], files["sketch.js"]);
    assert.match(applied.files["index.html"]!, /sophia:three/);
    assert.match(applied.files["index.html"]!, /sophia:orbit/);
    assert.match(applied.files["index.html"]!, /sketch\.js/);
    assert.ok(isSketch3dFiles(applied.files));
    assert.ok(isSketch3dShare({ kind: "sketch3d", name: "Sketch Globe" }));
  });

  it("a reply that only touches the protected files is sent back for repair", async () => {
    const repairs: (string | undefined)[] = [];
    const replies = [JSON.stringify({ files: { "sketch.js": "x" } }), goodScene];
    const result = await generateStudio({ ...base(), prompt: "make it blue", files: sketchApp(), complete: async ({ repair }) => { repairs.push(repair); return replies.shift()!; } });
    assert.ok(result.ok);
    assert.match(repairs[1] ?? "", /sketch\.js, craft\.js or earth\.js/);
  });
});

describe("studio edit: model failure modes are survivable and explained", () => {
  const remoteMap = JSON.stringify({ reply: "Map!", files: { "app.js": "new THREE.TextureLoader().load('https://example.com/earth_atmos_2048.jpg'); new THREE.Scene();" } });

  it("detects textures and data pulled from URLs in scene code", () => {
    assert.deepEqual(remoteSceneLoads({ "app.js": "const t = new THREE.TextureLoader().load( 'https://x.io/earth.jpg' );" }), ["https://x.io/earth.jpg"]);
    assert.deepEqual(remoteSceneLoads({ "app.js": "fetch('https://cdn.jsdelivr.net/npm/world-atlas/countries-110m.json')" }), ["https://cdn.jsdelivr.net/npm/world-atlas/countries-110m.json"]);
    assert.deepEqual(remoteSceneLoads({ "app.js": "img.src = 'https://a.b/c.png'" }), ["https://a.b/c.png"]);
    assert.deepEqual(remoteSceneLoads({ "app.js": "const label = 'see https://example.com'; new THREE.Scene();" }), []);
  });

  it("a model that keeps loading a world map from the internet: told why, then the offline Earth is built for a globe ask", async () => {
    const repairs: (string | undefined)[] = [];
    const result = await generateStudio({ ...base(), prompt: ASK, files: sketchApp(), complete: async ({ repair }) => { repairs.push(repair); return remoteMap; } });
    assert.equal(repairs.length, 3);
    assert.match(repairs[1] ?? "", /no network/);
    assert.match(repairs[1] ?? "", /SophiaEarth\.texture/);
    assert.ok(result.ok);
    assert.equal(result.source, "fallback");
    assert.match(result.reply, /Earth globe/);
    const applied = applyStudioEdit(sketchApp(), result.edit);
    assert.ok(applied.ok);
    assert.ok(isSketch3dFiles(applied.files));
    assert.match(applied.files["app.js"]!, /SophiaEarth\.texture/);
    assert.ok(validateStudioFiles(applied.files).ok);
  });

  it("for other asks the same failure is a clear, friendly error (no internals) and changes nothing", async () => {
    const result = await generateStudio({ ...base(), prompt: "make the sketch glow like lava", files: sketchApp(), complete: async () => remoteMap });
    assert.ok(!result.ok);
    assert.equal(result.status, 502);
    assert.match(result.error, /internet/);
    assert.match(result.error, /Nothing was changed/);
    assert.ok(!/https?:|token|prisma|stack/i.test(result.error));
  });

  it("a reply cut off by the token limit is retried with a 'much smaller' instruction", async () => {
    const repairs: (string | undefined)[] = [];
    let n = 0;
    const complete: StudioCompletion = async ({ repair }) => {
      repairs.push(repair);
      return n++ === 0 ? { text: "{\"reply\":\"ok\",\"files\":{\"app.js\":\"const world = [[[1,2]", finishReason: "length" } : goodScene;
    };
    const result = await generateStudio({ ...base(), prompt: ASK, files: sketchApp(), complete });
    assert.ok(result.ok && result.source === "model");
    assert.match(repairs[1] ?? "", /cut off/);
    assert.match(repairs[1] ?? "", /MUCH smaller/);
    const always: StudioCompletion = async () => ({ text: "{\"files\":{", finishReason: "length" });
    const failed = await generateStudio({ ...base(), prompt: "make it spin faster", files: sketchApp(), complete: always });
    assert.ok(!failed.ok);
    assert.match(failed.error, /too big/);
  });

  it("a timeout is not retried; a globe ask still gets the offline Earth, others get a clear message", async () => {
    let calls = 0;
    const timeout: StudioCompletion = async () => { calls += 1; throw new SophiaModelError("model_unreachable", null, "TimeoutError: The operation was aborted due to timeout"); };
    const globe = await generateStudio({ ...base(), prompt: ASK, files: sketchApp(), complete: timeout });
    assert.equal(calls, 1);
    assert.ok(globe.ok && globe.source === "fallback");
    calls = 0;
    const other = await generateStudio({ ...base(), prompt: "make it spin faster", files: sketchApp(), complete: timeout });
    assert.equal(calls, 1);
    assert.ok(!other.ok);
    assert.match(other.error, /too long/);
  });

  it("retries once after a flaky upstream reply, but never after a bad key", async () => {
    let calls = 0;
    const flaky: StudioCompletion = async () => { calls += 1; if (calls === 1) throw new SophiaModelError("model_bad_response", 200, "empty content"); return goodScene; };
    const ok = await generateStudio({ ...base(), prompt: ASK, files: sketchApp(), complete: flaky });
    assert.ok(ok.ok && ok.source === "model");
    assert.equal(calls, 2);
    calls = 0;
    const badKey: StudioCompletion = async () => { calls += 1; throw new SophiaModelError("model_auth_failed", 401, "nope"); };
    const failed = await generateStudio({ ...base(), prompt: "make it spin faster", files: sketchApp(), complete: badKey });
    assert.equal(calls, 1);
    assert.ok(!failed.ok);
    assert.match(failed.error, /couldn't be reached/);
  });

  it("without a cloud model, a globe ask on a sketch app still works offline; other edits are refused", async () => {
    const globe = await generateStudio({ ...base(), prompt: ASK, files: sketchApp() });
    assert.ok(globe.ok);
    assert.equal(globe.source, "mock");
    const other = await generateStudio({ ...base(), prompt: "make it blue", files: sketchApp() });
    assert.ok(!other.ok && other.status === 503);
  });

  it("ordinary (non-sketch) apps behave exactly as before", async () => {
    const app = { "index.html": "<h1>Hi</h1><script src=\"app.js\"><\/script>", "app.js": "document.title = 'a';" };
    let system = "";
    const result = await generateStudio({ ...base(), prompt: "a globe with countries", files: app, complete: async (input) => { system = input.system; return JSON.stringify({ patches: [{ path: "app.js", find: "'a'", replace: "'b'" }] }); } });
    assert.ok(result.ok);
    assert.deepEqual(result.edit, { patches: [{ path: "app.js", find: "'a'", replace: "'b'" }] });
    assert.ok(!system.includes(SKETCH_EDIT_NOTES));
    const gone = await generateStudio({ ...base(), prompt: "a globe with countries", files: app, complete: async () => "{}" });
    assert.ok(!gone.ok && gone.status === 502);
  });
});

describe("studio edit through the real model client (fake upstream)", () => {
  const upstream = (bodies: Record<string, unknown>[], replies: Array<{ content: string; finish: string } | "timeout">): typeof fetch => (async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    const next = replies.shift() ?? replies[0];
    if (next === "timeout" || !next) throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    return new Response(JSON.stringify({ choices: [{ message: { content: next.content }, finish_reason: next.finish }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const config = (fetchImpl: typeof fetch) => ({ apiKey: "test-key-test-key", baseUrl: "https://model.example/v1", model: "grok-test", fetchImpl });

  it("sends a small prompt, sees finish_reason=length, and recovers on the retry", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = upstream(bodies, [{ content: "{\"files\":{\"app.js\":\"const world = [[[1,2", finish: "length" }, { content: goodScene, finish: "stop" }]);
    const result = await generateStudio({ ...base(), prompt: ASK, files: sketchApp(), config: config(fetchImpl) });
    assert.ok(result.ok && result.source === "model");
    assert.equal(bodies.length, 2);
    const first = JSON.stringify(bodies[0]);
    assert.ok(!first.includes("QUJDREVG"), "the sketch bytes are not sent to the model");
    assert.ok(first.length < 40_000, "request is " + first.length + " chars");
    assert.match(JSON.stringify(bodies[1]), /cut off/);
  });

  it("a model timeout on a globe ask still ends with a working Earth, after one call", async () => {
    const bodies: Record<string, unknown>[] = [];
    const result = await generateStudio({ ...base(), prompt: ASK, files: sketchApp(), config: config(upstream(bodies, ["timeout"])) });
    assert.ok(result.ok && result.source === "fallback");
    assert.equal(bodies.length, 1);
  });
});

describe("studio: offline Earth library", () => {
  it("is a small classic script that defines SophiaEarth and paints without network", () => {
    const script = earthScript();
    assert.ok(script.length < 20_000, "earth.js is " + script.length + " chars");
    assert.ok(!/https?:\/\//.test(script));
    const calls: string[] = [];
    const context = new Proxy({} as Record<string, unknown>, { get: (target, key) => (key in target ? target[key as string] : (...args: unknown[]) => { calls.push(String(key)); return { addColorStop() {} , args }; }), set: (target, key, value) => { target[key as string] = value; return true; } });
    const sandbox: Record<string, unknown> = { Math, JSON, document: { createElement: () => ({ width: 0, height: 0, getContext: () => context }) } };
    sandbox.window = sandbox;
    vm.runInNewContext(script, sandbox);
    const earth = sandbox.SophiaEarth as { land: unknown[]; paint: (c: unknown) => unknown; latLonToVector3: (t: unknown, a: number, b: number, r: number) => { x: number; y: number; z: number } };
    assert.ok(earth && earth.land.length === EARTH_LAND.length);
    assert.equal(sandbox.__SOPHIA_EARTH_DATA__, undefined);
    earth.paint({ width: 1024, height: 512, getContext: () => context });
    assert.ok(calls.includes("fill") && calls.includes("fillText"));
    class Vec { constructor(public x: number, public y: number, public z: number) {} }
    const v = earth.latLonToVector3({ Vector3: Vec }, 90, 0, 2);
    assert.ok(Math.abs(v.y - 2) < 1e-9);
    const equator = earth.latLonToVector3({ Vector3: Vec }, 0, 30, 1);
    assert.ok(Math.abs(Math.hypot(equator.x, equator.y, equator.z) - 1) < 1e-9);
  });

  it("has every continent and the user's neighbourhood", () => {
    const names = EARTH_LAND.map(([name]) => name);
    for (const continent of ["Eurasia", "North America", "South America", "Africa", "Australia", "Antarctica", "Greenland"]) assert.ok(names.includes(continent), continent);
    assert.ok(EARTH_COUNTRIES.length >= 50);
    assert.ok(EARTH_COUNTRIES.some(([name]) => name === "Jordan"));
    for (const [, ring] of EARTH_LAND) for (let i = 0; i < ring.length; i += 2) assert.ok(Math.abs(ring[i]!) <= 180 && Math.abs(ring[i + 1]!) <= 90);
  });

  it("the ready-made Earth app is a valid sketch app with only local files", () => {
    const files = earthGlobeFiles(sketchApp());
    assert.ok(validateStudioFiles(files).ok);
    assert.ok(isSketch3dFiles(files));
    assert.deepEqual(missingStudioReferences(files), []);
    assert.deepEqual(remoteStudioReferences(files), []);
    assert.deepEqual(remoteSceneLoads(files), []);
    assert.ok(files["index.html"]!.indexOf("earth.js") < files["index.html"]!.indexOf("app.js"));
    assert.doesNotThrow(() => new vm.Script(files["app.js"]!));
    assert.doesNotThrow(() => new vm.Script(files["earth.js"]!));
    assert.ok(!files["app.js"]!.includes("SKETCH"), "the user's sketch is not drawn on the Earth");
  });

  it("wires earth.js once, before app.js, and recognises globe and map asks", () => {
    const wired = withEarth({ "index.html": "<body><script src=\"app.js\"><\/script></body>", "app.js": "" });
    assert.equal((wired["index.html"]!.match(/earth\.js/g) ?? []).length, 1);
    assert.deepEqual(ensureEarthWiring(wired), wired);
    assert.deepEqual(ensureEarthWiring({ "index.html": "x" }), { "index.html": "x" });
    for (const yes of ["a globe with countries and continents", "show the world map", "planet earth please"]) assert.ok(wantsEarth(yes), yes);
    for (const no of ["make it blue", "spin faster", "add a cube"]) assert.ok(!wantsEarth(no), no);
  });

  it("diffEdit and modelView are small and exact", () => {
    assert.deepEqual(diffEdit({ "a.js": "1", "b.js": "2" }, { "a.js": "1", "b.js": "3", "c.js": "4" }), { files: { "b.js": "3", "c.js": "4" } });
    assert.deepEqual(diffEdit({ "a.js": "1", "b.js": "2" }, { "a.js": "1" }), { delete: ["b.js"] });
    const view = modelView({ ...sketchApp(), "earth.js": earthScript() });
    assert.ok(view["sketch.js"]!.length < 200);
    assert.ok(view["earth.js"]!.length < 200);
    assert.equal(view["app.js"], sketchApp()["app.js"]);
  });
});
