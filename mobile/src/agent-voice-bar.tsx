/**
 * Hands-free continuous voice conversation controls for Sophia and Oscar.
 * Works identically in both full-screen Chat-only mode and 3D Avatar Studio.
 *
 * - Single headphones button in the composer (gives maximum width back to the text input)
 * - Tap to start hands-free continuous listening (VAD auto-commits on silence & auto-resumes after TTS)
 * - Tap again (or tap Stop on the inline bar) to exit hands-free mode
 * - Tapping while Sophia/Oscar is speaking interrupts TTS immediately and resumes listening
 * - Inline live recording bar renders cleanly above the composer in both Studio and Chat-only mode
 */
import { Ionicons } from "@expo/vector-icons";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { EncodingType, deleteAsync, readAsStringAsync } from "expo-file-system/legacy";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { api } from "./api";
import { withAlpha } from "./color";
import { appLocale, t } from "./i18n";
import { connectivity, useConnectivity } from "./connectivity";
import { useColors, type Palette } from "./theme";
import {
  createVadTracker,
  stepVad,
  type VadTracker,
  type VoiceModeState,
} from "./voice-conversation";
import { meteringToLevel } from "./voice-gesture";
import { confirmAiUploadNotice } from "./ai-upload-notice";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const BAR_COUNT = 12;
const RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  isMeteringEnabled: true,
};

export type UseAgentVoiceOptions = {
  cookie: string;
  characterName: string;
  /** True while the agent is thinking/running tools. */
  busy: boolean;
  /** True while Sophia or Oscar is currently speaking TTS. */
  speaking: boolean;
  /** Called to immediately stop TTS playback when the user interrupts. */
  onInterrupt: () => void;
  /** Called with transcribed speech ready to send to the agent. */
  onTranscript: (text: string) => void;
  /** Honest error surface (zero fake fallback). */
  onError: (message: string) => void;
};

export type AgentVoiceController = {
  handsFree: boolean;
  recording: boolean;
  transcribing: boolean;
  levels: number[];
  modeState: VoiceModeState;
  statusLabel: string;
  showBar: boolean;
  characterName: string;
  toggleHandsFree: () => void;
  interruptAndListen: () => void;
  sendNow: () => void;
  cancelAndExit: () => void;
  notifyReplyFinished: () => void;
};

