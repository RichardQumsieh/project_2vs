/** Studio scene gesture thresholds. Horizontal pans change rooms; vertical motion fails the pan so scrolling and holds stay intact. */

export const ROOM_PAN_ACTIVE_OFFSET_X = 24;
export const ROOM_PAN_FAIL_OFFSET_Y = 18;
export const SCENE_TAP_MAX_DISTANCE = 14;
export const SCENE_TAP_MAX_DURATION_MS = 280;

export function roomPanGestureConfig() {
  return {
    activeOffsetX: [-ROOM_PAN_ACTIVE_OFFSET_X, ROOM_PAN_ACTIVE_OFFSET_X] as [number, number],
    failOffsetY: [-ROOM_PAN_FAIL_OFFSET_Y, ROOM_PAN_FAIL_OFFSET_Y] as [number, number],
  };
}

export function sceneTapGestureConfig() {
  return {
    maxDistance: SCENE_TAP_MAX_DISTANCE,
    maxDuration: SCENE_TAP_MAX_DURATION_MS,
  };
}

/** Scene tap toggles play/pause. Horizontal travel belongs to room swipe, not tap. */
export function sceneTapShouldToggle(input: { dx: number; dy: number; durationMs: number; sheetOpen: boolean }): boolean {
  if (input.sheetOpen) return false;
  if (input.durationMs > SCENE_TAP_MAX_DURATION_MS) return false;
  return Math.hypot(input.dx, input.dy) <= SCENE_TAP_MAX_DISTANCE;
}
