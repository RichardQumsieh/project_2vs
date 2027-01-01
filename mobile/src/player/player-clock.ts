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
import { YoutubeBeatClock, type YoutubeMasterStatus } from "./youtube-beat-clock";

export type { YoutubeMasterStatus };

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
  /** YouTube is the master: extrapolation is capped to a short horizon past the last report. */
  youtube?: boolean;
  /** Horizon (ms) for YouTube extrapolation. */
  horizonMs?: number;
};

type Listener = (sample: PlayerClockSample) => void;

const beat = new BeatClock();
const yt = new YoutubeBeatClock();
/** Which master last drove the clock. */
let master: "local" | "youtube" = "local";
let silenceTimer: ReturnType<typeof setTimeout> | null = null;
const YT_HORIZON_MS = 1500;
let buffering = false;
let sample: PlayerClockSample = { positionMs: 0, durationMs: 0, playing: false, at: 0, seekSeq: 0, rate: 1, buffering: false, started: false };
const listeners = new Set<Listener>();

/** Explicit seek awaiting the first matching report from the media player. */
let pendingSeek: { targetMs: number; at: number } | null = null;
const SEEK_GUARD_MS = 7500;
const SEEK_GUARD_TOLERANCE_MS = 3000;

/**
 * Ignore delayed pre-seek reports in either direction. A real report near the
 * target releases the guard; it also expires so a failed seek cannot lock the clock.
 */
function filterSeekReport(positionMs: number, now: number): number {
  const pending = pendingSeek;
  if (!pending) return positionMs;
  const elapsed = Math.max(0, now - pending.at);
  if (elapsed >= SEEK_GUARD_MS) {
    pendingSeek = null;
    return positionMs;
  }
  const lower = pending.targetMs - SEEK_GUARD_TOLERANCE_MS;
  const upper = pending.targetMs + elapsed * 2 + SEEK_GUARD_TOLERANCE_MS;
  if (Number.isFinite(positionMs) && positionMs >= lower && positionMs <= upper) {
    pendingSeek = null;
    return positionMs;
  }
  return estimatedPositionMs(sample, now);
}

function clearSilenceTimer() {
  if (silenceTimer !== null) {
    clearTimeout(silenceTimer);
    silenceTimer = null;
  }
}

/** If YouTube goes quiet while playing, freeze the display at its last reported time. */
function armSilenceTimer() {
  clearSilenceTimer();
  if (master !== "youtube" || !yt.snapshot().advancing) return;
  silenceTimer = setTimeout(() => {
    silenceTimer = null;
    if (master !== "youtube") return;
    const now = monotonicNow();
    if (yt.checkSilence(now)) {
      sync(now);
      notify();
    } else {
      armSilenceTimer();
    }
  }, yt.silenceMs + 50);
}

function sync(now: number) {
  if (master === "youtube") {
    const snap = yt.snapshot();
    sample = {
      positionMs: snap.positionMs,
      durationMs: snap.durationMs,
      playing: snap.advancing,
      at: snap.at,
      seekSeq: snap.seekSeq,
      rate: 1,
      buffering,
      started: snap.started,
      youtube: true,
      horizonMs: YT_HORIZON_MS,
    };
    return;
  }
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

/** The local audio player is the master again. */
export function useLocalClockMaster() {
  if (master === "youtube") {
    master = "local";
    pendingSeek = null;
    clearSilenceTimer();
  }
}

/** Record a position/playing sample from the active player. */
export function publishClock(positionMs: number, durationMs: number, playing: boolean, now = monotonicNow()) {
  useLocalClockMaster();
  buffering = false;
  positionMs = filterSeekReport(positionMs, now);
  beat.report(positionMs, durationMs, playing ? "playing" : "paused", now);
  sync(now);
  notify();
}

/** Record a YouTube report (time + state read from the player) with its master status. */
export function publishYoutubeClock(positionMs: number, durationMs: number, status: YoutubeMasterStatus, now = monotonicNow()) {
  if (master !== "youtube") {
    master = "youtube";
    pendingSeek = null;
    yt.reset(beat.snapshot().positionMs, durationMs || beat.snapshot().durationMs, false, now);
  }
  buffering = status === "buffering";
  positionMs = filterSeekReport(positionMs, now);
  yt.report(positionMs, durationMs, status, now);
  sync(now);
  notify();
  armSilenceTimer();
}

/** Record a YouTube report with its master status (buffering freezes the clock). */
export function publishMasterClock(positionMs: number, durationMs: number, status: YoutubeMasterStatus, now = monotonicNow()) {
  publishYoutubeClock(positionMs, durationMs, status, now);
}

function armSeekGuard(now: number) {
  pendingSeek = { targetMs: sample.positionMs, at: now };
}

/** Record a user seek: listeners snap to the target immediately. */
export function publishClockSeek(positionMs: number, durationMs: number, playing: boolean, now = monotonicNow()) {
  buffering = false;
  if (master === "youtube") {
    if (durationMs > 0) yt.reset(positionMs, durationMs, playing, now);
    else yt.seek(positionMs, playing, now);
    sync(now);
    armSeekGuard(now);
    notify();
    armSilenceTimer();
    return;
  }
  if (durationMs > 0) beat.reset(positionMs, durationMs, playing, now);
  else beat.seek(positionMs, playing, now);
  sync(now);
  armSeekGuard(now);
  notify();
}

/** Explicit user seek on a YouTube track: the display snaps to the target, even backwards. */
export function publishYoutubeClockSeek(positionMs: number, durationMs: number, playing: boolean, now = monotonicNow()) {
  master = "youtube";
  buffering = false;
  if (durationMs > 0) yt.reset(positionMs, durationMs, playing, now);
  else yt.seek(positionMs, playing, now);
  sync(now);
  armSeekGuard(now);
  notify();
  armSilenceTimer();
}

/** Reset the clock for a new track. */
export function resetClock(positionMs: number, durationMs: number, playing: boolean, now = monotonicNow()) {
  pendingSeek = null;
  buffering = false;
  // A new track: the next source-specific report picks the master again.
  master = "local";
  clearSilenceTimer();
  yt.reset(positionMs, durationMs, playing, now);
  beat.reset(positionMs, durationMs, playing, now);
  sync(now);
  notify();
}

/** Where playback should be right now, extrapolated from the last sample. */
export function estimatedPositionMs(current: PlayerClockSample, now = monotonicNow()): number {
  if (!current.playing || current.started === false) return current.positionMs;
  let elapsed = Math.max(0, now - current.at);
  if (current.youtube) elapsed = Math.min(elapsed, current.horizonMs ?? YT_HORIZON_MS);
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
