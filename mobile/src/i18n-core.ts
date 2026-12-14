import { ar } from "./i18n-ar";
import { en, type CopyKey } from "./i18n-en";

/**
 * Pure language helpers (no React Native imports) so they can be unit tested.
 * The runtime wrapper with storage and RTL handling lives in i18n.ts.
 */

export type AppLanguage = "en" | "ar";
export type { CopyKey };
export type TranslateVars = Record<string, string | number>;

export const APP_LANGUAGES: readonly { id: AppLanguage; label: string }[] = [
  { id: "en", label: "English" },
  { id: "ar", label: "العربية" },
];

export function isAppLanguage(value: unknown): value is AppLanguage {
  return value === "en" || value === "ar";
}

/** A saved choice wins; otherwise Arabic phones start in Arabic and everyone else in English. */
export function resolveLanguage(stored: string | null | undefined, deviceLanguageCode: string | null | undefined): AppLanguage {
  if (isAppLanguage(stored)) return stored;
  return typeof deviceLanguageCode === "string" && deviceLanguageCode.toLowerCase().startsWith("ar") ? "ar" : "en";
}

export function isRtlLanguage(language: AppLanguage): boolean {
  return language === "ar";
}

/** True when the native layout direction doesn't match the language yet (needs forceRTL + reload). */
export function needsDirectionChange(language: AppLanguage, nativeIsRTL: boolean): boolean {
  return isRtlLanguage(language) !== nativeIsRTL;
}

export function languageLabel(language: AppLanguage): string {
  return APP_LANGUAGES.find((item) => item.id === language)?.label ?? "English";
}

export function translate(language: AppLanguage, key: CopyKey, vars?: TranslateVars): string {
  const template = (language === "ar" ? ar[key] : en[key]) ?? en[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (vars[name] === undefined ? match : String(vars[name])));
}

export type DirectionalIcon = "chevron-forward" | "chevron-back" | "arrow-forward" | "arrow-back";
const MIRRORED: Record<DirectionalIcon, DirectionalIcon> = {
  "chevron-forward": "chevron-back",
  "chevron-back": "chevron-forward",
  "arrow-forward": "arrow-back",
  "arrow-back": "arrow-forward",
};

/** Back/forward arrows point the other way in a right-to-left layout. */
export function mirrorIcon(name: DirectionalIcon, rtl: boolean): DirectionalIcon {
  return rtl ? MIRRORED[name] : name;
}
