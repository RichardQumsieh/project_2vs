/**
 * Optional "App lock". OFF by default: a signed-in user stays unlocked everywhere.
 * When a user turns it on, the vault key is NOT kept on the device (it is dropped from the
 * keystore) and the app asks for the account password after the chosen delay / on restart.
 *
 * This module only holds the in-memory flag shared by the session code, the mobile app and
 * the web app. Each platform persists the choice itself.
 */
export const APP_LOCK_STORAGE_KEY = "sophia.appLock.enabled.v2";

let enabled = false;

export function appLockEnabled() {
  return enabled;
}

export function setAppLockEnabled(value: boolean) {
  enabled = value;
}

/** Anything other than an explicit "1" is OFF. That also migrates every existing user to OFF. */
export function parseAppLockEnabled(value: string | null | undefined) {
  return value === "1";
}

export function loadWebAppLock(): boolean {
  try {
    const value = typeof localStorage === "undefined" ? null : localStorage.getItem(APP_LOCK_STORAGE_KEY);
    enabled = parseAppLockEnabled(value);
  } catch {
    enabled = false;
  }
  return enabled;
}

export function saveWebAppLock(value: boolean) {
  enabled = value;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(APP_LOCK_STORAGE_KEY, value ? "1" : "0");
  } catch {
    /* storage unavailable: keep the in-memory choice for this page */
  }
}
