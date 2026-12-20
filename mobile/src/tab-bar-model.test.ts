import { describe, expect, it } from "vitest";
import { badgeText, indicatorOffset, tabEnterSign, tabSwitchSpec, unreadChats } from "./tab-bar-model";
import { en } from "./i18n-en";
import { ar } from "./i18n-ar";

describe("tab bar", () => {
  it("slides the indicator from the start edge, mirrored in Arabic", () => {
    expect(indicatorOffset(0, 90, false)).toBe(0);
    expect(indicatorOffset(2, 90, false)).toBe(180);
    expect(indicatorOffset(2, 90, true)).toBe(-180);
    expect(indicatorOffset(-1, 90, false)).toBe(0);
  });

  it("drifts the incoming tab from the direction of travel", () => {
    expect(tabEnterSign(0, 2, false)).toBe(1);
    expect(tabEnterSign(3, 1, false)).toBe(-1);
    expect(tabEnterSign(0, 2, true)).toBe(-1);
    expect(tabEnterSign(1, 1, false)).toBe(0);
  });

  it("uses short timing (no spring) and only fades with reduced motion", () => {
    expect(tabSwitchSpec(false).drift).toBeGreaterThan(0);
    expect(tabSwitchSpec(false).duration).toBeLessThanOrEqual(300);
    expect(tabSwitchSpec(true)).toEqual({ duration: 120, drift: 0 });
  });

  it("formats badges", () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(null)).toBeNull();
    expect(badgeText(3)).toBe("3");
    expect(badgeText(250)).toBe("99+");
    expect(badgeText("dot")).toBe("");
    expect(unreadChats([{ unreadCount: 2 }, { unreadCount: 0 }, {}, { unreadCount: 7 }])).toBe(2);
  });

  it("has tab, Moments and Glow-length copy in both languages", () => {
    expect(en["tabs.moments"]).toBe("Moments");
    expect(en["tabs.glows"]).toBe("Glows");
    expect(en["tabs.studio"]).toBe("Studio");
    expect(ar["tabs.moments"]).toMatch(/\p{Script=Arabic}/u);
    expect(ar["tabs.glows"]).toMatch(/\p{Script=Arabic}/u);
    expect(ar["tabs.studio"]).toMatch(/\p{Script=Arabic}/u);
    expect(ar["tabs.pulse"]).toMatch(/\p{Script=Arabic}/u);
    expect(en["glows.videoTooLong"]).toContain("60 seconds");
    expect(ar["glows.videoTooLong"]).toContain("60");
    expect(JSON.stringify(en)).not.toMatch(/50 min/);
  });
});