export function useAgentVoice({
  cookie,
  characterName,
  busy,
  speaking,
  onInterrupt,
  onTranscript,
  onError,
}: UseAgentVoiceOptions): AgentVoiceController {
  const recorder = useAudioRecorder(RECORDING_OPTIONS);

  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [pausedOffline, setPausedOffline] = useState(false);
  const connectivityState = useConnectivity();
  const isOffline = connectivityState === "offline";
  const isOfflineRef = useRef(isOffline);
  isOfflineRef.current = isOffline;
  const pausedOfflineRef = useRef(false);
  const [levels, setLevels] = useState<number[]>(() => Array.from({ length: BAR_COUNT }, () => 0.08));

  const recordingRef = useRef(false);
  const handsFreeRef = useRef(false);
  const vadRef = useRef<VadTracker | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);
  const busyRef = useRef(busy);
  const speakingRef = useRef(speaking);

  busyRef.current = busy;
  speakingRef.current = speaking;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pollRef.current) clearInterval(pollRef.current);
      if (recordingRef.current) {
        recordingRef.current = false;
        void recorder.stop().catch(() => undefined);
      }
    };
  }, [recorder]);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const startRecordingRef = useRef<() => Promise<void>>(async () => undefined);

  const stopAndTranscribe = useCallback(async (shouldSend: boolean, silentRestart = false) => {
    if (!recordingRef.current) return;
    recordingRef.current = false;
    stopPolling();
    if (mountedRef.current) {
      setRecording(false);
      setLevels(Array.from({ length: BAR_COUNT }, () => 0.08));
    }

    let uri: string | null = null;
    try {
      await recorder.stop();
      uri = recorder.uri ?? null;
    } catch {
      uri = recorder.uri ?? null;
    }

    try {
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    } catch {
      // non-fatal
    }

    if (shouldSend && !uri) {
      if (mountedRef.current) onError("The recording couldn't be saved, so nothing was sent. Please try again.");
      handsFreeRef.current = false;
      if (mountedRef.current) setHandsFree(false);
      return;
    }

    if (!shouldSend || !uri) {
      if (uri) void deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      if (silentRestart && handsFreeRef.current && mountedRef.current && !busyRef.current && !speakingRef.current) {
        setTimeout(() => {
          if (handsFreeRef.current && mountedRef.current && !recordingRef.current && !busyRef.current && !speakingRef.current) {
            void startRecordingRef.current();
          }
        }, 250);
      }
      return;
    }

    if (mountedRef.current) setTranscribing(true);
    try {
      const base64 = await readAsStringAsync(uri, { encoding: EncodingType.Base64 });
      void deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      if (!base64 || base64.length < 32) {
        if (handsFreeRef.current && mountedRef.current && !busyRef.current && !speakingRef.current) {
          setTimeout(() => {
            if (handsFreeRef.current && mountedRef.current && !recordingRef.current && !busyRef.current && !speakingRef.current) {
              void startRecordingRef.current();
            }
          }, 300);
        }
        return;
      }
      const res = await api.voiceStt(
        { audio: base64, mime: "audio/m4a", language: appLocale() === "ar" ? "ar" : "en" },
        cookie,
      );
      if (!mountedRef.current) return;
      const text = (res.text ?? "").trim();
      if (!text) {
        if (handsFreeRef.current) {
          // Quietly resume listening in hands-free mode when only room noise was captured.
          setTimeout(() => {
            if (handsFreeRef.current && mountedRef.current && !recordingRef.current && !busyRef.current && !speakingRef.current) {
              void startRecordingRef.current();
            }
          }, 300);
        } else {
          onError("Didn't catch any speech. Try speaking closer to the mic.");
        }
        return;
      }
      onTranscript(text);
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : "Voice transcription failed.";
      onError(msg);
      if (handsFreeRef.current) {
        handsFreeRef.current = false;
        setHandsFree(false);
      }
    } finally {
      if (mountedRef.current) setTranscribing(false);
    }
  }, [cookie, onError, onTranscript, recorder, stopPolling]);

  const startRecordingInternal = useCallback(async () => {
    if (recordingRef.current || transcribing) return;
    if (!(await confirmAiUploadNotice("voice"))) {
      handsFreeRef.current = false;
      setHandsFree(false);
      return;
    }
    if (speakingRef.current) {
      onInterrupt();
    }
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        onError("Microphone permission is required to talk with " + characterName + ".");
        handsFreeRef.current = false;
        setHandsFree(false);
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      recordingRef.current = true;
      vadRef.current = createVadTracker(Date.now());
      if (mountedRef.current) setRecording(true);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);

      stopPolling();
      pollRef.current = setInterval(() => {
        if (!recordingRef.current) return;
        const status = recorder.getStatus();
        const level = meteringToLevel(status.metering);
        if (mountedRef.current) {
          setLevels((prev) => [...prev.slice(1), Math.max(0.08, level)]);
        }
        if (handsFreeRef.current && vadRef.current) {
          const decision = stepVad(vadRef.current, level, Date.now());
          if (decision === "commit") {
            void stopAndTranscribe(true, false);
          } else if (decision === "restart_silent") {
            void stopAndTranscribe(false, true);
          }
        }
      }, 75);
    } catch (err) {
      recordingRef.current = false;
      if (mountedRef.current) setRecording(false);
      onError(err instanceof Error ? err.message : "Could not access the microphone.");
      handsFreeRef.current = false;
      setHandsFree(false);
    }
  }, [characterName, onError, onInterrupt, recorder, stopAndTranscribe, stopPolling, transcribing]);

  startRecordingRef.current = startRecordingInternal;

  // Pause hands-free listening quietly while offline (no repeated error toasts)
  // and resume automatically after "Back online".
  useEffect(() => {
    if (isOffline) {
      if (handsFreeRef.current) {
        pausedOfflineRef.current = true;
        setPausedOffline(true);
        if (recordingRef.current) void stopAndTranscribe(false, false);
      }
      return;
    }
    if (pausedOfflineRef.current) {
      pausedOfflineRef.current = false;
      setPausedOffline(false);
      if (handsFreeRef.current && mountedRef.current) {
        const timer = setTimeout(() => {
          if (handsFreeRef.current && !isOfflineRef.current && mountedRef.current && !recordingRef.current && !busyRef.current && !speakingRef.current) {
            void startRecordingInternal();
          }
        }, 600);
        return () => clearTimeout(timer);
      }
    }
  }, [isOffline, startRecordingInternal, stopAndTranscribe]);

  const cancelAndExit = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    handsFreeRef.current = false;
    pausedOfflineRef.current = false;
    setHandsFree(false);
    setPausedOffline(false);
    if (recordingRef.current) void stopAndTranscribe(false, false);
  }, [stopAndTranscribe]);

  const toggleHandsFree = useCallback(() => {
    if (handsFreeRef.current) {
      cancelAndExit();
      return;
    }
    void Haptics.selectionAsync().catch(() => undefined);
    handsFreeRef.current = true;
    setHandsFree(true);
    if (speakingRef.current) onInterrupt();
    if (isOfflineRef.current || !connectivity.isOnline()) {
      pausedOfflineRef.current = true;
      setPausedOffline(true);
      return;
    }
    if (!busyRef.current) {
      void startRecordingInternal();
    }
  }, [cancelAndExit, onInterrupt, startRecordingInternal]);

  const interruptAndListen = useCallback(() => {
    if (speakingRef.current) onInterrupt();
    if (!recordingRef.current && !transcribing && !busyRef.current) {
      void startRecordingInternal();
    }
  }, [onInterrupt, startRecordingInternal, transcribing]);

  const sendNow = useCallback(() => {
    if (recordingRef.current) void stopAndTranscribe(true, false);
  }, [stopAndTranscribe]);

  const notifyReplyFinished = useCallback(() => {
    if (!handsFreeRef.current || !mountedRef.current) return;
    if (isOfflineRef.current || !connectivity.isOnline()) {
      pausedOfflineRef.current = true;
      setPausedOffline(true);
      return;
    }
    setTimeout(() => {
      if (handsFreeRef.current && !isOfflineRef.current && mountedRef.current && !recordingRef.current && !busyRef.current && !speakingRef.current) {
        void startRecordingInternal();
      }
    }, 350);
  }, [startRecordingInternal]);

  const modeState: VoiceModeState = transcribing
    ? "transcribing"
    : recording
      ? "listening"
      : speaking
        ? "speaking"
        : busy
          ? "thinking"
          : "idle";

  const statusLabel =
    pausedOffline
      ? t("connectivity.voicePausedOffline")
      : modeState === "transcribing"
      ? "Transcribing speech…"
      : modeState === "listening"
        ? "Hands-free · Listening…"
        : modeState === "speaking" && handsFree
          ? `${characterName} is speaking · Tap to interrupt`
          : modeState === "thinking" && handsFree
            ? `${characterName} is thinking…`
            : handsFree
              ? "Hands-free ready"
              : "";

  const showBar = recording || transcribing || handsFree;

  return {
    handsFree,
    recording,
    transcribing,
    levels,
    modeState,
    statusLabel,
    showBar,
    characterName,
    toggleHandsFree,
    interruptAndListen,
    sendNow,
    cancelAndExit,
    notifyReplyFinished,
  };
}

