/**
 * Single shared local audio player for non-Studio sources (chat music cards and
 * Listen Together Studio tracks) plus mutual-exclusion coordination with Studio
 * playback so two local tracks can never play at the same time.
 *
 * Keeps audio playing across chat navigation, modal minimize, and app
 * backgrounding with lock-screen controls via expo-audio.
 */

import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { ensureBackgroundAudioMode } from "./background-local-player";
import { pauseStudioForExternalSource, registerExternalPlayerHooks } from "./player-runtime";

export type SharedAudioSource = "chat" | "together";

export type SharedLocalTrack = {
  /** Unique playback instance key (e.g. "chat:<convId>:<trackId>" or "together:<sessionId>"). */
  key: string;
  source: SharedAudioSource;
  uri: string;
  title: string;
  artist?: string;
  artworkUrl?: string;
  durationSec?: number;
  initialPositionSec?: number;
  autoplay?: boolean;
  /** Optional callback to reopen the owning UI (e.g. Listen Together modal). */
  onOpen?: () => void;
  /** Optional live status callback (used by Listen Together sync). */
  onStatus?: (status: {
    currentTime: number;
    duration: number;
    playing: boolean;
    isBuffering: boolean;
    didJustFinish: boolean;
  }) => void;
};

export type SharedLocalAudioState = {
  key: string | null;
  source: SharedAudioSource | null;
  title: string;
  artist: string;
  artworkUrl?: string;
  playing: boolean;
  buffering: boolean;
  currentTime: number;
  duration: number;
  /** True while the owning full-screen modal (e.g. Listen Together) is visible. */
  modalVisible: boolean;
};

const EMPTY_STATE: SharedLocalAudioState = {
  key: null,
  source: null,
  title: "",
  artist: "",
  artworkUrl: undefined,
  playing: false,
  buffering: false,
  currentTime: 0,
  duration: 0,
  modalVisible: false,
};

type Listener = (state: SharedLocalAudioState) => void;

let state: SharedLocalAudioState = { ...EMPTY_STATE };
let player: AudioPlayer | null = null;
let onOpenHandler: (() => void) | null = null;
let onStatusHandler: SharedLocalTrack["onStatus"] | null = null;
let registeredHooks = false;
const listeners = new Set<Listener>();

function emit() {
  const snap = { ...state };
  for (const fn of listeners) fn(snap);
}

function ensureHooks() {
  if (registeredHooks) return;
  registeredHooks = true;
  registerExternalPlayerHooks({
    onClaimLocalAudio: () => {
      pauseSharedLocalAudio();
    },
  });
}

export function sharedLocalAudioState(): SharedLocalAudioState {
  return { ...state };
}

export function onSharedLocalAudio(listener: Listener): () => void {
  listeners.add(listener);
  listener(sharedLocalAudioState());
  return () => {
    listeners.delete(listener);
  };
}

function releasePlayerOnly() {
  if (!player) return;
  try { player.clearLockScreenControls(); } catch { /* ignore */ }
  try { player.pause(); } catch { /* ignore */ }
  try { player.remove(); } catch { /* ignore */ }
  player = null;
}

export function stopSharedLocalAudio(onlyKey?: string) {
  if (onlyKey && state.key !== onlyKey) return;
  releasePlayerOnly();
  onOpenHandler = null;
  onStatusHandler = null;
  state = { ...EMPTY_STATE };
  emit();
}

export function pauseSharedLocalAudio(onlyKey?: string) {
  if (onlyKey && state.key !== onlyKey) return;
  if (!player) return;
  try { player.pause(); } catch { /* ignore */ }
  try { player.setActiveForLockScreen(false); } catch { /* ignore */ }
  if (state.playing) {
    state = { ...state, playing: false };
    emit();
  }
}

export async function resumeSharedLocalAudio(onlyKey?: string) {
  if (onlyKey && state.key !== onlyKey) return;
  if (!player || !state.key) return;
  ensureHooks();
  pauseStudioForExternalSource();
  await ensureBackgroundAudioMode();
  try {
    player.setActiveForLockScreen(
      true,
      {
        title: state.title || "Sophia",
        artist: state.artist || (state.source === "together" ? "Listen Together" : "Sophia Studio"),
        albumTitle: state.source === "together" ? "Listen Together" : "Sophia Studio",
        ...(state.artworkUrl ? { artworkUrl: state.artworkUrl } : {}),
      },
      {
        showSeekForward: true,
        showSeekBackward: true,
      },
    );
  } catch { /* unsupported */ }
  try { player.play(); } catch { /* ignore */ }
  state = { ...state, playing: true };
  emit();
}

export async function toggleSharedLocalAudio(onlyKey?: string) {
  if (onlyKey && state.key !== onlyKey) return;
  if (state.playing) pauseSharedLocalAudio(onlyKey);
  else await resumeSharedLocalAudio(onlyKey);
}

export async function seekSharedLocalAudio(seconds: number, onlyKey?: string) {
  if (onlyKey && state.key !== onlyKey) return;
  if (!player) return;
  const clamped = Math.max(0, seconds);
  state = { ...state, currentTime: clamped };
  emit();
  try {
    await player.seekTo(clamped);
  } catch { /* seek before load */ }
}

export function setSharedAudioModalVisible(key: string, modalVisible: boolean) {
  if (state.key !== key) return;
  if (state.modalVisible === modalVisible) return;
  state = { ...state, modalVisible };
  emit();
}

