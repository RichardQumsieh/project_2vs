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
