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

export function humButtonOwnsTouch(target: "hum" | "scene" | "chrome"): boolean {
  return target === "hum";
}
