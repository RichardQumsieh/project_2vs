import * as ImageManipulator from "expo-image-manipulator";
import * as VideoThumbnails from "expo-video-thumbnails";
import { decode as decodeJpeg } from "jpeg-js";
import { b64ToBytes } from "../../frontend/lib/crypto/bytes";
import { extractPalette } from "./glows-model";

/**
 * Dominant colours, computed on the phone: shrink the picture to 24 px, decode the tiny
 * JPEG in JS and bucket its pixels. Nothing about the photo leaves the device for this.
 */
export async function paletteFromImage(uri: string): Promise<string[]> {
  try {
    const small = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: 24 } }], { compress: 0.9, format: ImageManipulator.SaveFormat.JPEG, base64: true });
    if (!small.base64) return [];
    const decoded = decodeJpeg(b64ToBytes(small.base64), { useTArray: true });
    return extractPalette(decoded.data, 4);
  } catch {
    return [];
  }
}

/** Palette of a video, from a frame a second in (the first frame is often black). */
export async function paletteFromVideo(uri: string, durationSec = 0): Promise<{ palette: string[]; posterUri: string | null }> {
  try {
    const frame = await VideoThumbnails.getThumbnailAsync(uri, { time: Math.min(1500, Math.max(0, durationSec * 500)), quality: 0.5 });
    return { palette: await paletteFromImage(frame.uri), posterUri: frame.uri };
  } catch {
    return { palette: [], posterUri: null };
  }
}

/** Shrinks big photos before upload: 1440 px on the long side, JPEG 0.86. */
export async function preparePhoto(uri: string, width: number, height: number) {
  const long = Math.max(width || 0, height || 0);
  const actions = long > 1440 ? [{ resize: width >= height ? { width: 1440 } : { height: 1440 } }] : [];
  const out = await ImageManipulator.manipulateAsync(uri, actions, { compress: 0.86, format: ImageManipulator.SaveFormat.JPEG });
  return { uri: out.uri, width: out.width, height: out.height, mime: "image/jpeg" };
}
