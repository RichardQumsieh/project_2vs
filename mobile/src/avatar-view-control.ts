/**
 * The user's own hold on the Avatar Room camera: one finger turns her around (the camera orbits her,
 * so it reads as rotating the character), two fingers pinch-zoom, and Recenter glides back home.
 * Pure maths; the stage eases its displayed view toward the target every frame.
 */

export type AvatarView = { yaw: number; zoom: number };

export const VIEW_HOME: Readonly<AvatarView> = Object.freeze({ yaw: 0, zoom: 1 });
/** Pinch range as a camera-distance multiplier (< 1 = closer). */
export const VIEW_MIN_ZOOM = 0.55;
export const VIEW_MAX_ZOOM = 1.6;
/** A full-width swipe turns her about 270 degrees. */
export const VIEW_TURN_PER_WIDTH = Math.PI * 1.5;

export function normalizeAngle(radians: number) {
  if (!Number.isFinite(radians)) return 0;
  let a = radians % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Dragging right turns her to show her right side (camera orbits left). */
export function rotateView(start: AvatarView, dx: number, width: number): AvatarView {
  const w = Number.isFinite(width) && width > 0 ? width : 360;
  return { ...start, yaw: normalizeAngle(start.yaw - ((Number.isFinite(dx) ? dx : 0) / w) * VIEW_TURN_PER_WIDTH) };
}

export function zoomView(start: AvatarView, pinchScale: number): AvatarView {
  const scale = Number.isFinite(pinchScale) && pinchScale > 0 ? pinchScale : 1;
  return { ...start, zoom: Math.min(VIEW_MAX_ZOOM, Math.max(VIEW_MIN_ZOOM, start.zoom / scale)) };
}

export function isOffHome(view: AvatarView) {
  return Math.abs(normalizeAngle(view.yaw)) > 0.02 || Math.abs(view.zoom - 1) > 0.02;
}

/** Ease the displayed view toward the target along the shortest way round. */
export function easeView(current: AvatarView, target: AvatarView, dt: number, rate = 8): AvatarView {
  const k = 1 - Math.exp(-rate * Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0)));
  const dYaw = normalizeAngle(target.yaw - current.yaw);
  return { yaw: normalizeAngle(current.yaw + dYaw * k), zoom: current.zoom + (target.zoom - current.zoom) * k };
}

/** Shared between the gesture layer and the render loop (one avatar stage at a time). */
export function createViewStore() {
  let target: AvatarView = { ...VIEW_HOME };
  const listeners = new Set<() => void>();
  return {
    get: () => target,
    set(next: AvatarView) { target = { yaw: normalizeAngle(next.yaw), zoom: Math.min(VIEW_MAX_ZOOM, Math.max(VIEW_MIN_ZOOM, next.zoom)) }; listeners.forEach((fn) => fn()); },
    recenter() { this.set({ ...VIEW_HOME }); },
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

/** The Avatar Room's camera hold (gesture layer writes, render loop reads). */
export const avatarViewStore = createViewStore();
