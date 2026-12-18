import * as SecureStore from "expo-secure-store";
import { tourStorageKey } from "./welcome-tour-model";

type Listener = () => void;
const listeners = new Set<Listener>();

export function requestWelcomeTour() {
  for (const fn of listeners) fn();
}

export function subscribeWelcomeTour(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function hasSeenWelcomeTour(userId: string): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(tourStorageKey(userId))) === "1";
  } catch {
    return false;
  }
}

export async function markWelcomeTourSeen(userId: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(tourStorageKey(userId), "1");
  } catch {
    // Non-fatal: tour simply won't be remembered if keystore is unavailable.
  }
}
