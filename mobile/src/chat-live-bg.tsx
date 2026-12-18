import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useEffect, useState } from "react";
import { AppState, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Circle, Defs, Ellipse, LinearGradient, Path, RadialGradient, Rect, Stop } from "react-native-svg";
import { CHAT_LIVE_BG_TEMPLATES, findChatLiveBg, type ChatLiveBgId, type ChatLiveBgTemplate } from "./chat-live-bg-model";
import { PressableScale, useReduceMotion } from "./motion";
import { useColors } from "./theme";

const STARS = [
  { x: 14, y: 12, r: 1.5, o: 0.75 },
  { x: 38, y: 24, r: 1.1, o: 0.55 },
  { x: 72, y: 16, r: 1.7, o: 0.8 },
  { x: 86, y: 34, r: 1.2, o: 0.6 },
  { x: 22, y: 48, r: 1.6, o: 0.7 },
  { x: 54, y: 42, r: 1.0, o: 0.5 },
  { x: 80, y: 58, r: 1.8, o: 0.82 },
  { x: 12, y: 74, r: 1.3, o: 0.62 },
  { x: 46, y: 68, r: 1.5, o: 0.72 },
  { x: 68, y: 82, r: 1.2, o: 0.58 },
  { x: 28, y: 88, r: 1.7, o: 0.78 },
  { x: 90, y: 76, r: 1.1, o: 0.5 },
] as const;

function LiveScene({ template, dark, active, preview = false }: {
  template: ChatLiveBgTemplate;
  dark: boolean;
  active: boolean;
  preview?: boolean;
}) {
  const reduceMotion = useReduceMotion();
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const drift = useSharedValue(0);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      setAppActive(state === "active");
    });
    return () => sub.remove();
  }, []);

  const running = active && appActive && !reduceMotion;

  useEffect(() => {
    if (!running) {
      cancelAnimation(drift);
      return;
    }
    drift.value = withRepeat(
      withTiming(1, { duration: template.periodMs, easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    );
    return () => cancelAnimation(drift);
  }, [drift, running, template.periodMs]);

  const [base, c1, c2, c3] = dark ? template.dark : template.light;
  const amp = preview ? 7 : 26;

  const layerAStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: (drift.value - 0.5) * amp * 1.4 },
      { translateY: (0.5 - drift.value) * amp },
      { scale: 1.08 + drift.value * 0.06 },
    ],
  }));

  const layerBStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: (0.5 - drift.value) * amp * 1.2 },
      { translateY: (drift.value - 0.5) * amp * 1.1 },
      { scale: 1.12 - drift.value * 0.05 },
    ],
  }));

  const opacityA = dark ? 0.5 : 0.36;
  const opacityB = dark ? 0.42 : 0.28;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: base, overflow: "hidden" }]}>
      <Animated.View style={[StyleSheet.absoluteFill, layerAStyle]}>
        <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
          <Defs>
            <RadialGradient id={"gA-" + template.id} cx="28%" cy="24%" rx="68%" ry="56%">
              <Stop offset="0%" stopColor={c1} stopOpacity={opacityA} />
              <Stop offset="60%" stopColor={c2} stopOpacity={opacityA * 0.45} />
              <Stop offset="100%" stopColor={base} stopOpacity="0" />
            </RadialGradient>
            <LinearGradient id={"wA-" + template.id} x1="0%" y1="0%" x2="100%" y2="100%">
              <Stop offset="0%" stopColor={c1} stopOpacity={opacityA} />
              <Stop offset="55%" stopColor={c2} stopOpacity={opacityB} />
              <Stop offset="100%" stopColor={c3} stopOpacity="0" />
            </LinearGradient>
          </Defs>
          {template.style === "waves" ? (
            <>
              <Path d="M-10,38 C20,22 50,52 110,30 L110,110 L-10,110 Z" fill={"url(#wA-" + template.id + ")"} />
              <Path d="M-10,64 C28,50 64,78 110,58 L110,110 L-10,110 Z" fill={c2} fillOpacity={opacityB * 0.65} />
            </>
          ) : template.style === "bokeh" ? (
            <>
              <Circle cx="24" cy="24" r="28" fill={"url(#gA-" + template.id + ")"} />
              <Circle cx="76" cy="40" r="20" fill={c2} fillOpacity={opacityB * 0.55} />
              <Circle cx="34" cy="76" r="24" fill={c3} fillOpacity={opacityB * 0.45} />
            </>
          ) : template.style === "silk" ? (
            <Rect x="-10" y="-10" width="120" height="120" fill={"url(#wA-" + template.id + ")"} />
          ) : (
            <Ellipse cx="32" cy="28" rx="64" ry="44" fill={"url(#gA-" + template.id + ")"} />
          )}
        </Svg>
      </Animated.View>

      <Animated.View style={[StyleSheet.absoluteFill, layerBStyle]}>
        <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
          <Defs>
            <RadialGradient id={"gB-" + template.id} cx="76%" cy="74%" rx="66%" ry="52%">
              <Stop offset="0%" stopColor={c3} stopOpacity={opacityB} />
              <Stop offset="65%" stopColor={c2} stopOpacity={opacityB * 0.35} />
              <Stop offset="100%" stopColor={base} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Ellipse cx="72" cy="74" rx="62" ry="46" fill={"url(#gB-" + template.id + ")"} />
          {template.style === "particles"
            ? STARS.map((star, idx) => (
                <Circle
                  key={idx}
                  cx={star.x}
                  cy={star.y}
                  r={preview ? star.r * 1.15 : star.r * 0.7}
                  fill={c3}
                  fillOpacity={dark ? star.o : star.o * 0.55}
                />
              ))
            : null}
        </Svg>
      </Animated.View>

      {!preview ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: dark ? "rgba(5,7,16,0.28)" : "rgba(255,255,255,0.28)" },
          ]}
        />
      ) : null}
    </View>
  );
}

