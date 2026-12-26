/**
 * Single studio player. Local MP3s use expo-audio. YouTube uses the global
 * WebView bridge. Only one source plays at a time, and playback persists across
 * navigation and entering/leaving the studio.
 */

import { AppState } from "react-native";
import {
  createBackgroundLocalPlayer,
  ensureBackgroundAudioMode,
  lockScreenOptionsForQueue,
  previousShouldRestart,
  trackToLockScreenMetadata,
  type BackgroundLocalPlayer,
} from "./background-local-player";
import { stopMusic, stopNeuralSafe } from "./stop-legacy";
import { loadPlayerSnapshot, savePlayerSnapshot } from "./persistence";
import {
  addToQueue,
  advanceOnEnd,
  clearQueue,
  currentTrack,
  cycleRepeat,
  emptySnapshot,
  goNext,
  goPrevious,
  historyPosition,
  isLiked,
  playNextInQueue,
  playNow,
  recordHistory,
  removeFromQueue,
  reorderQueue,
  restorePaused,
  setQueuePlaying,
  setQueuePosition,
  toggleLiked,
  toggleShuffle,
} from "./queue-store";
import { publishClock, publishClockSeek, publishMasterClock, publishYoutubeClock, publishYoutubeClockSeek, resetClock } from "./player-clock";
import { youtubeClockStatus } from "./youtube-beat-clock";
import { POSITION_SAVE_MS, type PlayerError, type PlayerSnapshot, type PlayerTrack, type QueueState } from "./types";

const YOUTUBE_EMBED_BLOCKED = new Set([101, 150, 152, 153]);

export type YoutubeBridge = {
  play: () => void;
  pause: () => void;
  seek: (seconds: number, allowSeekAhead?: boolean) => void;
  reload?: () => void;
};

type Listener = (snapshot: PlayerRuntimeState) => void;

export type PlayerRuntimeState = PlayerSnapshot & {
  error: PlayerError | null;
  youtubeActive: boolean;
  studioVisible: boolean;
  barDismissed: boolean;
};

let snapshot: PlayerSnapshot = emptySnapshot();
let error: PlayerError | null = null;
let youtubeActive = false;
let studioVisible = false;
/** The floating bar was closed with X: playback stopped, queue kept, bar hidden until playback starts again. */
let barDismissed = false;
let hydrated = false;
let local: BackgroundLocalPlayer | null = null;
let externalAudioClaim: (() => void) | null = null;
let externalYoutubePauseGuard: (() => boolean) | null = null;
let youtube: YoutubeBridge | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;
let lastSave = 0;
let lastTrackId: string | null = null;
const skippedYoutubeIds = new Set<string>();
const listeners = new Set<Listener>();

function emit() {
  const state = runtimeState();
  for (const listener of listeners) listener(state);
}

export function runtimeState(): PlayerRuntimeState {
  return { ...snapshot, error, youtubeActive, studioVisible, barDismissed };
}

export function onPlayerRuntime(listener: Listener) {
  listeners.add(listener);
  listener(runtimeState());
  return () => { listeners.delete(listener); };
}

function persistSoon(force = false) {
  const now = Date.now();
  if (!force && now - lastSave < POSITION_SAVE_MS) return;
  lastSave = now;
  void savePlayerSnapshot(snapshot);
}

function rememberHistory() {
  const track = currentTrack(snapshot.queue);
  if (!track) return;
  snapshot = {
    ...snapshot,
    history: recordHistory(snapshot.history, track, snapshot.queue.positionMs),
  };
}

function releaseLocal() {
  if (!local) return;
  try { local.release(); } catch { /* already released */ }
  local = null;
}

function pauseYoutube() {
  try { youtube?.pause(); } catch { /* bridge may be gone */ }
}

function stopTicker() {
  if (ticker) clearInterval(ticker);
  ticker = null;
}

