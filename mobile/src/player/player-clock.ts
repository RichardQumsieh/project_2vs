/**
 * Playback clock shared by the scrubber and time labels.
 *
 * Position ticks arrive from YouTube about every 400ms (and from local audio
 * every 250ms). Instead of pushing every tick through the player store, which
 * re-rendered the whole studio tree, ticks land here. Only the small transport
 * components subscribe, and between ticks they glide the displayed position
 * forward on the UI thread with Reanimated.
 */

export type PlayerClockSample = {
  positionMs: number;
  durationMs: number;
  playing: boolean;
  /** Wall-clock time (ms) when this sample was taken. */
  at: number;
  /** Increments on every user seek so listeners can snap instead of glide. */
  seekSeq: number;
};

type Listener = (sample: PlayerClockSample) => void;

let sample: PlayerClockSample = { positionMs: 0, durationMs: 0, playing: false, at: 0, seekSeq: 0 };
const listeners = new Set<Listener>();

function notify() {
  for (const listener of listeners) listener(sample);
}

export function playerClockSample(): PlayerClockSample {
  return sample;
}

export function onPlayerClock(listener: Listener) {
  listeners.add(listener);
  listener(sample);
  return () => { listeners.delete(listener); };
}

/** Record a position/playing sample from the active player. */
export function publishClock(positionMs: number, durationMs: number, playing: boolean, now = Date.now()) {
  sample = {
    ...sample,
    positionMs: Math.max(0, positionMs),
    durationMs: Math.max(0, durationMs),
    playing,
    at: now,
  };
  notify();
}

/** Record a user seek: listeners snap to the target immediately. */
export function publishClockSeek(positionMs: number, durationMs: number, playing: boolean, now = Date.now()) {
  sample = {
    positionMs: Math.max(0, positionMs),
    durationMs: Math.max(0, durationMs || sample.durationMs),
    playing,
    at: now,
    seekSeq: sample.seekSeq + 1,
  };
  notify();
}

/** Reset the clock for a new track. */
export function resetClock(positionMs: number, durationMs: number, playing: boolean, now = Date.now()) {
  sample = {
    positionMs: Math.max(0, positionMs),
    durationMs: Math.max(0, durationMs),
    playing,
    at: now,
    seekSeq: sample.seekSeq + 1,
  };
  notify();
}

/** Where playback should be right now, extrapolated from the last sample. */
export function estimatedPositionMs(current: PlayerClockSample, now = Date.now()): number {
  if (!current.playing || current.at <= 0) return current.positionMs;
  const elapsed = Math.max(0, now - current.at);
  const next = current.positionMs + elapsed;
  return current.durationMs > 0 ? Math.min(current.durationMs, next) : next;
}

/**
 * True when a routine tick barely moved the clock (normal playback), so the
 * scrubber can glide instead of snapping. Large jumps (seeks, track changes)
 * return false.
 */
export function isSmoothAdvance(previousMs: number, nextMs: number, maxDriftMs = 1500): boolean {
  const delta = nextMs - previousMs;
  return delta >= -250 && delta <= maxDriftMs;
}
