import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { Directory, File, Paths } from "expo-file-system";
import { encodeWav, synthesizeAmbient } from "./presence-model";
import type { AmbientId } from "./presence-api";

let player: AudioPlayer | null = null;
let current: AmbientId | null = null;

function folder() {
  const directory = new Directory(Paths.cache, "sophia-ambient");
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  return directory;
}

async function uriFor(kind: AmbientId) {
  const file = new File(folder(), kind + ".wav");
  if (!file.exists) {
    file.create({ overwrite: true, intermediates: true });
    await file.write(encodeWav(synthesizeAmbient(kind)));
  }
  return file.uri;
}

export async function playAmbient(kind: AmbientId) {
  await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => undefined);
  if (player && current === kind) {
    player.play();
    return;
  }
  stopAmbient();
  const uri = await uriFor(kind);
  player = createAudioPlayer(uri);
  player.loop = true;
  player.play();
  current = kind;
}

export function stopAmbient() {
  try { player?.pause(); } catch { /* already stopped */ }
  try { player?.remove(); } catch { /* already released */ }
  player = null;
  current = null;
}

export function ambientPlaying() {
  return current;
}
