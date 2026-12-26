/**
 * Background-capable local audio for Sophia Studio and shared local tracks.
 *
 * Wraps an expo-audio AudioPlaylist laid out as [silence, track, silence] so
 * Android's media notification and lock screen can show Next / Previous track
 * buttons alongside Play/Pause and scrubbing. The playlist uses loop: "single"
 * so a track ending never auto-advances into a sentinel; natural track completion
 * is detected via wrap-around or didJustFinish and reported through onEnded.
 *
 * Falls back cleanly to a single AudioPlayer (play/pause/seek on lock screen)
 * if createAudioPlaylist is unavailable.
 */

import {
  createAudioPlayer,
  createAudioPlaylist,
  setAudioModeAsync,
  type AudioLockScreenOptions,
  type AudioMetadata,
  type AudioPlayer,
  type AudioPlaylist,
} from "expo-audio";
import type { PlayerTrack, QueueState } from "./types";

export const SENTINEL_PREVIOUS = 0;
export const CURRENT_SLOT = 1;
export const SENTINEL_NEXT = 2;

export type RemoteTrackCommand = "next" | "previous";

/** Maps a playlist index to the remote command that moved playback there. */
export function remoteCommandForIndex(index: number): RemoteTrackCommand | null {
  if (index === SENTINEL_PREVIOUS) return "previous";
  if (index === SENTINEL_NEXT) return "next";
  return null;
}

/** Previous from the lock screen restarts the track after this many seconds, like the in-app button. */
export const PREVIOUS_RESTART_SEC = 3;

export function previousShouldRestart(positionSec: number, queueIndex: number): boolean {
  return positionSec > PREVIOUS_RESTART_SEC || queueIndex <= 0;
}

/**
 * Decides whether a trackChanged event is a real remote command.
 * Programmatic re-centring (loading, or returning to the middle slot after a
 * command) is ignored until the playlist reports the middle slot again.
 */
export function classifyTrackChange(
  currentIndex: number,
  programmatic: boolean,
): { command: RemoteTrackCommand | null; programmaticDone: boolean } {
  if (currentIndex === CURRENT_SLOT) return { command: null, programmaticDone: true };
  if (programmatic) return { command: null, programmaticDone: false };
  return { command: remoteCommandForIndex(currentIndex), programmaticDone: false };
}

/**
 * Detects natural end of a track when the underlying AudioPlaylist runs with
 * loop: "single" (ExoPlayer wraps currentTime back near 0 instead of stopping).
 */
export function detectTrackWrapEnd(
  prevPositionSec: number,
  nextPositionSec: number,
  durationSec: number,
  didJustFinish?: boolean,
): boolean {
  if (didJustFinish) return true;
  if (durationSec <= 1.2) return false;
  return prevPositionSec >= durationSec - 0.75 && nextPositionSec < 0.85;
}

export type LockScreenMetadata = AudioMetadata;
export type LockScreenControls = AudioLockScreenOptions;

export function trackToLockScreenMetadata(
  track: Pick<PlayerTrack, "title" | "artist" | "artworkUrl">,
  albumTitle = "Sophia Studio",
): LockScreenMetadata {
  return {
    title: track.title || "Sophia",
    artist: track.artist || "Sophia Studio",
    albumTitle,
    ...(track.artworkUrl ? { artworkUrl: track.artworkUrl } : {}),
  };
}

export function lockScreenOptionsForQueue(
  queue: Pick<QueueState, "items" | "orderPos" | "repeat">,
  supportsTrackSkip: boolean,
): LockScreenControls {
  const hasMultiple = queue.items.length > 1;
  const canSkip = supportsTrackSkip && hasMultiple;
  return {
    showNextTrack: canSkip,
    showPreviousTrack: canSkip,
    showSeekForward: true,
    showSeekBackward: true,
  };
}

/**
 * Re-asserts background-capable audio mode for music playback.
 * Calls, voice notes, studio mic and legacy players reset setAudioModeAsync
 * without shouldPlayInBackground, so every local music load or resume calls this.
 */
export async function ensureBackgroundAudioMode(): Promise<void> {
  await setAudioModeAsync({
    playsInSilentMode: true,
    allowsRecording: false,
    shouldPlayInBackground: true,
    interruptionMode: "doNotMix",
  }).catch(() => undefined);
}

export type BackgroundLocalPlayer = {
  readonly currentTime: number;
  readonly duration: number;
  readonly playing: boolean;
  readonly supportsTrackSkip: boolean;
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number) => Promise<void>;
  release: () => void;
  setLockScreen: (active: boolean, metadata?: LockScreenMetadata, options?: LockScreenControls) => void;
  updateLockScreen: (metadata: LockScreenMetadata) => void;
};

function silenceAsset(): number | null {
  try {
    return require("../../assets/sounds/silence.wav") as number;
  } catch {
    return null;
  }
}