function startTicker() {
  stopTicker();
  ticker = setInterval(() => {
    const track = currentTrack(snapshot.queue);
    if (!track || !snapshot.queue.playing) return;
    if (track.source === "youtube") {
      persistSoon();
      return;
    }
    try {
      if (local && typeof local.currentTime === "number") {
        const durationMs = Math.max(snapshot.queue.durationMs, Math.round((local.duration || 0) * 1000));
        const positionMs = Math.round((local.currentTime || 0) * 1000);
        const playing = Boolean(local.playing);
        const playingChanged = snapshot.queue.playing !== playing;
        snapshot = { ...snapshot, queue: setQueuePosition({ ...snapshot.queue, playing }, positionMs, durationMs) };
        publishClock(positionMs, durationMs, playing);
        if (!playing && durationMs > 0 && positionMs >= durationMs - 120) {
          void handleEnded();
          return;
        }
        rememberHistory();
        persistSoon();
        if (playingChanged) emit();
      }
    } catch { /* keep last known clock */ }
  }, 250);
}

function applyLockScreen(track: PlayerTrack) {
  if (!local) return;
  local.setLockScreen(
    true,
    trackToLockScreenMetadata(track),
    lockScreenOptionsForQueue(snapshot.queue, local.supportsTrackSkip),
  );
}

async function loadLocal(track: PlayerTrack, positionMs: number, autoplay: boolean) {
  const uri = track.uri || track.previewUrl;
  if (!uri) {
    error = { message: "This track has no playable audio file.", retryable: true };
    snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, false) };
    emit();
    return;
  }
  externalAudioClaim?.();
  await ensureBackgroundAudioMode();
  releaseLocal();
  pauseYoutube();
  youtubeActive = false;
  local = createBackgroundLocalPlayer(
    uri,
    (command) => {
      if (command === "next") {
        void skipNext();
      } else {
        const posSec = local?.currentTime ?? snapshot.queue.positionMs / 1000;
        if (previousShouldRestart(posSec, snapshot.queue.index)) {
          void seekPlayback(0);
        } else {
          void skipPrevious();
        }
      }
    },
    {
      onEnded: () => {
        if (currentTrack(snapshot.queue)?.id === track.id) {
          void handleEnded();
        }
      },
      onPlayingChange: (nowPlaying) => {
        const active = currentTrack(snapshot.queue);
        if (!active || active.id !== track.id) return;
        if (snapshot.queue.playing === nowPlaying) return;
        snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, nowPlaying) };
        publishClock(snapshot.queue.positionMs, snapshot.queue.durationMs, nowPlaying);
        if (nowPlaying) startTicker();
        else stopTicker();
        emit();
      },
    },
  );
  if (!local) {
    error = { message: "The audio player could not open this file.", retryable: true };
    snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, false) };
    emit();
    return;
  }
  applyLockScreen(track);
  if (positionMs > 0) {
    try { await local.seekTo(positionMs / 1000); } catch { /* seek after load */ }
  }
  if (autoplay) {
    try { local.play(); } catch { /* native player may already be released */ }
  }
  snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, autoplay) };
  error = null;
  if (autoplay) startTicker();
  else stopTicker();
}

function loadYoutube(track: PlayerTrack, positionMs: number, autoplay: boolean, forceSeek = false, allowResumeSeek = true) {
  releaseLocal();
  stopNeuralSafe();
  stopMusic();
  youtubeActive = Boolean(track.videoId);
  // Resuming a paused video must not re-seek: an extra seekTo restarts buffering.
  if (forceSeek || (allowResumeSeek && positionMs > 0)) {
    try { youtube?.seek(Math.max(0, positionMs) / 1000); } catch { /* player may not be ready */ }
  }
  if (autoplay) {
    try { youtube?.play(); } catch { /* player may not be ready */ }
  } else {
    pauseYoutube();
  }
  snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, autoplay) };
  error = null;
  if (autoplay) startTicker();
  else stopTicker();
}

