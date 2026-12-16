import { describe, expect, it } from "vitest";
import { defaultCaptionTransform, inTrashZone, legacyCaptionTransform, trashArmed, TRASH_OFFSET } from "./glow-layout";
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
