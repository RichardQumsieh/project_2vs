import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import * as SecureStore from "expo-secure-store";
import { AppState, NativeModules, Platform, Vibration } from "react-native";
import { ringAppStateAction, ringRetryDelay } from "./call-ring-policy";

/** Sophia's own synthesised sounds (scripts/synth-sounds.mjs). */
const SOURCES = {
  tap: require("../assets/sounds/ui-tap.wav"),
  send: require("../assets/sounds/ui-send.wav"),
  open: require("../assets/sounds/ui-open.wav"),
  page: require("../assets/sounds/ui-page.wav"),
  ringback: require("../assets/sounds/call-ringback.wav"),
  ringtone: require("../assets/sounds/call-ringtone.wav"),
  end: require("../assets/sounds/call-end.wav"),
} as const;

export type UiSound = "tap" | "send" | "open" | "page";
export type CallLoop = "ringback" | "ringtone";

const UI_VOLUME: Record<UiSound, number> = { tap: 0.22, send: 0.32, open: 0.3, page: 0.34 };
const SOUNDS_KEY = "sophia.sounds";

type RingerMode = "normal" | "vibrate" | "silent";
let ringer: RingerMode = "normal";
let enabled = true;
const listeners = new Set<(on: boolean) => void>();
const players = new Map<keyof typeof SOURCES, AudioPlayer>();
let loop: { kind: CallLoop; player: AudioPlayer } | null = null;
let vibrating = false;

function refreshRinger() {
  const native = NativeModules.SophiaCall as { getRingerMode?: () => Promise<RingerMode> } | undefined;
  if (Platform.OS !== "android" || !native?.getRingerMode) return;
  native.getRingerMode().then((mode) => { ringer = mode; }, () => undefined);
}

function player(name: keyof typeof SOURCES) {
  let existing = players.get(name);
  if (!existing) {
    existing = createAudioPlayer(SOURCES[name]);
    players.set(name, existing);
  }
  return existing;
}

/**
 * The call loop the current call wants, kept even while playback is paused for the background,
 * so it can be restarted when the app comes back.
 */
let wanted: CallLoop | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryCount = 0;

function clearRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  retryCount = 0;
}

function isPlaying(sound: AudioPlayer) {
  try {
    return Boolean((sound as unknown as { playing?: boolean }).playing);
  } catch {
    return false;
  }
}

/**
 * The first ring of a fresh install can arrive before the sound has finished loading, and play()
 * is then ignored. Keep asking until the player reports it is playing (bounded retries).
 */
function scheduleRetry(kind: CallLoop, sound: AudioPlayer) {
  const delay = ringRetryDelay(retryCount);
  if (retryTimer || delay === null) return;
  retryCount += 1;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (!loop || loop.kind !== kind || loop.player !== sound) return;
    if (isPlaying(sound)) return;
    try { sound.play(); } catch { /* output unavailable */ }
    scheduleRetry(kind, sound);
  }, delay);
}

function pauseLoopPlayback() {
  clearRetry();
  if (vibrating) {
    Vibration.cancel();
    vibrating = false;
  }
  const current = loop;
  loop = null;
  if (!current) return;
  try {
    current.player.pause();
    void current.player.seekTo(0).catch(() => undefined);
  } catch {
    // Already released.
  }
}

function onAppState(state: string) {
  if (state === "active") refreshRinger();
  const playing = Boolean(loop && wanted && loop.kind === wanted && isPlaying(loop.player));
  const action = ringAppStateAction(state, wanted, playing);
  if (action === "stop-playback") pauseLoopPlayback();
  else if (action === "restart" && wanted) startCallLoop(wanted, true);
}

let ready = false;
/** Preload every sound and read the saved preference; safe to call more than once. */
export function prepareSounds() {
  if (ready) return;
  ready = true;
  void SecureStore.getItemAsync(SOUNDS_KEY).then((value) => {
    if (value === "off") setEnabled(false, false);
  }, () => undefined);
  refreshRinger();
  AppState.addEventListener("change", onAppState);
  try {
    // Ring tones are preloaded too, so the very first call rings straight away.
    (["tap", "send", "open", "page", "end", "ringback", "ringtone"] as const).forEach((name) => player(name));
  } catch {
    // Sounds are decoration; never block the app on them.
  }
}

function setEnabled(next: boolean, persist: boolean) {
  enabled = next;
  listeners.forEach((listener) => listener(next));
  if (persist) void SecureStore.setItemAsync(SOUNDS_KEY, next ? "on" : "off").catch(() => undefined);
}

export function soundsEnabled() {
  return enabled;
}

export function setSoundsEnabled(next: boolean) {
  setEnabled(next, true);
}

export function subscribeSounds(listener: (on: boolean) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

let uiVibe = { muted: false, rate: 1, volume: 1 };
/** The active theme's sound personality (pitch and level of the toy UI sounds). */
export function setUiSoundVibe(next: { muted: boolean; rate: number; volume: number }) {
  uiVibe = next;
}

function fire(name: keyof typeof SOURCES, volume: number, rate = 1) {
  try {
    const sound = player(name);
    sound.volume = volume;
    try { (sound as unknown as { setPlaybackRate?: (value: number) => void }).setPlaybackRate?.(rate); } catch { /* older players */ }
    void sound.seekTo(0).catch(() => undefined);
    sound.play();
  } catch {
    // Missing audio output is fine.
  }
}

/** A short toy-like UI sound. Muted by the Sounds setting and by the phone's silent/vibrate switch. */
export function playUi(name: UiSound) {
  if (!enabled || ringer !== "normal" || uiVibe.muted) return;
  fire(name, UI_VOLUME[name] * uiVibe.volume, uiVibe.rate);
  refreshRinger();
}

/** One-shot hang-up tone, played whichever side ended the call. */
export function playCallEnd() {
  stopCallLoop();
  if (ringer === "silent") return;
  fire("end", 0.5, 1);
}

/**
 * Loop the outgoing ringback or the in-app incoming ringtone until stopCallLoop().
 * The ringtone follows the ringer switch (silent: nothing, vibrate: buzz only) and vibrates.
 */
export function startCallLoop(kind: CallLoop, restart = false) {
  wanted = kind;
  if (loop?.kind === kind && !restart && isPlaying(loop.player)) return;
  if (loop?.kind === kind && !restart && retryTimer) return;
  pauseLoopPlayback();
  refreshRinger();
  if (kind === "ringtone") {
    if (ringer === "silent") return;
    if (Platform.OS !== "web") {
      Vibration.vibrate([0, 700, 500, 700], true);
      vibrating = true;
    }
    if (ringer === "vibrate") return;
  }
  try {
    const sound = player(kind);
    sound.loop = true;
    sound.volume = kind === "ringtone" ? 0.8 : 0.45;
    void sound.seekTo(0).catch(() => undefined);
    sound.play();
    loop = { kind, player: sound };
    scheduleRetry(kind, sound);
  } catch {
    loop = null;
  }
}

export function stopCallLoop() {
  wanted = null;
  pauseLoopPlayback();
}

/** Test helper: current wanted loop. */
export function wantedCallLoop() {
  return wanted;
}
