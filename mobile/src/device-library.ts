/** Device audio listing for My Library. Requests audio permission, including Android 13+ READ_MEDIA_AUDIO. */

import { AssetField, MediaType, Query, getPermissionsAsync, requestPermissionsAsync } from "expo-media-library";
import { withExternalActivity } from "./app-lock";

export type DeviceAudioTrack = {
  id: string;
  title: string;
  uri: string;
  durationMs: number;
};

type PermissionLike = { granted?: boolean; accessPrivileges?: string; canAskAgain?: boolean };

export function audioPermissionGranted(permission: PermissionLike | null | undefined): boolean {
  if (!permission) return false;
  return Boolean(permission.granted || permission.accessPrivileges === "all" || permission.accessPrivileges === "limited");
}

/**
 * Decide whether to show the system permission dialog.
 * The dialog backgrounds the activity, so it is only shown when access is not
 * already granted, and never again after the user has refused it once this session.
 */
export function shouldRequestAudioPermission(current: PermissionLike | null, askedBefore: boolean): boolean {
  if (audioPermissionGranted(current)) return false;
  if (askedBefore) return false;
  if (current && current.canAskAgain === false) return false;
  return true;
}

let askedThisSession = false;

/** Test hook. */
export function resetDeviceAudioPermissionForTests() {
  askedThisSession = false;
}

export async function requestDeviceAudioPermission(): Promise<boolean> {
  try {
    const permission = await withExternalActivity(() => requestPermissionsAsync(false, ["audio"]));
    return Boolean(permission.granted || permission.accessPrivileges === "all" || permission.accessPrivileges === "limited");
  } catch {
    return false;
  }
}

export async function listDeviceAudio(limit = 80): Promise<{ allowed: boolean; tracks: DeviceAudioTrack[] }> {
  // Check first: getPermissionsAsync never shows a dialog, so reopening the Library
  // does not background the activity (which used to pause the music).
  let current: PermissionLike | null = null;
  try {
    current = await getPermissionsAsync(false, ["audio"]);
  } catch {
    current = null;
  }
  let allowed = audioPermissionGranted(current);
  if (!allowed && shouldRequestAudioPermission(current, askedThisSession)) {
    askedThisSession = true;
    allowed = await requestDeviceAudioPermission();
  }
  if (!allowed) return { allowed: false, tracks: [] };
  try {
    const assets = await new Query().eq(AssetField.MEDIA_TYPE, MediaType.AUDIO).limit(limit).exe();
    const tracks: DeviceAudioTrack[] = [];
    for (const asset of assets) {
      const uri = await asset.getUri();
      if (!uri) continue;
      const filename = await asset.getFilename().catch(() => "");
      const duration = await asset.getDuration().catch(() => 0);
      tracks.push({
        id: asset.id,
        title: filename.replace(/\.[^.]+$/, "") || "Audio",
        uri,
        durationMs: Math.round((duration ?? 0) * 1000),
      });
    }
    return { allowed: true, tracks };
  } catch {
    return { allowed: true, tracks: [] };
  }
}
