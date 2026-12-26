/**
 * Pinned messages in a chat: the glass duration chooser, the compact glass pinned bar
 * under the chat header, and the hook that keeps the pins in sync (server list, realtime
 * "pins:updated" frames, and local expiry). Motion is withTiming only.
 */
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { ChatGlassBackdrop, GlassOrbs } from "./chat-glass";
import {
  clampPinIndex,
  msUntilNextExpiry,
  nextPinIndex,
  onPinsUpdated,
  pinRemaining,
  pinsApi,
  visiblePins,
  PIN_DURATIONS,
  type ChatPin,
  type PinDuration,
} from "./chat-pins";
import { t } from "./i18n";
import { useColors } from "./theme";

const EASE = Easing.out(Easing.cubic);

export type PinnedPreview = { id: string; text: string } | null;

export function useChatPins(conversationId: string, cookie: string | null | undefined, enabled: boolean) {
  const [pins, setPins] = useState<ChatPin[]>([]);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    try {
      const result = await pinsApi.list(conversationId, cookie);
      setPins(Array.isArray(result.pins) ? result.pins : []);
      setNow(Date.now());
    } catch {
      // Older servers without pins, or offline: keep what we have.
    }
  }, [conversationId, cookie]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const off = onPinsUpdated(conversationId, (next) => {
      if (next) {
        setPins(next);
        setNow(Date.now());
      } else {
        void refresh();
      }
    });
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      off();
      sub.remove();
    };
  }, [conversationId, enabled, refresh]);

  const visible = useMemo(() => visiblePins(pins, now), [pins, now]);

  // Drop timed pins on the device the moment they expire.
  useEffect(() => {
    const wait = msUntilNextExpiry(pins, Date.now());
    if (wait === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(wait + 250, 2_147_000_000));
    return () => clearTimeout(timer);
  }, [pins, now, visible.length]);

  const pin = useCallback(async (messageKey: string, duration: PinDuration) => {
    const result = await pinsApi.pin(conversationId, messageKey, duration, cookie);
    setPins(result.pins ?? []);
    setNow(Date.now());
    return result.dropped ?? [];
  }, [conversationId, cookie]);

  const unpin = useCallback(async (messageKey: string) => {
    const result = await pinsApi.unpin(conversationId, messageKey, cookie);
    setPins(result.pins ?? []);
    setNow(Date.now());
  }, [conversationId, cookie]);

  return { pins: visible, now, pin, unpin, refresh };
}

function remainingLabel(pin: ChatPin, now: number): string | null {
  const left = pinRemaining(pin, now);
  if (left.kind === "forever") return null;
  if (left.kind === "days") return t("pins.leftDays", { count: left.value });
  if (left.kind === "hours") return t("pins.leftHours", { count: left.value });
  return t("pins.leftMinutes", { count: left.value });
}

/**
 * Compact glass bar showing one pinned message. Tap jumps to it and moves on to the next pin.
 */
