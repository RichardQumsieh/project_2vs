import { useEffect, useMemo, useState } from "react";
import { useColorScheme } from "react-native";
import type { GeneratedTheme } from "../../frontend/lib/themes/tokens";
import { readGeneratedTheme, subscribeGeneratedTheme } from "./generated-theme-store";
import { chromeScheme, loadChromeTheme, readChromeTheme, subscribeChromeTheme, type ChromeTheme } from "./theme-preference";

export type Palette = {
  scheme: "light" | "dark";
  statusBar: "dark-content" | "light-content";
  bg: string;
  paper: string;
  ink: string;
  muted: string;
  faint: string;
  line: string;
  purple: string;
  purpleDark: string;
  lilac: string;
  lilac2: string;
  green: string;
  greenWash: string;
  amber: string;
  amberWash: string;
  red: string;
  redWash: string;
  mine: string;
  mineInk: string;
  scrim: string;
};

export const lightPalette: Palette = {
  scheme: "light",
  statusBar: "dark-content",
  bg: "#F7F6F2",
  paper: "#FFFFFF",
  ink: "#272433",
  muted: "#898592",
  faint: "#ABA7B1",
  line: "#ECE9EF",
  purple: "#6D55A5",
  purpleDark: "#57418B",
  lilac: "#F0ECF7",
  lilac2: "#E6DFF0",
  green: "#4E806B",
  greenWash: "#E9F2EC",
  amber: "#B97835",
  amberWash: "#F8EFE1",
  red: "#A65058",
  redWash: "#F8EAEB",
  mine: "#6D55A5",
  mineInk: "#FFFFFF",
  scrim: "rgba(35,31,44,0.42)",
};

export const floatingPalette: Palette = {
  scheme: "dark",
  statusBar: "light-content",
  bg: "#070914",
  paper: "rgba(16, 22, 42, 0.78)",
  ink: "#F4F7FF",
  muted: "#C5D0EA",
  faint: "#9AA8C4",
  line: "rgba(186, 230, 253, 0.28)",
  purple: "#67E8F9",
  purpleDark: "#22D3EE",
  lilac: "rgba(30, 24, 58, 0.88)",
  lilac2: "rgba(49, 40, 82, 0.9)",
  green: "#86EFAC",
  greenWash: "rgba(20, 48, 36, 0.9)",
  amber: "#FDE68A",
  amberWash: "rgba(58, 40, 16, 0.9)",
  red: "#FECDD3",
  redWash: "rgba(68, 24, 32, 0.9)",
  mine: "#4338CA",
  mineInk: "#F7F8FF",
  scrim: "rgba(4, 6, 16, 0.62)",
};

export const darkPalette: Palette = {
  scheme: "dark",
  statusBar: "light-content",
  bg: "#141218",
  paper: "#1E1B24",
  ink: "#F4F1EA",
  muted: "#B7B1C2",
  faint: "#8E8798",
  line: "#2F2A38",
  purple: "#C4B0F0",
  purpleDark: "#A992DE",
  lilac: "#2A2438",
  lilac2: "#3A3150",
  green: "#8FCBB0",
  greenWash: "#1C2E26",
  amber: "#E2B56A",
  amberWash: "#2E2618",
  red: "#E7A0A6",
  redWash: "#2E1C20",
  mine: "#6D55A5",
  mineInk: "#FFFFFF",
  scrim: "rgba(0,0,0,0.56)",
};

function paintPalette(base: Palette, theme: GeneratedTheme, scheme: "light" | "dark"): Palette {
  const palette = theme[scheme];
  return {
    ...base,
    scheme,
    statusBar: scheme === "dark" ? "light-content" : "dark-content",
    bg: palette.background,
    paper: palette.surface,
    ink: palette.text,
    muted: palette.textMuted,
    faint: palette.textMuted,
    purple: palette.accent,
    purpleDark: palette.primary,
    lilac: palette.surface,
    lilac2: palette.bubbleTheirs,
    mine: palette.bubbleMine,
    mineInk: palette.textOnMine,
    green: palette.secondary,
  };
}

export function useChromeTheme(): ChromeTheme {
  const [preference, setPreference] = useState<ChromeTheme>(readChromeTheme());
  useEffect(() => subscribeChromeTheme(() => setPreference(readChromeTheme())), []);
  useEffect(() => {
    void loadChromeTheme().catch(() => undefined);
  }, []);
  return preference;
}

export function useColors() {
  const system = useColorScheme() === "dark" ? "dark" : "light";
  const preference = useChromeTheme();
  const scheme = chromeScheme(preference, system);
  const [, bump] = useState(0);
  useEffect(() => subscribeGeneratedTheme(() => bump((value) => value + 1)), []);
  const generated = readGeneratedTheme();
  const base = preference === "floating" && !generated ? floatingPalette : scheme === "dark" ? darkPalette : lightPalette;
  return generated ? paintPalette(base, generated, scheme) : base;
}

/**
 * Build a StyleSheet from the active palette. Memoised on the palette's values,
 * so a repainted (AI-generated) palette rebuilds styles only when a colour changes.
 */
export function useThemedStyles<T>(factory: (colors: Palette) => T): T {
  const colors = useColors();
  const signature = JSON.stringify(colors);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => factory(colors), [signature]);
}
