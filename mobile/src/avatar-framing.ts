/** Vertical band of the screen (0 = top, 1 = bottom) where her face and upper body must sit. */
export type AvatarFrame = { top: number; bottom: number };

export const DEFAULT_FILL_FRAME: AvatarFrame = { top: 0.1, bottom: 0.54 };

/** Model height after normalisation in configureCamera. */
export const AVATAR_HEIGHT = 1.75;

/**
 * Head-and-shoulders framing for the full-screen room. The model is scaled to
 * 1.75 m; the waist-to-crown band (0.98 m to 1.8 m) is fitted into `frame`,
 * while at least ~1.05 m of width stays visible so gestures do not clip on a
 * tall phone. The camera looks straight ahead, so screen centre = cameraY.
 */
export function fillCameraPose(aspect: number, frame: AvatarFrame = DEFAULT_FILL_FRAME, fov = 30) {
  const bandBottom = 0.98;
  const bandTop = 1.8;
  const share = Math.max(0.2, Math.min(0.9, frame.bottom - frame.top));
  const tan = Math.tan(((fov / 2) * Math.PI) / 180);
  const visibleHeight = Math.max((bandTop - bandBottom) / share, 1.05 / Math.max(0.2, aspect));
  const distance = visibleHeight / (2 * tan);
  const bandCenter = (bandTop + bandBottom) / 2;
  const screenCenterOffset = 0.5 - (frame.top + frame.bottom) / 2;
  const cameraY = bandCenter - screenCenterOffset * visibleHeight;
  return { fov, distance, cameraY, visibleHeight };
}

/** Where a point at height `y` (metres, at the model's depth) lands on screen, 0 = top. */
export function screenYForHeight(y: number, pose: ReturnType<typeof fillCameraPose>) {
  return 0.5 - (y - pose.cameraY) / pose.visibleHeight;
}

/**
 * Avatar Room frame: the glass panel takes at most 46% of the height and hugs
 * its content, the top bar sits under the status bar. Her band is whatever is
 * left between them, with an 8% breathing gap above the panel.
 */
export function avatarRoomFrame(input: { screenHeight: number; topBarBottom: number; panelHeight: number }): AvatarFrame {
  const height = Math.max(1, input.screenHeight);
  const top = Math.min(0.3, Math.max(0.06, input.topBarBottom / height + 0.01));
  const panelTop = 1 - Math.min(0.62, Math.max(0.2, input.panelHeight / height));
  const bottom = Math.max(top + 0.24, panelTop - 0.02);
  return { top, bottom: Math.min(0.96, bottom) };
}

/** Eye-line height on the 1.75 m model; push-ins and pull-outs keep this point fixed on screen. */
export const FACE_HEIGHT = 1.6;

/**
 * Home framing with a zoom applied (camera distance × zoom). The face stays at
 * exactly the same screen height, so a push-in never slides her face under the
 * panel or off the top, and zoom 1 is identical to `fillCameraPose`.
 */
export function framedCameraPose(aspect: number, frame: AvatarFrame = DEFAULT_FILL_FRAME, zoom = 1, anchorY = FACE_HEIGHT) {
  const home = fillCameraPose(aspect, frame);
  const k = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  if (k === 1) return home;
  const anchorScreenY = screenYForHeight(anchorY, home);
  const visibleHeight = home.visibleHeight * k;
  return {
    fov: home.fov,
    distance: home.distance * k,
    cameraY: anchorY - (0.5 - anchorScreenY) * visibleHeight,
    visibleHeight,
  };
}
