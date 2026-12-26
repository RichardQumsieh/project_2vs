import { Ionicons } from "@expo/vector-icons";
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import * as Haptics from "expo-haptics";
import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import { I18nManager, Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { withExternalActivity } from "./app-lock";
import { readUriBytes } from "./media-io";
import type { NativeMediaAsset } from "./prepare-chat-media";
import { withAlpha } from "./color";
import { useColors, useThemedStyles, type Palette } from "./theme";
import {
  compactWave,
  formatDuration,
  meteringToLevel,
  nextVoicePhase,
  VOICE_CANCEL_DISTANCE,
  VOICE_LOCK_DISTANCE,
  voiceCancelArmed,
  voiceCancelProgress,
  voiceLockArmed,
  voiceLockProgress,
  voiceReleaseOutcome,
  type VoiceEvent,
  type VoicePhase,
} from "./voice-gesture";
import { t } from "./i18n";

export type RecordedVoiceNote = {
  asset: NativeMediaAsset;
  duration: number;
  wave: number[];
};

export type VoicePreview = {
  duration: number;
  levels: number[];
  cancelArmed: boolean;
  locked: boolean;
  /** Finger travel toward cancelling, in px (0 or more). */
  cancelTravel: number;
  /** 0 → 1 progress toward cancelling. */
  cancelProgress: number;
  /** 0 → 1 progress toward locking. */
  lockProgress: number;
};

export type VoiceRecorderHandle = {
  cancel: () => void;
  send: () => void;
};

const voiceNoteOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  isMeteringEnabled: true,
};

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

type Props = {
  ref?: React.Ref<VoiceRecorderHandle>;
  disabled?: boolean;
  onRecorded: (note: RecordedVoiceNote) => void;
  onError: (message: string) => void;
  onRecordingChange?: (recording: boolean) => void;
  onPreview?: (preview: VoicePreview | null) => void;
  onLockedChange?: (locked: boolean) => void;
};

/**
 * WhatsApp-style voice notes. The mic sits in the send slot on the right.
 * Hold and slide: left cancels (the "‹ Slide to cancel" hint follows the finger), up locks,
 * lifting the finger sends. A quick tap starts a locked, hands-free recording.
 * The touch is tracked by a Gesture Handler pan on a plain view (no Pressable in between,
 * which on Android can swallow the move events), and the mic stays mounted for the whole hold.
 */
