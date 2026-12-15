import { reloadAppAsync } from "expo";
import * as Localization from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { I18nManager } from "react-native";
import { isRtlLanguage, mirrorIcon, needsDirectionChange, resolveLanguage, translate, type AppLanguage, type CopyKey, type DirectionalIcon, type TranslateVars } from "./i18n-core";

export type { AppLanguage, CopyKey, TranslateVars };

/** Saved per device. Read synchronously at startup so every screen renders in the right language. */
const LANGUAGE_KEY = "sophia_app_language";

function storedLanguage(): string | null {
  try {
    return SecureStore.getItem(LANGUAGE_KEY);
  } catch {
    return null;
  }
}

function deviceLanguageCode(): string | null {
  try {
    return Localization.getLocales()[0]?.languageCode ?? null;
  } catch {
    return null;
  }
}

// Fixed for the whole session: changing language restarts the app, so module-level copy stays correct.
const current: AppLanguage = resolveLanguage(storedLanguage(), deviceLanguageCode());

export function appLocale(): AppLanguage {
  return current;
}

export function isRTL(): boolean {
  return isRtlLanguage(current);
}

/** An Ionicons back/forward name that points the right way for the current layout direction. */
export function dirIcon(name: DirectionalIcon): DirectionalIcon {
  return mirrorIcon(name, isRTL());
}

export function t(key: CopyKey, vars?: TranslateVars): string {
  return translate(current, key, vars);
}

/**
 * Lines the native layout direction up with the language. Returns true when it changed,
 * which only takes effect after a reload.
 */
export function syncLayoutDirection(language: AppLanguage = current): boolean {
  I18nManager.allowRTL(true);
  I18nManager.swapLeftAndRightInRTL(true);
  if (!needsDirectionChange(language, I18nManager.isRTL)) return false;
  I18nManager.forceRTL(isRtlLanguage(language));
  return true;
}

/** Saves the choice for this device and sets the layout direction for the next start. */
export function saveAppLanguage(language: AppLanguage) {
  try {
    SecureStore.setItem(LANGUAGE_KEY, language);
  } catch {
    // Storage can fail on a locked keystore; the choice still applies until the app restarts.
  }
  syncLayoutDirection(language);
}

/** Restarts the JS app so strings and the RTL/LTR layout switch together. */
export async function restartForLanguage() {
  await reloadAppAsync("Language changed");
}