function WaveBar({ level, color }: { level: number; color: string }) {
  const height = useSharedValue(4);
  useEffect(() => {
    const target = Math.max(4, Math.min(22, 4 + level * 18));
    height.value = withTiming(target, { duration: 75, easing: EASE });
  }, [level, height]);
  const animStyle = useAnimatedStyle(() => ({ height: height.value }));
  return <Animated.View style={[stylesStatic.waveBar, { backgroundColor: color }, animStyle]} />;
}

/** Inline live recording / hands-free bar rendered right above the composer row in both Studio and Chat-only mode. */
export function AgentVoiceLiveBar({ voice }: { voice: AgentVoiceController }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  if (!voice.showBar) return null;

  return (
    <View style={styles.liveStrip}>
      {voice.recording ? (
        <>
          <View style={styles.waveRow}>
            {voice.levels.map((lvl, idx) => (
              <WaveBar key={idx} level={lvl} color={colors.green} />
            ))}
          </View>
          <Text numberOfLines={1} style={styles.statusText}>{voice.statusLabel}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send spoken message now"
            onPress={voice.sendNow}
            style={({ pressed }) => [styles.miniSend, pressed && styles.pressed]}
          >
            <Ionicons name="arrow-up" size={15} color={colors.mineInk} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Exit hands-free voice mode"
            onPress={voice.cancelAndExit}
            style={({ pressed }) => [styles.miniStop, pressed && styles.pressed]}
          >
            <Ionicons name="stop" size={14} color={colors.red} />
          </Pressable>
        </>
      ) : voice.transcribing ? (
        <View style={styles.statusRow}>
          <ActivityIndicator size="small" color={colors.purple} />
          <Text numberOfLines={1} style={styles.statusText}>{voice.statusLabel}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Exit hands-free voice mode"
            onPress={voice.cancelAndExit}
            style={({ pressed }) => [styles.miniStop, pressed && styles.pressed]}
          >
            <Ionicons name="stop" size={14} color={colors.red} />
          </Pressable>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={voice.modeState === "speaking" ? `Interrupt ${voice.characterName} and speak` : "Hands-free voice status"}
          onPress={voice.modeState === "speaking" ? voice.interruptAndListen : undefined}
          style={styles.statusRow}
        >
          <View style={[styles.liveDot, { backgroundColor: colors.green }]} />
          <Text numberOfLines={1} style={styles.statusText}>{voice.statusLabel}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Exit hands-free voice mode"
            onPress={voice.cancelAndExit}
            style={({ pressed }) => [styles.miniStop, pressed && styles.pressed]}
          >
            <Ionicons name="stop" size={14} color={colors.red} />
          </Pressable>
        </Pressable>
      )}
    </View>
  );
}

