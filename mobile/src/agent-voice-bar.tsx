/**
 * Hands-free continuous voice conversation controls for Sophia and Oscar.
 * Works identically in both full-screen Chat-only mode and 3D Avatar Studio.
 *
 * - Single tap on the headphones starts hands-free continuous listening
 * - Speech is sent automatically after silence; listening resumes after Sophia/Oscar replies
 * - A single tap while active stops the conversation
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
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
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
import {
  RECORDER_START_TIMEOUT_MS,
  classifyMetering,
  isConsentRequiredError,
  isDebouncedTap,
  noteHandsFreeStop,
  shouldIgnoreStopPress,
  type HandsFreeStopReason,
} from "./hands-free-guard";
import { createVoiceLevelsStore, type VoiceLevelsStore } from "./voice-levels";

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
  /** Speech-to-text was refused because Cloud AI consent is off: show the consent prompt. */
  onConsentRequired?: () => void;
  /** Honest error surface (zero fake fallback). */
  onError: (message: string) => void;
};

export type AgentVoiceController = {
  handsFree: boolean;
  recording: boolean;
  transcribing: boolean;
  levelsStore: VoiceLevelsStore;
  modeState: VoiceModeState;
  statusLabel: string;
  showBar: boolean;
  characterName: string;
  toggleHandsFree: () => void;
  interruptAndListen: () => void;
  cancelAndExit: (reason?: HandsFreeStopReason) => void;
  /** When hands-free was last switched on (ms), for the stop-press grace period. */
  startedAt?: number | null;
  notifyReplyFinished: () => void;
};

/** Recording mode is set before every start, so playback or call code can't leave the mic routed away. */
const recordingMode = () =>
  setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, interruptionMode: "doNotMix" });
const playbackMode = () => setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * True once the native recorder reports it is recording. Right after record() some phones still
 * report isRecording=false and durationMillis=0 for a moment; that is warm-up, not a stopped recording.
 */
async function waitUntilRecording(recorder: { getStatus: () => { isRecording?: boolean; metering?: number } }): Promise<boolean> {
  const deadline = Date.now() + RECORDER_START_TIMEOUT_MS;
  for (;;) {
    let recording = false;
    try {
      const status = recorder.getStatus();
      // A real level reading also proves the mic is capturing, even if isRecording lags.
      recording = status.isRecording === true || classifyMetering(status.metering).kind === "level";
    } catch {
      recording = false;
    }
    if (recording) return true;
    if (Date.now() >= deadline) return false;
    await delay(50);
  }
}
const removeFile = (uri: string | null | undefined) => {
  if (uri) void deleteAsync(uri, { idempotent: true }).catch(() => undefined);
};

