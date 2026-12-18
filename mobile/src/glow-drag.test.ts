import { describe, expect, it } from "vitest";
import { applyGesture, defaultCaptionTransform, hitTestLayer, inTrashZone, legacyCaptionTransform, pinchLayer, snapTransform, trashArmed, TRASH_OFFSET, type HitLayer } from "./glow-layout";
import { DEFAULT_GLOW_DESIGN, withDesignDefaults } from "./glows-model";

const phones = [{ width: 360, height: 640 }, { width: 400, height: 800 }, { width: 412, height: 732 }, { width: 430, height: 932 }];

describe("dragging a Glow caption", () => {
  it("never starts on the trash, wherever the caption sits by default", () => {
    const defaults = [defaultCaptionTransform(), withDesignDefaults(DEFAULT_GLOW_DESIGN as never).captionTransform, legacyCaptionTransform("bottom"), legacyCaptionTransform("center"), legacyCaptionTransform("top")];
    for (const canvas of phones) for (const t of defaults) {
      if (!t) continue;
      expect(trashArmed({ x: t.x, y: t.y }, true, canvas)).toBe(false);
    }
  });
  it("arms only after the layer has left the trash during the drag", () => {
    const canvas = { width: 400, height: 800 };
    const onTrash = { x: 0.5, y: (canvas.height - TRASH_OFFSET) / canvas.height };
    expect(trashArmed(onTrash, false, canvas)).toBe(false);
    expect(trashArmed(onTrash, true, canvas)).toBe(true);
    expect(trashArmed({ x: 0.5, y: 0.5 }, true, canvas)).toBe(false);
  });
  it("judges the layer in canvas pixels, ignoring bad values", () => {
    const canvas = { width: 400, height: 800 };
    expect(trashArmed({ x: Number.NaN, y: 0.9 }, true, canvas)).toBe(false);
    expect(trashArmed({ x: 0.5, y: Number.POSITIVE_INFINITY }, true, canvas)).toBe(false);
    expect(inTrashZone({ x: 200, y: canvas.height - TRASH_OFFSET }, canvas)).toBe(true);
  });
});

describe("canvas-level hitTestLayer for captions and emoji stickers", () => {
  const canvas = { width: 400, height: 800 };
  const layers: HitLayer[] = [
    { id: 2, x: 0.5, y: 0.78, scale: 1, rotate: 0, halfW: 110, halfH: 22 },
    { id: 10, x: 0.5, y: 0.42, scale: 1, rotate: 0, halfW: 25, halfH: 27 },
    { id: 11, x: 0.5, y: 0.42, scale: 1, rotate: 0, halfW: 25, halfH: 27 },
  ];

  it("hits a caption and an emoji sticker with generous grab padding", () => {
    expect(hitTestLayer({ x: 200, y: 624 }, layers, canvas)).toBe(2);
    expect(hitTestLayer({ x: 200 + 125, y: 624 + 35 }, layers, canvas)).toBe(2);
    expect(hitTestLayer({ x: 200, y: 336 }, layers, canvas)).toBe(11);
    expect(hitTestLayer({ x: 200 + 48, y: 336 + 48 }, layers, canvas)).toBe(11);
  });

  it("prefers the topmost layer when stickers overlap", () => {
    expect(hitTestLayer({ x: 200, y: 336 }, layers, canvas)).toBe(11);
  });

  it("returns null on empty canvas space and invalid points", () => {
    expect(hitTestLayer({ x: 20, y: 40 }, layers, canvas)).toBeNull();
    expect(hitTestLayer({ x: Number.NaN, y: 336 }, layers, canvas)).toBeNull();
    expect(hitTestLayer({ x: 200, y: 336 }, layers, { width: 0, height: 800 })).toBeNull();
  });

  it("works before onLayout fires (unmeasured halfW/halfH = 0)", () => {
    const unmeasured: HitLayer[] = [{ id: 10, x: 0.3, y: 0.3, scale: 1, rotate: 0, halfW: 0, halfH: 0 }];
    expect(hitTestLayer({ x: 120, y: 240 }, unmeasured, canvas)).toBe(10);
  });

  it("accounts for rotation and scale when hit-testing", () => {
    const rotated: HitLayer[] = [{ id: 2, x: 0.5, y: 0.5, scale: 1.5, rotate: 90, halfW: 100, halfH: 20 }];
    // Rotated 90 deg: tall vertically (150+28=178), narrower horizontally (30+28=58)
    expect(hitTestLayer({ x: 200, y: 400 + 140 }, rotated, canvas)).toBe(2);
    expect(hitTestLayer({ x: 200 + 140, y: 400 }, rotated, canvas)).toBeNull();
  });

  it("moves smoothly with applyGesture and snapTransform, and sizes with pinchLayer", () => {
    const moved = applyGesture({ x: 0.5, y: 0.78, scale: 1, rotate: 0 }, { dx: 80, dy: -160, scale: 1, rotation: 0 }, canvas);
    expect(moved.x).toBeCloseTo(0.7, 3);
    expect(moved.y).toBeCloseTo(0.58, 3);
    const snapped = snapTransform({ x: 0.505, y: 0.505, scale: 1, rotate: 0 }, canvas);
    expect(snapped.snapX).toBe(true);
    expect(snapped.snapY).toBe(true);
    expect(snapped.transform.x).toBe(0.5);
    expect(snapped.transform.y).toBe(0.5);
    const pinched = pinchLayer({ scale: 1, rotate: 0 }, 1.8, Math.PI / 4);
    expect(pinched.scale).toBeCloseTo(1.8, 3);
    expect(pinched.rotate).toBeCloseTo(45, 2);
  });
});

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { allDesignTexts, ROTATE_SNAP_DEG, SNAP_PX, TRANSFORM_LIMITS, TRASH_RADIUS } from "./glow-layout";
import { buildJourneyGlowTextLayers, coverToGlowBackground } from "./glow-share-prefill";

