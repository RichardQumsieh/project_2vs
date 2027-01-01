/**
 * Accessibility preference: read replies aloud with the phone's own voice when Sophia's cloud voice
 * is unavailable. Off by default: otherwise a failed cloud voice stays silent and the reply is shown as text.
 */
import * as SecureStore from "expo-secure-store";

const KEY = "sophia.deviceVoiceFallback";

let enabled = false;
let loaded: Promise<boolean> | null = null;
const listeners = new Set<(value: boolean) => void>();

export function deviceVoiceFallbackEnabled(): boolean {
  return enabled;
}

export function loadDeviceVoiceFallback(): Promise<boolean> {
  loaded ??= SecureStore.getItemAsync(KEY)
    .then((value) => {
      enabled = value === "1";
      return enabled;
    })
    .catch(() => enabled);
  return loaded;
}

export async function saveDeviceVoiceFallback(next: boolean): Promise<void> {
  enabled = next;
  loaded = Promise.resolve(next);
  for (const listener of listeners) listener(next);
  await SecureStore.setItemAsync(KEY, next ? "1" : "0").catch(() => undefined);
}

export function subscribeDeviceVoiceFallback(listener: (value: boolean) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test hook. */
export function resetDeviceVoiceFallbackForTests(): void {
  enabled = false;
  loaded = null;
  listeners.clear();
}