export function useAgentVoice(options: UseAgentVoiceOptions): AgentVoiceController {
  const { busy, speaking, characterName } = options;
  const recorder = useAudioRecorder(RECORDING_OPTIONS);

  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [pausedOffline, setPausedOffline] = useState(false);
  const connectivityState = useConnectivity();
  const isOffline = connectivityState === "offline";
  const isOfflineRef = useRef(isOffline);
  isOfflineRef.current = isOffline;
  const levelsStore = useMemo(() => createVoiceLevelsStore(BAR_COUNT), []);

  const optionsRef = useRef(options);
  optionsRef.current = options;
  const recordingRef = useRef(false);
  const handsFreeRef = useRef(false);
  const startingRef = useRef(false);
  const transcribingRef = useRef(false);
  const sessionRef = useRef(0);
  const idleSinceRef = useRef<number | null>(null);
  const vadRef = useRef<VadTracker | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);
  /** When hands-free was last switched on; used to ignore stray stop presses right after starting. */
  const startedAtRef = useRef<number | null>(null);
  const lastTapAtRef = useRef<number | null>(null);
  /** Recorder start and stop never overlap, even when the user taps quickly. */
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  const enqueue = useCallback((task: () => Promise<void>) => {
    const next = queueRef.current.then(task, task);
    queueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  const isActive = useCallback(
    (session: number) => mountedRef.current && handsFreeRef.current && sessionRef.current === session,
    [],
  );

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const fail = useCallback((message: string, reason: HandsFreeStopReason = "microphone_failed") => {
    noteHandsFreeStop(reason);
    sessionRef.current += 1;
    handsFreeRef.current = false;
    if (mountedRef.current) {
      setHandsFree(false);
      optionsRef.current.onError(message);
    }
  }, []);

  const finishRecording = useCallback((shouldSend: boolean): void => {
    if (!recordingRef.current) return;
    recordingRef.current = false;
    stopPolling();
    const session = sessionRef.current;
    idleSinceRef.current = null;
    if (mountedRef.current) {
      setRecording(false);
      levelsStore.reset();
    }
    if (shouldSend) {
      transcribingRef.current = true;
      if (mountedRef.current) setTranscribing(true);
    }

    const captured: { uri: string | null } = { uri: null };
    const audio = { base64: "" };
    const stopped = enqueue(async () => {
      try {
        await recorder.stop();
      } catch {
        // The recorder may still expose the saved file.
      }
      captured.uri = recorder.uri ?? null;
      await playbackMode();
      if (shouldSend && captured.uri) {
        // Read before the next recording can reuse the recorder's file.
        try {
          const base64 = await readAsStringAsync(captured.uri, { encoding: EncodingType.Base64 });
          audio.base64 = base64;
        } catch {
          audio.base64 = "";
        }
      }
      removeFile(captured.uri);
    });
    if (!shouldSend) return;
    void (async () => {
      try {
        await stopped;
        if (!isActive(session)) return;
        if (!captured.uri) {
          fail(t("handsFree.saveFailed"), "save_failed");
          return;
        }
        if (!audio.base64 || audio.base64.length < 32) return;
        const res = await api.voiceStt(
          { audio: audio.base64, mime: "audio/m4a", language: appLocale() === "ar" ? "ar" : "en" },
          optionsRef.current.cookie,
        );
        if (!isActive(session)) return;
        const text = (res.text ?? "").trim();
        // Empty transcription is room noise: the session simply listens again.
        if (text) optionsRef.current.onTranscript(text);
      } catch (err) {
        if (!isActive(session)) return;
        if (isConsentRequiredError(err)) {
          // Never stop silently: end the session with a clear reason and show the consent prompt.
          fail(t("handsFree.consentRequired"), "consent_required");
          optionsRef.current.onConsentRequired?.();
          return;
        }
        fail(err instanceof Error ? err.message : t("handsFree.transcriptionFailed"), "transcription_failed");
      } finally {
        transcribingRef.current = false;
        idleSinceRef.current = null;
        if (mountedRef.current) setTranscribing(false);
      }
    })();
  }, [enqueue, isActive, levelsStore, recorder, stopPolling, fail]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      if (handsFreeRef.current) noteHandsFreeStop("unmount");
      mountedRef.current = false;
      handsFreeRef.current = false;
      sessionRef.current += 1;
      stopPolling();
      if (recordingRef.current) {
        recordingRef.current = false;
        void enqueue(async () => {
          await recorder.stop().catch(() => undefined);
          removeFile(recorder.uri);
          await playbackMode();
        });
      }
    };
  }, [recorder, enqueue, stopPolling]);

  const startRecording = useCallback((interrupt = false) => {
    if (!handsFreeRef.current || !mountedRef.current) return;
    if (recordingRef.current || startingRef.current || transcribingRef.current) return;
    if (isOfflineRef.current || !connectivity.isOnline()) {
      setPausedOffline(true);
      return;
    }
    const session = sessionRef.current;
    startingRef.current = true;
    idleSinceRef.current = null;
    void enqueue(async () => {
      let prepared = false;
      try {
        if (!isActive(session)) return;
        if (!interrupt && (optionsRef.current.busy || optionsRef.current.speaking)) return;
        if (!(await confirmAiUploadNotice("voice"))) {
          noteHandsFreeStop("notice_declined");
          handsFreeRef.current = false;
          if (mountedRef.current) setHandsFree(false);
          return;
        }
        if (!isActive(session)) return;
        const perm = await requestRecordingPermissionsAsync();
        if (!isActive(session)) return;
        if (!perm.granted) {
          fail(t("handsFree.permission", { name: optionsRef.current.characterName }), "permission_denied");
          return;
        }
        await recordingMode();
        if (isActive(session)) {
          await recorder.prepareToRecordAsync();
          prepared = true;
        }
        if (!isActive(session) || isOfflineRef.current) {
          if (prepared) {
            await recorder.stop().catch(() => undefined);
            removeFile(recorder.uri);
          }
          await playbackMode();
          return;
        }
        recorder.record();
        // Don't judge levels until the recorder is really capturing.
        const live = await waitUntilRecording(recorder);
        if (!isActive(session) || isOfflineRef.current) {
          await recorder.stop().catch(() => undefined);
          removeFile(recorder.uri);
          await playbackMode();
          return;
        }
        if (!live) {
          await recorder.stop().catch(() => undefined);
          removeFile(recorder.uri);
          await playbackMode();
          fail(t("handsFree.microphoneFailed"), "recorder_not_started");
          return;
        }
        recordingRef.current = true;
        const tracker = createVadTracker(Date.now());
        vadRef.current = tracker;
        let missingSince: number | null = null;
        setRecording(true);
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
        stopPolling();
        pollRef.current = setInterval(() => {
          if (!recordingRef.current || !isActive(session)) return;
          const status = recorder.getStatus();
          const reading = classifyMetering(status.metering);
          const available = reading.kind === "level";
          const now = Date.now();
          if (available) {
            missingSince = null;
          } else if (missingSince === null) {
            missingSince = now;
          } else if (now - missingSince >= 4000) {
            finishRecording(false);
            fail(t("handsFree.meteringFailed"), "metering_unavailable");
            return;
          }
          // A missing reading (undefined, or -160 dB while the mic warms up) is skipped, never speech
          // and never counted as the silence that ends a turn.
          if (!available) return;
          const level = meteringToLevel(reading.kind === "level" ? reading.db : 0);
          levelsStore.push(level);
          const decision = stepVad(tracker, level, now);
          if (decision === "commit") finishRecording(true);
          else if (decision === "restart_silent") finishRecording(false);
        }, 75);
      } catch (err) {
        recordingRef.current = false;
        stopPolling();
        if (prepared) await recorder.stop().catch(() => undefined);
        await playbackMode();
        if (mountedRef.current) setRecording(false);
        if (isActive(session)) fail(err instanceof Error ? err.message : t("handsFree.microphoneFailed"), "microphone_failed");
      } finally {
        startingRef.current = false;
      }
    });
  }, [enqueue, fail, finishRecording, isActive, levelsStore, recorder, stopPolling]);

  // Continuous conversation: whenever Sophia is done thinking and speaking, listen again.
  // This does not depend on the speech engine delivering its completion callback,
  // so muted replies and speech errors also resume the conversation.
  useEffect(() => {
    if (!handsFree) return;
    const timer = setInterval(() => {
      const o = optionsRef.current;
      if (!handsFreeRef.current || !mountedRef.current || !connectivity.isOnline() || isOfflineRef.current) {
        idleSinceRef.current = null;
        return;
      }
      setPausedOffline(false);
      if (o.busy || o.speaking || recordingRef.current || startingRef.current || transcribingRef.current) {
        idleSinceRef.current = null;
        return;
      }
      const now = Date.now();
      if (idleSinceRef.current === null) {
        idleSinceRef.current = now;
        return;
      }
      if (now - idleSinceRef.current >= 350) {
        idleSinceRef.current = null;
        startRecording();
      }
    }, 100);
    return () => clearInterval(timer);
  }, [handsFree, startRecording]);

  // Pause hands-free listening quietly while offline and resume automatically when back online.
  useEffect(() => {
    if (isOffline && handsFreeRef.current) {
      setPausedOffline(true);
      if (recordingRef.current) finishRecording(false);
    } else if (!isOffline) {
      setPausedOffline(false);
    }
  }, [isOffline, finishRecording]);

  const cancelAndExit = useCallback((reason: HandsFreeStopReason = "stop_button") => {
    const wasActive = handsFreeRef.current;
    if (wasActive) noteHandsFreeStop(reason);
    startedAtRef.current = null;
    sessionRef.current += 1;
    handsFreeRef.current = false;
    idleSinceRef.current = null;
    if (wasActive) void Haptics.selectionAsync().catch(() => undefined);
    setHandsFree(false);
    setPausedOffline(false);
    if (recordingRef.current) finishRecording(false);
  }, [finishRecording]);

  const interruptAndListen = useCallback(() => {
    if (!handsFreeRef.current) return;
    if (optionsRef.current.speaking) optionsRef.current.onInterrupt();
    if (!recordingRef.current && !transcribingRef.current && !optionsRef.current.busy) {
      startRecording(true);
    }
  }, [startRecording]);

  const toggleHandsFree = useCallback(() => {
    const now = Date.now();
    if (isDebouncedTap(lastTapAtRef.current, now)) return;
    lastTapAtRef.current = now;
    if (handsFreeRef.current) {
      if (shouldIgnoreStopPress(startedAtRef.current, now)) return;
      cancelAndExit("user_toggle");
      return;
    }
    void Haptics.selectionAsync().catch(() => undefined);
    startedAtRef.current = now;
    sessionRef.current += 1;
    handsFreeRef.current = true;
    idleSinceRef.current = null;
    setHandsFree(true);
    if (isOfflineRef.current || !connectivity.isOnline()) {
      setPausedOffline(true);
      return;
    }
    const o = optionsRef.current;
    if (o.speaking) o.onInterrupt();
    if (!o.busy) startRecording(true);
  }, [cancelAndExit, startRecording]);

  // The active-session loop resumes listening; keep this callback for the speech engine.
  const notifyReplyFinished = useCallback(() => undefined, []);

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
    !handsFree
      ? ""
      : pausedOffline
        ? t("connectivity.voicePausedOffline")
        : modeState === "transcribing"
          ? t("handsFree.transcribing")
          : modeState === "listening"
            ? t("handsFree.listening")
            : modeState === "speaking"
              ? t("handsFree.speaking", { name: characterName })
              : modeState === "thinking"
                ? t("handsFree.thinking", { name: characterName })
                : t("handsFree.ready");

  return {
    handsFree,
    recording,
    transcribing,
    levelsStore,
    modeState,
    statusLabel,
    showBar: handsFree,
    characterName,
    toggleHandsFree,
    interruptAndListen,
    cancelAndExit,
    startedAt: startedAtRef.current,
    notifyReplyFinished,
  };
}

