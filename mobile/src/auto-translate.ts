/**
 * On-device automatic message translation powered by Google ML Kit (Android native module
 * `SophiaMlKitTranslate`).
 *
 * Privacy guarantee:
 * - In automatic mode, NOTHING leaves the device. Language identification and translation
 *   run 100% locally via Google ML Kit. Only static language model packs are downloaded
 *   once on first need (Wi-Fi preferred).
 * - Translations are cached in memory (and wiped on sign-out). Never written to plaintext disk.
 * - "Better translation" is strictly opt-in per message via Sophia's cloud model.
 */

import { useEffect, useState } from "react";
import { NativeModules, Platform } from "react-native";
import { deleteJsonCache, readJsonCache, writeJsonCache } from "./local-cache";

export type ChatTranslateOverride = "inherit" | "on" | "off";

export type AutoTranslateSettings = {
  enabled: boolean;
  wifiOnlyModelDownload: boolean;
  perChat: Record<string, ChatTranslateOverride>;
};

export type OnDeviceTranslation = {
  text: string;
  sourceLang: string;
  targetLang: string;
  engine: "mlkit" | "sophia";
  /** True when the user toggled "Show original" for this message. */
  showOriginal?: boolean;
};

export type ModelDownloadState = {
  status: "idle" | "downloading" | "error";
  lang: string | null;
  error: string | null;
  wifiBlocked: boolean;
};

type NativeMlKitBridge = {
  identifyLanguage(text: string): Promise<string | null>;
  isModelDownloaded(langCode: string): Promise<boolean>;
  downloadModel(langCode: string, requireWifi: boolean): Promise<boolean>;
  translate(
    text: string,
    sourceLang: string,
    targetLang: string,
    requireWifi: boolean,
  ): Promise<{ text: string; sourceLang: string; targetLang: string }>;
  supportedLanguages(): Promise<string[]>;
};

const SETTINGS_KEY = "sophia_auto_translate_settings_v1";
const MAX_CACHE_ENTRIES = 500;

const DEFAULT_SETTINGS: AutoTranslateSettings = {
  enabled: true,
  wifiOnlyModelDownload: true,
  perChat: {},
};

let currentSettings: AutoTranslateSettings = { ...DEFAULT_SETTINGS, perChat: {} };
let settingsHydrated = false;
const settingsListeners = new Set<() => void>();

let downloadState: ModelDownloadState = { status: "idle", lang: null, error: null, wifiBlocked: false };
const downloadListeners = new Set<() => void>();

// In-memory LRU cache keyed by `${messageKey}::${targetLang}`. Wiped on sign-out.
const translationCache = new Map<string, OnDeviceTranslation>();
const inflight = new Map<string, Promise<OnDeviceTranslation | null>>();

function getNativeBridge(): NativeMlKitBridge | null {
  if (Platform.OS !== "android") return null;
  const mod = (NativeModules as { SophiaMlKitTranslate?: NativeMlKitBridge }).SophiaMlKitTranslate;
  return mod && typeof mod.identifyLanguage === "function" && typeof mod.translate === "function" ? mod : null;
}

/** Injectable bridge for unit tests. */
let testBridge: NativeMlKitBridge | null = null;
export function setAutoTranslateBridgeForTests(bridge: NativeMlKitBridge | null): void {
  testBridge = bridge;
}

function bridge(): NativeMlKitBridge | null {
  return testBridge ?? getNativeBridge();
}

export function isOnDeviceTranslateAvailable(): boolean {
  return bridge() !== null;
}

function emitSettings(): void {
  for (const fn of settingsListeners) fn();
}

function emitDownload(): void {
  for (const fn of downloadListeners) fn();
}

function setDownloadState(next: ModelDownloadState): void {
  downloadState = next;
  emitDownload();
}

