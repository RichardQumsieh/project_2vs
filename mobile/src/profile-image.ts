import { checkLibraryPickPermission } from "./gallery-permissions";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { withExternalActivity } from "./app-lock";
import {
  base64Bytes,
  PROFILE_IMAGE_ASPECT,
  PROFILE_IMAGE_MAX_BYTES,
  PROFILE_IMAGE_TARGET,
  profileCropRect,
  profileResize,
  type ProfileImageKind,
} from "./profile-image-math";

export type PreparedProfileImage = { uri: string; base64: string; width: number; height: number };

/**
 * Pick (or shoot) a photo, let the system cropper frame it, then crop to the exact shape,
 * resize and JPEG-compress on the device. Returns null when the person cancels.
 */
export async function pickProfileImage(kind: ProfileImageKind, source: "library" | "camera"): Promise<PreparedProfileImage | null> {
  const result = await withExternalActivity(async () => {
    const permission = source === "camera"
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await checkLibraryPickPermission(() => ImagePicker.requestMediaLibraryPermissionsAsync());
    if (!permission.granted) throw new Error(source === "camera" ? "Camera permission is needed to take a photo." : "Photo library permission is needed to choose a photo.");
    const options: ImagePicker.ImagePickerOptions = {
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: PROFILE_IMAGE_ASPECT[kind],
      quality: 1,
      exif: false,
    };
    return source === "camera" ? ImagePicker.launchCameraAsync(options) : ImagePicker.launchImageLibraryAsync(options);
  });
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0];
  return prepareProfileImage(asset.uri, asset.width, asset.height, kind);
}

export async function prepareProfileImage(uri: string, width: number, height: number, kind: ProfileImageKind): Promise<PreparedProfileImage> {
  const crop = profileCropRect(width || PROFILE_IMAGE_TARGET[kind].width, height || PROFILE_IMAGE_TARGET[kind].height, kind);
  const size = profileResize(crop.width, crop.height, kind);
  let compress = PROFILE_IMAGE_TARGET[kind].compress;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const output = await ImageManipulator.manipulateAsync(uri, [{ crop }, { resize: size }], {
      compress,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: true,
    });
    if (output.base64 && base64Bytes(output.base64) <= PROFILE_IMAGE_MAX_BYTES[kind]) {
      return { uri: output.uri, base64: output.base64, width: output.width, height: output.height };
    }
    compress -= 0.2;
  }
  throw new Error("That photo is too large even after compressing. Try another one.");
}