export function NativeVoiceRecorder({ ref, disabled, onRecorded, onError, onRecordingChange, onPreview, onLockedChange }: Props) {
  const recorder = useAudioRecorder(voiceNoteOptions);
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const phaseRef = useRef<VoicePhase>("idle");
  const move = (event: VoiceEvent) => {
    const next = nextVoicePhase(phaseRef.current, event);
    phaseRef.current = next;
    setPhase(next);
  };
  const levelsRef = useRef<number[]>([]);
  const cancelRef = useRef(false);
  const lockedRef = useRef(false);
  const activeRef = useRef(false);
  const startPendingRef = useRef(false);
  const gestureActiveRef = useRef(false);
  const releaseAfterStartRef = useRef<"send" | "cancel" | "lock" | null>(null);
  const startedAt = useRef(0);
  const pressedAt = useRef(0);
  const movedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdingRef = useRef(false);
  const travelRef = useRef({ cancel: 0, cancelProgress: 0, lockProgress: 0 });
  const locked = phase === "locked";
  const holding = phase === "holding";
  const micScale = useSharedValue(1);

  function resetToIdle(event: VoiceEvent) {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    holdingRef.current = false;
    lockedRef.current = false;
    cancelRef.current = false;
    levelsRef.current = [];
    travelRef.current = { cancel: 0, cancelProgress: 0, lockProgress: 0 };
    move(event);
    micScale.value = withTiming(1, { duration: 160, easing: EASE });
    onRecordingChange?.(false);
    onLockedChange?.(false);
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
      cancelTravel: isLocked ? 0 : travelRef.current.cancel,
      cancelProgress: isLocked ? 0 : travelRef.current.cancelProgress,
      lockProgress: isLocked ? 1 : travelRef.current.lockProgress,
    });
  }

  function lock() {
    if (lockedRef.current || !holdingRef.current) return;
    lockedRef.current = true;
    cancelRef.current = false;
    travelRef.current = { cancel: 0, cancelProgress: 0, lockProgress: 1 };
    move("lock");
    micScale.value = withTiming(1, { duration: 160, easing: EASE });
    onLockedChange?.(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => undefined);
    publish(false, true);
  }

  async function start() {
    if (disabled || holdingRef.current || startPendingRef.current) return;
    startPendingRef.current = true;
    gestureActiveRef.current = true;
    releaseAfterStartRef.current = null;
    holdingRef.current = true;
    pressedAt.current = Date.now();
    movedRef.current = false;
    move("start");
    micScale.value = withTiming(1.18, { duration: 180, easing: EASE });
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
      if (!gestureActiveRef.current && releaseAfterStartRef.current !== "lock") return;
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      if (!gestureActiveRef.current && releaseAfterStartRef.current !== "lock") {
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        return;
      }
      await recorder.prepareToRecordAsync(voiceNoteOptions);
      if (!gestureActiveRef.current && releaseAfterStartRef.current !== "lock") {
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        return;
      }
      recorder.record();
      activeRef.current = true;
      startedAt.current = Date.now();
      publish(cancelRef.current);
      timerRef.current = setInterval(() => {
        const status = recorder.getStatus();
        if (!status.isRecording) return;
        levelsRef.current = [...levelsRef.current, meteringToLevel(status.metering)].slice(-240);
        publish(cancelRef.current);
      }, 120);
    } catch (cause) {
      gestureActiveRef.current = false;
      releaseAfterStartRef.current = null;
      resetToIdle("error");
      onError(cause instanceof Error ? cause.message : "Could not start recording.");
    } finally {
      startPendingRef.current = false;
      if (!gestureActiveRef.current) {
        const pendingRelease = releaseAfterStartRef.current;
        const outcome: "send" | "cancel" | "lock" = pendingRelease ?? "cancel";
        releaseAfterStartRef.current = null;
        if ((outcome as string) === "lock") {
          lock();
        } else if (activeRef.current) {
          void finish(outcome === "cancel");
        } else {
          resetToIdle("cancel");
        }
      }
    }
  }

  async function finish(cancelled: boolean) {
    gestureActiveRef.current = false;
    if (startPendingRef.current) {
      releaseAfterStartRef.current = cancelled ? "cancel" : "send";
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

  function release(interrupted: boolean) {
    if (lockedRef.current) return;
    const outcome = voiceReleaseOutcome({
      locked: false,
      cancelArmed: cancelRef.current,
      heldMs: Date.now() - pressedAt.current,
      moved: movedRef.current,
      interrupted,
    });
    if (outcome === "lock") {
      if (startPendingRef.current) {
        gestureActiveRef.current = false;
        releaseAfterStartRef.current = "lock";
        return;
      }
      gestureActiveRef.current = false;
      lock();
      return;
    }
    void finish(outcome === "cancel");
  }

  useImperativeHandle(ref, () => ({
    cancel: () => { void finish(true); },
    send: () => { void finish(false); },
  }));

  const rtl = I18nManager.isRTL;
  const gesture = Gesture.Pan()
    .runOnJS(true)
    .enabled(!disabled)
    .minDistance(0)
    .shouldCancelWhenOutside(false)
    .onBegin(() => { void start(); })
    .onUpdate((event) => {
      if (lockedRef.current || !holdingRef.current) return;
      if (Math.abs(event.translationX) > 8 || Math.abs(event.translationY) > 8) movedRef.current = true;
      const rtlNow = rtl;
      travelRef.current = {
        cancel: Math.max(0, rtlNow ? event.translationX : -event.translationX),
        cancelProgress: voiceCancelProgress(event.translationX, rtlNow, VOICE_CANCEL_DISTANCE),
        lockProgress: voiceLockProgress(event.translationY, VOICE_LOCK_DISTANCE),
      };
      if (voiceLockArmed(event.translationY, VOICE_LOCK_DISTANCE) && !voiceCancelArmed(event.translationX, rtlNow, VOICE_CANCEL_DISTANCE)) {
        lock();
        return;
      }
      const armed = voiceCancelArmed(event.translationX, rtlNow, VOICE_CANCEL_DISTANCE);
      if (armed !== cancelRef.current) {
        cancelRef.current = armed;
        void Haptics.selectionAsync().catch(() => undefined);
      }
      publish(cancelRef.current);
    })
    .onFinalize((_event, success) => {
      release(!success);
    });

  const micStyle = useAnimatedStyle(() => ({ transform: [{ scale: micScale.value }] }));

  // Once locked the finger is gone, so the mic gives way to nothing here: the composer shows
  // Cancel (bin) and Send in its place.
  if (locked) return <View style={styles.lockedSpacer} />;

  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        accessible
        accessibilityRole="button"
        accessibilityLabel={holding ? t("voiceRecorder.releaseToSendThe") : t("voiceRecorder.holdToRecordA")}
        accessibilityHint={t("voiceRecorder.tapToRecordLocked")}
        style={[styles.slot, disabled && styles.disabled]}
      >
        <Animated.View style={[styles.mic, holding && { backgroundColor: colors.mine }, micStyle]}>
          <Ionicons name="mic" size={holding ? 22 : 21} color={holding ? colors.mineInk : colors.muted} />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

/** Cancel and Send for a locked recording, shown in the composer in place of the mic. */
export function VoiceLockedControls({ onCancel, onSend }: { onCancel: () => void; onSend: () => void }) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.lockedControls}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("voiceRecorder.discardTheLockedRecording")} onPress={onCancel} hitSlop={6} style={({ pressed }) => [styles.trash, pressed && { opacity: 0.6 }]}>
        <Ionicons name="trash-outline" size={20} color={colors.red} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t("voiceRecorder.sendTheLockedVoice")} onPress={onSend} style={({ pressed }) => [styles.send, pressed && { opacity: 0.8 }]}>
        <Ionicons name="arrow-up" size={20} color={colors.mineInk} />
      </Pressable>
    </View>
  );
}

