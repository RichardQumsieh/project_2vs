/**
 * Playback clock shared by the scrubber and time labels.
 *
 * Position ticks arrive from YouTube about every 400ms (and from local audio
 * every 250ms). Instead of pushing every tick through the player store, which
 * re-rendered the whole studio tree, ticks land here. Only the small transport
 * components subscribe, and between ticks they glide the displayed position
 * forward on the UI thread with Reanimated.
 *
 * The media player is the master clock. Ticks are fed through a BeatClock
 * follower that interpolates monotonically on a local monotonic clock, slews
 * small drift, freezes while buffering/paused, and never moves backwards unless
 * the user explicitly seeks. Nothing here ever seeks the player.
 */

import { BeatClock, monotonicNow, type MasterStatus } from "./beat-clock";

export type PlayerClockSample = {
  positionMs: number;
  durationMs: number;
  playing: boolean;
  /** Monotonic time (ms) when this sample was anchored. */
  at: number;
  /** Increments on every user seek so listeners can snap instead of glide. */
  seekSeq: number;
  /** Slew rate used between ticks (1 = realtime). */
  rate?: number;
  /** Master is buffering; the clock is frozen. */
  buffering?: boolean;
  /** True once the clock has an anchor (a monotonic `at` of 0 is still valid). */
  started?: boolean;
};

type Listener = (sample: PlayerClockSample) => void;

const beat = new BeatClock();
let buffering = false;
let sample: PlayerClockSample = { positionMs: 0, durationMs: 0, playing: false, at: 0, seekSeq: 0, rate: 1, buffering: false, started: false };
const listeners = new Set<Listener>();

function sync(now: number) {
  const snap = beat.snapshot();
  sample = {
    positionMs: snap.positionMs,
    durationMs: snap.durationMs,
    playing: snap.advancing,
    at: snap.at,
    seekSeq: snap.seekSeq,
    rate: snap.rate,
    buffering,
    started: snap.started,
  };
}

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
export function publishClock(positionMs: number, durationMs: number, playing: boolean, now = monotonicNow()) {
  buffering = false;
  beat.report(positionMs, durationMs, playing ? "playing" : "paused", now);
  sync(now);
  notify();
}

/** Record a YouTube report with its master status (buffering freezes the clock). */
export function publishMasterClock(positionMs: number, durationMs: number, status: MasterStatus, now = monotonicNow()) {
  buffering = status === "buffering";
  beat.report(positionMs, durationMs, status, now);
  sync(now);
  notify();
}

/** Record a user seek: listeners snap to the target immediately. */
export function publishClockSeek(positionMs: number, durationMs: number, playing: boolean, now = monotonicNow()) {
  buffering = false;
  if (durationMs > 0) beat.reset(positionMs, durationMs, playing, now);
  else beat.seek(positionMs, playing, now);
  sync(now);
  notify();
}

/** Reset the clock for a new track. */
export function resetClock(positionMs: number, durationMs: number, playing: boolean, now = monotonicNow()) {
  buffering = false;
  beat.reset(positionMs, durationMs, playing, now);
  sync(now);
  notify();
}

/** Where playback should be right now, extrapolated from the last sample. */
export function estimatedPositionMs(current: PlayerClockSample, now = monotonicNow()): number {
  if (!current.playing || current.started === false) return current.positionMs;
  const elapsed = Math.max(0, now - current.at);
  const next = current.positionMs + elapsed * (current.rate ?? 1);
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
