import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildStudioHtml } from "./studio-html";
import { parseSketchPreviewMessage, SKETCH_MESSAGE, SKETCH_PAN_ACTIVE_X, SKETCH_PAN_FAIL_Y, sketchPreviewScript, transparentStyle } from "./sketch-preview-html";

type Any = any;

function makeEnv(mode: "full" | "preview") {
  const posted: Any[] = [];
  const queue: Array<(t: number) => void> = [];
  const win: Any = {
    innerWidth: 240, innerHeight: 240,
    ReactNativeWebView: { postMessage: (text: string) => posted.push(JSON.parse(text)) },
    requestAnimationFrame: (cb: (t: number) => void) => { queue.push(cb); return queue.length; },
    addEventListener() {},
    getComputedStyle: () => ({ position: "static" }),
  };
  const canvas: Any = { width: 480, height: 480, tagName: "CANVAS" };
  const out: Any = { width: 0, height: 0, getContext: () => ({ drawImage: () => {} }), toDataURL: () => "data:image/png;base64,AAAA" };
  const doc: Any = {
    readyState: "complete",
    body: { querySelectorAll: () => [] },
    querySelectorAll: () => [canvas],
    createElement: () => out,
    addEventListener() {},
  };
  new Function("window", "document", sketchPreviewScript(mode))(win, doc);
  const flush = () => { const run = queue.splice(0); run.forEach((cb) => cb(16)); return run.length; };
  return { win, doc, posted, queue, flush };
}

function fakeThree() {
  const calls: Any = { params: null as Any, render: 0, clear: [] as Any[] };
  class WebGLRenderer {
    constructor(params: Any) { calls.params = params; }
    setClearColor(color: number, alpha: number) { calls.clear.push([color, alpha]); }
    render() { calls.render++; }
  }
  const three: Any = {};
  Object.defineProperty(three, "WebGLRenderer", { get: () => WebGLRenderer, enumerable: true });
  Object.defineProperty(three, "REVISION", { get: () => "166", enumerable: true });
  return { three, calls };
}

describe("Sketch preview page script", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("makes the renderer transparent even though three's namespace is read-only", () => {
    for (const mode of ["full", "preview"] as const) {
      const { win } = makeEnv(mode);
      const { three, calls } = fakeThree();
      win.THREE = three;
      const T = win.THREE;
      expect(T.REVISION).toBe("166");
      const renderer = new T.WebGLRenderer({ antialias: true, alpha: false });
      expect(calls.params).toMatchObject({ antialias: true, alpha: true, premultipliedAlpha: true });
      const scene: Any = { background: { color: "black" } };
      renderer.render(scene, {});
      expect(scene.background).toBeNull();
      expect(calls.render).toBe(1);
      expect(calls.clear.at(-1)).toEqual([0, 0]);
      win.THREE = T;
      expect(win.THREE).toBe(T);
    }
  });

  it("full mode leaves the scene's own UI and gestures alone", () => {
    const { win } = makeEnv("full");
    expect(win.__sp).toBeUndefined();
    expect(transparentStyle("full")).not.toContain("display:none");
    expect(transparentStyle("preview")).toContain(".bar");
  });

  it("captures the orbit controls, forces auto-rotate, and turns the model from phone drags", () => {
    const { win, flush, posted } = makeEnv("preview");
    const api: Any = { autoRotate: false, state: { theta: 1, phi: 1.2, vTheta: 0, vPhi: 0 } };
    let seen: Any = null;
    win.SophiaOrbit = { attach: (_camera: unknown, _element: unknown, options: Any) => { seen = options; api.autoRotate = options.autoRotate; return api; } };
    const orbit = win.SophiaOrbit.attach({}, {}, { autoRotate: false, distance: 4 });
    expect(orbit).toBe(api);
    expect(seen).toMatchObject({ autoRotate: true, distance: 4 });

    win.requestAnimationFrame(() => {});
    win.__sp.drag(30, 0);
    flush();
    const k = Math.PI * 1.6 / 240;
    expect(api.state.theta).toBeCloseTo(1 - 30 * k, 5);
    expect(api.autoRotate).toBe(false);
    expect(posted.find((m) => m.k === "ready")).toMatchObject({ t: SKETCH_MESSAGE, orbit: true });

    win.__sp.drag(0, 40);
    win.requestAnimationFrame(() => {});
    flush();
    expect(api.state.phi).toBeGreaterThan(0.4);
    expect(api.state.phi).toBeLessThan(1.2);

    win.__sp.drag(10, 0);
    win.__sp.end();
    expect(api.state.vTheta).toBeLessThan(0);
    expect(api.autoRotate).toBe(false);
    vi.advanceTimersByTime(2600);
    expect(api.autoRotate).toBe(true);
  });

  it("pauses by holding the scene's frame callbacks, then resumes them", () => {
    const { win, flush } = makeEnv("preview");
    let frames = 0;
    const loop = () => { frames++; win.requestAnimationFrame(loop); };
    win.requestAnimationFrame(loop);
    flush();
    expect(frames).toBe(1);
    win.__sp.pause(true);
    flush(); // the frame already scheduled runs once, and its next request is held
    const frozen = frames;
    expect(flush()).toBe(0);
    expect(frames).toBe(frozen);
    win.__sp.pause(false);
    flush();
    expect(frames).toBe(frozen + 1);
  });

  it("takes a snapshot during a frame, and reports scenes with no orbit controls", () => {
    const { win, flush, posted } = makeEnv("preview");
    win.requestAnimationFrame(() => {});
    vi.advanceTimersByTime(1700);
    flush();
    expect(posted.find((m) => m.k === "snap")?.url).toMatch(/^data:image\/png;base64,/);
    vi.advanceTimersByTime(300);
    expect(posted.some((m) => m.k === "noorbit")).toBe(true);
  });
});

