import { describe, expect, it } from "vitest";
import { inlineMetaMode, layoutMessageFocus, MESSAGE_CHAR_LIMIT, overLimitBy } from "./message-ui-layout";

const base = {
  screenWidth: 400,
  screenHeight: 800,
  mine: false,
  reactionHeight: 58,
  reactionWidth: 320,
  menuHeight: 240,
  menuWidth: 232,
  topInset: 24,
  bottomInset: 16,
};

describe("layoutMessageFocus", () => {
  it("puts the reaction bar above and the menu below the pressed message", () => {
    const anchor = { x: 16, y: 300, width: 220, height: 60 };
    const out = layoutMessageFocus({ ...base, anchor });
    expect(out.previewTop).toBe(300);
    expect(out.reactionTop + base.reactionHeight).toBeLessThanOrEqual(out.previewTop);
    expect(out.menuTop).toBeGreaterThanOrEqual(out.previewTop + anchor.height);
    expect(out.reactionLeft).toBe(16);
  });

  it("aligns the bars to the right for my own messages", () => {
    const anchor = { x: 160, y: 300, width: 224, height: 60 };
    const out = layoutMessageFocus({ ...base, anchor, mine: true });
    expect(out.menuLeft + out.menuWidth).toBe(anchor.x + anchor.width);
  });

  it("keeps everything on screen for a message near the bottom", () => {
    const out = layoutMessageFocus({ ...base, anchor: { x: 16, y: 740, width: 200, height: 50 } });
    expect(out.reactionTop).toBeGreaterThanOrEqual(base.topInset);
    expect(out.menuTop + base.menuHeight).toBeLessThanOrEqual(base.screenHeight - base.bottomInset);
  });

  it("caps a very tall message so both bars stay visible", () => {
    const out = layoutMessageFocus({ ...base, anchor: { x: 16, y: 40, width: 300, height: 780 } });
    expect(out.previewMaxHeight).toBeLessThan(780);
    expect(out.reactionTop).toBeGreaterThanOrEqual(base.topInset);
    expect(out.menuTop + base.menuHeight).toBeLessThanOrEqual(base.screenHeight - base.bottomInset);
  });

  it("centres the stack when the message could not be measured", () => {
    const out = layoutMessageFocus({ ...base, anchor: null });
    expect(out.previewLeft).toBeGreaterThanOrEqual(0);
    expect(out.previewLeft + out.previewWidth).toBeLessThanOrEqual(base.screenWidth);
  });
});

describe("inlineMetaMode", () => {
  it("puts the time beside a short one-line message", () => {
    expect(inlineMetaMode({ lineCount: 1, lastLineWidth: 80, widestLineWidth: 80, metaWidth: 48, maxContentWidth: 280 })).toBe("beside");
  });
  it("drops the time below a one-line message that fills the bubble", () => {
    expect(inlineMetaMode({ lineCount: 1, lastLineWidth: 270, widestLineWidth: 270, metaWidth: 48, maxContentWidth: 280 })).toBe("below");
  });
  it("overlays the time on a multi-line message whose last line is short", () => {
    expect(inlineMetaMode({ lineCount: 3, lastLineWidth: 90, widestLineWidth: 270, metaWidth: 48, maxContentWidth: 280 })).toBe("overlay");
  });
  it("drops the time below when the last line is full", () => {
    expect(inlineMetaMode({ lineCount: 3, lastLineWidth: 260, widestLineWidth: 270, metaWidth: 48, maxContentWidth: 280 })).toBe("below");
  });
});

describe("overLimitBy", () => {
  it("is zero up to the limit and counts the overflow past it", () => {
    expect(overLimitBy(MESSAGE_CHAR_LIMIT)).toBe(0);
    expect(overLimitBy(MESSAGE_CHAR_LIMIT + 12)).toBe(12);
  });
});