async function activateCurrent(autoplay: boolean, positionMs?: number, forceSeek = false) {
  if (autoplay) revealPlayerBar();
  const track = currentTrack(snapshot.queue);
  if (!track) {
    releaseLocal();
    pauseYoutube();
    youtubeActive = false;
    stopTicker();
    emit();
    return;
  }
  const resume = positionMs ?? snapshot.queue.positionMs ?? historyPosition(snapshot.history, track.id);
  snapshot = { ...snapshot, queue: setQueuePosition(snapshot.queue, resume, track.durationMs ?? snapshot.queue.durationMs) };
  const sameTrack = track.id === lastTrackId;
  lastTrackId = track.id;
  // Repeat-one restarts the same track through here; keep the known duration when the
  // track itself carries none (or 0) so the beat-sync time and length stay readable.
  const trackDurationMs = track.durationMs && track.durationMs > 0 ? track.durationMs : 0;
  const knownDurationMs = trackDurationMs || (sameTrack ? snapshot.queue.durationMs : 0) || track.durationMs || snapshot.queue.durationMs;
  resetClock(resume, knownDurationMs, autoplay);
  rememberHistory();
  persistSoon(true);
  if (track.source === "youtube") loadYoutube(track, resume, autoplay, forceSeek);
  else await loadLocal(track, resume, autoplay);
  emit();
}

async function handleEnded() {
  const prevId = currentTrack(snapshot.queue)?.id ?? null;
  snapshot = { ...snapshot, queue: advanceOnEnd(snapshot.queue) };
  const next = currentTrack(snapshot.queue);
  if (!snapshot.queue.playing || !next) {
    snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, false) };
    stopTicker();
    persistSoon(true);
    emit();
    return;
  }
  await activateCurrent(true, 0, next.id === prevId);
}

export async function hydratePlayer() {
  if (hydrated) return runtimeState();
  snapshot = restorePaused(await loadPlayerSnapshot());
  hydrated = true;
  emit();
  return runtimeState();
}

export function registerYoutubeBridge(bridge: YoutubeBridge | null) {
  youtube = bridge;
}

/**
 * Tracks whether the full-screen studio overlay is currently visible.
 * Never stops or pauses active playback — the global player host stays mounted.
 */
export function setStudioVisible(visible: boolean) {
  if (studioVisible === visible) return;
  studioVisible = visible;
  emit();
}

let lastHistoryAt = 0;
const HISTORY_WRITE_MS = 5000;

/**
 * YouTube reports its clock about every 400ms. Routine ticks only update the
 * in-memory snapshot and the playback clock (which the scrubber subscribes to).
 * The full player store is only re-emitted when something structural changes
 * (playing state, duration, or an error clearing), so the studio tree is not
 * re-rendered on every tick. History and disk saves are throttled to ~5s.
 */
export function reportYoutubeTick(timeSec: number, durationSec: number, playing: boolean | null, state?: number) {
  const track = currentTrack(snapshot.queue);
  if (!track || track.source !== "youtube") return;
  const nextPlaying = playing === null ? snapshot.queue.playing : playing;
  let structural = snapshot.queue.playing !== nextPlaying;
  if (playing === true) {
    if (error !== null) structural = true;
    error = null;
    if (track.videoId) skippedYoutubeIds.delete(track.videoId);
  }
  const nextPos = timeSec > 0 || playing === false ? Math.round(timeSec * 1000) : snapshot.queue.positionMs;
  const nextDur = durationSec > 0 ? Math.round(durationSec * 1000) : snapshot.queue.durationMs;
  if (Math.abs(nextDur - snapshot.queue.durationMs) > 500) structural = true;
  snapshot = {
    ...snapshot,
    queue: setQueuePosition({ ...snapshot.queue, playing: nextPlaying }, nextPos, nextDur),
  };
  // The beat clock follows YouTube (the master). Buffering (3) freezes it; a tick
  // hidden by the command grace window keeps following the last known motion.
  // Buffering (3), cued (5), unstarted (-1), paused (2) and ended (0) freeze the clock.
  const masterStatus = youtubeClockStatus(state, playing, snapshot.queue.playing);
  publishMasterClock(snapshot.queue.positionMs, snapshot.queue.durationMs, masterStatus);
  if (nextPlaying) startTicker();
  else if (playing === false) stopTicker();
  const now = Date.now();
  if (structural || now - lastHistoryAt >= HISTORY_WRITE_MS) {
    lastHistoryAt = now;
    rememberHistory();
  }
  persistSoon();
  if (structural) emit();
}

