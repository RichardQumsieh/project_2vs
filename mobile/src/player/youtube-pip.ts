/**
 * YouTube Picture-in-Picture (PiP) coordinator.
 *
 * YouTube Developer Policies III.I.9 forbid playing audio from a hidden or
 * backgrounded player, and Required Minimum Functionality requires at least a
 * 200x200 px visible embed. On Android, we arm a square (1:1) PiP window
 * sharing SophiaCallPip's activity callbacks (with calls always taking
 * priority). Whenever the app leaves the foreground without entering PiP
 * (iOS, screen lock, PiP disabled, or PiP dismissed), YouTube pauses.
 */

import { Platform } from "react-native";
import { configureMediaPictureInPicture, subscribeCallEvents } from "../call-native";
import { registerExternalPlayerHooks } from "./player-runtime";

/** Pure policy decision: when should Android auto-enter square PiP for YouTube? */
export function shouldEnableYoutubePip(input: {
  platform: string;
  youtubePlaying: boolean;
  miniVideoHidden: boolean;
  callActive: boolean;
}): boolean {
  return (
    input.platform === "android" &&
    input.youtubePlaying &&
    !input.miniVideoHidden &&
    !input.callActive
  );
}

/** Pure policy decision: may YouTube stay playing when AppState leaves "active"? */
export function shouldKeepYoutubeOnBackground(input: {
  platform: string;
  mediaPipActive: boolean;
  mediaPipArmed: boolean;
}): boolean {
  if (input.platform !== "android") return false;
  return input.mediaPipActive || input.mediaPipArmed;
}

type PipListener = (active: boolean) => void;

let mediaPipActive = false;
let mediaPipArmed = false;
let bgVerifyTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<PipListener>();

function emitPip() {
  for (const fn of listeners) fn(mediaPipActive);
}

export function isYoutubePipActive(): boolean {
  return mediaPipActive;
}

export function subscribeYoutubePip(listener: PipListener): () => void {
  listeners.add(listener);
  listener(mediaPipActive);
  return () => {
    listeners.delete(listener);
  };
}

export function syncYoutubePipConfig(input: {
  youtubePlaying: boolean;
  miniVideoHidden: boolean;
  callActive: boolean;
}) {
  const enable = shouldEnableYoutubePip({
    platform: Platform.OS,
    youtubePlaying: input.youtubePlaying,
    miniVideoHidden: input.miniVideoHidden,
    callActive: input.callActive,
  });
  mediaPipArmed = enable;
  if (Platform.OS === "android") {
    // 1:1 square aspect ratio so the PiP window can meet YouTube's 200x200 px minimum.
    configureMediaPictureInPicture(enable, 1, 1);
  }
}

/**
 * Binds native PiP events and installs the background pause guard on
 * player-runtime. If Android leaves the app while media PiP is armed, gives
 * onPictureInPictureModeChanged 350ms to fire; if PiP did not activate (e.g.
 * screen locked or PiP disabled in OS settings), onPauseYoutube runs immediately.
 */
export function bindYoutubePip(onPauseYoutube: () => void): () => void {
  const clearVerify = () => {
    if (bgVerifyTimer) {
      clearTimeout(bgVerifyTimer);
      bgVerifyTimer = null;
    }
  };

  registerExternalPlayerHooks({
    shouldKeepYoutubeOnBackground: () => {
      const keep = shouldKeepYoutubeOnBackground({
        platform: Platform.OS,
        mediaPipActive,
        mediaPipArmed,
      });
      if (keep && !mediaPipActive) {
        clearVerify();
        bgVerifyTimer = setTimeout(() => {
          bgVerifyTimer = null;
          if (!mediaPipActive) onPauseYoutube();
        }, 350);
      }
      return keep;
    },
  });

  const unsub = subscribeCallEvents((event) => {
    if (event.type !== "pip") return;
    if (event.mode === "call" || event.callId) {
      // A call owns PiP; never keep YouTube playing.
      if (mediaPipActive) {
        mediaPipActive = false;
        emitPip();
      }
      return;
    }
    clearVerify();
    mediaPipActive = Boolean(event.active);
    emitPip();
    if (!event.active && event.dismissed) {
      onPauseYoutube();
    }
  });

  return () => {
    clearVerify();
    unsub();
    if (Platform.OS === "android") {
      configureMediaPictureInPicture(false, 1, 1);
    }
    mediaPipArmed = false;
    if (mediaPipActive) {
      mediaPipActive = false;
      emitPip();
    }
  };
}
