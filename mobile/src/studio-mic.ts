import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, type AudioRecorder } from "expo-audio";
import { EncodingType, readAsStringAsync } from "expo-file-system/legacy";
import { withExternalActivity } from "./app-lock";
import { createSerialQueue } from "./audio-guard";
import { meteringToLevel } from "./voice-gesture";

export const STUDIO_RECORD_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  isMeteringEnabled: true,
  numberOfChannels: 1,
};

const studioQueue = createSerialQueue();
let studioBusy = false;

export async function ensureStudioMic(): Promise<boolean> {
  try {
    const permission = await withExternalActivity(() => requestRecordingPermissionsAsync());
    if (!permission.granted) return false;
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    return true;
  } catch {
    return false;
  }
}

export async function startStudioTake(recorder: AudioRecorder) {
  return studioQueue(async () => {
    if (studioBusy) {
      try { await recorder.stop(); } catch { /* clear leftover take */ }
    }
    const ok = await ensureStudioMic();
    if (!ok) throw new Error("mic");
    try { await recorder.stop(); } catch { /* clear any leftover take before starting */ }
    await recorder.prepareToRecordAsync(STUDIO_RECORD_OPTIONS);
    recorder.record();
    studioBusy = true;
  });
}

export async function stopStudioTake(recorder: AudioRecorder): Promise<string | null> {
  return studioQueue(async () => {
    try { await recorder.stop(); } catch { /* already stopped or interrupted */ }
    studioBusy = false;
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
    return recorder.uri ?? null;
  });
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