const require = createRequire(import.meta.url);
const babel = require("@babel/core") as {
  transformSync: (code: string, opts: Record<string, unknown>) => { code?: string | null } | null;
};

const MOBILE_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SRC_DIR = path.join(MOBILE_ROOT, "src");

function extractWorklets(filePath: string) {
  const src = fs.readFileSync(filePath, "utf8");
  const transformed = babel.transformSync(src, {
    filename: filePath,
    cwd: MOBILE_ROOT,
    configFile: path.join(MOBILE_ROOT, "babel.config.js"),
    caller: { name: "metro", platform: "android", bundler: "metro", isDev: false },
  });
  const out = transformed?.code ?? "";
  const re = /var (_worklet_\d+_init_data)=\{code:("(?:[^"\\]|\\.)*")/g;
  const list: { id: string; code: string }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(out)) !== null) {
    list.push({ id: m[1]!, code: JSON.parse(m[2]!) as string });
  }
  return list;
}

describe("Babel-compiled worklet safety (Hermes UI-thread guard)", () => {
  it("never references closure variables in default parameters across all of mobile/src", () => {
    const files = fs.readdirSync(SRC_DIR).filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith(".test.ts") && !f.endsWith(".test.tsx"));
    const violations: { file: string; sig: string; bad: string[] }[] = [];
    for (const file of files) {
      const full = path.join(SRC_DIR, file);
      const src = fs.readFileSync(full, "utf8");
      if (!src.includes("worklet") && !src.includes("Gesture.") && !src.includes("useAnimatedStyle")) continue;
      for (const worklet of extractWorklets(full)) {
        const sigMatch = worklet.code.match(/^\(function[^(]*\(([^)]*)\)/);
        if (!sigMatch || !sigMatch[1]!.includes("=")) continue;
        const closureMatch = worklet.code.match(/const\[([^\]]+)\]=this\.__closure/);
        const closures = closureMatch ? closureMatch[1]!.split(",").map((s) => s.trim()) : [];
        const bad = closures.filter((c) => new RegExp("\\b" + c + "\\b").test(sigMatch[1]!));
        if (bad.length > 0) violations.push({ file, sig: sigMatch[1]!, bad });
      }
    }
    expect(violations).toEqual([]);
  }, 30_000);

  it("executes compiled glow-layout worklets in an isolated UI-runtime scope without ReferenceError", () => {
    const worklets = extractWorklets(path.join(SRC_DIR, "glow-layout.ts"));
    const byName = new Map<string, string>();
    for (const w of worklets) {
      const nameMatch = w.code.match(/^\(function\s+([A-Za-z0-9_]+)/);
      if (nameMatch) byName.set(nameMatch[1]!.split("_")[0]!, w.code);
    }

    const runWorklet = (name: string, closure: unknown[]) => {
      const code = byName.get(name);
      if (!code) throw new Error("Missing compiled worklet: " + name);
      // Evaluates the raw worklet function string with no module-scope constants visible (matching Hermes UI runtime).
      const fn = new Function("return " + code)() as (...args: unknown[]) => unknown;
      return fn.bind({ __closure: closure });
    };

    const normalizeAngleW = runWorklet("normalizeAngle", []);
    const clampTransformW = runWorklet("clampTransform", [TRANSFORM_LIMITS, normalizeAngleW]);
    const applyGestureW = runWorklet("applyGesture", [clampTransformW]);
    const snapTransformW = runWorklet("snapTransform", [SNAP_PX, ROTATE_SNAP_DEG]);
    const inTrashZoneW = runWorklet("inTrashZone", [TRASH_OFFSET, TRASH_RADIUS]);
    const trashArmedW = runWorklet("trashArmed", [inTrashZoneW]);
    const hitTestLayerW = runWorklet("hitTestLayer", [TRANSFORM_LIMITS]);
    const pinchLayerW = runWorklet("pinchLayer", [TRANSFORM_LIMITS, normalizeAngleW, ROTATE_SNAP_DEG]);

    const canvas = { width: 400, height: 800 };
    // Calling snapTransform with 2 arguments previously threw ReferenceError: SNAP_PX is not defined!
    const moved = applyGestureW({ x: 0.5, y: 0.5, scale: 1, rotate: 0 }, { dx: 4, dy: -4, scale: 1, rotation: 0 }, canvas) as { x: number; y: number; scale: number; rotate: number };
    const snapped = snapTransformW({ x: moved.x, y: moved.y, scale: 1, rotate: 1000 }, canvas) as { snapX: boolean; snapY: boolean; transform: { x: number; y: number } };
    expect(snapped.snapX).toBe(true);
    expect(snapped.snapY).toBe(true);
    expect(snapped.transform.x).toBe(0.5);
    expect(snapped.transform.y).toBe(0.5);

    expect(trashArmedW({ x: 0.5, y: 0.94 }, true, canvas)).toBe(true);
    expect(hitTestLayerW({ x: 200, y: 400 }, [{ id: 100, x: 0.5, y: 0.5, scale: 1, rotate: 0, halfW: 50, halfH: 20 }], canvas)).toBe(100);
    const pinched = pinchLayerW({ scale: 1, rotate: 0 }, 1.5, Math.PI / 6) as { scale: number; rotate: number };
    expect(pinched.scale).toBeCloseTo(1.5, 3);
    expect(pinched.rotate).toBeCloseTo(30, 1);
  });
});

