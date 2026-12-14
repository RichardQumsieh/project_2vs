import { Ionicons } from "@expo/vector-icons";
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import * as Haptics from "expo-haptics";
import React, { useEffect, useRef, useState } from "react";
import { I18nManager, Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { withExternalActivity } from "./app-lock";
import { readUriBytes } from "./media-io";
import type { NativeMediaAsset } from "./prepare-chat-media";
import { withAlpha } from "./color";
import { useColors, useThemedStyles, type Palette } from "./theme";
import { compactWave, formatDuration, meteringToLevel, nextVoicePhase, voiceCancelArmed, voiceLockArmed, type VoiceEvent, type VoicePhase } from "./voice-gesture";
import { t } from "./i18n";

export type RecordedVoiceNote = {
  asset: NativeMediaAsset;
  duration: number;
  wave: number[];
};

type Preview = {
  duration: number;
  levels: number[];
  cancelArmed: boolean;
  locked: boolean;
};

const voiceNoteOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  isMeteringEnabled: true,
};

type Props = {
  disabled?: boolean;
  onRecorded: (note: RecordedVoiceNote) => void;
  onError: (message: string) => void;
  onRecordingChange?: (recording: boolean) => void;
  onPreview?: (preview: Preview | null) => void;
};

export function NativeVoiceRecorder({ disabled, onRecorded, onError, onRecordingChange, onPreview }: Props) {
  const recorder = useAudioRecorder(voiceNoteOptions);
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const move = (event: VoiceEvent) => setPhase((current) => nextVoicePhase(current, event));
  const levelsRef = useRef<number[]>([]);
  const cancelRef = useRef(false);
  const lockedRef = useRef(false);
  const activeRef = useRef(false);
  const startPendingRef = useRef(false);
  const gestureActiveRef = useRef(false);
  const releaseAfterStartRef = useRef<boolean | null>(null);
  const startedAt = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdingRef = useRef(false);
  const locked = phase === "locked";
  const holding = phase !== "idle";

  /** Clear timers, refs and the parent's preview so the composer is back to attach, emoji, input and mic. */
  function resetToIdle(event: VoiceEvent) {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    holdingRef.current = false;
    lockedRef.current = false;
    cancelRef.current = false;
    levelsRef.current = [];
    move(event);
    onRecordingChange?.(false);
    onPreview?.(null);
  }

  useEffect(() => () => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (recorder.getStatus().isRecording) void recorder.stop().catch(() => undefined);
  }, [recorder]);

  function publish(cancelArmed: boolean, isLocked = lockedRef.current) {
    onPreview?.({
      duration: Math.max(0, (Date.now() - startedAt.current) / 1000),
      levels: levelsRef.current.slice(-32),
      cancelArmed: isLocked ? false : cancelArmed,
      locked: isLocked,
    });
  }

  async function start() {
    if (disabled || holdingRef.current || startPendingRef.current) return;
    startPendingRef.current = true;
    gestureActiveRef.current = true;
    releaseAfterStartRef.current = null;
    holdingRef.current = true;
    move("start");
    onRecordingChange?.(true);
    levelsRef.current = [];
    cancelRef.current = false;
    lockedRef.current = false;
    startedAt.current = Date.now();
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    publish(false);
    try {
      const permission = await withExternalActivity(() => requestRecordingPermissionsAsync());
      if (!permission.granted) throw new Error("Microphone permission is required for voice notes.");
      if (!gestureActiveRef.current) return;
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      if (!gestureActiveRef.current) {
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        return;
      }
      await recorder.prepareToRecordAsync(voiceNoteOptions);
      if (!gestureActiveRef.current) {
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        return;
      }
      recorder.record();
      activeRef.current = true;
      publish(false);
      timerRef.current = setInterval(() => {
        const status = recorder.getStatus();
        if (!status.isRecording) return;
        levelsRef.current = [...levelsRef.current, meteringToLevel(status.metering)].slice(-240);
        publish(cancelRef.current);
      }, 120);
    } catch (cause) {
      gestureActiveRef.current = false;
      resetToIdle("error");
      onError(cause instanceof Error ? cause.message : "Could not start recording.");
    } finally {
      startPendingRef.current = false;
      if (!gestureActiveRef.current) {
        const cancelled = releaseAfterStartRef.current ?? true;
        releaseAfterStartRef.current = null;
        if (activeRef.current) {
          void finish(cancelled);
        } else {
          resetToIdle("cancel");
        }
      }
    }
  }

  async function finish(cancelled: boolean) {
    gestureActiveRef.current = false;
    if (startPendingRef.current) {
      releaseAfterStartRef.current = cancelled;
      return;
    }
    const levels = levelsRef.current;
    const active = activeRef.current;
    activeRef.current = false;
    resetToIdle(cancelled ? "discard" : "send");
    if (!active) return;
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      void Haptics.notificationAsync(cancelled ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      if (cancelled) return;
      const uri = recorder.uri;
      if (!uri) throw new Error("The voice note could not be saved.");
      const duration = Math.max(0.4, (Date.now() - startedAt.current) / 1000);
      const bytes = await readUriBytes(uri);
      onRecorded({
        duration,
        wave: compactWave(levels),
        asset: { uri, bytes, mime: "audio/mp4", fileName: "voice-note.m4a", duration },
      });
    } catch (cause) {
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
      onError(cause instanceof Error ? cause.message : "Could not finish the voice note.");
    }
  }

  const gesture = Gesture.Pan()
    .runOnJS(true)
    .enabled(!disabled)
    .minDistance(0)
    .onBegin(() => { void start(); })
    .onUpdate((event) => {
      if (!lockedRef.current && voiceLockArmed(event.translationY)) {
        lockedRef.current = true;
        cancelRef.current = false;
        move("lock");
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => undefined);
      }
      if (!lockedRef.current) cancelRef.current = voiceCancelArmed(event.translationX, I18nManager.isRTL);
      publish(cancelRef.current);
    })
    .onFinalize(() => {
      if (lockedRef.current) return;
      void finish(cancelRef.current);
    });

  if (locked) {
    return (
      <View style={styles.controls}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("voiceRecorder.discardTheLockedRecording")} onPress={() => void finish(true)} style={styles.button}>
          <Ionicons name="trash-outline" size={18} color={colors.muted} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t("voiceRecorder.sendTheLockedVoice")} onPress={() => void finish(false)} style={[styles.button, styles.recording]}>
          <Ionicons name="send" size={18} color={colors.mineInk} />
        </Pressable>
      </View>
    );
  }

  return (
    <GestureDetector gesture={gesture}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={holding ? t("voiceRecorder.releaseToSendThe") : t("voiceRecorder.holdToRecordA")}
        disabled={disabled}
        style={[styles.button, holding && styles.recording, disabled && styles.disabled]}
      >
        <Ionicons name="mic" size={18} color={holding ? colors.mineInk : colors.muted} />
      </Pressable>
    </GestureDetector>
  );
}