function startedAtOf(voice: AgentVoiceController): number | null {
  return voice.startedAt ?? null;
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

/** Inline live hands-free bar rendered right above the composer row in both Studio and Chat-only mode. */
export function AgentVoiceLiveBar({ voice }: { voice: AgentVoiceController }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const store = voice.levelsStore;
  const levels = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (!voice.showBar) return null;

  const canInterrupt = voice.modeState === "speaking";
  return (
    <View style={styles.liveStrip}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("handsFree.exit")}
        hitSlop={8}
        onPress={() => {
          // The tap that started hands-free can land on this button as the bar appears: ignore it briefly.
          if (shouldIgnoreStopPress(startedAtOf(voice), Date.now())) return;
          voice.cancelAndExit("stop_button");
        }}
        style={({ pressed }) => [styles.miniStop, styles.miniStopApart, pressed && styles.pressed]}
      >
        <Ionicons name="stop" size={14} color={colors.red} />
      </Pressable>
      {voice.recording ? (
        <>
          <View style={styles.waveRow}>
            {levels.map((lvl, idx) => (
              <WaveBar key={idx} level={lvl} color={colors.green} />
            ))}
          </View>
          <Text numberOfLines={1} style={styles.statusText} accessibilityLiveRegion="polite">{voice.statusLabel}</Text>
        </>
      ) : (
        <Pressable
          accessibilityRole={canInterrupt ? "button" : "text"}
          accessibilityLabel={canInterrupt ? t("handsFree.interrupt", { name: voice.characterName }) : voice.statusLabel}
          disabled={!canInterrupt}
          onPress={canInterrupt ? voice.interruptAndListen : undefined}
          style={styles.statusRow}
        >
          {voice.transcribing ? (
            <ActivityIndicator size="small" color={colors.purple} />
          ) : (
            <View style={styles.liveDot} />
          )}
          <Text numberOfLines={1} style={styles.statusText} accessibilityLiveRegion="polite">{voice.statusLabel}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Single headphones button: one tap starts hands-free conversation, the next tap stops it. */
export function AgentVoiceButton({ voice }: { voice: AgentVoiceController }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={voice.handsFree ? t("handsFree.exit") : t("handsFree.start", { name: voice.characterName })}
      accessibilityState={{ selected: voice.handsFree }}
      hitSlop={4}
      onPress={voice.toggleHandsFree}
      style={({ pressed }) => [
        styles.handsFreeBtn,
        voice.handsFree && styles.handsFreeActive,
        pressed && styles.pressed,
      ]}
    >
      <Ionicons
        name="headset-outline"
        size={19}
        color={voice.handsFree ? colors.mineInk : colors.purple}
      />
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
    miniStopApart: {
      // Kept at the start of the bar, away from the headphones button at the end of the composer.
      marginEnd: 4,
    },
    miniStop: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.red, 0.12),
    },
    pressed: {
      opacity: 0.72,
    },
  });
}
