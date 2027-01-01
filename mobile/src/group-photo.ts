import { checkLibraryPickPermission } from "./gallery-permissions";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { Platform } from "react-native";
import { withExternalActivity } from "./app-lock";
import { base64Bytes, profileCropRect, profileResize } from "./profile-image-math";
import { t } from "./i18n";

export type PreparedGroupPhoto = { uri: string; base64: string };

/**
 * Choose a group photo with the system photo picker. On Android the system picker
 * needs no gallery permission, so none is requested there. Returns null when cancelled.
 */
export async function pickGroupPhoto(): Promise<PreparedGroupPhoto | null> {
  const result = await withExternalActivity(async () => {
    if (Platform.OS !== "android") {
      const permission = await checkLibraryPickPermission(() => ImagePicker.requestMediaLibraryPermissionsAsync());
      if (!permission.granted) throw new Error(t("groups.photoPermission"));
    }
    return ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 1,
      exif: false,
    });
  });
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0]!;
  const crop = profileCropRect(asset.width || 512, asset.height || 512, "avatar");
  const size = profileResize(crop.width, crop.height, "avatar");
  let compress = 0.82;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const output = await ImageManipulator.manipulateAsync(asset.uri, [{ crop }, { resize: size }], {
      compress,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: true,
    });
    if (output.base64 && base64Bytes(output.base64) <= 1024 * 1024) return { uri: output.uri, base64: output.base64 };
    compress -= 0.2;
  }
  throw new Error(t("groups.couldNotUpdatePhoto"));
}
