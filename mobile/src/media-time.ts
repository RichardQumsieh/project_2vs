/** Pure helpers for the chat video and voice-note controls (seek bar, clock, speed). */

export const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export function nextSpeed(current: number) {
  const index = PLAYBACK_SPEEDS.findIndex((speed) => Math.abs(speed - current) < 0.01);
  return PLAYBACK_SPEEDS[(index + 1) % PLAYBACK_SPEEDS.length]!;
}

export function speedLabel(speed: number) {
  return (Number.isInteger(speed) ? String(speed) : String(speed).replace(/^0/, "0")) + "×";
}

/** 75 → "1:15", 3725 → "1:02:05". Negative or broken values show 0:00. */
export function formatClock(seconds: number) {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? h + ":" + String(m).padStart(2, "0") + ":" + ss : m + ":" + ss;
}

export function clamp01(value: number) {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/** Where a finger at x (inside a track of width) points, as 0..1. */
export function seekFraction(x: number, width: number) {
  return width > 0 ? clamp01(x / width) : 0;
}

/** The time at a fraction of the duration, snapped to a tenth of a second. */
export function timeAtFraction(fraction: number, duration: number) {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return Math.round(clamp01(fraction) * duration * 10) / 10;
}

export function fractionOf(time: number, duration: number) {
  return Number.isFinite(duration) && duration > 0 ? clamp01(time / duration) : 0;
}

/** Skip back/forward a few seconds without leaving the clip. */
export function stepSeek(time: number, delta: number, duration: number) {
  const max = Number.isFinite(duration) && duration > 0 ? duration : Math.max(0, time + delta);
  return Math.min(max, Math.max(0, (Number.isFinite(time) ? time : 0) + delta));
}

/** At (or within a frame of) the end: pressing play should start over. */
export function isAtEnd(time: number, duration: number) {
  return Number.isFinite(duration) && duration > 0 && time >= duration - 0.15;
}
