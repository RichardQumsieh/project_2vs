/**
 * Crash-proof ElevenLabs master playback via expo-file-system + expo-audio.
 * MP3 bytes stay out of the WebView synth so Android never has to decode studio
 * masters inside the ambient engine.
 */

import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { Directory, File, Paths } from "expo-file-system";
import { EncodingType, writeAsStringAsync } from "expo-file-system/legacy";
import {
  emptyTransport,
  loadTransport,
  neuralTrackFileName,
  pauseTransport,
  playTransport,
  seekTransport,
  setTransportLoop,
  setTransportVolume,
  stemMixGains,
  tickTransport,
  type NeuralTransportState,
} from "./neural-audio-model";
import type { TrackId, TrackMix } from "./music-model";

type Listener = (state: NeuralTransportState) => void;

let transport = emptyTransport();
let master: AudioPlayer | null = null;
let importPlayer: AudioPlayer | null = null;
let vocalPlayer: AudioPlayer | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;
let lastTick = 0;
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) listener(transport);
}

function setTransport(next: NeuralTransportState) {
  transport = next;
  emit();
}

export function neuralTransport() {
  return transport;
}

export function onNeuralTransport(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function tracksFolder() {
  const directory = new Directory(Paths.document, "sophia-tracks");
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  return directory;
}

function releasePlayer(player: AudioPlayer | null) {
  if (!player) return;
  try { player.pause(); } catch { /* already stopped */ }
  try { player.remove(); } catch { /* already released */ }
}

function stopTicker() {
  if (ticker) clearInterval(ticker);
  ticker = null;
}

function startTicker() {
  stopTicker();
  lastTick = Date.now();
  ticker = setInterval(() => {
    const now = Date.now();
    const delta = now - lastTick;
    lastTick = now;
    try {
      if (master && typeof master.currentTime === "number") {
        const durationMs = Math.max(transport.durationMs, Math.round((master.duration || 0) * 1000));
        const positionMs = Math.round((master.currentTime || 0) * 1000);
        const playing = Boolean(master.playing);
        if (!playing && transport.loop && durationMs > 0 && positionMs >= durationMs - 80) {
          void master.seekTo(0).catch(() => undefined);
          try { master.play(); } catch { /* native player may already be released */ }
          setTransport({ ...transport, durationMs, positionMs: 0, isPlaying: true });
          return;
        }
        setTransport({ ...transport, durationMs: durationMs || transport.durationMs, positionMs, isPlaying: playing });
        return;
      }
    } catch { /* keep the UI clock moving if native status fails */ }
    setTransport(tickTransport(transport, delta));
  }, 200);
}

async function ensureAudioMode() {
  await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => undefined);
}

function makePlayer(uri: string): AudioPlayer | null {
  try {
    return createAudioPlayer({ uri }, { updateInterval: 200 });
  } catch {
    try { return createAudioPlayer(uri); } catch { return null; }
  }
}

export async function writeNeuralMp3(trackId: string, audioBase64: string): Promise<string> {
  const file = new File(tracksFolder(), neuralTrackFileName(trackId));
  if (!file.exists) file.create({ overwrite: true, intermediates: true });
  await writeAsStringAsync(file.uri, audioBase64, { encoding: EncodingType.Base64 });
  return file.uri;
}

export async function neuralFileExists(uri: string | null | undefined): Promise<boolean> {
  if (!uri) return false;
  try {
    const file = new File(uri);
    return file.exists;
  } catch {
    return false;
  }
}

export async function loadNeuralMaster(input: { trackId: string; uri?: string | null; audioBase64?: string | null; durationMs?: number }): Promise<string | null> {
  try {
    await ensureAudioMode();
    let uri = input.uri ?? null;
    if ((!uri || !(await neuralFileExists(uri))) && input.audioBase64) {
      uri = await writeNeuralMp3(input.trackId, input.audioBase64);
    }
    if (!uri) return null;
    releasePlayer(master);
    master = makePlayer(uri);
    if (!master) return null;
    master.loop = transport.loop;
    master.volume = transport.volume;
    const durationMs = input.durationMs && input.durationMs > 0 ? input.durationMs : Math.round((master.duration || 0) * 1000);
    setTransport(loadTransport(transport, { uri, trackId: input.trackId, durationMs }));
    return uri;
  } catch {
    return null;
  }
}

export async function playNeuralMaster() {
  if (!master || !transport.loaded) return;
  try {
    await ensureAudioMode();
    master.play();
    setTransport(playTransport(transport));
    startTicker();
  } catch {
    setTransport(pauseTransport(transport));
  }
}

export function pauseNeuralMaster() {
  try { master?.pause(); } catch { /* already paused */ }
  try { importPlayer?.pause(); } catch { /* already paused */ }
  try { vocalPlayer?.pause(); } catch { /* already paused */ }
  stopTicker();
  setTransport(pauseTransport(transport));
}

export async function seekNeuralMaster(positionMs: number) {
  const next = seekTransport(transport, positionMs);
  setTransport(next);
  try { await master?.seekTo(next.positionMs / 1000); } catch { /* seek may fail before load */ }
}

export function setNeuralLoop(loop: boolean) {
  setTransport(setTransportLoop(transport, loop));
  try { if (master) master.loop = loop; } catch { /* native player may already be released */ }
}

export function setNeuralVolume(volume: number) {
  setTransport(setTransportVolume(transport, volume));
  try { if (master) master.volume = transport.volume; } catch { /* native player may already be released */ }
}

export async function syncNeuralStems(input: {
  mixer: Record<TrackId, TrackMix>;
  importUri?: string | null;
  vocalUri?: string | null;
  playing: boolean;
}) {
  const gains = stemMixGains({ mixer: input.mixer, hasImport: Boolean(input.importUri), hasVocal: Boolean(input.vocalUri) });
  const sync = async (current: AudioPlayer | null, uri: string | null | undefined, volume: number) => {
    if (!uri || volume <= 0.001 || !input.playing) {
      try { current?.pause(); } catch { /* already paused */ }
      return current;
    }
    let player = current;
    if (!player) player = makePlayer(uri);
    if (!player) return null;
    try {
      player.volume = volume;
      player.loop = transport.loop;
      player.play();
    } catch { /* keep going if a stem fails */ }
    return player;
  };
  importPlayer = await sync(importPlayer, input.importUri, gains.import);
  vocalPlayer = await sync(vocalPlayer, input.vocalUri, gains.vocal);
  setNeuralVolume(gains.master);
}

export function stopNeuralPlayback() {
  pauseNeuralMaster();
  releasePlayer(master);
  releasePlayer(importPlayer);
  releasePlayer(vocalPlayer);
  master = null;
  importPlayer = null;
  vocalPlayer = null;
  setTransport({ ...emptyTransport(), loop: transport.loop, volume: transport.volume });
}

export function neuralMasterUri() {
  return transport.uri;
}
