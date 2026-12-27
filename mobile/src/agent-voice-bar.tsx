/**
 * Voice input & hands-free conversation controls for Sophia and Oscar.
 * Works identically in both full-screen Chat-only mode and 3D Avatar Studio.
 *
 * Supports:
 *  - Tap-to-talk (tap mic to start, tap again to send)
 *  - Hold-to-talk (press & hold mic, release to transcribe & send)
 *  - Interruption (tapping mic while Sophia/Oscar is speaking interrupts TTS immediately)
 *  - Live waveform (smooth withTiming bars driven by real-time expo-audio metering)
 *  - Hands-free continuous conversation mode (VAD silence commit + auto-resume after TTS)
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
import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { api } from "./api";
import { withAlpha } from "./color";
import { appLocale } from "./i18n";
import { useColors, type Palette } from "./theme";
import {
  createVadTracker,
  stepVad,
  type VadTracker,
  type VoiceModeState,
} from "./voice-conversation";
import { meteringToLevel } from "./voice-gesture";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const BAR_COUNT = 12;
const RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  isMeteringEnabled: true,
};

export type AgentVoiceBarHandle = {
  startListening: (opts?: { handsFree?: boolean }) => void;
  stopListening: (opts?: { send?: boolean }) => void;
  toggleHandsFree: () => void;
  /** Called by AvatarRoom when TTS finishes speaking so hands-free mode can listen again. */
  notifyReplyFinished: () => void;
};

type Props = {
  ref?: React.Ref<AgentVoiceBarHandle>;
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
  /** Optional listener for state changes (listening / transcribing / hands-free). */
  onStateChange?: (state: { recording: boolean; transcribing: boolean; handsFree: boolean }) => void;
};

function WaveBar({ level, color }: { level: number; color: string }) {
  const height = useSharedValue(4);
  useEffect(() => {
    const target = Math.max(4, Math.min(24, 4 + level * 20));
    height.value = withTiming(target, { duration: 75, easing: EASE });
  }, [level, height]);
  const animStyle = useAnimatedStyle(() => ({ height: height.value }));
  return <Animated.View style={[stylesStatic.waveBar, { backgroundColor: color }, animStyle]} />;
}

