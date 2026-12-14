export type ProfileImageKind = "avatar" | "cover";

/** Output size: a 512px square avatar and a 1500x500 (3:1) cover. */
export const PROFILE_IMAGE_TARGET: Record<ProfileImageKind, { width: number; height: number; compress: number }> = {
  avatar: { width: 512, height: 512, compress: 0.82 },
  cover: { width: 1500, height: 500, compress: 0.8 },
};

export const PROFILE_IMAGE_ASPECT: Record<ProfileImageKind, [number, number]> = {
  avatar: [1, 1],
  cover: [3, 1],
};

/**
 * The centred crop that gives an image the kind's aspect ratio. The picker's own crop is
 * square-only on iOS and optional on some Android galleries, so this always runs after it.
 */
export function profileCropRect(width: number, height: number, kind: ProfileImageKind) {
  const [aw, ah] = PROFILE_IMAGE_ASPECT[kind];
  const want = aw / ah;
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (Math.abs(w / h - want) < 0.01) return { originX: 0, originY: 0, width: w, height: h };
  if (w / h > want) {
    const cropWidth = Math.round(h * want);
    return { originX: Math.floor((w - cropWidth) / 2), originY: 0, width: cropWidth, height: h };
  }
  const cropHeight = Math.round(w / want);
  return { originX: 0, originY: Math.floor((h - cropHeight) / 2), width: w, height: cropHeight };
}

/** Resize target that never upscales a small photo past its own pixels. */
export function profileResize(cropWidth: number, cropHeight: number, kind: ProfileImageKind) {
  const target = PROFILE_IMAGE_TARGET[kind];
  if (cropWidth <= target.width) return { width: Math.round(cropWidth), height: Math.round(cropHeight) };
  return { width: target.width, height: target.height };
}

/** Bytes in a base64 string (no data: prefix). */
export function base64Bytes(base64: string) {
  const clean = base64.replace(/\s/g, "");
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.floor((clean.length * 3) / 4) - padding;
}

export const PROFILE_IMAGE_MAX_BYTES: Record<ProfileImageKind, number> = { avatar: 1024 * 1024, cover: 2 * 1024 * 1024 };
