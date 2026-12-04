import * as SecureStore from "expo-secure-store";

export type ChromeTheme = "floating" | "system" | "light" | "dark";

const KEY = "sophia_chrome_theme";
let current: ChromeTheme = "floating";
const listeners = new Set<() => void>();

export function isChromeTheme(value: string | null): value is ChromeTheme {
  return value === "floating" || value === "system" || value === "light" || value === "dark";
}

export function chromeScheme(preference: ChromeTheme, system: "light" | "dark"): "light" | "dark" {
  if (preference === "light") return "light";
  if (preference === "dark" || preference === "floating") return "dark";
  return system;
}

export function readChromeTheme(): ChromeTheme {
  return current;
}

export function subscribeChromeTheme(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function publish(next: ChromeTheme) {
  current = next;
  for (const listener of listeners) listener();
}

export async function loadChromeTheme() {
  const saved = await SecureStore.getItemAsync(KEY);
  if (isChromeTheme(saved)) publish(saved);
  return current;
}

export async function saveChromeTheme(next: ChromeTheme) {
  publish(next);
  await SecureStore.setItemAsync(KEY, next);
}
