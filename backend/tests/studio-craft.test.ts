import assert from "node:assert/strict";
import vm from "node:vm";
import { describe, it } from "node:test";
import { CRAFT_DOC, CRAFT_FILE, craftFallbackApp, craftScript, ensureCraftWiring, pickCraftSubject, withCraft } from "../src/studio-craft.js";
import { generateSketch3d, type SketchCompletion } from "../src/studio-sketch.js";
import { missingStudioReferences, remoteStudioReferences, validateStudioFiles } from "../src/studio-spec.js";
import type { RateBucket } from "../src/rate-limit.js";

const IMAGE = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==";
const base = () => ({ userId: "u-craft", now: Date.now(), buckets: new Map<string, RateBucket>() });
const sceneReply = JSON.stringify({
  name: "Cinderella", emoji: "👸", description: "A princess.", reply: "Here she is!",
  files: { "index.html": "<!doctype html><html><body><div id=\"stage\"></div><script src=\"sophia:three\"><\/script><script src=\"sophia:orbit\"><\/script><script src=\"app.js\"><\/script></body></html>", "app.js": "var s = SophiaCraft.studio({ title: 'Cinderella' }); var p = SophiaCraft.person({ outfit: 'gown' }); s.scene.add(p); s.frame(p); s.start();" },
});

describe("sketch to 3D: SophiaCraft library", () => {
  it("is an offline classic script that defines SophiaCraft", () => {
    const script = craftScript();
    assert.ok(!/https?:\/\//.test(script));
    assert.doesNotThrow(() => new vm.Script(script));
    const sandbox: Record<string, unknown> = { Math, JSON };
    sandbox.window = sandbox;
    vm.runInNewContext(script, sandbox);
    assert.equal(sandbox.SophiaCraft, undefined, "without THREE it stays quiet");
    sandbox.THREE = {};
    vm.runInNewContext(script, sandbox);
    const craft = sandbox.SophiaCraft as Record<string, unknown>;
    for (const fn of ["studio", "person", "ball", "material", "textures", "tube", "lathe", "prop", "environment"]) assert.equal(typeof craft[fn], "function", fn);
    assert.match(CRAFT_DOC, /SophiaCraft\.person/);
  });

  it("ready-made Cinderella and basketball scenes are valid offline sketch apps", () => {
    for (const prompt of ["Cinderella in a blue ball gown", "a black and white basketball", "a soccer ball"]) {
      const made = craftFallbackApp(prompt, "window.SKETCH = \"\";\n");
      assert.ok(made, prompt);
      assert.equal(validateStudioFiles(made!.files).ok, true, prompt);
      assert.deepEqual(missingStudioReferences(made!.files), [], prompt);
      assert.deepEqual(remoteStudioReferences(made!.files), [], prompt);
      assert.ok(made!.files[CRAFT_FILE]);
      assert.doesNotThrow(() => new vm.Script(made!.files["app.js"]!));
    }
    assert.equal(pickCraftSubject("Cinderella").subject, "person");
    assert.match(pickCraftSubject("Cinderella").code, /tiara/);
    assert.equal(pickCraftSubject("mono ball").subject, "ball");
    assert.equal(pickCraftSubject("a house").subject, "none");
  });

  it("wires craft.js once before app.js", () => {
    const wired = withCraft({ "index.html": "<body><script src=\"app.js\"><\/script></body>", "app.js": "" });
    assert.ok(wired["index.html"]!.indexOf("craft.js") < wired["index.html"]!.indexOf("app.js"));
    assert.deepEqual(ensureCraftWiring(wired), wired);
  });
});

describe("sketch to 3D: prompt-only and quiet vision fallback", () => {
  it("accepts a prompt with no sketch and sends no image", async () => {
    const calls: { image: string | null; user: string }[] = [];
    const complete: SketchCompletion = async ({ image, user }) => { calls.push({ image, user }); return sceneReply; };
    const result = await generateSketch3d({ ...base(), prompt: "Cinderella in a blue ball gown", image: undefined, complete });
    assert.ok(result.ok);
    assert.equal(result.source, "model");
    assert.equal(calls[0]!.image, null);
    assert.match(calls[0]!.user, /no sketch/);
    const files = result.edit.files!;
    assert.ok(files[CRAFT_FILE], "craft.js is included");
    assert.match(files["index.html"]!, /craft\.js/);
    assert.equal(files["sketch.js"], "window.SKETCH = \"\";\n");
    assert.deepEqual(result.warnings, []);
  });

  it("rejects an empty request with neither sketch nor prompt", async () => {
    const result = await generateSketch3d({ ...base(), image: null, complete: async () => sceneReply });
    assert.equal(result.ok, false);
  });

  it("when vision keeps failing it retries the image once, then works from the prompt with no warning", async () => {
    const images: (string | null)[] = [];
    const users: string[] = [];
    const complete: SketchCompletion = async ({ image, user }) => {
      images.push(image); users.push(user);
      if (image) throw new Error("502 upstream");
      return sceneReply;
    };
    const result = await generateSketch3d({ ...base(), prompt: "Mono Ball", image: IMAGE, complete });
    assert.ok(result.ok);
    assert.equal(result.source, "model");
    assert.deepEqual(images, [IMAGE, IMAGE, null]);
    assert.match(users[2]!, /can't see/);
    assert.doesNotMatch(users[2]!, /texture/);
    assert.deepEqual(result.warnings, []);
    assert.equal(result.notice, null);
  });

  it("normalises whitespace and a wrong MIME label in the sketch image", async () => {
    const png = "data:image/jpeg;base64,iVBORw0KGgoA AAANSUhEUg==";
    let seen: string | null = null;
    const result = await generateSketch3d({ ...base(), prompt: "x y", image: png, complete: async ({ image }) => { seen = image; return sceneReply; } });
    assert.ok(result.ok);
    assert.ok(seen!.startsWith("data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=="), String(seen));
  });

  it("without a model, Cinderella and basketball get ready-made realistic scenes", async () => {
    const a = await generateSketch3d({ ...base(), prompt: "Cinderella", image: undefined, config: {} });
    assert.ok(a.ok && a.name === "Cinderella");
    const b = await generateSketch3d({ ...base(), prompt: "Mono Ball basketball", image: IMAGE, config: {} });
    assert.ok(b.ok && b.name === "Basketball");
    if (b.ok) assert.equal(b.notice, null);
  });
});
