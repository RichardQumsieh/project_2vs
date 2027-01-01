/** Shared timing for the Music Studio's live rooms. All values are pausable. */
export const MUSIC_ROOM_FPS = 30;
export const MUSIC_ROOM_FRAME_MS = 1000 / MUSIC_ROOM_FPS;
export const MUSIC_ROOM_TIMELINE_MS = 60_000;
export const MUSIC_ROOM_FADE_MS = 420;
export const MUSIC_ROOM_SWITCH_MS = 430;

export type RoomDisplay = { time: number; energy: number };

export function isForegroundState(state: string | null | undefined): boolean {
  // React Native can report null before the first AppState event on startup.
  return state == null || state === "active" || state === "unknown";
}

export function shouldPublishRoomFrame(last: number, now: number): boolean {
  "worklet";
  // Half a millisecond of tolerance avoids dropping a frame to clock rounding.
  return last < 0 || now - last >= MUSIC_ROOM_FRAME_MS - 0.5;
}

export function timelineDelta(previous: number, current: number): number {
  "worklet";
  return current >= previous
    ? current - previous
    : MUSIC_ROOM_TIMELINE_MS - previous + current;
}

export function roomValue(
  elapsed: number,
  from: number,
  to: number,
  duration: number,
  delay: number,
  reverse: boolean,
  easing: (progress: number) => number,
): number {
  "worklet";
  const local = elapsed - delay;
  if (local <= 0) return from;
  if (!reverse) {
    return from + (to - from) * easing((local % duration) / duration);
  }
  const cycle = local % (duration * 2);
  if (cycle < duration) return from + (to - from) * easing(cycle / duration);
  // Reanimated reverses by animating from the end back to the start with the same easing.
  return to + (from - to) * easing((cycle - duration) / duration);
}

export function safeRoomEnergy(energy: number | undefined): number {
  return typeof energy === "number" && Number.isFinite(energy) ? energy : 0.12;
}
