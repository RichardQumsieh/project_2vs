import { ROOM_IDS, type RoomId } from "./music-model";

export const ROOM_SWIPE_DX = 56;

export function nextRoom(current: RoomId, direction: 1 | -1): RoomId {
  const index = ROOM_IDS.indexOf(current);
  const next = (index + direction + ROOM_IDS.length) % ROOM_IDS.length;
  return ROOM_IDS[next] ?? "loft";
}

export function roomSwipeDirection(dx: number, dy: number, threshold = ROOM_SWIPE_DX): 1 | -1 | 0 {
  if (Math.abs(dx) < threshold) return 0;
  if (Math.abs(dx) < Math.abs(dy) * 1.15) return 0;
  return dx < 0 ? 1 : -1;
}

export function roomIndex(room: RoomId): number {
  const index = ROOM_IDS.indexOf(room);
  return index < 0 ? 0 : index;
}
