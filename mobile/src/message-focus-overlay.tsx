/**
 * Long-press message focus: the pressed message lifts above a blurred, dimmed backdrop, a glass
 * emoji bar floats next to it and a compact glass action menu lists Reply, Copy, Star…
 * Also the matching glass confirmation for deleting a message.
 * Motion is withTiming only (no springs), and every surface follows light and dark mode.
 */
import { BlurView } from "expo-blur";
import { GlassOrbs } from "./chat-glass";
import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { quickReactions } from "../../frontend/lib/chat-extras";
import { withAlpha } from "./color";
import { t } from "./i18n";
import { layoutMessageFocus, type Rect } from "./message-ui-layout";
import { useColors } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const REACTION_H = 58;
const ROW_H = 46;
const MENU_W = 232;

export type MessageAnchor = Rect;

export type FocusAction = {
  key: string;
  label: string;
  icon: React.ComponentProps<typeof Ionicons>["name"];
  danger?: boolean;
  accent?: boolean;
  onPress: () => void;
};

function useGlass() {
  const colors = useColors();
  const dark = colors.scheme === "dark";
  return {
    dark,
    colors,
    fill: dark ? "rgba(24, 22, 34, 0.78)" : "rgba(255, 255, 255, 0.82)",
    border: dark ? "rgba(255, 255, 255, 0.14)" : "rgba(39, 36, 51, 0.08)",
    divider: dark ? "rgba(255, 255, 255, 0.08)" : "rgba(39, 36, 51, 0.07)",
    pressed: dark ? "rgba(255, 255, 255, 0.08)" : "rgba(39, 36, 51, 0.05)",
    backdrop: dark ? "rgba(4, 4, 10, 0.55)" : "rgba(28, 24, 40, 0.32)",
  };
}

function Glass({ children, radius, style }: { children: React.ReactNode; radius: number; style?: object }) {
  const glass = useGlass();
  return (
    <View style={[{ borderRadius: radius, borderWidth: StyleSheet.hairlineWidth * 2, borderColor: glass.border, overflow: "hidden", backgroundColor: glass.fill }, style]}>
      <GlassOrbs variant={0} />
      <BlurView pointerEvents="none" intensity={glass.dark ? 48 : 60} tint={glass.dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: glass.fill }]} />
      {children}
    </View>
  );
}

