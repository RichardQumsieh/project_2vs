import { setAudioModeAsync, setIsAudioActiveAsync } from "expo-audio";
import { AppState } from "react-native";
import { callInProgress } from "./call-activity";
import { neuralTransport } from "./neural-audio-player";
import { isYoutubePipActive } from "./player/youtube-pip";
import { runtimeState } from "./player/player-runtime";
import { sharedLocalAudioState } from "./player/shared-local-audio";

export type IdleAudioInputs = {
  callActive: boolean;
  queuePlaying: boolean;
  sharedPlaying: boolean;
  neuralPlaying: boolean;
  youtubePip: boolean;
};

/** Pure decision: may idle audio be released when the app leaves the foreground? */
export function shouldReleaseIdleAudio(input: IdleAudioInputs): boolean {
  return !input.callActive && !input.queuePlaying && !input.sharedPlaying && !input.neuralPlaying && !input.youtubePip;
}

function currentInputs(): IdleAudioInputs {
  let queuePlaying = false;
  let sharedPlaying = false;
  let neuralPlaying = false;
  let youtubePip = false;
  try { queuePlaying = Boolean(runtimeState().queue.playing); } catch { /* runtime not ready */ }
  try { sharedPlaying = Boolean(sharedLocalAudioState().playing); } catch { /* ignore */ }
  try { neuralPlaying = Boolean(neuralTransport().isPlaying); } catch { /* ignore */ }
  try { youtubePip = isYoutubePipActive(); } catch { /* ignore */ }
  return { callActive: callInProgress(), queuePlaying, sharedPlaying, neuralPlaying, youtubePip };
}

let released = false;
let bound = false;

/**
 * Backgrounded with nothing playing: drop background-capable audio mode (left on by music
 * playback) and deactivate the expo-audio session so no idle output stays open and rattles.
 * Background music (PR #172) and calls keep their session because they count as playing.
 */
export async function releaseIdleAudioIfSilent(): Promise<boolean> {
  if (!shouldReleaseIdleAudio(currentInputs())) return false;
  released = true;
  await setAudioModeAsync({
    playsInSilentMode: true,
    allowsRecording: false,
    shouldPlayInBackground: false,
    interruptionMode: "doNotMix",
  }).catch(() => undefined);
  // Re-check: music or a call may have started while the mode was changing.
  if (!shouldReleaseIdleAudio(currentInputs())) {
    released = false;
    await setIsAudioActiveAsync(true).catch(() => undefined);
    return false;
  }
  await setIsAudioActiveAsync(false).catch(() => undefined);
  return true;
}

export async function restoreAudioAfterIdle(): Promise<void> {
  if (!released) return;
  released = false;
  await setIsAudioActiveAsync(true).catch(() => undefined);
}

export function bindIdleAudioRelease(): () => void {
  if (bound) return () => undefined;
  bound = true;
  const sub = AppState.addEventListener("change", (state) => {
    if (state === "active") void restoreAudioAfterIdle();
    else if (state === "background") void releaseIdleAudioIfSilent();
  });
  return () => {
    bound = false;
    sub.remove();
  };
}
