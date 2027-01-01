import { Platform } from "react-native";

type PermissionResult = { granted: boolean };

/**
 * Android's system photo picker returns only the photos and videos the user selects,
 * so choosing media needs no gallery permission. Other platforms keep their own prompt.
 */
export async function checkLibraryPickPermission(request: () => Promise<PermissionResult>): Promise<PermissionResult> {
  if (Platform.OS === "android") return { granted: true };
  return request();
}

/**
 * Android 10 and later save new items through MediaStore without any gallery permission.
 * Sophia requires Android 13 or later on Android.
 */
export async function checkGallerySavePermission(request: () => Promise<PermissionResult>): Promise<PermissionResult> {
  if (Platform.OS === "android" && Number(Platform.Version) >= 29) return { granted: true };
  return request();
}
