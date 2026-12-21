import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, type AudioRecorder } from "expo-audio";
import { EncodingType, readAsStringAsync } from "expo-file-system/legacy";
import { withExternalActivity } from "./app-lock";
import { meteringToLevel } from "./voice-gesture";

export const STUDIO_RECORD_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  isMeteringEnabled: true,
  numberOfChannels: 1,
};

export async function ensureStudioMic(): Promise<boolean> {
  const permission = await withExternalActivity(() => requestRecordingPermissionsAsync());
  if (!permission.granted) return false;
  await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
  return true;
}

export async function startStudioTake(recorder: AudioRecorder) {
  const ok = await ensureStudioMic();
  if (!ok) throw new Error("mic");
  try { await recorder.stop(); } catch { /* clear any leftover take before starting */ }
  await recorder.prepareToRecordAsync(STUDIO_RECORD_OPTIONS);
  recorder.record();
}

export async function stopStudioTake(recorder: AudioRecorder): Promise<string | null> {
  try { await recorder.stop(); } catch { /* already stopped or interrupted */ }
  await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
  return recorder.uri ?? null;
}

export function studioMeterLevel(recorder: AudioRecorder): number {
  try {
    return meteringToLevel(recorder.getStatus().metering);
  } catch {
    return 0;
  }
}

export async function vocalFileBase64(uri: string): Promise<string> {
  return readAsStringAsync(uri, { encoding: EncodingType.Base64 });
}
