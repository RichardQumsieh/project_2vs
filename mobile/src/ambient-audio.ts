import type { AmbientId } from "./presence-api";
import type { MusicArrangement, MusicComposition, SpatialMode, TrackId, TrackMix, VocalFx } from "./music-model";

type EngineSend = (payload: Record<string, unknown>) => void;
type EngineListen = (payload: Record<string, unknown>) => void;

let current: AmbientId | null = null;
let musicTitle: string | null = null;
let spatial: SpatialMode = "wide";
let ambientVol = 0.78;
let musicVol = 0.72;
let sendToEngine: EngineSend | null = null;
const listeners = new Set<EngineListen>();

export function bindAmbientEngine(send: EngineSend | null) {
  sendToEngine = send;
}

export function onAmbientEngine(listener: EngineListen) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function dispatchAmbientEngine(payload: Record<string, unknown>) {
  for (const listener of listeners) listener(payload);
}

function emit(payload: Record<string, unknown>) {
  if (sendToEngine) {
    sendToEngine(payload);
    return true;
  }
  return false;
}

export async function playAmbient(_kind: AmbientId) {
  // Room ambience is retired. Never start fireplace, rain, café, or wind beds.
  stopAmbient();
}

export function stopAmbient() {
  emit({ type: "stopAmbient" });
  current = null;
}

export function playMusic(composition: MusicComposition) {
  musicTitle = composition.title;
  emit({ type: "playMusic", composition, musicVol });
}

export function playArrangement(arrangement: MusicArrangement) {
  try {
    musicTitle = arrangement.title;
    emit({ type: "playArrangement", arrangement });
  } catch {
    musicTitle = null;
  }
}

export function stopMusic() {
  emit({ type: "stopMusic" });
  musicTitle = null;
}

export function stopAmbientAll() {
  emit({ type: "stopAll" });
  current = null;
  musicTitle = null;
}

export function setAmbientMix(next: { ambientVol?: number; musicVol?: number; spatial?: SpatialMode; mixer?: Record<TrackId, TrackMix> }) {
  if (typeof next.ambientVol === "number") ambientVol = Math.max(0, Math.min(1, next.ambientVol));
  if (typeof next.musicVol === "number") musicVol = Math.max(0, Math.min(1, next.musicVol));
  if (next.spatial) spatial = next.spatial;
  emit({ type: "setMix", ambientVol, musicVol, spatial, mixer: next.mixer });
}

export function setTrackMix(id: TrackId, patch: Partial<TrackMix>) {
  emit({ type: "setTrack", id, patch });
}

export function setStudioBpm(bpm: number) {
  emit({ type: "setBpm", bpm });
}

export function setStudioSection(index: number) {
  emit({ type: "setSection", index });
}

export function playStudioPad(note: string, kit?: string) {
  emit({ type: "pad", note, kit });
}

export function loadStudioVocal(base64: string) {
  emit({ type: "loadVocal", base64 });
}

export function clearStudioVocal() {
  emit({ type: "clearVocal" });
}

export function setStudioVocalFx(fx: VocalFx) {
  emit({ type: "setVocalFx", fx });
}

export function setStudioVowel(vowel: "ooh" | "aah" | "mmh") {
  emit({ type: "setVowel", vowel });
}

export function setStudioPitch(pitch: Record<string, unknown>) {
  emit({ type: "setPitch", pitch });
}

export function setAmbienceGain(_gain: number) {
  emit({ type: "setAmbienceGain", gain: 0 });
}

export function setMasterFx(fx: { warmth?: number; low?: number; mid?: number; high?: number; space?: number; limiter?: number }) {
  emit({ type: "setMasterFx", ...fx });
}

export function loadImportStem(base64: string, opts?: { loop?: boolean; speed?: number; pitch?: number }) {
  emit({ type: "loadImport", base64, ...(opts ?? {}) });
}

export function clearImportStem() {
  emit({ type: "clearImport" });
}

export function setImportStem(opts: { loop?: boolean; speed?: number; pitch?: number }) {
  emit({ type: "setImport", ...opts });
}

export function pauseAmbientEngine() {
  emit({ type: "pause" });
}

export function resumeAmbientEngine() {
  emit({ type: "resume" });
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
