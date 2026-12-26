import { describe, expect, it } from "vitest";
import { contrastRatio, customScreenColors, flatten, screenColorsFor, settingsDark, settingsFloating, settingsLight, type ScreenColors } from "./screen-colors-tokens";
import type { Palette } from "./theme";

function checks(s: ScreenColors) {
  const card = flatten(s.card, s.bg);
  return {
    inkOnBg: contrastRatio(s.ink, s.bg),
    inkOnCard: contrastRatio(s.ink, card),
    secondaryOnCard: contrastRatio(s.secondary, card),
    secondaryOnBg: contrastRatio(s.secondary, s.bg),
    tertiaryOnCard: contrastRatio(s.tertiary, card),
    tertiaryOnBg: contrastRatio(s.tertiary, s.bg),
    accentOnBg: contrastRatio(s.accent, s.bg),
    iconOnTile: contrastRatio(s.icon, flatten(s.iconTile, card)),
    privacyOnWash: contrastRatio(s.privacy, flatten(s.privacyWash, s.bg)),
    badge: contrastRatio(s.badgeInk, flatten(s.badge, card)),
    chevron: contrastRatio(s.chevron, card),
    danger: contrastRatio(s.danger, card),
    signOut: contrastRatio(s.signOutInk, flatten(s.signOutFill, s.bg)),
    pressedSecondary: contrastRatio(s.secondary, flatten(s.pressed, card)),
  };
}

const lightPalette = { scheme: "light", bg: "#F7F6F2", paper: "#FFFFFF", ink: "#272433", muted: "#898592", faint: "#ABA7B1", purple: "#6D55A5", green: "#4E806B", red: "#A65058" } as Palette;
const darkPalette = { scheme: "dark", bg: "#141218", paper: "#1E1B24", ink: "#F4F1EA", muted: "#B7B1C2", faint: "#8E8798", purple: "#C4B0F0", green: "#8FCBB0", red: "#E7A0A6" } as Palette;
const floatingPalette = { ...darkPalette, bg: "#070914", purple: "#67E8F9" } as Palette;

describe("Settings and chat-list screen colours", () => {
  for (const [name, s] of [["light", settingsLight], ["dark", settingsDark], ["floating", settingsFloating]] as const) {
    it(`${name}: text meets WCAG AA and graphics meet 3:1`, () => {
      const c = checks(s);
      for (const key of ["inkOnBg", "inkOnCard", "secondaryOnCard", "secondaryOnBg", "tertiaryOnCard", "tertiaryOnBg", "accentOnBg", "privacyOnWash", "badge", "danger", "signOut", "pressedSecondary"] as const) {
        expect(c[key], `${name} ${key}`).toBeGreaterThanOrEqual(4.5);
      }
      for (const key of ["iconOnTile", "chevron"] as const) expect(c[key], `${name} ${key}`).toBeGreaterThanOrEqual(3);
    });
  }

  it("picks tokens by theme without touching the app palettes", () => {
    expect(screenColorsFor(lightPalette, false, false).tone).toBe("light");
    expect(screenColorsFor(darkPalette, false, false).tone).toBe("dark");
    expect(screenColorsFor(floatingPalette, true, false).tone).toBe("floating");
    expect(lightPalette.muted).toBe("#898592");
    expect(darkPalette.bg).toBe("#141218");
  });

  it("repairs weak contrast in custom AI themes", () => {
    const weak = { ...lightPalette, muted: "#C8C4CE", faint: "#D8D4DC" };
    const c = customScreenColors(weak);
    const card = flatten(c.card, c.bg);
    expect(contrastRatio(c.secondary, card)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.tertiary, card)).toBeGreaterThanOrEqual(4.5);
    const weakDark = { ...darkPalette, muted: "#4A4555", faint: "#3A3545" };
    const d = customScreenColors(weakDark);
    expect(contrastRatio(d.secondary, flatten(d.card, d.bg))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(d.badgeInk, d.badge)).toBeGreaterThanOrEqual(4.5);
  });

  it("computes known contrast ratios", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
    expect(contrastRatio("#FFFFFF", "#FFFFFF")).toBeCloseTo(1, 5);
  });
});
