import { useAudioStream, requestRecordingPermissionsAsync, setAudioModeAsync } from "expo-audio";
import { EncodingType, readAsStringAsync } from "expo-file-system/legacy";
import { withExternalActivity } from "./app-lock";
import { concatPcm, decodePcmBuffer, decodeWavPcm, isWavBytes, resampleLinear } from "./wav-pcm";
import { analyzePitchTrack, livePitchFromBuffer } from "./yin-pitch";
import { framesToNotes, type HumAnalysis } from "./hum-melody";
import { detectKeyScale, type KeyDetection } from "./key-detect";
import { anchorHumMelody, type HarmonyScale } from "./music-harmony";
import { canBeginHum, createSerialQueue, shouldAcceptHumTake } from "./audio-guard";

let humSession: "idle" | "starting" | "recording" | "stopping" = "idle";
let humStopQueued = false;
const humQueue = createSerialQueue();

export const HUM_STREAM_RATE = 16000;

export type HumTake = {
  uri: string | null;
  analysis: HumAnalysis;
  key: KeyDetection;
};

export async function ensureHumMic(): Promise<boolean> {
  try {
    const permission = await withExternalActivity(() => requestRecordingPermissionsAsync());
    if (!permission.granted) return false;
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    return true;
  } catch {
    return false;
  }
}

export function humSessionState() {
  return humSession;
}

export async function beginHumSession(start: () => Promise<void>): Promise<boolean> {
  return humQueue(async () => {
    if (humStopQueued) {
      humStopQueued = false;
      return false;
    }
    if (!canBeginHum({ busy: humSession !== "idle", recording: humSession === "recording" })) return false;
    humSession = "starting";
    try {
      await start();
      if (humStopQueued) {
        humSession = "idle";
        try { await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }); } catch { /* restore is best-effort */ }
        return false;
      }
      humSession = "recording";
      return true;
    } catch {
      humSession = "idle";
      try { await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }); } catch { /* restore is best-effort */ }
      return false;
    }
  });
}

export async function endHumSession(stop: () => Promise<void>): Promise<void> {
  humStopQueued = true;
  return humQueue(async () => {
    humSession = "stopping";
    try { await stop(); } catch { /* never leave a hanging recorder */ }
    try {
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    } catch { /* playback mode restore is best-effort */ }
    humStopQueued = false;
    humSession = "idle";
  });
}

export function humTakeIsUsable(durationMs: number, sampleCount: number, peakRms?: number) {
  return shouldAcceptHumTake({ durationMs, sampleCount, peakRms });
}

export function analyzeHumPcm(samples: Float32Array, sampleRate: number): HumTake["analysis"] & { key: KeyDetection } {
  const pcm = sampleRate === HUM_STREAM_RATE ? samples : resampleLinear(samples, sampleRate, HUM_STREAM_RATE);
  const analysis = framesToNotes(analyzePitchTrack(pcm, HUM_STREAM_RATE));
  const detected = detectKeyScale(analysis.notes);
  return {
    ...analysis,
    notes: anchorHumMelody(analysis.notes, detected.tonic, detected.scale as HarmonyScale).map((note, index) => ({
      ...analysis.notes[index]!,
      midi: note.midi,
    })),
    key: detected,
  };
}

function decodeBase64(raw: string): Uint8Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const clean = raw.replace(/[^A-Za-z0-9+/=]/g, "");
  const output: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = alphabet.indexOf(clean[i] ?? "A");
    const b = alphabet.indexOf(clean[i + 1] ?? "A");
    const c = clean[i + 2] === "=" ? -1 : alphabet.indexOf(clean[i + 2] ?? "A");
    const d = clean[i + 3] === "=" ? -1 : alphabet.indexOf(clean[i + 3] ?? "A");
    output.push((a << 2) | (b >> 4));
    if (c >= 0) output.push(((b & 15) << 4) | (c >> 2));
    if (d >= 0) output.push(((c & 3) << 6) | d);
  }
  return new Uint8Array(output);
}

export async function analyzeHumFile(uri: string): Promise<HumTake> {
  const raw = await readAsStringAsync(uri, { encoding: EncodingType.Base64 });
  const bytes = decodeBase64(raw);
  if (!isWavBytes(bytes)) throw new Error("hum-not-wav");
  const wav = decodeWavPcm(bytes);
  const analyzed = analyzeHumPcm(wav.samples, wav.sampleRate);
  return { uri, analysis: analyzed, key: analyzed.key };
}

export function liveHumMeter(buffer: ArrayBuffer, encoding: "int16" | "float32", sampleRate: number, channels: number) {
  const pcm = decodePcmBuffer(buffer, encoding, channels);
  return livePitchFromBuffer(pcm, sampleRate);
}

export function mergeHumChunks(chunks: Float32Array[]) {
  return concatPcm(chunks);
}

export { useAudioStream };
