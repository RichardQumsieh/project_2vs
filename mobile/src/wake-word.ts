/**
 * Wake-word bridge ("Sophia" / "Oscar") for hands-free activation.
 *
 * - Android: talks to the native SophiaWakeWord module (injected by plugins/with-wake-word.js),
 *   which runs an opt-in Foreground Service (foregroundServiceType="microphone") with a persistent
 *   notification, battery-aware auto-pause, and Android's on-device SpeechRecognizer only (no cloud).
 * - iOS: iOS forbids third-party always-on background microphone wake words when closed.
 *   We report this honestly and provide Siri Shortcut deep-link URLs + in-app hands-free mode.
 */
import * as SecureStore from "expo-secure-store";
import { NativeEventEmitter, NativeModules, Platform } from "react-native";
import type { WakeCharacter } from "./voice-conversation";

const STORAGE_KEY = "sophia_wake_word_enabled_v1";

type NativeWakeWordModule = {
  start(): Promise<boolean>;
  stop(): Promise<boolean>;
  isRunning(): Promise<boolean>;
  isSupported(): Promise<boolean>;
  isOnDeviceAvailable(): Promise<boolean>;
  isEnabledPref?(): Promise<boolean>;
  setConversationActive?(active: boolean): Promise<boolean>;
};

function nativeModule(): NativeWakeWordModule | null {
  if (Platform.OS !== "android") return null;
  const mod = (NativeModules as Record<string, unknown>).SophiaWakeWord as NativeWakeWordModule | undefined;
  return mod && typeof mod.start === "function" ? mod : null;
}

export const WAKE_SHORTCUT_URLS = {
  sophia: "sophia://wake?character=sophia&listen=1",
  oscar: "sophia://wake?character=oscar&listen=1",
} as const;

export type WakeWordStatus = {
  platform: "android" | "ios" | "other";
  nativeAvailable: boolean;
  onDeviceAvailable: boolean;
  running: boolean;
  enabledPref: boolean;
};

export function loadWakeWordPref(): boolean {
  try {
    return SecureStore.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveWakeWordPref(enabled: boolean): void {
  try {
    SecureStore.setItem(STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // ignore
  }
}

export async function getWakeWordStatus(): Promise<WakeWordStatus> {
  const platform = Platform.OS === "android" ? "android" : Platform.OS === "ios" ? "ios" : "other";
  const mod = nativeModule();
  const enabledPref = loadWakeWordPref();
  if (!mod) {
    return { platform, nativeAvailable: false, onDeviceAvailable: false, running: false, enabledPref };
  }
  const [nativeAvailable, onDeviceAvailable, running] = await Promise.all([
    mod.isSupported().catch(() => false),
    mod.isOnDeviceAvailable().catch(() => false),
    mod.isRunning().catch(() => false),
  ]);
  return { platform, nativeAvailable, onDeviceAvailable, running, enabledPref };
}

export async function startBackgroundWakeWord(): Promise<{ ok: boolean; error?: string }> {
  const mod = nativeModule();
  if (!mod) {
    return {
      ok: false,
      error: Platform.OS === "ios"
        ? "iOS does not allow third-party apps to listen for wake words while closed. Use the Siri Shortcut links or in-app Hands-Free mode instead."
        : "Background wake-word service requires an Android build with the wake-word plugin.",
    };
  }
  try {
    const started = await mod.start();
    if (started) saveWakeWordPref(true);
    return started ? { ok: true } : { ok: false, error: "Could not start the wake-word listener. Check microphone and notification permissions." };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not start wake-word listener." };
  }
}

export async function stopBackgroundWakeWord(): Promise<void> {
  saveWakeWordPref(false);
  const mod = nativeModule();
  if (!mod) return;
  try {
    await mod.stop();
  } catch {
    // ignore
  }
}

export function subscribeWakeWordEvents(onWake: (character: WakeCharacter) => void): () => void {
  const mod = nativeModule();
  if (!mod) return () => {};
  const emitter = new NativeEventEmitter(mod as never);
  const sub = emitter.addListener("SophiaWakeWordDetected", (payload: { character?: string } | undefined) => {
    const char: WakeCharacter = payload?.character === "oscar" ? "oscar" : "sophia";
    onWake(char);
  });
  return () => sub.remove();
}

/**
 * Tell the native listener that the app is recording / holding a voice conversation,
 * so it releases the microphone. When false, wake listening resumes.
 */
export async function setWakeWordConversationActive(active: boolean): Promise<void> {
  const mod = nativeModule();
  if (!mod || typeof mod.setConversationActive !== "function") return;
  try {
    await mod.setConversationActive(active);
  } catch {
    // The listener isn't running or the build predates this method.
  }
}

/**
 * If the user turned wake words on earlier but the service is no longer running
 * (phone restarted, system stopped it), start it again while the app is open.
 */
export async function restoreBackgroundWakeWord(): Promise<"running" | "restarted" | "off" | "failed"> {
  const mod = nativeModule();
  if (!mod) return "off";
  try {
    const enabled = typeof mod.isEnabledPref === "function" ? await mod.isEnabledPref() : loadWakeWordPref();
    if (!enabled) return "off";
    if (await mod.isRunning()) return "running";
    const started = await mod.start();
    return started ? "restarted" : "failed";
  } catch {
    return "failed";
  }
}