export function AgentVoiceControls({
  ref,
  cookie,
  characterName,
  busy,
  speaking,
  onInterrupt,
  onTranscript,
  onError,
  onStateChange,
}: Props) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const recorder = useAudioRecorder(RECORDING_OPTIONS);

  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [levels, setLevels] = useState<number[]>(() => Array.from({ length: BAR_COUNT }, () => 0.08));

  const recordingRef = useRef(false);
  const handsFreeRef = useRef(false);
  const holdModeRef = useRef(false);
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

  useEffect(() => {
    onStateChange?.({ recording, transcribing, handsFree });
  }, [recording, transcribing, handsFree, onStateChange]);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const stopAndTranscribe = useCallback(async (shouldSend: boolean, silentRestart = false) => {
    if (!recordingRef.current) return;
    recordingRef.current = false;
    holdModeRef.current = false;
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
      // Honest failure: the recording produced no audio file, so nothing is sent.
      if (!handsFreeRef.current || mountedRef.current) onError("The recording couldn't be saved, so nothing was sent. Please try again.");
      if (handsFreeRef.current) {
        handsFreeRef.current = false;
        if (mountedRef.current) setHandsFree(false);
      }
      return;
    }

    if (!shouldSend || !uri) {
      if (uri) void deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      if (silentRestart && handsFreeRef.current && mountedRef.current && !busyRef.current && !speakingRef.current) {
        setTimeout(() => {
          if (handsFreeRef.current && mountedRef.current && !recordingRef.current && !busyRef.current && !speakingRef.current) {
            void startRecordingInternal(true);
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
        if (!handsFreeRef.current) onError("Recording was too short. Hold or tap to speak clearly.");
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
              void startRecordingInternal(true);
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

  const startRecordingInternal = useCallback(async (isHandsFree: boolean) => {
    if (recordingRef.current || transcribing) return;
    if (speakingRef.current) {
      onInterrupt();
    }
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        onError("Microphone permission is required to talk with " + characterName + ".");
        if (isHandsFree) {
          handsFreeRef.current = false;
          setHandsFree(false);
        }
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
      if (isHandsFree) {
        handsFreeRef.current = false;
        setHandsFree(false);
      }
    }
  }, [characterName, onError, onInterrupt, recorder, stopAndTranscribe, stopPolling, transcribing]);

  const toggleHandsFree = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    if (handsFreeRef.current) {
      handsFreeRef.current = false;
      setHandsFree(false);
      if (recordingRef.current) void stopAndTranscribe(false, false);
      return;
    }
    handsFreeRef.current = true;
    setHandsFree(true);
    if (speakingRef.current) onInterrupt();
    if (!busyRef.current) {
      void startRecordingInternal(true);
    }
  }, [onInterrupt, startRecordingInternal, stopAndTranscribe]);

  const notifyReplyFinished = useCallback(() => {
    if (!handsFreeRef.current || !mountedRef.current) return;
    setTimeout(() => {
      if (handsFreeRef.current && mountedRef.current && !recordingRef.current && !busyRef.current && !speakingRef.current) {
        void startRecordingInternal(true);
      }
    }, 350);
  }, [startRecordingInternal]);

  useImperativeHandle(ref, () => ({
    startListening: (opts) => {
      if (opts?.handsFree) {
        handsFreeRef.current = true;
        setHandsFree(true);
      }
      void startRecordingInternal(Boolean(opts?.handsFree || handsFreeRef.current));
    },
    stopListening: (opts) => {
      void stopAndTranscribe(opts?.send ?? false, false);
    },
    toggleHandsFree,
    notifyReplyFinished,
  }), [notifyReplyFinished, startRecordingInternal, stopAndTranscribe, toggleHandsFree]);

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
    modeState === "transcribing"
      ? "Transcribing…"
      : modeState === "listening"
        ? (handsFree ? `Hands-free · Listening for you…` : "Listening · Tap to send")
        : modeState === "speaking" && handsFree
          ? `${characterName} is speaking · Tap mic to interrupt`
          : modeState === "thinking" && handsFree
            ? `${characterName} is thinking…`
            : "";

  const handleMicPress = () => {
    if (transcribing) return;
    if (holdModeRef.current) return;
    if (recordingRef.current) {
      void stopAndTranscribe(true, false);
      return;
    }
    if (speakingRef.current) {
      onInterrupt();
    }
    void startRecordingInternal(handsFreeRef.current);
  };

  const handleMicLongPress = () => {
    if (transcribing || recordingRef.current) return;
    holdModeRef.current = true;
    if (speakingRef.current) onInterrupt();
    void startRecordingInternal(false);
  };

  const handleMicPressOut = () => {
    if (holdModeRef.current && recordingRef.current) {
      holdModeRef.current = false;
      void stopAndTranscribe(true, false);
    }
  };

  return (
    <View style={styles.wrap}>
      {(recording || transcribing || (handsFree && statusLabel)) ? (
        <View style={styles.liveStrip}>
          {recording ? (
            <>
              <View style={styles.waveRow}>
                {levels.map((lvl, idx) => (
                  <WaveBar key={idx} level={lvl} color={handsFree ? colors.green : colors.purple} />
                ))}
              </View>
              <Text numberOfLines={1} style={styles.statusText}>{statusLabel}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel voice recording"
                onPress={() => void stopAndTranscribe(false, false)}
                style={({ pressed }) => [styles.miniAction, pressed && styles.pressed]}
              >
                <Ionicons name="close" size={16} color={colors.muted} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send voice recording"
                onPress={() => void stopAndTranscribe(true, false)}
                style={({ pressed }) => [styles.miniSend, pressed && styles.pressed]}
              >
                <Ionicons name="arrow-up" size={16} color={colors.mineInk} />
              </Pressable>
            </>
          ) : transcribing ? (
            <View style={styles.statusRow}>
              <ActivityIndicator size="small" color={colors.purple} />
              <Text style={styles.statusText}>Transcribing speech…</Text>
            </View>
          ) : (
            <View style={styles.statusRow}>
              <View style={[styles.liveDot, { backgroundColor: colors.green }]} />
              <Text numberOfLines={1} style={styles.statusText}>{statusLabel}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Exit hands-free voice mode"
                onPress={toggleHandsFree}
                style={({ pressed }) => [styles.miniAction, pressed && styles.pressed]}
              >
                <Ionicons name="stop" size={14} color={colors.red} />
              </Pressable>
            </View>
          )}
        </View>
      ) : null}

      <View style={styles.buttonRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={handsFree ? "Turn off hands-free voice mode" : "Turn on hands-free voice mode"}
          accessibilityState={{ selected: handsFree }}
          onPress={toggleHandsFree}
          style={({ pressed }) => [
            styles.handsFreeBtn,
            handsFree && styles.handsFreeActive,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons
            name={handsFree ? "radio" : "headset-outline"}
            size={17}
            color={handsFree ? colors.mineInk : colors.purple}
          />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={recording ? "Stop and send voice message" : `Talk to ${characterName} (tap or hold)`}
          disabled={transcribing}
          onPress={handleMicPress}
          onLongPress={handleMicLongPress}
          delayLongPress={260}
          onPressOut={handleMicPressOut}
          style={({ pressed }) => [
            styles.micBtn,
            recording && styles.micBtnRecording,
            pressed && styles.pressed,
            transcribing && { opacity: 0.5 },
          ]}
        >
          {transcribing ? (
            <ActivityIndicator size="small" color={colors.purple} />
          ) : (
            <Ionicons
              name={recording ? "stop" : "mic-outline"}
              size={18}
              color={recording ? colors.mineInk : colors.purple}
            />
          )}
        </Pressable>
      </View>
    </View>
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
    wrap: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    buttonRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    handsFreeBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.purple, 0.12),
    },
    handsFreeActive: {
      backgroundColor: colors.purple,
    },
    micBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.purple, 0.14),
    },
    micBtnRecording: {
      backgroundColor: colors.red,
    },
    liveStrip: {
      position: "absolute",
      right: 0,
      bottom: 44,
      minWidth: 230,
      maxWidth: 310,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 20,
      backgroundColor: colors.paper,
      borderWidth: 1,
      borderColor: withAlpha(colors.purple, 0.28),
      shadowColor: "#000",
      shadowOpacity: 0.16,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 6,
    },
    waveRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2.5,
      height: 24,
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
      fontSize: 12,
      fontWeight: "600",
      color: colors.ink,
    },
    miniAction: {
      width: 26,
      height: 26,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.ink, 0.08),
    },
    miniSend: {
      width: 26,
      height: 26,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.purple,
    },
    pressed: {
      opacity: 0.72,
    },
  });
}