export async function reportYoutubeEnded() {
  const track = currentTrack(snapshot.queue);
  if (!track || track.source !== "youtube") return;
  await handleEnded();
}

export function reportYoutubeError(message: string, retryable = true) {
  error = { message, retryable };
  snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, false) };
  stopTicker();
  emit();
}

export async function handleYoutubeError(
  code: number,
  messages: { unplayable: string; transient: string },
): Promise<"skipped" | "exhausted" | "transient"> {
  const track = currentTrack(snapshot.queue);
  if (!YOUTUBE_EMBED_BLOCKED.has(code)) {
    reportYoutubeError(messages.transient, true);
    return "transient";
  }
  if (track?.videoId) skippedYoutubeIds.add(track.videoId);
  const items = snapshot.queue.items;
  const start = snapshot.queue.index;
  for (let offset = 1; offset < items.length; offset += 1) {
    const candidateIndex = (start + offset) % items.length;
    const candidate = items[candidateIndex];
    if (!candidate) continue;
    if (candidate.source !== "youtube" || !candidate.videoId || !skippedYoutubeIds.has(candidate.videoId)) {
      snapshot = {
        ...snapshot,
        queue: {
          ...snapshot.queue,
          index: candidateIndex,
          orderPos: Math.max(0, snapshot.queue.order.indexOf(candidateIndex)),
          positionMs: 0,
          durationMs: candidate.durationMs ?? 0,
          playing: true,
        },
      };
      await activateCurrent(true, 0);
      return "skipped";
    }
  }
  reportYoutubeError(messages.unplayable, false);
  return "exhausted";
}

export async function retryCurrentPlayback() {
  const track = currentTrack(snapshot.queue);
  if (!track) return;
  revealPlayerBar();
  error = null;
  if (track.videoId) skippedYoutubeIds.delete(track.videoId);
  if (track.source === "youtube") {
    snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, true) };
    emit();
    try { youtube?.reload?.(); } catch { /* reload fallback */ }
    try { youtube?.play(); } catch { /* play after reload */ }
    startTicker();
    return;
  }
  await activateCurrent(true, snapshot.queue.positionMs);
}

export async function playTracks(tracks: PlayerTrack[], startIndex = 0, resumeMs = 0) {
  skippedYoutubeIds.clear();
  error = null;
  snapshot = { ...snapshot, queue: playNow(snapshot.queue, tracks, startIndex) };
  await activateCurrent(true, resumeMs);
}

export async function playTrackNow(track: PlayerTrack, resumeMs = 0) {
  await playTracks([track], 0, resumeMs);
}

export function enqueueNext(track: PlayerTrack) {
  const wasEmpty = snapshot.queue.items.length === 0;
  snapshot = { ...snapshot, queue: playNextInQueue(snapshot.queue, track) };
  persistSoon(true);
  if (wasEmpty) {
    skippedYoutubeIds.clear();
    error = null;
    void activateCurrent(true, 0);
    return;
  }
  emit();
}

export function enqueueLast(track: PlayerTrack) {
  const wasEmpty = snapshot.queue.items.length === 0;
  const next = addToQueue(snapshot.queue, track);
  snapshot = { ...snapshot, queue: wasEmpty ? { ...next, playing: false } : next };
  persistSoon(true);
  emit();
}

export async function togglePlay() {
  const track = currentTrack(snapshot.queue);
  if (!track) return;
  if (snapshot.queue.playing) {
    await pausePlayback();
    return;
  }
  error = null;
  revealPlayerBar();
  if (track.source === "youtube") {
    loadYoutube(track, snapshot.queue.positionMs, true, false, false);
    publishYoutubeClock(snapshot.queue.positionMs, snapshot.queue.durationMs, "playing");
    emit();
    return;
  }
  if (!local) {
    await activateCurrent(true, snapshot.queue.positionMs);
    return;
  }
  externalAudioClaim?.();
  await ensureBackgroundAudioMode();
  applyLockScreen(track);
  try { local.play(); } catch { /* native player may already be released */ }
  snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, true) };
  publishClock(snapshot.queue.positionMs, snapshot.queue.durationMs, true);
  startTicker();
  persistSoon(true);
  emit();
}