describe("multi-text helpers and Journey/Memory Glow share prefill", () => {
  it("collects text from all textLayers plus legacy text and caption", () => {
    const texts = allDesignTexts({
      text: "legacy main",
      caption: "legacy cap",
      textLayers: [
        { id: "t1", text: "@sara hello", font: "neon", color: "#FFFFFF", align: "center", animation: "fade", style: "pill", x: 0.5, y: 0.4, scale: 1, rotate: 0 },
        { id: "t2", text: "   ", font: "classic", color: "#FFFFFF", align: "center", animation: "none", style: "none", x: 0.5, y: 0.6, scale: 1, rotate: 0 },
        { id: "t3", text: "https://sophia.app", font: "mono", color: "#22D3EE", align: "start", animation: "slide", style: "highlight", x: 0.5, y: 0.7, scale: 1, rotate: 0 },
      ],
    });
    expect(texts).toEqual(["@sara hello", "https://sophia.app", "legacy main", "legacy cap"]);
  });

  it("hides exact place unless includePlace is explicitly true", () => {
    const hidden = buildJourneyGlowTextLayers({
      title: "Petra Weekend",
      subtitle: "Dec 12 – 14",
      place: "Al-Khazneh, Petra",
      includePlace: false,
      hasPhoto: true,
    });
    expect(hidden.map((l) => l.text)).toEqual(["Petra Weekend", "Dec 12 – 14"]);

    const shown = buildJourneyGlowTextLayers({
      title: "Petra Weekend",
      subtitle: "Dec 12 – 14",
      place: "Al-Khazneh, Petra",
      includePlace: true,
      hasPhoto: true,
    });
    expect(shown.map((l) => l.text)).toEqual(["Petra Weekend", "Dec 12 – 14", "📍 Al-Khazneh, Petra"]);
    expect(coverToGlowBackground("gradient:aurora")).toBe("aurora");
    expect(coverToGlowBackground("gradient:neon")).toBe("vice-city");
    expect(coverToGlowBackground(null)).toBe("sunset");
  });
});