/** Single headphones button in the composer row for hands-free continuous voice conversation. */
export function AgentVoiceButton({ voice }: { voice: AgentVoiceController }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={voice.handsFree ? "Turn off hands-free voice conversation" : `Start hands-free voice conversation with ${voice.characterName}`}
      accessibilityState={{ selected: voice.handsFree }}
      disabled={voice.transcribing}
      onPress={voice.toggleHandsFree}
      style={({ pressed }) => [
        styles.handsFreeBtn,
        voice.handsFree && styles.handsFreeActive,
        pressed && styles.pressed,
        voice.transcribing && { opacity: 0.55 },
      ]}
    >
      {voice.transcribing ? (
        <ActivityIndicator size="small" color={voice.handsFree ? colors.mineInk : colors.purple} />
      ) : (
        <Ionicons
          name={voice.handsFree ? "radio" : "headset-outline"}
          size={19}
          color={voice.handsFree ? colors.mineInk : colors.purple}
        />
      )}
    </Pressable>
  );
}

const stylesStatic = StyleSheet.create({
  waveBar: {
    width: 3,
    borderRadius: 2,
    minHeight: 4,
  },
});

function makeStyles(colors: Palette) {
  return StyleSheet.create({
    handsFreeBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.purple, 0.13),
    },
    handsFreeActive: {
      backgroundColor: colors.purple,
    },
    liveStrip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 6,
      marginBottom: 2,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 16,
      backgroundColor: withAlpha(colors.paper, 0.92),
      borderWidth: 1,
      borderColor: withAlpha(colors.purple, 0.28),
    },
    waveRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2.5,
      height: 22,
    },
    statusRow: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    liveDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    statusText: {
      flex: 1,
      fontSize: 12.5,
      fontWeight: "600",
      color: colors.ink,
    },
    miniStop: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.red, 0.12),
    },
    miniSend: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.purple,
    },
    pressed: {
      opacity: 0.72,
    },
  });
}
