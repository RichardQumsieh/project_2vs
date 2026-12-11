import { describe, expect, it } from "vitest";
import { STUDIO_RUNTIME_LIBS } from "../../frontend/lib/studio/spec";
import { buildStudioHtml, inlineStudioFiles, studioLibSource } from "./studio-html";
import { STUDIO_LIB_SOURCES, STUDIO_THREE_VERSION } from "./studio-libs.generated";

describe("studio runtime libs (sophia:three, sophia:orbit)", () => {
  it("ships every lib the shared spec documents", () => {
    for (const name of STUDIO_RUNTIME_LIBS) expect(studioLibSource(name)?.length ?? 0).toBeGreaterThan(1000);
    expect(STUDIO_THREE_VERSION).toBe("0.166.1");
    expect(studioLibSource("toString")).toBeNull();
    expect(studioLibSource("nope")).toBeNull();
  });

  it("inlines the libraries in place, before the app's own code", () => {
    const html = inlineStudioFiles({
      "index.html": "<body><script src=\"sophia:three\"><\/script><script src=\"sophia:orbit\"><\/script><script src=\"sketch.js\"><\/script><script src=\"app.js\"><\/script><script src=\"sophia:evil\"><\/script></body>",
      "sketch.js": "window.SKETCH = 'data:image/jpeg;base64,AA==';",
      "app.js": "new THREE.Scene();",
    });
    expect(html).not.toContain("sophia:three\"");
    expect(html.indexOf("window.THREE = THREE")).toBeGreaterThan(0);
    expect(html.indexOf("window.THREE = THREE")).toBeLessThan(html.indexOf("SophiaOrbit = { attach"));
    expect(html.indexOf("SophiaOrbit = { attach")).toBeLessThan(html.indexOf("window.SKETCH"));
    expect(html.indexOf("window.SKETCH")).toBeLessThan(html.indexOf("new THREE.Scene()"));
    expect(html).toContain("Unknown Sophia library: sophia:evil");
    const doc = buildStudioHtml({ "index.html": "<script src=\"sophia:three\"><\/script>" }, { appId: "a", name: "A", version: 1 });
    const scripts = doc.match(/<script>/g)?.length ?? 0;
    expect(doc.match(/<\/script>/g)?.length).toBe(scripts);
  });

  it("three.js defines THREE and the orbit helper rotates, zooms and resets the camera", () => {
    const win: Record<string, unknown> = {};
    new Function("window", STUDIO_LIB_SOURCES.three + "\n;window.THREE = THREE;")(win);
    const THREE = win.THREE as { REVISION: string; Vector3: new () => unknown };
    expect(THREE.REVISION).toBe("166");

    const listeners: Record<string, (event: Record<string, unknown>) => void> = {};
    const element = { style: {} as Record<string, string>, clientWidth: 400, clientHeight: 800, setPointerCapture() {}, addEventListener(name: string, fn: (event: Record<string, unknown>) => void) { listeners[name] = fn; } };
    const camera = { position: { x: 0, y: 0, z: 0, set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; } }, lookAt() {} };
    new Function("window", STUDIO_LIB_SOURCES.orbit)(win);
    const orbit = (win.SophiaOrbit as { attach: (c: unknown, e: unknown, o: unknown) => { update: (dt: number) => void; reset: () => void; autoRotate: boolean; setAutoRotate: (on: boolean) => void; state: { theta: number; distance: number } } }).attach(camera, element, { distance: 4, autoRotate: true });
    const dist = () => Math.hypot(camera.position.x, camera.position.y, camera.position.z);
    expect(element.style.touchAction).toBe("none");
    expect(dist()).toBeCloseTo(4);
    const theta0 = orbit.state.theta;
    orbit.update(0.5);
    expect(orbit.state.theta).toBeGreaterThan(theta0);
    listeners.pointerdown!({ pointerId: 1, clientX: 100, clientY: 100 });
    listeners.pointermove!({ pointerId: 1, clientX: 200, clientY: 100 });
    expect(orbit.state.theta).toBeLessThan(theta0);
    listeners.pointerdown!({ pointerId: 2, clientX: 300, clientY: 100 });
    listeners.pointermove!({ pointerId: 2, clientX: 400, clientY: 100 });
    expect(orbit.state.distance).toBeLessThan(4);
    listeners.pointerup!({ pointerId: 1 });
    listeners.pointerup!({ pointerId: 2 });
    orbit.reset();
    orbit.update(0);
    expect(dist()).toBeCloseTo(4);
    orbit.setAutoRotate(false);
    expect(orbit.autoRotate).toBe(false);
  });
});
