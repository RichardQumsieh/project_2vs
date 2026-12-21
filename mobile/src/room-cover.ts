/** Map 9:16 room-plate coordinates onto a cover-cropped full-screen view. */

export const ROOM_PHOTO_SIZE = { w: 720, h: 1280 } as const;

export type CoverFrame = {
  offsetX: number;
  offsetY: number;
  drawnW: number;
  drawnH: number;
};

export type PhotoRect = { x: number; y: number; w: number; h: number };

export function coverFrame(
  viewW: number,
  viewH: number,
  imgW: number = ROOM_PHOTO_SIZE.w,
  imgH: number = ROOM_PHOTO_SIZE.h,
): CoverFrame {
  const width = Math.max(1, viewW);
  const height = Math.max(1, viewH);
  const imageW = Math.max(1, imgW);
  const imageH = Math.max(1, imgH);
  const viewAspect = width / height;
  const imageAspect = imageW / imageH;
  if (viewAspect > imageAspect) {
    const drawnW = width;
    const drawnH = width / imageAspect;
    return { offsetX: 0, offsetY: (height - drawnH) / 2, drawnW, drawnH };
  }
  const drawnH = height;
  const drawnW = height * imageAspect;
  return { offsetX: (width - drawnW) / 2, offsetY: 0, drawnW, drawnH };
}

export function photoPoint(frame: CoverFrame, x: number, y: number) {
  return {
    x: frame.offsetX + frame.drawnW * x,
    y: frame.offsetY + frame.drawnH * y,
  };
}

export function photoRect(frame: CoverFrame, rect: PhotoRect) {
  const origin = photoPoint(frame, rect.x, rect.y);
  return {
    left: origin.x,
    top: origin.y,
    width: frame.drawnW * rect.w,
    height: frame.drawnH * rect.h,
  };
}

/** Focal regions measured on the bundled 9:16 plates. */
export const ROOM_FOCALS = {
  fireplace: {
    fire: { x: 0.50, y: 0.575 },
    hearth: { x: 0.50, y: 0.62 },
    window: { x: 0.86, y: 0.02, w: 0.13, h: 0.40 },
    mug: { x: 0.725, y: 0.835 },
  },
  loft: {
    glass: { x: 0.37, y: 0.00, w: 0.63, h: 0.64 },
    city: [
      [0.46, 0.42], [0.55, 0.38], [0.63, 0.46], [0.72, 0.40],
      [0.81, 0.48], [0.88, 0.36], [0.58, 0.52], [0.76, 0.54],
    ] as Array<[number, number]>,
    mug: { x: 0.905, y: 0.815 },
  },
  lounge: {
    cup: { x: 0.415, y: 0.685 },
    candles: [
      [0.12, 0.595], [0.22, 0.575], [0.48, 0.605], [0.62, 0.598],
    ] as Array<[number, number]>,
    pendants: [
      [0.175, 0.095], [0.385, 0.135], [0.725, 0.115],
    ] as Array<[number, number]>,
  },
  observatory: {
    mug: { x: 0.375, y: 0.775 },
    lantern: { x: 0.895, y: 0.415 },
    sky: { x: 0.08, y: 0.02, w: 0.62, h: 0.24 },
    stars: [
      [0.16, 0.07], [0.24, 0.11], [0.33, 0.05], [0.41, 0.13], [0.19, 0.17],
      [0.48, 0.08], [0.12, 0.14], [0.37, 0.19], [0.28, 0.04], [0.52, 0.16],
      [0.22, 0.09], [0.45, 0.06],
    ] as Array<[number, number]>,
  },
} as const;