export function MessageFocusOverlay({
  visible,
  anchor,
  mine,
  preview,
  currentReaction,
  actions,
  onReact,
  onMoreReactions,
  onClose,
}: {
  visible: boolean;
  anchor: MessageAnchor | null;
  mine: boolean;
  preview: React.ReactNode;
  currentReaction?: string;
  actions: FocusAction[];
  onReact: (emoji: string) => void;
  onMoreReactions: () => void;
  onClose: () => void;
}) {
  const glass = useGlass();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const progress = useSharedValue(0);
  const [mounted, setMounted] = useState(visible);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = withTiming(1, { duration: 220, easing: EASE });
    } else if (mounted) {
      progress.value = withTiming(0, { duration: 150, easing: Easing.in(Easing.cubic) });
      const timer = setTimeout(() => setMounted(false), 160);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [visible]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const liftStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: 0.97 + progress.value * 0.03 }, { translateY: (1 - progress.value) * 6 }],
  }));
  const barStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 10 }, { scale: 0.94 + progress.value * 0.06 }],
  }));
  const menuStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * -8 }, { scale: 0.96 + progress.value * 0.04 }],
  }));

  if (!mounted) return null;

  const reactions: readonly string[] = currentReaction && !(quickReactions as readonly string[]).includes(currentReaction)
    ? [...quickReactions, currentReaction]
    : quickReactions;
  const reactionWidth = reactions.length * 44 + 44 + 16;
  const menuHeight = actions.length * ROW_H + 12;
  const layout = layoutMessageFocus({
    screenWidth: width,
    screenHeight: height,
    anchor,
    mine,
    reactionHeight: REACTION_H,
    reactionWidth,
    menuHeight,
    menuWidth: MENU_W,
    topInset: insets.top,
    bottomInset: insets.bottom,
  });

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]}>
        <BlurView pointerEvents="none" intensity={glass.dark ? 36 : 28} tint={glass.dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: glass.backdrop }]} />
      </Animated.View>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={t("cancel")} onPress={onClose} />

      <Animated.View
        pointerEvents="none"
        style={[
          styles.preview,
          { top: layout.previewTop, left: layout.previewLeft, maxWidth: layout.previewWidth, maxHeight: layout.previewMaxHeight },
          liftStyle,
        ]}
      >
        {preview}
      </Animated.View>

      <Animated.View style={[styles.float, { top: layout.reactionTop, left: layout.reactionLeft }, barStyle]}>
        <Glass radius={REACTION_H / 2} style={styles.reactionBar}>
          <View style={styles.reactionRow} accessibilityRole="toolbar" accessibilityLabel={t("chatExtras.react")}>
            {reactions.map((emoji) => {
              const selected = currentReaction === emoji;
              return (
                <Pressable
                  key={emoji}
                  accessibilityRole="button"
                  accessibilityLabel={selected ? t("chatExtras.removeReaction", { emoji }) : t("chatExtras.reactWith", { emoji })}
                  accessibilityState={{ selected }}
                  onPress={() => onReact(emoji)}
                  style={({ pressed }) => [
                    styles.reactionButton,
                    selected && { backgroundColor: withAlpha(glass.colors.purple, glass.dark ? 0.38 : 0.16) },
                    pressed && { backgroundColor: glass.pressed },
                  ]}
                >
                  <Text style={styles.reactionEmoji}>{emoji}</Text>
                </Pressable>
              );
            })}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("emoji.moreReactions")}
              onPress={onMoreReactions}
              style={({ pressed }) => [styles.reactionButton, { backgroundColor: withAlpha(glass.colors.purple, glass.dark ? 0.22 : 0.1) }, pressed && { opacity: 0.7 }]}
            >
              <Ionicons name="add" size={22} color={glass.colors.purple} />
            </Pressable>
          </View>
        </Glass>
      </Animated.View>

      <Animated.View style={[styles.float, styles.shadow, { top: layout.menuTop, left: layout.menuLeft, width: layout.menuWidth }, menuStyle]}>
        <Glass radius={20}>
          <ScrollView bounces={false} style={{ maxHeight: Math.max(ROW_H * 3, height - insets.bottom - layout.menuTop - 12) }} contentContainerStyle={styles.menuContent}>
            {actions.map((action, index) => {
              const tint = action.danger ? glass.colors.red : action.accent ? glass.colors.purple : glass.colors.ink;
              return (
                <Pressable
                  key={action.key}
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                  onPress={action.onPress}
                  style={({ pressed }) => [
                    styles.menuRow,
                    index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: glass.divider },
                    pressed && { backgroundColor: glass.pressed },
                  ]}
                >
                  <Text style={[styles.menuLabel, { color: tint }, action.danger && { fontWeight: "700" }]} numberOfLines={1}>{action.label}</Text>
                  <Ionicons name={action.icon} size={19} color={action.danger ? glass.colors.red : withAlpha(tint, 0.8)} />
                </Pressable>
              );
            })}
          </ScrollView>
        </Glass>
      </Animated.View>
    </Modal>
  );
}

