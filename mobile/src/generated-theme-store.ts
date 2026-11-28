import type { GeneratedTheme } from "../../frontend/lib/themes/tokens";

let active: GeneratedTheme | null = null;
const listeners = new Set<() => void>();

export function publishGeneratedTheme(theme: GeneratedTheme | null) {
  active = theme;
  for (const listener of listeners) listener();
}

export function subscribeGeneratedTheme(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readGeneratedTheme() {
  return active;
}
