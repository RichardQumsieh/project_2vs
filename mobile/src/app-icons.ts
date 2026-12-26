import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";
import { NativeModules, Platform } from "react-native";

export type AppIconId = "default" | "obsidian" | "aurora" | "rose" | "emerald" | "gold";

export type AppIconVariant = {
  id: AppIconId;
  name: string;
  subtitle: string;
  bgStart: string;
  bgEnd: string;
  fg: string;
};

export const APP_ICON_VARIANTS: readonly AppIconVariant[] = [
  { id: "default", name: "Classic Sophia", subtitle: "Signature violet", bgStart: "#6D55A5", bgEnd: "#382476", fg: "#EBE2FF" },
  { id: "obsidian", name: "Midnight Obsidian", subtitle: "Deep onyx & iris", bgStart: "#0F1220", bgEnd: "#242044", fg: "#C4B5FD" },
  { id: "aurora", name: "Aurora Glow", subtitle: "Emerald & northern cyan", bgStart: "#07182A", bgEnd: "#10B981", fg: "#7DD3FC" },
  { id: "rose", name: "Rose Quartz", subtitle: "Velvet berry & blush", bgStart: "#401034", bgEnd: "#DB2777", fg: "#FDE2F3" },
  { id: "emerald", name: "Emerald Mint", subtitle: "Forest & bright jade", bgStart: "#06221A", bgEnd: "#10B981", fg: "#D1FAE5" },
  { id: "gold", name: "Solar Gold", subtitle: "Obsidian & champagne", bgStart: "#1A130A", bgEnd: "#B45309", fg: "#FEF3C7" },
];

type NativeAppIconModule = {
  getCurrentIcon(): Promise<string>;
  setIcon(iconName: string): Promise<string>;
  isPinShortcutSupported?(): Promise<boolean>;
  pinShortcut?(imageUri: string, label: string): Promise<boolean>;
};

const CUSTOM_BADGE_KEY = "sophia.customIconBadge.v1";

function nativeModule(): NativeAppIconModule | null {
  if (Platform.OS !== "android") return null;
  const mod = (NativeModules as Record<string, unknown>).SophiaAppIcon as NativeAppIconModule | undefined;
  return mod && typeof mod.setIcon === "function" ? mod : null;
}

export function isAppIconSwitchingSupported(): boolean {
  return nativeModule() !== null;
}

export async function getActiveAppIcon(): Promise<AppIconId> {
  const mod = nativeModule();
  if (!mod) return "default";
  try {
    const id = await mod.getCurrentIcon();
    return APP_ICON_VARIANTS.some((v) => v.id === id) ? (id as AppIconId) : "default";
  } catch {
    return "default";
  }
}

export async function setActiveAppIcon(id: AppIconId): Promise<{ ok: boolean; message: string }> {
  const mod = nativeModule();
  if (!mod) {
    return {
      ok: false,
      message: "App icon switching requires the installed Android build (not available in web or Expo Go).",
    };
  }
  try {
    await mod.setIcon(id);
    return {
      ok: true,
      message: "Launcher icon updated. Your Android home screen may take a moment to refresh.",
    };
  } catch (cause) {
    return {
      ok: false,
      message: cause instanceof Error ? cause.message : "Could not change app icon.",
    };
  }
}

export type CustomIconBadge = {
  /** Remote (signed) URL of the AI icon, as returned by the server. */
  uri: string;
  /** Local copy in app storage, so the icon keeps working after the signed URL expires. */
  localUri?: string;
  name: string;
  matchedLauncherIcon?: AppIconId;
  /** Whether the AI icon is shown inside Sophia (launch screen and header). Defaults to true. */
  showInApp?: boolean;
};

/** Best image source for displaying the badge: the local copy when present, otherwise the remote URL. */
export function customIconDisplayUri(badge: CustomIconBadge | null): string | null {
  if (!badge) return null;
  return badge.localUri ?? badge.uri;
}