export async function hydrateAutoTranslateSettings(): Promise<AutoTranslateSettings> {
  if (settingsHydrated) return currentSettings;
  settingsHydrated = true;
  const saved = await readJsonCache<Partial<AutoTranslateSettings>>(SETTINGS_KEY);
  if (saved && typeof saved === "object") {
    currentSettings = {
      enabled: typeof saved.enabled === "boolean" ? saved.enabled : DEFAULT_SETTINGS.enabled,
      wifiOnlyModelDownload:
        typeof saved.wifiOnlyModelDownload === "boolean" ? saved.wifiOnlyModelDownload : true,
      perChat: saved.perChat && typeof saved.perChat === "object" ? { ...saved.perChat } : {},
    };
    emitSettings();
  }
  return currentSettings;
}

export function getAutoTranslateSettings(): AutoTranslateSettings {
  return currentSettings;
}

export async function setGlobalAutoTranslate(enabled: boolean): Promise<void> {
  currentSettings = { ...currentSettings, enabled };
  emitSettings();
  await writeJsonCache(SETTINGS_KEY, currentSettings);
}

export async function setChatAutoTranslate(conversationId: string, override: ChatTranslateOverride): Promise<void> {
  const nextPerChat = { ...currentSettings.perChat };
  if (override === "inherit") delete nextPerChat[conversationId];
  else nextPerChat[conversationId] = override;
  currentSettings = { ...currentSettings, perChat: nextPerChat };
  emitSettings();
  await writeJsonCache(SETTINGS_KEY, currentSettings);
}

export function isAutoTranslateActiveForChat(conversationId: string, settings = currentSettings): boolean {
  const override = settings.perChat[conversationId] ?? "inherit";
  if (override === "on") return true;
  if (override === "off") return false;
  return settings.enabled;
}

export function useAutoTranslateSettings(): AutoTranslateSettings {
  const [state, setState] = useState<AutoTranslateSettings>(currentSettings);
  useEffect(() => {
    void hydrateAutoTranslateSettings();
    const onUpdate = () => setState({ ...currentSettings, perChat: { ...currentSettings.perChat } });
    settingsListeners.add(onUpdate);
    return () => { settingsListeners.delete(onUpdate); };
  }, []);
  return state;
}

export function useModelDownloadState(): ModelDownloadState {
  const [state, setState] = useState<ModelDownloadState>(downloadState);
  useEffect(() => {
    const onUpdate = () => setState({ ...downloadState });
    downloadListeners.add(onUpdate);
    return () => { downloadListeners.delete(onUpdate); };
  }, []);
  return state;
}

function cacheKey(messageId: string, targetLang: string): string {
  return `${messageId}::${targetLang}`;
}

export function getCachedTranslation(messageId: string, targetLang: string): OnDeviceTranslation | null {
  return translationCache.get(cacheKey(messageId, targetLang)) ?? null;
}

export function putCachedTranslation(messageId: string, targetLang: string, entry: OnDeviceTranslation): void {
  const key = cacheKey(messageId, targetLang);
  translationCache.delete(key);
  translationCache.set(key, entry);
  while (translationCache.size > MAX_CACHE_ENTRIES) {
    const oldest = translationCache.keys().next().value;
    if (oldest === undefined) break;
    translationCache.delete(oldest);
  }
}

export function clearAutoTranslateCache(): void {
  translationCache.clear();
  inflight.clear();
  setDownloadState({ status: "idle", lang: null, error: null, wifiBlocked: false });
}

export async function resetAutoTranslateOnSignOut(): Promise<void> {
  clearAutoTranslateCache();
  await deleteJsonCache(SETTINGS_KEY);
  currentSettings = { ...DEFAULT_SETTINGS, perChat: {} };
  settingsHydrated = false;
  emitSettings();
}

/** True when a message has meaningful natural language worth detecting/translating. */
export function isTranslatableText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 3) return false;
  // Skip URL-only or pure numbers/emoji/punctuation.
  if (/^https?:\/\/\S+$/i.test(trimmed)) return false;
  const letters = trimmed.replace(/[^\p{L}]/gu, "");
  return letters.length >= 3;
}

