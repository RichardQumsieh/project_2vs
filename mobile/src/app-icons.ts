import * as SecureStore from "expo-secure-store";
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
  uri: string;
  name: string;
  matchedLauncherIcon?: AppIconId;
};

export async function loadCustomIconBadge(): Promise<CustomIconBadge | null> {
  try {
    const raw = await SecureStore.getItemAsync(CUSTOM_BADGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CustomIconBadge>;
    if (typeof parsed.uri === "string" && parsed.uri.startsWith("http")) {
      return {
        uri: parsed.uri,
        name: typeof parsed.name === "string" ? parsed.name : "Custom emblem",
        matchedLauncherIcon: APP_ICON_VARIANTS.some((v) => v.id === parsed.matchedLauncherIcon)
          ? (parsed.matchedLauncherIcon as AppIconId)
          : undefined,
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