export async function pausePlayback() {
  const track = currentTrack(snapshot.queue);
  if (track?.source === "youtube") pauseYoutube();
  try { local?.pause(); } catch { /* already paused */ }
  snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, false) };
  if (track?.source === "youtube") publishYoutubeClock(snapshot.queue.positionMs, snapshot.queue.durationMs, "paused");
  else publishClock(snapshot.queue.positionMs, snapshot.queue.durationMs, false);
  rememberHistory();
  persistSoon(true);
  stopTicker();
  emit();
}

export async function seekPlayback(positionMs: number, allowSeekAhead = true) {
  const track = currentTrack(snapshot.queue);
  const clamped = Math.max(0, Math.round(positionMs));
  snapshot = { ...snapshot, queue: setQueuePosition(snapshot.queue, clamped) };
  if (track?.source === "youtube") publishYoutubeClockSeek(snapshot.queue.positionMs, snapshot.queue.durationMs, snapshot.queue.playing);
  else publishClockSeek(snapshot.queue.positionMs, snapshot.queue.durationMs, snapshot.queue.playing);
  emit();
  if (track?.source === "youtube") {
    try { youtube?.seek(clamped / 1000, allowSeekAhead); } catch { /* player may not be ready */ }
  } else if (allowSeekAhead) {
    try { await local?.seekTo(clamped / 1000); } catch { /* seek may fail before load */ }
  }
  if (allowSeekAhead) persistSoon(true);
}

export async function skipNext() {
  error = null;
  snapshot = { ...snapshot, queue: goNext(snapshot.queue) };
  await activateCurrent(snapshot.queue.playing, 0);
}

export async function skipPrevious() {
  error = null;
  const result = goPrevious(snapshot.queue);
  snapshot = { ...snapshot, queue: result.state };
  if (result.restart) {
    await seekPlayback(0);
    if (!snapshot.queue.playing) await togglePlay();
    return;
  }
  await activateCurrent(true, 0);
}

export function shuffleQueue() {
  snapshot = { ...snapshot, queue: toggleShuffle(snapshot.queue) };
  persistSoon(true);
  emit();
}

export function repeatQueue() {
  snapshot = { ...snapshot, queue: cycleRepeat(snapshot.queue) };
  persistSoon(true);
  emit();
}

export function moveQueueItem(from: number, to: number) {
  snapshot = { ...snapshot, queue: reorderQueue(snapshot.queue, from, to) };
  persistSoon(true);
  emit();
}

export async function dropQueueItem(at: number) {
  const removingCurrent = at === snapshot.queue.index;
  snapshot = { ...snapshot, queue: removeFromQueue(snapshot.queue, at) };
  persistSoon(true);
  if (removingCurrent) await activateCurrent(snapshot.queue.playing, 0);
  else emit();
}

/**
 * X on the global music bar: stop playback and hide the bar, but keep the queue,
 * the current index and the position, so the studio queue is still there later.
 */
export async function dismissPlayerBar() {
  const track = currentTrack(snapshot.queue);
  if (!track) return;
  rememberHistory();
  if (track.source === "youtube") {
    pauseYoutube();
    publishYoutubeClock(snapshot.queue.positionMs, snapshot.queue.durationMs, "paused");
  } else {
    publishClock(snapshot.queue.positionMs, snapshot.queue.durationMs, false);
  }
  releaseLocal();
  stopTicker();
  snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, false) };
  barDismissed = true;
  persistSoon(true);
  emit();
}

function revealPlayerBar() {
  barDismissed = false;
}

export function removeHistoryTrack(trackId: string) {
  const next = snapshot.history.filter((row) => row.track.id !== trackId);
  if (next.length === snapshot.history.length) return;
  snapshot = { ...snapshot, history: next };
  persistSoon(true);
  emit();
}