function wrapSinglePlayer(
  uri: string,
  callbacks: { onEnded?: () => void; onPlayingChange?: (playing: boolean) => void },
): BackgroundLocalPlayer | null {
  let player: AudioPlayer;
  try {
    player = createAudioPlayer({ uri }, { updateInterval: 250 });
  } catch {
    try {
      player = createAudioPlayer(uri);
    } catch {
      return null;
    }
  }
  let released = false;
  let lastPlaying = false;
  let endedFired = false;

  try {
    player.addListener("playbackStatusUpdate", (status) => {
      if (released) return;
      const nowPlaying = Boolean(status.playing);
      if (nowPlaying !== lastPlaying) {
        lastPlaying = nowPlaying;
        callbacks.onPlayingChange?.(nowPlaying);
      }
      if (status.didJustFinish && !endedFired) {
        endedFired = true;
        callbacks.onEnded?.();
      }
    });
  } catch { /* events unavailable */ }

  return {
    get currentTime() {
      try { return player.currentTime || 0; } catch { return 0; }
    },
    get duration() {
      try { return player.duration || 0; } catch { return 0; }
    },
    get playing() {
      try { return Boolean(player.playing); } catch { return false; }
    },
    supportsTrackSkip: false,
    play: () => {
      endedFired = false;
      try { player.play(); } catch { /* released */ }
    },
    pause: () => {
      try { player.pause(); } catch { /* released */ }
    },
    seekTo: async (seconds: number) => {
      endedFired = false;
      try { await player.seekTo(seconds); } catch { /* seek before load */ }
    },
    release: () => {
      released = true;
      try { player.clearLockScreenControls(); } catch { /* ignore */ }
      try { player.pause(); } catch { /* ignore */ }
      try { player.remove(); } catch { /* ignore */ }
    },
    setLockScreen: (active, metadata, options) => {
      try {
        player.setActiveForLockScreen(active, metadata, {
          ...options,
          showNextTrack: false,
          showPreviousTrack: false,
        });
      } catch { /* unsupported */ }
    },
    updateLockScreen: (metadata) => {
      try { player.updateLockScreenMetadata(metadata); } catch { /* unsupported */ }
    },
  };
}

export function createBackgroundLocalPlayer(
  uri: string,
  onRemoteCommand: (command: RemoteTrackCommand) => void,
  callbacks: { onEnded?: () => void; onPlayingChange?: (playing: boolean) => void } = {},
): BackgroundLocalPlayer | null {
  let list: AudioPlaylist;
  try {
    const silence = silenceAsset();
    if (silence === null) return wrapSinglePlayer(uri, callbacks);
    list = createAudioPlaylist({ sources: [silence, { uri }, silence], updateInterval: 250, loop: "single" });
  } catch {
    return wrapSinglePlayer(uri, callbacks);
  }
  let released = false;
  let programmatic = true;
  let lastPositionSec = 0;
  let lastPlaying = false;
  let wantPlay = false;
  let endedFired = false;

  const recenter = () => {
    if (released) return;
    programmatic = true;
    try { list.skipTo(CURRENT_SLOT); } catch { /* not ready */ }
    // If the event never arrives (already centred), stop suppressing later.
    setTimeout(() => {
      if (!released && list.currentIndex === CURRENT_SLOT) programmatic = false;
    }, 600);
  };

  recenter();

  try {
    list.addListener("trackChanged", ({ currentIndex }) => {
      if (released) return;
      const result = classifyTrackChange(currentIndex, programmatic);
      if (currentIndex === CURRENT_SLOT) {
        programmatic = false;
        if (wantPlay && !list.playing) {
          try { list.play(); } catch { /* ignore */ }
        }
        return;
      }
      if (!result.command) {
        // Programmatic move landed on a sentinel (e.g. skip before prepare): try again.
        recenter();
        return;
      }
      try { list.pause(); } catch { /* ignore */ }
      recenter();
      onRemoteCommand(result.command);
    });
  } catch { /* events unavailable */ }

  try {
    list.addListener("playlistStatusUpdate", (status) => {
      if (released) return;
      if (list.currentIndex !== CURRENT_SLOT) return;
      const nextTime = typeof status.currentTime === "number" ? status.currentTime : lastPositionSec;
      const dur = typeof status.duration === "number" ? status.duration : (list.duration || 0);
      const nowPlaying = Boolean(status.playing);
      if (nowPlaying !== lastPlaying) {
        lastPlaying = nowPlaying;
        callbacks.onPlayingChange?.(nowPlaying);
      }
      if (!endedFired && detectTrackWrapEnd(lastPositionSec, nextTime, dur, status.didJustFinish)) {
        endedFired = true;
        try { list.pause(); } catch { /* ignore */ }
        callbacks.onEnded?.();
      }
      lastPositionSec = nextTime;
    });
  } catch { /* ignore */ }

  return {
    get currentTime() {
      try {
        if (list.currentIndex !== CURRENT_SLOT) return lastPositionSec;
        return list.currentTime || 0;
      } catch { return lastPositionSec; }
    },
    get duration() {
      try { return list.duration || 0; } catch { return 0; }
    },
    get playing() {
      try { return Boolean(list.playing) && list.currentIndex === CURRENT_SLOT; } catch { return false; }
    },
    supportsTrackSkip: true,
    play: () => {
      wantPlay = true;
      endedFired = false;
      try {
        if (list.currentIndex !== CURRENT_SLOT) recenter();
        list.play();
      } catch { /* released */ }
    },
    pause: () => {
      wantPlay = false;
      try { list.pause(); } catch { /* released */ }
    },
    seekTo: async (seconds: number) => {
      endedFired = false;
      try {
        if (list.currentIndex !== CURRENT_SLOT) recenter();
        await list.seekTo(seconds);
        lastPositionSec = seconds;
      } catch { /* seek before load */ }
    },
    release: () => {
      released = true;
      try { list.clearLockScreenControls(); } catch { /* ignore */ }
      try { list.pause(); } catch { /* ignore */ }
      try { list.destroy(); } catch { /* ignore */ }
    },
    setLockScreen: (active, metadata, options) => {
      try { list.setActiveForLockScreen(active, metadata, options); } catch { /* unsupported */ }
    },
    updateLockScreen: (metadata) => {
      try { list.updateLockScreenMetadata(metadata); } catch { /* unsupported */ }
    },
  };
}