export function DeleteMessageDialog({
  visible,
  canDeleteEveryone,
  onDeleteMe,
  onDeleteEveryone,
  onClose,
}: {
  visible: boolean;
  canDeleteEveryone: boolean;
  onDeleteMe: () => void;
  onDeleteEveryone: () => void;
  onClose: () => void;
}) {
  const glass = useGlass();
  const progress = useSharedValue(0);
  const [mounted, setMounted] = useState(visible);
  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = withTiming(1, { duration: 200, easing: EASE });
    } else if (mounted) {
      progress.value = withTiming(0, { duration: 140, easing: Easing.in(Easing.cubic) });
      const timer = setTimeout(() => setMounted(false), 150);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [visible]);
  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const cardStyle = useAnimatedStyle(() => ({ opacity: progress.value, transform: [{ scale: 0.94 + progress.value * 0.06 }] }));
  if (!mounted) return null;

  const choices: { key: string; label: string; icon: React.ComponentProps<typeof Ionicons>["name"]; onPress: () => void }[] = [
    ...(canDeleteEveryone ? [{ key: "everyone", label: t("deleteForEveryone"), icon: "people-outline" as const, onPress: onDeleteEveryone }] : []),
    { key: "me", label: t("deleteForMe"), icon: "trash-outline", onPress: onDeleteMe },
  ];

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]}>
        <BlurView pointerEvents="none" intensity={glass.dark ? 32 : 24} tint={glass.dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: glass.backdrop }]} />
      </Animated.View>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={t("cancel")} onPress={onClose} />
      <View style={styles.center} pointerEvents="box-none">
        <Animated.View style={[styles.dialog, styles.shadow, cardStyle]}>
          <Glass radius={26}>
            <View style={styles.dialogBody}>
              <View style={[styles.dialogIcon, { backgroundColor: withAlpha(glass.colors.red, glass.dark ? 0.22 : 0.1) }]}>
                <Ionicons name="trash-outline" size={24} color={glass.colors.red} />
              </View>
              <Text style={[styles.dialogTitle, { color: glass.colors.ink }]}>{t("deleteTitle")}</Text>
              <View style={[styles.dialogChoices, { borderColor: glass.divider }]}>
                {choices.map((choice, index) => (
                  <Pressable
                    key={choice.key}
                    accessibilityRole="button"
                    accessibilityLabel={choice.label}
                    onPress={choice.onPress}
                    style={({ pressed }) => [
                      styles.dialogRow,
                      index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: glass.divider },
                      pressed && { backgroundColor: glass.pressed },
                    ]}
                  >
                    <Ionicons name={choice.icon} size={19} color={glass.colors.red} />
                    <Text style={[styles.dialogRowText, { color: glass.colors.red }]}>{choice.label}</Text>
                  </Pressable>
                ))}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("cancel")}
                onPress={onClose}
                style={({ pressed }) => [styles.dialogCancel, { backgroundColor: pressed ? glass.pressed : withAlpha(glass.colors.ink, glass.dark ? 0.08 : 0.05) }]}
              >
                <Text style={[styles.dialogCancelText, { color: glass.colors.ink }]}>{t("cancel")}</Text>
              </Pressable>
            </View>
          </Glass>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  float: { position: "absolute" },
  shadow: {
    shadowColor: "#000000",
    shadowOpacity: 0.22,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
  preview: {
    position: "absolute",
    overflow: "hidden",
    borderRadius: 18,
    shadowColor: "#000000",
    shadowOpacity: 0.25,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  },
  reactionBar: { height: REACTION_H, justifyContent: "center" },
  reactionRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 0 },
  reactionButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  reactionEmoji: { fontSize: 25 },
  menuContent: { paddingVertical: 6 },
  menuRow: { height: ROW_H, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  menuLabel: { fontSize: 15, fontWeight: "500", flexShrink: 1 },
  center: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", paddingHorizontal: 28 },
  dialog: { width: "100%", maxWidth: 330 },
  dialogBody: { paddingHorizontal: 18, paddingTop: 22, paddingBottom: 16, alignItems: "center" },
  dialogIcon: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", marginBottom: 12 },
  dialogTitle: { fontSize: 17, fontWeight: "700", textAlign: "center", marginBottom: 16 },
  dialogChoices: { alignSelf: "stretch", borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  dialogRow: { minHeight: 50, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 12 },
  dialogRowText: { fontSize: 15, fontWeight: "600" },
  dialogCancel: { alignSelf: "stretch", minHeight: 46, borderRadius: 16, alignItems: "center", justifyContent: "center", marginTop: 10 },
  dialogCancelText: { fontSize: 15, fontWeight: "600" },
});