export function clearPlayerHistory() {
  if (!snapshot.history.length) return;
  snapshot = { ...snapshot, history: [] };
  persistSoon(true);
  emit();
}

export async function clearPlayerQueue() {
  revealPlayerBar();
  skippedYoutubeIds.clear();
  error = null;
  snapshot = { ...snapshot, queue: clearQueue(snapshot.queue) };
  releaseLocal();
  pauseYoutube();
  youtubeActive = false;
  stopTicker();
  persistSoon(true);
  emit();
}

export function likeCurrent() {
  const track = currentTrack(snapshot.queue);
  if (!track) return;
  snapshot = { ...snapshot, liked: toggleLiked(snapshot.liked, track) };
  persistSoon(true);
  emit();
}

export function currentLiked() {
  return isLiked(snapshot.liked, currentTrack(snapshot.queue)?.id);
}

/**
 * Hydrates saved player state on cold start without ever stopping active playback.
 */
export async function restoreStudioSession() {
  if (hydrated) return runtimeState();
  return hydratePlayer();
}

export async function resumeHistoryTrack(track: PlayerTrack, positionMs: number) {
  await playTrackNow(track, positionMs);
}

export function setPlayerError(next: PlayerError | null) {
  error = next;
  emit();
}

export function playerQueue(): QueueState {
  return snapshot.queue;
}

/** Registers hooks for the shared local audio coordinator and YouTube PiP guard. */
export function registerExternalPlayerHooks(hooks: {
  onClaimLocalAudio?: () => void;
  shouldKeepYoutubeOnBackground?: () => boolean;
}) {
  if (hooks.onClaimLocalAudio !== undefined) externalAudioClaim = hooks.onClaimLocalAudio;
  if (hooks.shouldKeepYoutubeOnBackground !== undefined) externalYoutubePauseGuard = hooks.shouldKeepYoutubeOnBackground;
}

/** Pauses Studio playback when another in-app source (chat card / listen-together) takes audio focus. */
export function pauseStudioForExternalSource() {
  const track = currentTrack(snapshot.queue);
  if (!track) return;
  if (track.source === "youtube") pauseYoutube();
  if (local) {
    try { local.pause(); } catch { /* already paused */ }
    try { local.setLockScreen(false); } catch { /* ignore */ }
  }
  if (snapshot.queue.playing) {
    snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, false) };
    if (track.source === "youtube") publishYoutubeClock(snapshot.queue.positionMs, snapshot.queue.durationMs, "paused");
    else publishClock(snapshot.queue.positionMs, snapshot.queue.durationMs, false);
    stopTicker();
    emit();
  }
}

export function bindPlayerAppState() {
  const sub = AppState.addEventListener("change", (state) => {
    const track = currentTrack(snapshot.queue);
    if (state !== "active") {
      rememberHistory();
      persistSoon(true);
      // Local/Studio tracks keep playing in the background with lock-screen controls.
      // YouTube never plays audio in the background: only stay playing when Android PiP is active.
      if (track?.source === "youtube") {
        if (externalYoutubePauseGuard?.()) return;
        pauseYoutube();
        snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, false) };
        emit();
      }
      return;
    }
    // Returning to foreground: resync local track state in case lock-screen controls changed it.
    if (track && track.source !== "youtube" && local) {
      try {
        const positionMs = Math.round((local.currentTime || 0) * 1000);
        const durationMs = Math.max(snapshot.queue.durationMs, Math.round((local.duration || 0) * 1000));
        const playing = Boolean(local.playing);
        const changed = snapshot.queue.playing !== playing || Math.abs(snapshot.queue.positionMs - positionMs) > 500;
        snapshot = { ...snapshot, queue: setQueuePosition({ ...snapshot.queue, playing }, positionMs, durationMs) };
        publishClock(positionMs, durationMs, playing);
        if (playing) startTicker();
        else stopTicker();
        if (changed) emit();
      } catch { /* ignore */ }
    }
  });
  return () => sub.remove();
}

void lastTrackId;