export function PinnedMessagesBar({
  pins,
  now,
  previewFor,
  onJump,
  onUnpin,
}: {
  pins: readonly ChatPin[];
  now: number;
  previewFor: (messageKey: string) => PinnedPreview;
  onJump: (messageKey: string, preview: PinnedPreview) => void;
  onUnpin: (messageKey: string) => void;
}) {
  const colors = useColors();
  const dark = colors.scheme === "dark";
  const [index, setIndex] = useState(0);
  const shown = clampPinIndex(index, pins.length);
  const progress = useSharedValue(0);
  const swap = useSharedValue(1);
  const hasPins = pins.length > 0;

  useEffect(() => {
    progress.value = withTiming(hasPins ? 1 : 0, { duration: hasPins ? 260 : 180, easing: EASE });
  }, [hasPins, progress]);

  const current = pins[shown];
  const currentKey = current?.messageKey ?? "";
  useEffect(() => {
    swap.value = 0;
    swap.value = withTiming(1, { duration: 220, easing: EASE });
  }, [currentKey, swap]);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * -8 }],
  }));
  const textStyle = useAnimatedStyle(() => ({
    opacity: swap.value,
    transform: [{ translateY: (1 - swap.value) * 4 }],
  }));

  if (!current) return null;
  const preview = previewFor(current.messageKey);
  const label = pins.length > 1 ? t("pins.pinnedCount", { index: shown + 1, total: pins.length }) : t("pins.pinnedBar");
  const left = remainingLabel(current, now);

  return (
    <Animated.View style={[styles.barWrap, containerStyle]} pointerEvents="box-none">
      <View style={[styles.bar, { borderColor: dark ? "rgba(255,255,255,0.14)" : "rgba(39,36,51,0.10)" }]}>
        <ChatGlassBackdrop edge="all" variant={1} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}. ${preview?.text ?? t("pins.unavailable")}`}
          accessibilityHint={pins.length > 1 ? t("pins.tapToCycle") : undefined}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            onJump(current.messageKey, preview);
            if (pins.length > 1) setIndex(nextPinIndex(shown, pins.length));
          }}
          style={({ pressed }) => [styles.barMain, pressed ? { opacity: 0.75 } : null]}
        >
          <View style={styles.segments} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {(pins.length > 1 ? pins : [current]).map((pin, i) => (
              <View
                key={pin.id}
                style={[
                  styles.segment,
                  { backgroundColor: i === shown || pins.length === 1 ? colors.purple : dark ? "rgba(255,255,255,0.22)" : "rgba(39,36,51,0.16)" },
                ]}
              />
            ))}
          </View>
          <Ionicons name="pin" size={14} color={colors.purple} />
          <Animated.View style={[styles.barText, textStyle]}>
            <View style={styles.barLabelRow}>
              <Text numberOfLines={1} style={[styles.barLabel, { color: colors.purple }]}>{label}</Text>
              {left ? <Text numberOfLines={1} style={[styles.barLeft, { color: colors.muted }]}>· {left}</Text> : null}
            </View>
            <Text numberOfLines={1} style={[styles.barPreview, { color: colors.ink }]}>{preview?.text?.trim() || t("pins.unavailable")}</Text>
          </Animated.View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("pins.unpin")}
          hitSlop={8}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            onUnpin(current.messageKey);
          }}
          style={({ pressed }) => [styles.unpinButton, pressed ? { opacity: 0.6 } : null]}
        >
          <Ionicons name="close" size={16} color={colors.muted} />
        </Pressable>
      </View>
    </Animated.View>
  );
}

const DURATION_LABEL: Record<PinDuration, "pins.duration24h" | "pins.duration7d" | "pins.duration30d" | "pins.forever"> = {
  "24h": "pins.duration24h",
  "7d": "pins.duration7d",
  "30d": "pins.duration30d",
  forever: "pins.forever",
};

const DURATION_ICON: Record<PinDuration, React.ComponentProps<typeof Ionicons>["name"]> = {
  "24h": "time-outline",
  "7d": "calendar-outline",
  "30d": "calendar-number-outline",
  forever: "infinite-outline",
};

/** Glass chooser: pin for 24 hours, 7 days, 30 days or forever (and unpin when already pinned). */
export function PinDurationSheet({
  visible,
  preview,
  alreadyPinned,
  busy,
  error,
  onChoose,
  onUnpin,
  onClose,
}: {
  visible: boolean;
  preview: string | null;
  alreadyPinned: boolean;
  busy: boolean;
  error: string | null;
  onChoose: (duration: PinDuration) => void;
  onUnpin: () => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const dark = colors.scheme === "dark";
  const progress = useSharedValue(0);
  const [mounted, setMounted] = useState(visible);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = withTiming(1, { duration: 240, easing: EASE });
      return;
    }
    progress.value = withTiming(0, { duration: 160, easing: Easing.in(Easing.cubic) });
    const timer = setTimeout(() => setMounted(false), 180);
    return () => clearTimeout(timer);
  }, [visible, progress]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const cardStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 24 }, { scale: 0.97 + progress.value * 0.03 }],
  }));

  if (!mounted) return null;
  const divider = dark ? "rgba(255,255,255,0.08)" : "rgba(39,36,51,0.07)";
  const pressedFill = dark ? "rgba(255,255,255,0.08)" : "rgba(39,36,51,0.05)";

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: dark ? "rgba(4,4,10,0.55)" : "rgba(28,24,40,0.32)" }, backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={t("pins.cancel")} onPress={onClose} />
      </Animated.View>
      <View style={styles.sheetCenter} pointerEvents="box-none">
        <Animated.View style={[styles.sheetCard, { borderColor: dark ? "rgba(255,255,255,0.14)" : "rgba(39,36,51,0.08)" }, cardStyle]}>
          <GlassOrbs variant={0} />
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: dark ? "rgba(24,22,34,0.82)" : "rgba(255,255,255,0.86)" }]} />
          <View style={styles.sheetHeader}>
            <View style={[styles.sheetIcon, { backgroundColor: dark ? "rgba(255,255,255,0.08)" : "rgba(39,36,51,0.05)" }]}>
              <Ionicons name="pin" size={18} color={colors.purple} />
            </View>
            <Text style={[styles.sheetTitle, { color: colors.ink }]}>{t("pins.chooseTitle")}</Text>
            <Text style={[styles.sheetHint, { color: colors.muted }]}>{t("pins.chooseHint")}</Text>
            {preview ? (
              <Text numberOfLines={2} style={[styles.sheetPreview, { color: colors.ink, borderColor: divider }]}>{preview}</Text>
            ) : null}
          </View>
          {PIN_DURATIONS.map((duration) => (
            <Pressable
              key={duration}
              accessibilityRole="button"
              disabled={busy}
              onPress={() => onChoose(duration)}
              style={({ pressed }) => [styles.sheetRow, { borderTopColor: divider }, pressed ? { backgroundColor: pressedFill } : null]}
            >
              <Ionicons name={DURATION_ICON[duration]} size={19} color={colors.purple} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.sheetRowLabel, { color: colors.ink }]}>{t(DURATION_LABEL[duration])}</Text>
                {duration === "forever" ? <Text style={[styles.sheetRowHint, { color: colors.muted }]}>{t("pins.foreverHint")}</Text> : null}
              </View>
            </Pressable>
          ))}
          {alreadyPinned ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={onUnpin}
              style={({ pressed }) => [styles.sheetRow, { borderTopColor: divider }, pressed ? { backgroundColor: pressedFill } : null]}
            >
              <Ionicons name="pin-outline" size={19} color="#B42318" />
              <Text style={[styles.sheetRowLabel, { color: "#B42318", flex: 1 }]}>{t("pins.unpin")}</Text>
            </Pressable>
          ) : null}
          {error ? <Text style={[styles.sheetError, { borderTopColor: divider }]}>{error}</Text> : null}
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => [styles.sheetRow, styles.sheetCancel, { borderTopColor: divider }, pressed ? { backgroundColor: pressedFill } : null]}
          >
            <Text style={[styles.sheetRowLabel, { color: colors.muted }]}>{t("pins.cancel")}</Text>
          </Pressable>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  barWrap: { paddingHorizontal: 12, paddingTop: 6 },
  bar: {
    minHeight: 46,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    flexDirection: "row",
    alignItems: "center",
  },
  barMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 9, paddingStart: 10, paddingVertical: 6, minHeight: 46 },
  segments: { width: 3, alignSelf: "stretch", marginVertical: 8, gap: 2 },
  segment: { flex: 1, borderRadius: 2 },
  barText: { flex: 1 },
  barLabelRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  barLabel: { fontSize: 11, fontWeight: "700", letterSpacing: 0.2 },
  barLeft: { fontSize: 11, fontWeight: "500" },
  barPreview: { fontSize: 13, lineHeight: 18, marginTop: 1 },
  unpinButton: { width: 40, alignSelf: "stretch", alignItems: "center", justifyContent: "center" },
  sheetCenter: { flex: 1, justifyContent: "center", paddingHorizontal: 28 },
  sheetCard: { borderRadius: 24, borderWidth: StyleSheet.hairlineWidth * 2, overflow: "hidden" },
  sheetHeader: { alignItems: "center", paddingHorizontal: 18, paddingTop: 18, paddingBottom: 12, gap: 6 },
  sheetIcon: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  sheetTitle: { fontSize: 17, fontWeight: "700" },
  sheetHint: { fontSize: 12, lineHeight: 17, textAlign: "center" },
  sheetPreview: { marginTop: 4, alignSelf: "stretch", fontSize: 13, lineHeight: 18, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  sheetRow: { minHeight: 52, paddingHorizontal: 18, flexDirection: "row", alignItems: "center", gap: 12, borderTopWidth: StyleSheet.hairlineWidth },
  sheetRowLabel: { fontSize: 15, fontWeight: "600" },
  sheetRowHint: { fontSize: 11, marginTop: 1 },
  sheetCancel: { justifyContent: "center" },
  sheetError: { paddingHorizontal: 18, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, color: "#B42318", fontSize: 12, textAlign: "center" },
});
