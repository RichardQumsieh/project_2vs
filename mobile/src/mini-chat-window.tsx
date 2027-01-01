/**
 * The floating mini chat window over the Avatar Studio. It hosts the real
 * end-to-end encrypted thread (NativeThread), so Sophia stays live behind it
 * while the person reads, types or watches her send. Drag by the title bar,
 * resize from the corner, minimise to a pill, or close.
 */

import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { FadeIn, FadeOut, ReduceMotion, ZoomIn } from "react-native-reanimated";
import type { Conversation } from "./api";
import { withAlpha } from "./color";
import { avoidKeyboard, clampFrame, defaultFrame, dockSide, type WindowBounds, type WindowFrame } from "./mini-window-frame";
import { NativeThread } from "./native-thread";
import { chatLabel } from "./sophia-client-tools";
import { useColors, type Palette } from "./theme";
import { t } from "./i18n";

export type MiniWindowState = "open" | "minimised";

const tap = () => void Haptics.selectionAsync().catch(() => undefined);

export function MiniChatWindow({
  conversation,
  cookie,
  state,
  bounds,
  keyboardHeight,
  cards,
  onMinimise,
  onRestore,
  onClose,
}: {
  conversation: Conversation;
  cookie: string;
  state: MiniWindowState;
  bounds: WindowBounds;
  keyboardHeight: number;
  /** Draft / confirm and media progress cards pinned above the thread. */
  cards?: React.ReactNode;
  onMinimise: () => void;
  onRestore: () => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [frame, setFrame] = useState<WindowFrame>(() => defaultFrame(bounds));
  const start = useRef(frame);
  const name = chatLabel(conversation);

  // Rotation or a new top bar height: keep the window on screen.
  useEffect(() => {
    setFrame((current) => clampFrame(current, bounds));
  }, [bounds]);

  const drag = Gesture.Pan()
    .runOnJS(true)
    .minDistance(4)
    .onStart(() => { start.current = frame; })
    .onUpdate((event) => {
      setFrame(clampFrame({ ...start.current, x: start.current.x + event.translationX, y: start.current.y + event.translationY }, bounds));
    });

  const resize = Gesture.Pan()
    .runOnJS(true)
    .minDistance(2)
    .onStart(() => { start.current = frame; tap(); })
    .onUpdate((event) => {
      setFrame(clampFrame({ ...start.current, width: start.current.width + event.translationX, height: start.current.height + event.translationY }, bounds));
    });

  const shown = avoidKeyboard(frame, bounds, state === "open" ? keyboardHeight : 0);
  const side = dockSide(frame, bounds);
  const tint = colors.scheme === "dark" ? "dark" : "light";

  return (
    <>
      {state === "minimised" ? (
        <Animated.View
          entering={ZoomIn.duration(200).reduceMotion(ReduceMotion.System)}
          style={[styles.pill, side === "left" ? { left: 8 } : { right: 8 }, { top: Math.min(bounds.bottom - 60, Math.max(bounds.top, frame.y)) }]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open the chat with ${name}`}
            onPress={() => { tap(); onRestore(); }}
            style={({ pressed }) => [styles.pillInner, pressed && styles.pressed]}
          >
            <BlurView pointerEvents="none" intensity={50} tint={tint} style={StyleSheet.absoluteFill} />
            <Ionicons name="chatbubble-ellipses" size={16} color={colors.purple} />
            <Text numberOfLines={1} style={styles.pillText}>{name}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={t("miniChatWindow.closeTheChatWindow")} hitSlop={8} onPress={() => { tap(); onClose(); }} style={styles.pillClose}>
            <Ionicons name="close" size={14} color={colors.muted} />
          </Pressable>
        </Animated.View>
      ) : null}
      {/* Stays mounted while minimised so the thread keeps its keys, sync and scroll. */}
      <Animated.View
        entering={FadeIn.duration(220).reduceMotion(ReduceMotion.System)}
        exiting={FadeOut.duration(160).reduceMotion(ReduceMotion.System)}
        pointerEvents={state === "open" ? "auto" : "none"}
        style={[
          styles.window,
          { left: shown.x, top: shown.y, width: shown.width, height: shown.height },
          state === "minimised" && styles.hidden,
        ]}
        accessibilityViewIsModal={false}
        accessibilityElementsHidden={state !== "open"}
        importantForAccessibility={state === "open" ? "auto" : "no-hide-descendants"}
      >
        <GestureDetector gesture={drag}>
          <View style={styles.titleBar} accessibilityRole="header" accessibilityLabel={`Chat with ${name}. Drag to move.`}>
            <BlurView pointerEvents="none" intensity={60} tint={tint} style={StyleSheet.absoluteFill} />
            <View style={styles.grip} />
            <Ionicons name="lock-closed" size={12} color={colors.green} />
            <Text numberOfLines={1} style={styles.title}>{name}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t("miniChatWindow.minimiseTheChatWindow")} hitSlop={8} onPress={() => { tap(); onMinimise(); }} style={({ pressed }) => [styles.titleButton, pressed && styles.pressed]}>
              <Ionicons name="remove" size={18} color={colors.ink} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t("miniChatWindow.closeTheChatWindow")} hitSlop={8} onPress={() => { tap(); onClose(); }} style={({ pressed }) => [styles.titleButton, pressed && styles.pressed]}>
              <Ionicons name="close" size={18} color={colors.ink} />
            </Pressable>
          </View>
        </GestureDetector>
        {cards ? <View style={styles.cards}>{cards}</View> : null}
        <View style={styles.thread}>
          <NativeThread conversation={conversation} cookie={cookie} embedded />
        </View>
        <GestureDetector gesture={resize}>
          <View style={styles.resize} accessibilityRole="adjustable" accessibilityLabel={t("miniChatWindow.resizeTheChatWindow")} accessible>
            <Ionicons name="resize" size={14} color={colors.muted} style={styles.resizeIcon} />
          </View>
        </GestureDetector>
      </Animated.View>
    </>
  );
}

function makeStyles(colors: Palette) {
  const line = withAlpha(colors.scheme === "dark" ? "#FFFFFF" : colors.ink, colors.scheme === "dark" ? 0.16 : 0.1);
  return StyleSheet.create({
    window: {
      position: "absolute",
      overflow: "hidden",
      borderRadius: 22,
      backgroundColor: colors.bg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: line,
      shadowColor: colors.purple,
      shadowOpacity: 0.35,
      shadowRadius: 22,
      shadowOffset: { width: 0, height: 8 },
      elevation: 16,
    },
    hidden: { opacity: 0, transform: [{ scale: 0.6 }] },
    titleBar: {
      height: 44,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 12,
      overflow: "hidden",
      backgroundColor: withAlpha(colors.purple, 0.1),
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: line,
    },
    grip: { position: "absolute", top: 5, left: "50%", marginLeft: -16, width: 32, height: 3, borderRadius: 2, backgroundColor: withAlpha(colors.muted, 0.5) },
    title: { flex: 1, color: colors.ink, fontSize: 15, fontWeight: "700" },
    titleButton: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
    cards: { paddingHorizontal: 10, paddingTop: 8, gap: 6 },
    thread: { flex: 1 },
    resize: { position: "absolute", right: 0, bottom: 0, width: 36, height: 36, alignItems: "flex-end", justifyContent: "flex-end" },
    resizeIcon: { margin: 6, transform: [{ rotate: "90deg" }] },
    pill: { position: "absolute", flexDirection: "row", alignItems: "center" },
    pillInner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      height: 40,
      maxWidth: 180,
      paddingHorizontal: 14,
      borderRadius: 20,
      overflow: "hidden",
      backgroundColor: withAlpha(colors.bg, 0.6),
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: withAlpha(colors.purple, 0.5),
    },
    pillText: { color: colors.ink, fontSize: 13, fontWeight: "700", flexShrink: 1 },
    pillClose: { width: 28, height: 28, marginLeft: 4, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: withAlpha(colors.bg, 0.7) },
    pressed: { opacity: 0.75 },
  });
}