/** Animated live wallpaper rendered behind messages in a chat thread. */
export function ChatLiveBackground({ templateId, dark, active = true }: {
  templateId: ChatLiveBgId | null;
  dark: boolean;
  active?: boolean;
}) {
  const template = findChatLiveBg(templateId);
  if (!template) return null;
  return <LiveScene template={template} dark={dark} active={active} />;
}

/** Horizontal preview gallery for choosing a live background per chat in Chat Info. */
export function ChatLiveBgPicker({ current, onSelect, active = true }: {
  current: ChatLiveBgId | null;
  onSelect: (id: ChatLiveBgId | null) => void;
  active?: boolean;
}) {
  const colors = useColors();
  const dark = colors.scheme === "dark";

  const pick = (id: ChatLiveBgId | null) => {
    void Haptics.selectionAsync().catch(() => undefined);
    onSelect(id);
  };

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.gallery}
      accessibilityLabel="Live chat background templates"
    >
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel="Default chat background"
        accessibilityState={{ selected: current === null }}
        onPress={() => pick(null)}
        pressedScale={0.96}
        style={[
          styles.tile,
          {
            backgroundColor: colors.bg,
            borderColor: current === null ? colors.purple : colors.line,
            borderWidth: current === null ? 2 : StyleSheet.hairlineWidth,
          },
        ]}
      >
        <View style={styles.defaultIconWrap}>
          <Ionicons name="color-wand-outline" size={20} color={colors.muted} />
        </View>
        <Text numberOfLines={1} style={[styles.tileName, { color: colors.ink }]}>Default</Text>
        {current === null ? (
          <View style={[styles.checkBadge, { backgroundColor: colors.purple }]}>
            <Ionicons name="checkmark" size={12} color="#FFFFFF" />
          </View>
        ) : null}
      </PressableScale>

      {CHAT_LIVE_BG_TEMPLATES.map((template) => {
        const selected = current === template.id;
        return (
          <PressableScale
            key={template.id}
            accessibilityRole="button"
            accessibilityLabel={template.name + " live background"}
            accessibilityState={{ selected }}
            onPress={() => pick(template.id)}
            pressedScale={0.96}
            style={[
              styles.tile,
              {
                borderColor: selected ? colors.purple : colors.line,
                borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
              },
            ]}
          >
            <LiveScene template={template} dark={dark} active={active} preview />
            <View style={styles.tileScrim}>
              <Text numberOfLines={1} style={styles.tileNameLight}>{template.name}</Text>
            </View>
            {selected ? (
              <View style={[styles.checkBadge, { backgroundColor: colors.purple }]}>
                <Ionicons name="checkmark" size={12} color="#FFFFFF" />
              </View>
            ) : null}
          </PressableScale>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  gallery: { gap: 10, paddingVertical: 4, paddingHorizontal: 2 },
  tile: {
    width: 86,
    height: 112,
    borderRadius: 16,
    overflow: "hidden",
    justifyContent: "flex-end",
  },
  defaultIconWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  tileScrim: {
    paddingHorizontal: 6,
    paddingVertical: 6,
    backgroundColor: "rgba(6,8,18,0.48)",
  },
  tileName: {
    fontSize: 11,
    fontWeight: "700",
    textAlign: "center",
    paddingHorizontal: 6,
    paddingBottom: 7,
  },
  tileNameLight: {
    fontSize: 11,
    fontWeight: "700",
    color: "#FFFFFF",
    textAlign: "center",
  },
  checkBadge: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
});
