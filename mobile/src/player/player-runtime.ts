/**
 * Single studio player. Local MP3s use expo-audio. YouTube uses the global
 * WebView bridge. Only one source plays at a time, and playback persists across
 * navigation and entering/leaving the studio.
 */

import { AppState } from "react-native";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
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
};

let snapshot: PlayerSnapshot = emptySnapshot();
let error: PlayerError | null = null;
let youtubeActive = false;
let studioVisible = false;
let hydrated = false;
let local: AudioPlayer | null = null;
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
  return { ...snapshot, error, youtubeActive, studioVisible };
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
  try { local.pause(); } catch { /* already stopped */ }
  try { local.remove(); } catch { /* already released */ }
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
        snapshot = { ...snapshot, queue: setQueuePosition({ ...snapshot.queue, playing }, positionMs, durationMs) };
        if (!playing && durationMs > 0 && positionMs >= durationMs - 120) {
          void handleEnded();
          return;
        }
        rememberHistory();
        persistSoon();
        emit();
      }
    } catch { /* keep last known clock */ }
  }, 250);
}

async function ensureAudioMode() {
  await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => undefined);
}

function makeLocal(uri: string): AudioPlayer | null {
  try { return createAudioPlayer({ uri }, { updateInterval: 250 }); }
  catch {
    try { return createAudioPlayer(uri); } catch { return null; }
  }
}

async function loadLocal(track: PlayerTrack, positionMs: number, autoplay: boolean) {
  const uri = track.uri || track.previewUrl;
  if (!uri) {
    error = { message: "This track has no playable audio file.", retryable: true };
    snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, false) };
    emit();
    return;
  }
  await ensureAudioMode();
  releaseLocal();
  pauseYoutube();
  youtubeActive = false;
  local = makeLocal(uri);
  if (!local) {
    error = { message: "The audio player could not open this file.", retryable: true };
    snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, false) };
    emit();
    return;
  }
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

function loadYoutube(track: PlayerTrack, positionMs: number, autoplay: boolean, forceSeek = false) {
  releaseLocal();
  stopNeuralSafe();
  stopMusic();
  youtubeActive = Boolean(track.videoId);
  if (positionMs > 0 || forceSeek) {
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
  lastTrackId = track.id;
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

export function reportYoutubeTick(timeSec: number, durationSec: number, playing: boolean | null) {
  const track = currentTrack(snapshot.queue);
  if (!track || track.source !== "youtube") return;
  const nextPlaying = playing === null ? snapshot.queue.playing : playing;
  if (playing === true) {
    error = null;
    if (track.videoId) skippedYoutubeIds.delete(track.videoId);
  }
  const nextPos = timeSec > 0 || playing === false ? Math.round(timeSec * 1000) : snapshot.queue.positionMs;
  const nextDur = durationSec > 0 ? Math.round(durationSec * 1000) : snapshot.queue.durationMs;
  snapshot = {
    ...snapshot,
    queue: setQueuePosition({ ...snapshot.queue, playing: nextPlaying }, nextPos, nextDur),
  };
  if (nextPlaying) startTicker();
  else if (playing === false) stopTicker();
  rememberHistory();
  persistSoon();
  emit();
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
  if (track.source === "youtube") {
    loadYoutube(track, snapshot.queue.positionMs, true);
    emit();
    return;
  }
  if (!local) {
    await activateCurrent(true, snapshot.queue.positionMs);
    return;
  }
  try { local.play(); } catch { /* native player may already be released */ }
  snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, true) };
  startTicker();
  persistSoon(true);
  emit();
}

export async function pausePlayback() {
  const track = currentTrack(snapshot.queue);
  if (track?.source === "youtube") pauseYoutube();
  try { local?.pause(); } catch { /* already paused */ }
  snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, false) };
  rememberHistory();
  persistSoon(true);
  stopTicker();
  emit();
}

export async function seekPlayback(positionMs: number, allowSeekAhead = true) {
  const track = currentTrack(snapshot.queue);
  const clamped = Math.max(0, Math.round(positionMs));
  snapshot = { ...snapshot, queue: setQueuePosition(snapshot.queue, clamped) };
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

export async function clearPlayerQueue() {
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

export function bindPlayerAppState() {
  const sub = AppState.addEventListener("change", (state) => {
    if (state !== "active") {
      rememberHistory();
      persistSoon(true);
      const track = currentTrack(snapshot.queue);
      if (track?.source === "youtube") {
        pauseYoutube();
        snapshot = { ...snapshot, queue: setQueuePlaying(snapshot.queue, false) };
        emit();
      }
    }
  });
  return () => sub.remove();
}

void lastTrackId;
