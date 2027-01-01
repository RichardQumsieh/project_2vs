import * as Application from "expo-application";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { AppState, Platform } from "react-native";
import { API_URL } from "./api";
import {
  CHECK_INTERVAL_MS, isPlayStoreBuild, parseLatestRelease, releaseKey, shouldCheck, updateStatus, updateTargets,
  type InstalledApp, type LatestRelease, type UpdateStatus,
} from "./app-update";
import { CHIME_SOUND } from "./push-registration";

const DISMISSED_KEY = "sophia_update_dismissed";
const NOTIFIED_KEY = "sophia_update_notified";
const BANNER_HIDDEN_KEY = "sophia_update_banner_hidden";
// New id: Android keeps the sound a channel was first created with, so the chime needs a fresh channel.
const UPDATE_CHANNEL = "app-updates-v2";

export type UpdateState = {
  installed: InstalledApp;
  latest: LatestRelease | null;
  status: UpdateStatus;
  /** The user tapped "Later" for this published version. */
  dismissed: boolean;
  /** The user closed the reminder banner for this published version. */
  bannerHidden: boolean;
  checking: boolean;
  checkedAt: number | null;
  error: string | null;
};

export function installedApp(): InstalledApp {
  const version = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? "1.0.0";
  const raw = Application.nativeBuildVersion;
  const build = raw && /^\d+$/.test(raw) ? Number(raw) : null;
  return { version, build };
}

let state: UpdateState = { installed: installedApp(), latest: null, status: "current", dismissed: false, bannerHidden: false, checking: false, checkedAt: null, error: null };
const listeners = new Set<(next: UpdateState) => void>();
let sheetRequested = false;
const sheetListeners = new Set<() => void>();

function setState(patch: Partial<UpdateState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener(state);
}

export function getUpdateState() {
  return state;
}

export function subscribeUpdates(listener: (next: UpdateState) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Ask the host to open the "What's new" sheet (from the banner or the settings row). */
export function requestUpdateSheet() {
  sheetRequested = true;
  for (const listener of sheetListeners) listener();
}
export function subscribeUpdateSheet(listener: () => void) {
  sheetListeners.add(listener);
  return () => { sheetListeners.delete(listener); };
}
export function consumeSheetRequest() {
  const value = sheetRequested;
  sheetRequested = false;
  return value;
}

async function readKey(key: string) {
  try { return await SecureStore.getItemAsync(key); } catch { return null; }
}
async function writeKey(key: string, value: string) {
  try { await SecureStore.setItemAsync(key, value); } catch { /* best effort */ }
}

/** Close the reminder banner; remembered per published version. */
export async function hideUpdateBanner() {
  if (!state.latest) return;
  await writeKey(BANNER_HIDDEN_KEY, releaseKey(state.latest));
  setState({ bannerHidden: true });
}

export async function dismissUpdate() {
  if (!state.latest) return;
  await writeKey(DISMISSED_KEY, releaseKey(state.latest));
  setState({ dismissed: true });
}

async function fetchLatest(): Promise<LatestRelease | null> {
  const platform = Platform.OS === "ios" ? "ios" : "android";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(API_URL + "/app/latest?platform=" + platform, { signal: controller.signal, headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    return parseLatestRelease(await response.json());
  } finally {
    clearTimeout(timer);
  }
}

/** Local notification, only if the user already allowed notifications (never prompts just for this). */
async function notifyIfBackgrounded(latest: LatestRelease) {
  if (AppState.currentState === "active") return;
  const key = releaseKey(latest);
  if ((await readKey(NOTIFIED_KEY)) === key) return;
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return;
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync(UPDATE_CHANNEL, { name: "App updates", importance: Notifications.AndroidImportance.DEFAULT, sound: CHIME_SOUND });
    }
    await Notifications.scheduleNotificationAsync({
      identifier: "sophia-app-update",
      content: {
        title: "Sophia " + latest.version + " is here",
        body: latest.notes[0] ? latest.notes[0] + " · Tap to see what's new." : "A new version is ready. Tap to see what's new.",
        sound: CHIME_SOUND,
        data: { kind: "app-update", release: key },
      },
      trigger: Platform.OS === "android" ? { channelId: UPDATE_CHANNEL } : null,
    });
    await writeKey(NOTIFIED_KEY, key);
  } catch {
    // The in-app sheet and banner still tell the user on next open.
  }
}

let inFlight: Promise<UpdateState> | null = null;

export function checkForUpdate(reason: "launch" | "foreground" | "interval" | "manual"): Promise<UpdateState> {
  if (inFlight) return inFlight;
  if (!shouldCheck(state.checkedAt, Date.now(), reason)) return Promise.resolve(state);
  inFlight = (async () => {
    setState({ checking: true });
    try {
      const latest = await fetchLatest();
      if (!latest) {
        setState({ checking: false, error: reason === "manual" ? "Couldn't check right now. Try again later." : state.error });
        return state;
      }
      const installed = installedApp();
      const status = updateStatus(latest, installed);
      const dismissed = status === "available" && (await readKey(DISMISSED_KEY)) === releaseKey(latest);
      const bannerHidden = status === "available" && (await readKey(BANNER_HIDDEN_KEY)) === releaseKey(latest);
      setState({ installed, latest, status, dismissed, bannerHidden, checking: false, checkedAt: Date.now(), error: null });
      if (status !== "current") void notifyIfBackgrounded(latest);
      return state;
    } catch {
      setState({ checking: false, error: reason === "manual" ? "Couldn't check right now. Try again later." : state.error });
      return state;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

let started = false;
/** Launch + foreground + every 6 hours while the app process is alive. */
export function startUpdateChecks() {
  if (started) return;
  started = true;
  void checkForUpdate("launch");
  AppState.addEventListener("change", (next) => {
    if (next === "active") void checkForUpdate("foreground");
    // Leaving the app: refresh so a release published meanwhile can raise a local notification.
    else if (next === "background") void checkForUpdate("foreground");
  });
  setInterval(() => { void checkForUpdate("interval"); }, CHECK_INTERVAL_MS);
}

/** True for builds made for Google Play (EAS production profile). */
export const PLAY_STORE_BUILD = isPlayStoreBuild(process.env.EXPO_PUBLIC_PLAY_STORE);

/**
 * Open the update. Sideloaded builds open the APK download, as before.
 * Play builds open Sophia's Google Play listing (Play forbids self-updates from outside Play).
 */
export async function openDownload(latest: LatestRelease | null) {
  const { Linking } = await import("react-native");
  for (const url of updateTargets(latest, PLAY_STORE_BUILD)) {
    try { await Linking.openURL(url); return; } catch { /* try the next candidate */ }
  }
}
