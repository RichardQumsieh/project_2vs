/** Device audio listing for My Library. Requests audio permission, including Android 13+ READ_MEDIA_AUDIO. */

import { AssetField, MediaType, Query, requestPermissionsAsync } from "expo-media-library";
import { withExternalActivity } from "./app-lock";

export type DeviceAudioTrack = {
  id: string;
  title: string;
  uri: string;
  durationMs: number;
};

export async function requestDeviceAudioPermission(): Promise<boolean> {
  try {
    const permission = await withExternalActivity(() => requestPermissionsAsync(false, ["audio"]));
    return Boolean(permission.granted || permission.accessPrivileges === "all" || permission.accessPrivileges === "limited");
  } catch {
    return false;
  }
}

export async function listDeviceAudio(limit = 80): Promise<{ allowed: boolean; tracks: DeviceAudioTrack[] }> {
  const allowed = await requestDeviceAudioPermission();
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