export function openSharedAudioOwner() {
  onOpenHandler?.();
}

export async function playSharedLocalTrack(track: SharedLocalTrack): Promise<boolean> {
  ensureHooks();
  pauseStudioForExternalSource();
  await ensureBackgroundAudioMode();
  releasePlayerOnly();

  let next: AudioPlayer;
  try {
    next = createAudioPlayer({ uri: track.uri }, { updateInterval: 250 });
  } catch {
    try {
      next = createAudioPlayer(track.uri);
    } catch {
      return false;
    }
  }

  player = next;
  onOpenHandler = track.onOpen ?? null;
  onStatusHandler = track.onStatus ?? null;
  const autoplay = track.autoplay !== false;

  state = {
    key: track.key,
    source: track.source,
    title: track.title || "Sophia",
    artist: track.artist || (track.source === "together" ? "Listen Together" : "Sophia Studio"),
    artworkUrl: track.artworkUrl,
    playing: autoplay,
    buffering: false,
    currentTime: Math.max(0, track.initialPositionSec ?? 0),
    duration: Math.max(0, track.durationSec ?? 0),
    modalVisible: track.source === "together",
  };

  try {
    next.setActiveForLockScreen(
      true,
      {
        title: state.title,
        artist: state.artist,
        albumTitle: track.source === "together" ? "Listen Together" : "Sophia Studio",
        ...(track.artworkUrl ? { artworkUrl: track.artworkUrl } : {}),
      },
      {
        showSeekForward: true,
        showSeekBackward: true,
      },
    );
  } catch { /* unsupported */ }

  try {
    next.addListener("playbackStatusUpdate", (status) => {
      if (player !== next) return;
      if (!status.isLoaded) return;
      const currentTime = typeof status.currentTime === "number" ? status.currentTime : state.currentTime;
      const duration = typeof status.duration === "number" && status.duration > 0 ? status.duration : state.duration;
      const playing = Boolean(status.playing);
      const buffering = Boolean(status.isBuffering);
      const didJustFinish = Boolean(status.didJustFinish);

      state = {
        ...state,
        currentTime: didJustFinish && duration > 0 ? duration : currentTime,
        duration,
        playing: didJustFinish ? false : playing,
        buffering,
      };
      emit();
      onStatusHandler?.({ currentTime, duration, playing, isBuffering: buffering, didJustFinish });
    });
  } catch { /* events unavailable */ }

  if (track.initialPositionSec && track.initialPositionSec > 0.5) {
    try { await next.seekTo(track.initialPositionSec); } catch { /* ignore */ }
  }
  if (autoplay) {
    try { next.play(); } catch { /* ignore */ }
  }
  emit();
  return true;
}

/** Pure selector for deciding whether the global floating music controller should be visible. */
export function selectGlobalMiniPlayer(input: {
  studioVisible: boolean;
  studioTrack: { id: string; source: string; title: string; artist?: string; artworkUrl?: string } | null;
  studioPlaying: boolean;
  studioPositionMs: number;
  studioDurationMs: number;
  studioCanNext: boolean;
  studioCanPrev?: boolean;
  studioQueueCount?: number;
  /** True after X closed the bar: the studio queue is kept but the bar stays hidden until playback resumes. */
  studioBarDismissed?: boolean;
  shared: SharedLocalAudioState;
}):
  | {
      kind: "studio" | "chat" | "together";
      title: string;
      artist: string;
      artworkUrl?: string;
      playing: boolean;
      positionSec: number;
      durationSec: number;
      canNext: boolean;
      canPrev: boolean;
      queueCount: number;
      isYoutube: boolean;
    }
  | null {
  if (input.studioVisible) return null;

  // Prefer active shared audio (chat card or minimized Listen Together) if it is playing or Studio has no playing track
  if (input.shared.key && input.shared.source) {
    if (input.shared.source === "together" && input.shared.modalVisible) return null;
    if (input.shared.playing || !input.studioTrack || !input.studioPlaying) {
      return {
        kind: input.shared.source,
        title: input.shared.title,
        artist: input.shared.artist,
        artworkUrl: input.shared.artworkUrl,
        playing: input.shared.playing,
        positionSec: input.shared.currentTime,
        durationSec: input.shared.duration,
        canNext: false,
        canPrev: false,
        queueCount: 1,
        isYoutube: false,
      };
    }
  }

  // Global queue track (Studio local/neural OR playlist/Studio YouTube track).
  // Note: YouTube tracks always stay visible in the floating/PiP video window and never play audio-only in background.
  if (input.studioTrack && !input.studioBarDismissed) {
    const isYoutube = input.studioTrack.source === "youtube";
    return {
      kind: "studio",
      title: input.studioTrack.title,
      artist: input.studioTrack.artist || (isYoutube ? "YouTube" : "Sophia Studio"),
      artworkUrl: input.studioTrack.artworkUrl,
      playing: input.studioPlaying,
      positionSec: input.studioPositionMs / 1000,
      durationSec: input.studioDurationMs / 1000,
      canNext: input.studioCanNext,
      canPrev: Boolean(input.studioCanPrev ?? input.studioCanNext),
      queueCount: input.studioQueueCount ?? (input.studioCanNext ? 2 : 1),
      isYoutube,
    };
  }

  return null;
}
