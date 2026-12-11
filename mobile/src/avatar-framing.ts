/** Vertical band of the screen (0 = top, 1 = bottom) where her face and upper body must sit. */
export type AvatarFrame = { top: number; bottom: number };

export const DEFAULT_FILL_FRAME: AvatarFrame = { top: 0.1, bottom: 0.54 };

/** Model height after normalisation in configureCamera. */
export const AVATAR_HEIGHT = 1.75;

/** Full body, crown to soles, with room for hair and a shadow under the feet (metres, after normalisation). */
export const BODY_TOP = AVATAR_HEIGHT + 0.07;
export const BODY_BOTTOM = -0.05;
/** Width that must stay visible so open arms and gestures never clip (she is ~0.82 m wide in bind pose). */
export const BODY_MIN_WIDTH = 1.2;
/** Breathing room inside the frame band, above her head and below her feet. */
export const FRAME_MARGIN = 0.06;

/**
 * Home framing for the full-screen room: her whole body, crown to soles, fitted into the
 * `frame` band with a margin top and bottom, on any aspect ratio. The fit is computed from her
 * real height (the GLB is normalised to AVATAR_HEIGHT from its bind-pose bounds; the source is
 * metres under a 0.01 Mixamo armature), the viewport aspect and the vertical FOV. Whichever
 * of height or width is tighter wins, so tall 20:9 phones, small phones and tablets all fit.
 * The camera looks straight ahead, so screen centre = cameraY. Cinematic zooms start from here.
 */
export function fillCameraPose(aspect: number, frame: AvatarFrame = DEFAULT_FILL_FRAME, fov = 30) {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 9 / 19.5;
  const share = Math.max(0.2, Math.min(0.96, frame.bottom - frame.top));
  const usable = share * (1 - FRAME_MARGIN * 2);
  const tan = Math.tan(((fov / 2) * Math.PI) / 180);
  const bodyHeight = BODY_TOP - BODY_BOTTOM;
  const visibleHeight = Math.max(bodyHeight / usable, BODY_MIN_WIDTH / safeAspect);
  const distance = visibleHeight / (2 * tan);
  const bandCenter = (BODY_TOP + BODY_BOTTOM) / 2;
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
/** Push-ins never go tighter than head-and-shoulders, pull-outs never wider than 1.6x home. */
export const MIN_SHOT_ZOOM = 0.45;
export const MAX_SHOT_ZOOM = 1.6;

export function clampShotZoom(zoom: number) {
  if (!Number.isFinite(zoom) || zoom <= 0) return 1;
  return Math.min(MAX_SHOT_ZOOM, Math.max(MIN_SHOT_ZOOM, zoom));
}

/** Cinematic offsets bounded relative to the fitted framing so no move can lose her face. */
export function clampShot<T extends { zoom: number; truckX?: number; yaw?: number; orbit?: number; roll?: number }>(shot: T): T {
  const clamp = (value: number | undefined, limit: number) => (Number.isFinite(value) ? Math.max(-limit, Math.min(limit, value as number)) : 0);
  return { ...shot, zoom: clampShotZoom(shot.zoom), truckX: clamp(shot.truckX, 0.35), yaw: clamp(shot.yaw, 0.12), orbit: clamp(shot.orbit, 0.6), roll: clamp(shot.roll, 0.08) };
}

export function framedCameraPose(aspect: number, frame: AvatarFrame = DEFAULT_FILL_FRAME, zoom = 1, anchorY = FACE_HEIGHT) {
  const home = fillCameraPose(aspect, frame);
  const k = clampShotZoom(zoom);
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

/**
 * Avatar Room shots. She is framed close, on her head and upper body: from mid-thigh up when the
 * band is roomy, and chest-up when the band is short (keyboard open, tall panel), so typing never
 * shrinks her into a tiny full-body figure with the floor showing. The camera always looks straight
 * at the middle of the chosen span, so the target stays fixed on her when the view resizes.
 */
export type RoomShot = "three-quarter" | "bust";
export const ROOM_SHOT_SPANS: Record<RoomShot, { top: number; bottom: number; minWidth: number }> = {
  "three-quarter": { top: BODY_TOP, bottom: 0.62, minWidth: 0.95 },
  bust: { top: BODY_TOP, bottom: 1.12, minWidth: 0.72 },
};
/** Bands shorter than this share of the screen switch to the chest-up shot. */
export const COMPACT_BAND = 0.36;

export function roomShotForFrame(frame: AvatarFrame): RoomShot {
  return frame.bottom - frame.top < COMPACT_BAND ? "bust" : "three-quarter";
}

export function roomCameraPose(aspect: number, frame: AvatarFrame = DEFAULT_FILL_FRAME, zoom = 1, fov = 30) {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 9 / 19.5;
  const shot = roomShotForFrame(frame);
  const span = ROOM_SHOT_SPANS[shot];
  const share = Math.max(0.2, Math.min(0.96, frame.bottom - frame.top));
  const usable = share * (1 - FRAME_MARGIN * 2);
  const tan = Math.tan(((fov / 2) * Math.PI) / 180);
  const fitted = Math.max((span.top - span.bottom) / usable, span.minWidth / safeAspect);
  const k = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const visibleHeight = fitted * k;
  const distance = visibleHeight / (2 * tan);
  const spanCenter = (span.top + span.bottom) / 2;
  const bandScreenCenter = (frame.top + frame.bottom) / 2;
  // Zoom keeps the span centre where the band centre is, so pinching never slides her face away.
  const cameraY = spanCenter - (0.5 - bandScreenCenter) * visibleHeight;
  return { fov, distance, cameraY, visibleHeight, shot };
}