export function VoiceRecordingBar({ preview }: { preview: { duration: number; levels: number[]; cancelArmed: boolean; locked?: boolean } }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.bar, preview.cancelArmed && styles.barCancel]} accessibilityLabel={t("voiceRecorder.recordingVoiceNote")}>
      <View style={styles.wave}>
        {preview.levels.slice(-24).map((level, index) => (
          <View key={`${index}-${level}`} style={[styles.barLine, { height: 6 + level * 22 }]} />
        ))}
      </View>
      <Text style={styles.time}>{formatDuration(preview.duration)}</Text>
      <Text style={styles.cancel}>{preview.locked ? t("voiceRecorder.lockedTapSend") : preview.cancelArmed ? t("voiceRecorder.releaseToCancel") : t("voiceRecorder.slideToCancelSlide")}</Text>
    </View>
  );
}

function makeStyles(C: Palette) {
  return StyleSheet.create({
    controls: { flexDirection: "row", alignItems: "center", gap: 4 },
    button: {
      minWidth: 44,
      height: 44,
      borderRadius: 22,
      paddingHorizontal: 8,
      alignItems: "center",
      justifyContent: "center",
    },
    // Theme accent, not alarm red: recording is a normal state.
    recording: { backgroundColor: C.mine },
    disabled: { opacity: 0.42 },
    bar: {
      minHeight: 48,
      borderRadius: 24,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: withAlpha(C.purple, 0.35),
      backgroundColor: withAlpha(C.purple, 0.1),
      paddingHorizontal: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    barCancel: { backgroundColor: withAlpha(C.muted, 0.12), borderColor: C.line },
    wave: { flex: 1, height: 32, flexDirection: "row", alignItems: "center", gap: 2 },
    barLine: { width: 3, borderRadius: 2, backgroundColor: C.purple },
    time: { color: C.ink, fontSize: 13, fontVariant: ["tabular-nums"], fontWeight: "700" },
    cancel: { color: C.muted, fontSize: 11 },
  });
}