/**
 * Replaces the text field while recording: a pulsing dot, the timer, the live waveform, and
 * the "‹ Slide to cancel" hint that slides with the finger. Locked recordings show a lock instead.
 */
export function VoiceRecordingBar({ preview }: { preview: VoicePreview }) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const rtl = I18nManager.isRTL;
  const pulse = useSharedValue(1);
  useEffect(() => {
    let on = true;
    const id = setInterval(() => {
      on = !on;
      pulse.value = withTiming(on ? 1 : 0.35, { duration: 520, easing: Easing.inOut(Easing.quad) });
    }, 560);
    return () => clearInterval(id);
  }, [pulse]);
  const dotStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));
  const shift = Math.min(preview.cancelTravel, 160) * (rtl ? 1 : -1) * 0.6;
  const hintStyle = {
    opacity: preview.cancelArmed ? 1 : 1 - preview.cancelProgress * 0.55,
    transform: [{ translateX: shift }],
  };

  return (
    <View style={styles.bar} accessibilityLabel={t("voiceRecorder.recordingVoiceNote")}>
      <Animated.View style={[styles.dot, { backgroundColor: preview.cancelArmed ? colors.muted : colors.red }, dotStyle]} />
      <Text style={[styles.time, { color: colors.ink }]}>{formatDuration(preview.duration)}</Text>
      {preview.locked ? (
        <View style={styles.lockedLabel}>
          <Ionicons name="lock-closed" size={13} color={colors.purple} />
          <Text style={[styles.hint, { color: colors.muted }]} numberOfLines={1}>{t("voiceRecorder.lockedTapSend")}</Text>
        </View>
      ) : (
        <>
          <View style={[styles.lockChip, { borderColor: withAlpha(colors.purple, 0.35), opacity: 0.6 + preview.lockProgress * 0.4 }]} accessibilityLabel={t("voiceRecorder.slideUpToLock")}>
            <Ionicons name="lock-open-outline" size={12} color={colors.purple} />
            <Ionicons name="chevron-up" size={11} color={colors.muted} />
          </View>
          <View style={[styles.hintWrap, hintStyle]} pointerEvents="none">
            <Ionicons name={preview.cancelArmed ? "trash-outline" : rtl ? "chevron-forward" : "chevron-back"} size={14} color={preview.cancelArmed ? colors.red : colors.muted} />
            <Text style={[styles.hint, { color: preview.cancelArmed ? colors.red : colors.muted }]} numberOfLines={1}>
              {preview.cancelArmed ? t("voiceRecorder.releaseToCancel") : t("voiceRecorder.slideToCancel")}
            </Text>
          </View>
        </>
      )}
    </View>
  );
}

function makeStyles(C: Palette) {
  return StyleSheet.create({
    slot: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    lockedSpacer: { width: 0, height: 44 },
    mic: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
    lockHint: {
      position: "absolute",
      bottom: 54,
      width: 34,
      paddingVertical: 8,
      borderRadius: 17,
      borderWidth: StyleSheet.hairlineWidth,
      alignItems: "center",
      gap: 2,
      shadowColor: "#000000",
      shadowOpacity: 0.12,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
      elevation: 3,
    },
    disabled: { opacity: 0.42 },
    lockedControls: { flexDirection: "row", alignItems: "center", gap: 6 },
    trash: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: withAlpha(C.red, C.scheme === "dark" ? 0.18 : 0.1) },
    send: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: C.purple },
    bar: { flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, overflow: "hidden" },
    dot: { width: 9, height: 9, borderRadius: 5 },
    lockChip: { flexDirection: "row", alignItems: "center", gap: 1, paddingHorizontal: 6, height: 24, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
    lockedLabel: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
    hintWrap: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 2 },
    hint: { fontSize: 13, fontWeight: "500" },
    time: { fontSize: 14, fontVariant: ["tabular-nums"], fontWeight: "600", minWidth: 36 },
    barLine: { width: 2.5, borderRadius: 2 },
  });
}