export async function loadCustomIconBadge(): Promise<CustomIconBadge | null> {
  try {
    const raw = await SecureStore.getItemAsync(CUSTOM_BADGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CustomIconBadge>;
    if (typeof parsed.uri === "string" && parsed.uri.startsWith("http")) {
      let localUri: string | undefined;
      if (typeof parsed.localUri === "string" && parsed.localUri.startsWith("file:")) {
        try {
          if (new File(parsed.localUri).exists) localUri = parsed.localUri;
        } catch {
          localUri = undefined;
        }
      }
      return {
        uri: parsed.uri,
        ...(localUri ? { localUri } : {}),
        name: typeof parsed.name === "string" ? parsed.name : "Custom emblem",
        matchedLauncherIcon: APP_ICON_VARIANTS.some((v) => v.id === parsed.matchedLauncherIcon)
          ? (parsed.matchedLauncherIcon as AppIconId)
          : undefined,
        showInApp: parsed.showInApp !== false,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveCustomIconBadge(badge: CustomIconBadge | null): Promise<void> {
  try {
    if (badge) await SecureStore.setItemAsync(CUSTOM_BADGE_KEY, JSON.stringify(badge));
    else await SecureStore.deleteItemAsync(CUSTOM_BADGE_KEY);
  } catch {
    // ignore storage errors
  }
}

// ---- Live badge state, shared by the launch screen, the header and Themes ----

let badgeCache: CustomIconBadge | null = null;
let badgeLoaded = false;
let badgeLoading: Promise<void> | null = null;
const badgeListeners = new Set<() => void>();

function emitBadge() {
  for (const listener of badgeListeners) listener();
}

function ensureBadgeLoaded() {
  if (badgeLoaded || badgeLoading) return;
  badgeLoading = loadCustomIconBadge().then((badge) => {
    badgeCache = badge;
    badgeLoaded = true;
    badgeLoading = null;
    emitBadge();
  });
}

function subscribeBadge(listener: () => void) {
  badgeListeners.add(listener);
  ensureBadgeLoaded();
  return () => {
    badgeListeners.delete(listener);
  };
}

function badgeSnapshot(): CustomIconBadge | null {
  return badgeCache;
}

/** The saved AI icon, kept in sync across the app. */
export function useCustomIconBadge(): CustomIconBadge | null {
  return useSyncExternalStore(subscribeBadge, badgeSnapshot, badgeSnapshot);
}

/** The AI icon to show inside Sophia, or null when none is saved or it is hidden. */
export function useInAppAiIcon(): string | null {
  const badge = useCustomIconBadge();
  if (!badge || badge.showInApp === false) return null;
  return customIconDisplayUri(badge);
}

async function cacheBadgeLocally(uri: string): Promise<string | undefined> {
  try {
    const folder = new Directory(Paths.document, "sophia-ai-icon");
    if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
    // Unique name so <Image> reloads when a new icon replaces the old one.
    const target = new File(folder, `ai-icon-${Date.now()}.img`);
    const downloaded = await File.downloadFileAsync(uri, target, { idempotent: true });
    for (const entry of folder.list()) {
      if (entry instanceof File && entry.uri !== downloaded.uri) {
        try {
          entry.delete();
        } catch {
          // ignore
        }
      }
    }
    return downloaded.uri;
  } catch {
    return undefined;
  }
}

/** Saves the AI icon as the in-app icon, caching a local copy for offline use and pinning. */
export async function applyCustomIconBadge(input: { uri: string; name: string; matchedLauncherIcon?: AppIconId }): Promise<CustomIconBadge> {
  const previous = badgeLoaded ? badgeCache : await loadCustomIconBadge();
  const localUri = previous && previous.uri === input.uri && previous.localUri ? previous.localUri : await cacheBadgeLocally(input.uri);
  const badge: CustomIconBadge = {
    uri: input.uri,
    ...(localUri ? { localUri } : {}),
    name: input.name,
    ...(input.matchedLauncherIcon ? { matchedLauncherIcon: input.matchedLauncherIcon } : {}),
    showInApp: true,
  };
  await saveCustomIconBadge(badge);
  badgeCache = badge;
  badgeLoaded = true;
  emitBadge();
  return badge;
}

export async function setCustomIconShownInApp(show: boolean): Promise<void> {
  const current = badgeLoaded ? badgeCache : await loadCustomIconBadge();
  if (!current) return;
  const next = { ...current, showInApp: show };
  await saveCustomIconBadge(next);
  badgeCache = next;
  badgeLoaded = true;
  emitBadge();
}

export async function clearCustomIconBadge(): Promise<void> {
  await saveCustomIconBadge(null);
  badgeCache = null;
  badgeLoaded = true;
  emitBadge();
  try {
    const folder = new Directory(Paths.document, "sophia-ai-icon");
    if (folder.exists) folder.delete();
  } catch {
    // ignore
  }
}

/** Returns a local file path for the badge image, downloading it first if needed. */
export async function ensureCustomIconLocalFile(badge: CustomIconBadge): Promise<string | null> {
  if (badge.localUri) return badge.localUri;
  const localUri = await cacheBadgeLocally(badge.uri);
  if (!localUri) return null;
  const next = { ...badge, localUri };
  await saveCustomIconBadge(next);
  badgeCache = next;
  badgeLoaded = true;
  emitBadge();
  return localUri;
}

export function isPinShortcutSupported(): Promise<boolean> {
  const mod = nativeModule();
  if (!mod || typeof mod.isPinShortcutSupported !== "function") return Promise.resolve(false);
  return mod.isPinShortcutSupported().catch(() => false);
}

/**
 * Asks Android to pin a home-screen shortcut with the AI icon. Resolves once the launcher
 * has been asked (it shows its own confirmation); rejects with a readable message otherwise.
 */
export async function pinAiIconShortcut(badge: CustomIconBadge): Promise<{ ok: boolean; message: string }> {
  const mod = nativeModule();
  if (!mod || typeof mod.pinShortcut !== "function") {
    return { ok: false, message: "Adding a home-screen shortcut needs the installed Android app." };
  }
  const local = await ensureCustomIconLocalFile(badge);
  if (!local) return { ok: false, message: "Could not download the AI icon. Check your connection and try again." };
  try {
    await mod.pinShortcut(local, "Sophia");
    return { ok: true, message: "Confirm on your home screen to place the shortcut. It opens Sophia and shows your AI icon." };
  } catch (cause) {
    return { ok: false, message: cause instanceof Error ? cause.message : "Could not add the shortcut." };
  }
}