const LANG_NAMES: Record<string, { en: string; ar: string }> = {
  en: { en: "English", ar: "الإنجليزية" },
  ar: { en: "Arabic", ar: "العربية" },
  fr: { en: "French", ar: "الفرنسية" },
  es: { en: "Spanish", ar: "الإسبانية" },
  de: { en: "German", ar: "الألمانية" },
  tr: { en: "Turkish", ar: "التركية" },
  it: { en: "Italian", ar: "الإيطالية" },
  pt: { en: "Portuguese", ar: "البرتغالية" },
  ru: { en: "Russian", ar: "الروسية" },
  zh: { en: "Chinese", ar: "الصينية" },
  ja: { en: "Japanese", ar: "اليابانية" },
  ko: { en: "Korean", ar: "الكورية" },
  hi: { en: "Hindi", ar: "الهندية" },
  ur: { en: "Urdu", ar: "الأردية" },
  fa: { en: "Persian", ar: "الفارسية" },
  he: { en: "Hebrew", ar: "العبرية" },
};

export function languageDisplayName(code: string, uiLang: "en" | "ar" = "en"): string {
  const norm = code.trim().toLowerCase().split(/[-_]/)[0] ?? code;
  return LANG_NAMES[norm]?.[uiLang] ?? code.toUpperCase();
}

/**
 * Detects language on-device and, if it differs from `targetLang`, translates on-device via
 * Google ML Kit. Downloads the language pack on first need (Wi-Fi preferred).
 * Returns null if already in `targetLang`, not translatable, or ML Kit is unavailable.
 * NEVER sends text to any cloud server.
 */
export async function translateMessageOnDevice(
  messageId: string,
  text: string,
  targetLang: "en" | "ar",
  options: { allowCellular?: boolean } = {},
): Promise<OnDeviceTranslation | null> {
  if (!isTranslatableText(text)) return null;
  const cached = getCachedTranslation(messageId, targetLang);
  if (cached) return cached;

  const native = bridge();
  if (!native) return null;

  const key = cacheKey(messageId, targetLang);
  const existing = inflight.get(key);
  if (existing) return existing;

  const run = (async (): Promise<OnDeviceTranslation | null> => {
    try {
      const detected = await native.identifyLanguage(text);
      if (!detected) return null;
      const src = detected.trim().toLowerCase().split(/[-_]/)[0] ?? detected;
      if (src === targetLang) return null;

      const requireWifi = options.allowCellular ? false : currentSettings.wifiOnlyModelDownload;
      const [srcReady, tgtReady] = await Promise.all([
        native.isModelDownloaded(src).catch(() => false),
        native.isModelDownloaded(targetLang).catch(() => false),
      ]);
      const needsDownload = !srcReady || !tgtReady;
      const missingLang = !srcReady ? src : !tgtReady ? targetLang : null;
      if (needsDownload && missingLang) {
        setDownloadState({ status: "downloading", lang: missingLang, error: null, wifiBlocked: false });
      }

      const result = await native.translate(text, src, targetLang, requireWifi);
      if (needsDownload) {
        setDownloadState({ status: "idle", lang: null, error: null, wifiBlocked: false });
      }
      const trimmed = result.text.trim();
      if (!trimmed || trimmed === text.trim()) return null;
      const entry: OnDeviceTranslation = {
        text: trimmed,
        sourceLang: result.sourceLang || src,
        targetLang: result.targetLang || targetLang,
        engine: "mlkit",
      };
      putCachedTranslation(messageId, targetLang, entry);
      return entry;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const wifiBlocked = /wifi|network|connect|download/i.test(msg);
      if (downloadState.status === "downloading" || wifiBlocked) {
        setDownloadState({
          status: "error",
          lang: downloadState.lang,
          error: msg,
          wifiBlocked,
        });
      }
      return null;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, run);
  return run;
}

/**
 * One pending cloud translation. Nothing runs until the person confirms, and each confirmation
 * can run only once, even if the Translate button is tapped repeatedly.
 */
export function createTranslationConfirmation<T>() {
  let pending: { value: T } | null = null;
  return {
    request(value: T): boolean {
      if (pending) return false;
      pending = { value };
      return true;
    },
    cancel(): void {
      pending = null;
    },
    confirm(): T | null {
      const current = pending;
      pending = null;
      return current ? current.value : null;
    },
  };
}
