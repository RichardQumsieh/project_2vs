/**
 * Microphone capture for voice notes, wrapped as a hook so the recorder's
 * native lifecycle follows the composer that owns it.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  type RecordingOptions,
} from "expo-audio";
import { maxVoiceDurationSeconds } from "./payload";

/** Mono 64 kbps AAC keeps a five minute note well inside the media cap. */
const voiceRecordingOptions: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  bitRate: 64_000,
  numberOfChannels: 1,
};

const tickMs = 200;

export type RecordedVoiceNote = {
  uri: string;
  duration: number;
  mime: "audio/mp4";
};

export type VoiceRecorder = {
  isRecording: boolean;
  seconds: number;
  reachedLimit: boolean;
  error: string | null;
  start: () => Promise<boolean>;
  stop: () => Promise<RecordedVoiceNote | null>;
  cancel: () => Promise<void>;
  clearError: () => void;
};

function message(error: unknown) {
  return error instanceof Error ? error.message : "The microphone could not be started.";
}

export function useVoiceRecorder(): VoiceRecorder {
  const recorder = useAudioRecorder(voiceRecordingOptions);
  const [isRecording, setIsRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [reachedLimit, setReachedLimit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startedAt = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearTimer = useCallback(() => {
    if (timer.current) {
      clearInterval(timer.current);
      timer.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const start = useCallback(async () => {
    setError(null);
    setReachedLimit(false);
    setSeconds(0);
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setError("Allow microphone access to record a voice note.");
        return false;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      startedAt.current = Date.now();
      setIsRecording(true);
      clearTimer();
      timer.current = setInterval(() => {
        const elapsed = (Date.now() - startedAt.current) / 1000;
        setSeconds(elapsed);
        if (elapsed >= maxVoiceDurationSeconds) setReachedLimit(true);
      }, tickMs);
      return true;
    } catch (caught) {
      setIsRecording(false);
      clearTimer();
      setError(message(caught));
      return false;
    }
  }, [clearTimer, recorder]);

  const finish = useCallback(async (): Promise<RecordedVoiceNote | null> => {
    clearTimer();
    const elapsed = startedAt.current ? (Date.now() - startedAt.current) / 1000 : 0;
    try {
      if (recorder.isRecording) await recorder.stop();
      const uri = recorder.uri;
      if (!uri) {
        setError("The recording could not be saved. Try again.");
        return null;
      }
      const duration = elapsed > 0 ? Math.min(elapsed, maxVoiceDurationSeconds) : 1;
      return { uri, duration, mime: "audio/mp4" };
    } catch (caught) {
      setError(message(caught));
      return null;
    } finally {
      setIsRecording(false);
      setSeconds(0);
      setReachedLimit(false);
      void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
    }
  }, [clearTimer, recorder]);

  const stop = useCallback(async () => {
    if (!isRecording) return null;
    return finish();
  }, [finish, isRecording]);

  const cancel = useCallback(async () => {
    if (!isRecording) return;
    await finish();
  }, [finish, isRecording]);

  const clearError = useCallback(() => setError(null), []);

  return {
    isRecording,
    seconds,
    reachedLimit,
    error,
    start,
    stop,
    cancel,
    clearError,
  };
}