describe("Sketch preview in the Studio document", () => {
  const files = { "index.html": "<body><script src=\"sophia:three\"><\/script><script src=\"app.js\"><\/script></body>", "app.js": "1" };
  it("injects the transparent script before the app's own code, and only when asked", () => {
    const plain = buildStudioHtml(files, { appId: "a", name: "A", version: 1 });
    expect(plain).not.toContain(SKETCH_MESSAGE);
    const doc = buildStudioHtml(files, { appId: "a", name: "A", version: 1 }, { transparent: "preview" });
    expect(doc.indexOf(SKETCH_MESSAGE)).toBeGreaterThan(0);
    expect(doc.indexOf(SKETCH_MESSAGE)).toBeLessThan(doc.indexOf("window.THREE = THREE"));
    expect(doc.indexOf("background:transparent!important")).toBeGreaterThan(0);
    const scripts = doc.match(/<script>/g)?.length ?? 0;
    expect(doc.match(/<\/script>/g)?.length).toBe(scripts);
  });
});

describe("Sketch preview messages and gestures", () => {
  it("accepts only its own, well-formed messages", () => {
    const msg = (value: unknown) => parseSketchPreviewMessage(JSON.stringify(value));
    expect(msg({ t: SKETCH_MESSAGE, k: "ready", orbit: true })).toEqual({ k: "ready", orbit: true });
    expect(msg({ t: SKETCH_MESSAGE, k: "snap", url: "data:image/png;base64,AAAA" })).toEqual({ k: "snap", url: "data:image/png;base64,AAAA" });
    expect(msg({ t: SKETCH_MESSAGE, k: "noorbit" })).toEqual({ k: "noorbit" });
    expect(msg({ t: "sophia-studio", id: 1, op: "log" })).toBeNull();
    expect(msg({ t: SKETCH_MESSAGE, k: "other" })).toBeNull();
    expect(parseSketchPreviewMessage("not json")).toBeNull();
    expect(parseSketchPreviewMessage(42)).toBeNull();
  });

  it("claims horizontal drags before the message swipe (18 px) and yields vertical ones to the list scroll", () => {
    expect(SKETCH_PAN_ACTIVE_X).toBeLessThan(18);
    expect(SKETCH_PAN_FAIL_Y).toBeLessThanOrEqual(14);
  });
});
