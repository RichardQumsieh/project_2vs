import * as SecureStore from "expo-secure-store";
import { APP_LOCK_STORAGE_KEY, parseAppLockEnabled, setAppLockEnabled } from "../../frontend/lib/app-lock-policy";
import { notifyAppLockSettingChanged, parseLockDelayMs, setCurrentLockDelayMs, type LockDelayMs } from "./app-lock";

const DELAY_KEY = "sophia.lockDelayMs";

export async function loadLockDelayMs(): Promise<LockDelayMs> {
  const value = await SecureStore.getItemAsync(DELAY_KEY).catch(() => null);
  const delay = parseLockDelayMs(value);
  setCurrentLockDelayMs(delay);
  return delay;
}

export async function saveLockDelayMs(delay: LockDelayMs): Promise<void> {
  setCurrentLockDelayMs(delay);
  await SecureStore.setItemAsync(DELAY_KEY, String(delay));
}

/**
 * Loads the App lock choice. It is OFF unless the user turned it on.
 * Every install that predates this setting had a forced 30–60 second re-lock and no stored
 * choice; it is migrated to an explicit OFF so nobody is surprised by the old behaviour.
 */
export async function loadAppLock(): Promise<{ enabled: boolean; delayMs: LockDelayMs }> {
  const stored = await SecureStore.getItemAsync(APP_LOCK_STORAGE_KEY).catch(() => null);
  if (stored === null) {
    await SecureStore.setItemAsync(APP_LOCK_STORAGE_KEY, "0").catch(() => undefined);
  }
  const enabled = parseAppLockEnabled(stored);
  setAppLockEnabled(enabled);
  const delayMs = await loadLockDelayMs();
  notifyAppLockSettingChanged();
  return { enabled, delayMs };
}

export async function saveAppLockEnabled(enabled: boolean): Promise<void> {
  await SecureStore.setItemAsync(APP_LOCK_STORAGE_KEY, enabled ? "1" : "0");
  setAppLockEnabled(enabled);
  notifyAppLockSettingChanged();
}
