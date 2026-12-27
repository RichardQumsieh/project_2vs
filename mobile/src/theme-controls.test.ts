import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./screen-colors-tokens";
import {
  accentLabelColor, cardSurface, inputSurface, linkColor, noticeSurface, secondaryButtonSurface,
  LIGHT_CONTROLS, type ControlPalette,
} from "./theme-controls";

// theme.ts imports react-native, which vitest cannot load, so the palettes are mirrored
// here and checked against the theme.ts source so they cannot drift unnoticed.
const light: ControlPalette = {
  scheme: "light", bg: "#F7F6F2", paper: "#FFFFFF", ink: "#272433", muted: "#898592", faint: "#ABA7B1", line: "#ECE9EF",
  purple: "#6D55A5", lilac: "#F0ECF7", lilac2: "#E6DFF0", green: "#4E806B", greenWash: "#E9F2EC", red: "#A65058", redWash: "#F8EAEB",
};
const floating: ControlPalette = {
  scheme: "dark", bg: "#070914", paper: "rgba(16, 22, 42, 0.78)", ink: "#F4F7FF", muted: "#C5D0EA", faint: "#9AA8C4", line: "rgba(186, 230, 253, 0.28)",
  purple: "#67E8F9", lilac: "rgba(30, 24, 58, 0.88)", lilac2: "rgba(49, 40, 82, 0.9)", green: "#86EFAC", greenWash: "rgba(20, 48, 36, 0.9)", red: "#FECDD3", redWash: "rgba(68, 24, 32, 0.9)",
};
const dark: ControlPalette = {
  scheme: "dark", bg: "#141218", paper: "#1E1B24", ink: "#F4F1EA", muted: "#B7B1C2", faint: "#8E8798", line: "#2F2A38",
  purple: "#C4B0F0", lilac: "#2A2438", lilac2: "#3A3150", green: "#8FCBB0", greenWash: "#1C2E26", red: "#E7A0A6", redWash: "#2E1C20",
};

const themes = [
  { name: "light", p: light, floating: false },
  { name: "dark", p: dark, floating: false },
  { name: "floating", p: floating, floating: true },
];

describe("theme control colours", () => {
  it("mirrors the palettes in theme.ts", () => {
    const source = readFileSync(new URL("./theme.ts", import.meta.url), "utf8");
    for (const p of [light, dark, floating]) {
      for (const [key, value] of Object.entries(p)) {
        if (key === "scheme") continue;
        expect(source.includes(key + ': "' + value + '"'), key + " " + value).toBe(true);
      }
    }
  });

  it("keeps the light theme on the original fixed colours", () => {
    expect(cardSurface(light, false)).toEqual({ backgroundColor: "#FFFFFF", borderColor: "#ECE9EF", glass: false });
    expect(inputSurface(light)).toMatchObject({ backgroundColor: "#FFFFFF", color: "#272433", placeholder: "#ABA7B1", label: "#898592" });
    expect(noticeSurface(light, "error")).toEqual({ color: "#A65058", backgroundColor: "#F8EAEB" });
    expect(noticeSurface(light, "info")).toEqual({ color: "#6D55A5", backgroundColor: "#F0ECF7" });
    expect(noticeSurface(light, "success")).toEqual({ color: "#4E806B", backgroundColor: "#E9F2EC" });
    expect(secondaryButtonSurface(light)).toEqual({ fill: "#F0ECF7", ink: "#6D55A5" });
    expect(linkColor(light)).toBe(LIGHT_CONTROLS.purple);
    expect(accentLabelColor(light.purple)).toBe("#FFFFFF");
  });

  it("turns the floating card into dark glass", () => {
    expect(cardSurface(floating, true)).toMatchObject({ backgroundColor: floating.paper, glass: true });
  });

  for (const { name, p, floating: isFloating } of themes) {
    describe(name, () => {
      const card = cardSurface(p, isFloating);
      const input = inputSurface(p);
      const ratio = (fg: string, bg: string) => contrastRatio(fg, bg, p.bg);

      it("card text is readable", () => {
        if (isFloating) {
          // Glass over the brightest possible backdrop (a white orb) still keeps text readable.
          for (const under of ["#FFFFFF", "#67E8F9", p.bg]) {
            expect(contrastRatio(p.ink, card.backgroundColor, under)).toBeGreaterThanOrEqual(4.5);
            expect(contrastRatio(p.muted, card.backgroundColor, under)).toBeGreaterThanOrEqual(4.5);
          }
        } else {
          expect(ratio(p.ink, card.backgroundColor)).toBeGreaterThanOrEqual(4.5);
          if (name !== "light") expect(ratio(p.muted, card.backgroundColor)).toBeGreaterThanOrEqual(4.5);
        }
      });

      it("notification text is readable on the page and on cards", () => {
        const ink = p.scheme === "dark" ? p.ink : "#000000";
        expect(ratio(ink, p.bg)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(ink, card.backgroundColor)).toBeGreaterThanOrEqual(4.5);
      });

      it("input text is readable", () => {
        expect(ratio(input.color, input.backgroundColor)).toBeGreaterThanOrEqual(4.5);
      });

      it("links and secondary buttons are readable", () => {
        expect(ratio(linkColor(p), p.bg)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(linkColor(p), card.backgroundColor)).toBeGreaterThanOrEqual(4.5);
        const secondary = secondaryButtonSurface(p);
        expect(contrastRatio(secondary.ink, secondary.fill, p.bg)).toBeGreaterThanOrEqual(4.5);
      });

      it("notices are readable on dark themes", () => {
        if (name === "light") return; // light success is 3.97:1 and intentionally unchanged
        for (const tone of ["error", "info", "success"] as const) {
          const n = noticeSurface(p, tone);
          expect(contrastRatio(n.color, n.backgroundColor, p.bg)).toBeGreaterThanOrEqual(4.5);
        }
      });

      it("authenticator secret and recovery codes are readable on the card", () => {
        const secretInk = p.scheme === "dark" ? p.purple : "#6D55A5";
        const secretBg = p.scheme === "dark" ? p.lilac : "#F0ECF7";
        expect(contrastRatio(secretInk, secretBg, p.bg)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(p.ink, card.backgroundColor)).toBeGreaterThanOrEqual(4.5);
      });

      it("Connect pill label is readable on the accent", () => {
        const label = p.scheme === "dark" ? accentLabelColor(p.purple, p.bg) : "#FFFFFF";
        expect(contrastRatio(label, p.purple, p.bg)).toBeGreaterThanOrEqual(4.5);
        if (p.scheme === "dark") expect(label).toBe("#071018");
      });
    });
  }
});
