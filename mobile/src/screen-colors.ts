import { useEffect, useState } from "react";
import { readGeneratedTheme, subscribeGeneratedTheme } from "./generated-theme-store";
import { loadChromeTheme, readChromeTheme, subscribeChromeTheme } from "./theme-preference";
import { useColors } from "./theme";
import { screenColorsFor, type ScreenColors } from "./screen-colors-tokens";

export * from "./screen-colors-tokens";

/** Active screen tokens for Settings and Inbox. */
export function useScreenColors(): ScreenColors {
  const colors = useColors();
  const [preference, setPreference] = useState(readChromeTheme());
  const [, bump] = useState(0);
  useEffect(() => subscribeChromeTheme(() => setPreference(readChromeTheme())), []);
  useEffect(() => subscribeGeneratedTheme(() => bump((v) => v + 1)), []);
  useEffect(() => { void loadChromeTheme().catch(() => undefined); }, []);
  return screenColorsFor(colors, preference === "floating", readGeneratedTheme() !== null);
}
