import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { Directory, File, Paths } from "expo-file-system";
import { encodeWav, synthesizeAmbient } from "./presence-model";
import type { AmbientId } from "./presence-api";
import type { MusicComposition, SpatialMode } from "./music-model";

type EngineSend = (payload: Record<string, unknown>) => void;

let player: AudioPlayer | null = null;
let current: AmbientId | null = null;
let musicTitle: string | null = null;
let spatial: SpatialMode = "wide";
let ambientVol = 0.78;
let musicVol = 0.72;
let sendToEngine: EngineSend | null = null;

export function bindAmbientEngine(send: EngineSend | null) {
  sendToEngine = send;
}

function folder() {
  const directory = new Directory(Paths.cache, "sophia-ambient");
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  return directory;
}

async function uriFor(kind: AmbientId) {
  const file = new File(folder(), kind + "-v2.wav");
  if (!file.exists) {
    file.create({ overwrite: true, intermediates: true });
    await file.write(encodeWav(synthesizeAmbient(kind)));
  }
  return file.uri;
}

async function playFallback(kind: AmbientId) {
  await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => undefined);
  if (player && current === kind) {
    player.play();
    return;
  }
  stopFallback();
  const uri = await uriFor(kind);
  player = createAudioPlayer(uri);
  player.loop = true;
  player.volume = ambientVol;
  player.play();
}

function stopFallback() {
  try { player?.pause(); } catch { /* already stopped */ }
  try { player?.remove(); } catch { /* already released */ }
  player = null;
}

function emit(payload: Record<string, unknown>) {
  if (sendToEngine) {
    sendToEngine(payload);
    return true;
  }
  return false;
}

export async function playAmbient(kind: AmbientId) {
  await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => undefined);
  current = kind;
  if (!emit({ type: "playAmbient", kind, spatial, ambientVol })) {
    await playFallback(kind);
  } else {
    stopFallback();
  }
}

export function stopAmbient() {
  emit({ type: "stopAmbient" });
  stopFallback();
  current = null;
}

export function playMusic(composition: MusicComposition) {
  musicTitle = composition.title;
  emit({ type: "playMusic", composition, musicVol });
}

export function stopMusic() {
  emit({ type: "stopMusic" });
  musicTitle = null;
}

export function stopAmbientAll() {
  emit({ type: "stopAll" });
  stopFallback();
  current = null;
  musicTitle = null;
}

export function setAmbientMix(next: { ambientVol?: number; musicVol?: number; spatial?: SpatialMode }) {
  if (typeof next.ambientVol === "number") ambientVol = Math.max(0, Math.min(1, next.ambientVol));
  if (typeof next.musicVol === "number") musicVol = Math.max(0, Math.min(1, next.musicVol));
  if (next.spatial) spatial = next.spatial;
  if (player) player.volume = ambientVol;
  emit({ type: "setMix", ambientVol, musicVol, spatial });
}

export function ambientPlaying() {
  return current;
}

export function musicPlaying() {
  return musicTitle;
}

export function ambientMix() {
  return { ambientVol, musicVol, spatial };
}
