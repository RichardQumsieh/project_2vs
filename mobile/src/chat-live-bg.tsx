import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useEffect, useId, useMemo, useState } from "react";
import { AppState, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Defs, Ellipse, Line, LinearGradient, Path, RadialGradient, Rect, Stop } from "react-native-svg";
import { bubbleStyleRadius, readableTextOn, type ChatColorConfig } from "./chat-colors-model";
import { useChatColors } from "./chat-colors-store";
import {
  CHAT_LIVE_BG_TEMPLATES,
  STATIC_WALLPAPER_PRESETS,
  findChatLiveBg,
  findStaticWallpaper,
  wallpaperChoiceKey,
  type ChatLiveBgId,
  type ChatLiveBgStyle,
  type ChatWallpaperChoice,
  type CustomLiveBgSpec,
  type StaticWallpaperPreset,
} from "./chat-live-bg-model";
import { PressableScale, useReduceMotion } from "./motion";
import { useColors } from "./theme";
import { t } from "./i18n";
import { themeText, localizedWallpaperLabel } from "./theme-text";

const STARS_NEAR = [
  { x: 14, y: 12, r: 1.9, o: 0.9 },
  { x: 72, y: 16, r: 2.1, o: 0.95 },
  { x: 22, y: 48, r: 1.8, o: 0.85 },
  { x: 80, y: 58, r: 2.2, o: 0.92 },
  { x: 46, y: 68, r: 1.9, o: 0.88 },
  { x: 28, y: 88, r: 2.0, o: 0.9 },
] as const;

const STARS_FAR = [
  { x: 38, y: 24, r: 1.3, o: 0.65 },
  { x: 86, y: 34, r: 1.4, o: 0.7 },
  { x: 54, y: 42, r: 1.2, o: 0.6 },
  { x: 12, y: 74, r: 1.5, o: 0.72 },
  { x: 68, y: 82, r: 1.4, o: 0.68 },
  { x: 90, y: 76, r: 1.3, o: 0.62 },
  { x: 52, y: 12, r: 1.3, o: 0.64 },
  { x: 8, y: 32, r: 1.5, o: 0.7 },
] as const;

type LiveRenderSpec = {
  id: string;
  style: ChatLiveBgStyle;
  dark: readonly [string, string, string, string];
  light: readonly [string, string, string, string];
  periodMs: number;
  intensity?: number;
};

/**
 * Multi-layer Reanimated live wallpaper engine.
 * Drives three independent sinusoidal phases (no springs/wiggle) with unique
 * per-instance SVG Defs IDs so Android never suffers gradient ID collisions.
 */
export function LiveScene({
  spec,
  dark,
  active,
  preview = false,
}: {
  spec: LiveRenderSpec;
  dark: boolean;
  active: boolean;
  preview?: boolean;
}) {
  const uid = useId().replace(/[^A-Za-z0-9]/g, "");
  const reduceMotion = useReduceMotion();
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");

  const phaseA = useSharedValue(0);
  const phaseB = useSharedValue(0);
  const phaseC = useSharedValue(0);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      setAppActive(state === "active");
    });
    return () => sub.remove();
  }, []);

  const running = active && appActive && !reduceMotion;

  useEffect(() => {
    if (!running) {
      cancelAnimation(phaseA);
      cancelAnimation(phaseB);
      cancelAnimation(phaseC);
      return;
    }
    const baseMs = Math.max(3000, Math.min(9000, spec.periodMs));
    phaseA.value = withRepeat(
      withTiming(1, { duration: baseMs, easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    );
    phaseB.value = withRepeat(
      withTiming(1, { duration: Math.round(baseMs * 0.74), easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    );
    phaseC.value = withRepeat(
      withTiming(1, { duration: Math.round(baseMs * 0.56), easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(phaseA);
      cancelAnimation(phaseB);
      cancelAnimation(phaseC);
    };
  }, [phaseA, phaseB, phaseC, running, spec.periodMs]);

  const [base, c1, c2, c3] = dark ? spec.dark : spec.light;
  const intensity = spec.intensity ?? 1;
  const amp = (preview ? 18 : 62) * intensity;

  const layerAStyle = useAnimatedStyle(() => {
    const t = phaseA.value - 0.5;
    return {
      transform: [
        { translateX: t * amp * 1.45 },
        { translateY: -t * amp * 0.95 },
        { scale: 1.2 + phaseA.value * 0.14 },
        { rotate: `${(t * 9).toFixed(2)}deg` },
      ],
    };
  });

  const layerBStyle = useAnimatedStyle(() => {
    const t = 0.5 - phaseB.value;
    return {
      opacity: 0.72 + phaseB.value * 0.28,
      transform: [
        { translateX: t * amp * 1.55 },
        { translateY: (phaseB.value - 0.5) * amp * 1.15 },
        { scale: 1.26 - phaseB.value * 0.12 },
        { rotate: `${(t * 7).toFixed(2)}deg` },
      ],
    };
  });

  const layerCStyle = useAnimatedStyle(() => {
    const t = phaseC.value - 0.5;
    if (spec.style === "waves") {
      return {
        opacity: 0.78 + phaseC.value * 0.22,
        transform: [
          { translateX: t * amp * 1.8 },
          { translateY: Math.sin(phaseC.value * Math.PI) * (preview ? 6 : 18) },
          { scale: 1.24 },
        ],
      };
    }
    if (spec.style === "particles") {
      return {
        opacity: 0.55 + phaseC.value * 0.45,
        transform: [
          { translateX: t * amp * 0.95 },
          { translateY: -t * amp * 1.1 },
          { scale: 1.06 + phaseC.value * 0.08 },
        ],
      };
    }
    return {
      opacity: 0.68 + phaseC.value * 0.32,
      transform: [
        { translateX: -t * amp * 1.25 },
        { translateY: t * amp * 1.05 },
        { scale: 1.16 + phaseC.value * 0.12 },
      ],
    };
  });

  const opA = dark ? 0.68 : 0.48;
  const opB = dark ? 0.58 : 0.4;
  const opC = dark ? 0.52 : 0.36;

  const idA = "gA_" + uid;
  const idW = "wA_" + uid;
  const idB = "gB_" + uid;
  const idC = "gC_" + uid;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: base, overflow: "hidden" }]}>
      {/* Layer A: Primary luminous ambient sweep */}
      <Animated.View style={[StyleSheet.absoluteFill, layerAStyle]}>
        <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
          <Defs>
            <RadialGradient id={idA} cx="30%" cy="26%" rx="66%" ry="56%">
              <Stop offset="0%" stopColor={c1} stopOpacity={opA} />
              <Stop offset="55%" stopColor={c2} stopOpacity={opA * 0.52} />
              <Stop offset="100%" stopColor={base} stopOpacity="0" />
            </RadialGradient>
            <LinearGradient id={idW} x1="0%" y1="0%" x2="100%" y2="100%">
              <Stop offset="0%" stopColor={c1} stopOpacity={opA} />
              <Stop offset="52%" stopColor={c2} stopOpacity={opB} />
              <Stop offset="100%" stopColor={c3} stopOpacity="0" />
            </LinearGradient>
          </Defs>
          {spec.style === "waves" ? (
            <>
              <Path d="M-20,34 C16,14 48,54 120,26 L120,120 L-20,120 Z" fill={"url(#" + idW + ")"} />
              <Path d="M-20,62 C24,44 64,82 120,56 L120,120 L-20,120 Z" fill={c2} fillOpacity={opB * 0.55} />
            </>
          ) : spec.style === "bokeh" ? (
            <>
              <Circle cx="24" cy="24" r="30" fill={"url(#" + idA + ")"} />
              <Circle cx="76" cy="36" r="22" fill={c2} fillOpacity={opB * 0.62} />
              <Circle cx="30" cy="76" r="24" fill={c3} fillOpacity={opB * 0.52} />
            </>
          ) : spec.style === "silk" ? (
            <>
              <Path d="M-20,18 C25,0 60,46 120,22 L120,58 C64,80 24,38 -20,54 Z" fill={"url(#" + idW + ")"} />
              <Path d="M-20,60 C28,44 68,88 120,64 L120,96 C70,114 26,74 -20,88 Z" fill={c3} fillOpacity={opC * 0.55} />
            </>
          ) : (
            <>
              <Ellipse cx="30" cy="26" rx="64" ry="44" fill={"url(#" + idA + ")"} />
              <Path d="M-15,48 C20,24 58,64 115,34 L115,66 C56,92 18,54 -15,72 Z" fill={c2} fillOpacity={opC * 0.45} />
            </>
          )}
        </Svg>
      </Animated.View>

      {/* Layer B: Counter-drifting secondary glow */}
      <Animated.View style={[StyleSheet.absoluteFill, layerBStyle]}>
        <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
          <Defs>
            <RadialGradient id={idB} cx="74%" cy="72%" rx="64%" ry="52%">
              <Stop offset="0%" stopColor={c3} stopOpacity={opB} />
              <Stop offset="60%" stopColor={c2} stopOpacity={opB * 0.42} />
              <Stop offset="100%" stopColor={base} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Ellipse cx="72" cy="72" rx="60" ry="46" fill={"url(#" + idB + ")"} />
          {spec.style === "particles"
            ? STARS_FAR.map((star, idx) => (
                <Circle
                  key={idx}
                  cx={star.x}
                  cy={star.y}
                  r={preview ? star.r * 1.2 : star.r * 0.8}
                  fill={c3}
                  fillOpacity={dark ? star.o : star.o * 0.65}
                />
              ))
            : null}
        </Svg>
      </Animated.View>

      {/* Layer C: Style-specific foreground motion */}
      <Animated.View style={[StyleSheet.absoluteFill, layerCStyle]}>
        <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={idC} x1="0%" y1="0%" x2="100%" y2="100%">
              <Stop offset="0%" stopColor={c3} stopOpacity={opC} />
              <Stop offset="50%" stopColor={c1} stopOpacity={opC * 0.7} />
              <Stop offset="100%" stopColor={c2} stopOpacity="0" />
            </LinearGradient>
          </Defs>
          {spec.style === "particles" ? (
            STARS_NEAR.map((star, idx) => (
              <Circle
                key={idx}
                cx={star.x}
                cy={star.y}
                r={preview ? star.r * 1.25 : star.r * 0.9}
                fill={dark ? "#FFFFFF" : c3}
                fillOpacity={dark ? star.o : star.o * 0.75}
              />
            ))
          ) : spec.style === "bokeh" ? (
            <>
              <Circle cx="66" cy="24" r="14" fill={c1} fillOpacity={opC * 0.75} />
              <Circle cx="26" cy="56" r="11" fill={c3} fillOpacity={opC * 0.68} />
              <Circle cx="78" cy="76" r="16" fill={c2} fillOpacity={opC * 0.62} />
            </>
          ) : spec.style === "waves" ? (
            <Path d="M-20,76 C18,62 56,92 120,70 L120,120 L-20,120 Z" fill={"url(#" + idC + ")"} />
          ) : (
            <Path d="M-15,28 C25,12 68,52 115,18 L115,40 C66,72 24,34 -15,48 Z" fill={"url(#" + idC + ")"} />
          )}
        </Svg>
      </Animated.View>

      {/* Subtle legibility veil in full chat mode so bubbles stay sharp */}
      {!preview ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: dark ? "rgba(5,7,16,0.14)" : "rgba(255,255,255,0.16)" },
          ]}
        />
      ) : null}
    </View>
  );
}

/** Static curated SVG wallpaper renderer. */
export function StaticPresetScene({ preset, dark }: { preset: StaticWallpaperPreset; dark: boolean }) {
  const uid = useId().replace(/[^A-Za-z0-9]/g, "");
  const [base, mid, accent] = dark ? preset.dark : preset.light;
  const gid = "st_" + uid;
  const strokeOp = dark ? 0.16 : 0.14;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: base, overflow: "hidden" }]}>
      <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={gid} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={base} stopOpacity="1" />
            <Stop offset="58%" stopColor={mid} stopOpacity="0.92" />
            <Stop offset="100%" stopColor={accent} stopOpacity={dark ? 0.34 : 0.24} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill={"url(#" + gid + ")"} />
        {preset.pattern === "waves" ? (
          <>
            <Path d="M0,32 C28,22 62,44 100,28 L100,100 L0,100 Z" fill={accent} fillOpacity={dark ? 0.12 : 0.1} />
            <Path d="M0,64 C32,54 68,78 100,62 L100,100 L0,100 Z" fill={accent} fillOpacity={dark ? 0.16 : 0.12} />
          </>
        ) : preset.pattern === "rings" ? (
          <>
            <Circle cx="76" cy="24" r="24" stroke={accent} strokeOpacity={strokeOp} strokeWidth="0.6" fill="none" />
            <Circle cx="76" cy="24" r="38" stroke={accent} strokeOpacity={strokeOp * 0.8} strokeWidth="0.5" fill="none" />
            <Circle cx="22" cy="78" r="28" stroke={accent} strokeOpacity={strokeOp} strokeWidth="0.6" fill="none" />
          </>
        ) : preset.pattern === "grid" ? (
          <>
            {[20, 40, 60, 80].map((v) => (
              <React.Fragment key={v}>
                <Line x1={v} y1="0" x2={v} y2="100" stroke={accent} strokeOpacity={strokeOp} strokeWidth="0.4" />
                <Line x1="0" y1={v} x2="100" y2={v} stroke={accent} strokeOpacity={strokeOp} strokeWidth="0.4" />
              </React.Fragment>
            ))}
          </>
        ) : preset.pattern === "dots" ? (
          <>
            {[16, 40, 64, 86].map((x) =>
              [18, 44, 70, 88].map((y) => (
                <Circle key={x + "-" + y} cx={x} cy={y} r="1.4" fill={accent} fillOpacity={strokeOp * 1.4} />
              )),
            )}
          </>
        ) : (
          <>
            <Path d="M-10,90 L90,-10 L110,-10 L10,90 Z" fill={accent} fillOpacity={dark ? 0.1 : 0.08} />
            <Path d="M20,110 L110,20 L110,44 L44,110 Z" fill={accent} fillOpacity={dark ? 0.12 : 0.09} />
          </>
        )}
      </Svg>
    </View>
  );
}

/** Renders any ChatWallpaperChoice (live template, AI custom live spec, static preset, or static image). */
export function ChatWallpaperView({
  choice,
  dark,
  active = true,
  preview = false,
}: {
  choice: ChatWallpaperChoice | null;
  dark: boolean;
  active?: boolean;
  preview?: boolean;
}) {
  if (!choice || choice.kind === "none") return null;
  if (choice.kind === "live") {
    const template = findChatLiveBg(choice.templateId);
    if (!template) return null;
    return <LiveScene spec={template} dark={dark} active={active} preview={preview} />;
  }
  if (choice.kind === "custom-live") {
    return <LiveScene spec={choice.spec} dark={dark} active={active} preview={preview} />;
  }
  if (choice.kind === "static-preset") {
    const preset = findStaticWallpaper(choice.presetId);
    if (!preset) return null;
    return <StaticPresetScene preset={preset} dark={dark} />;
  }
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Image source={{ uri: choice.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
      <View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: dark ? "rgba(6,8,18,0.28)" : "rgba(255,255,255,0.18)" },
        ]}
      />
    </View>
  );
}

/** Backward-compatible live background component. */
export function ChatLiveBackground({
  templateId,
  dark,
  active = true,
}: {
  templateId: ChatLiveBgId | null;
  dark: boolean;
  active?: boolean;
}) {
  const template = findChatLiveBg(templateId);
  if (!template) return null;
  return <LiveScene spec={template} dark={dark} active={active} />;
}

/** Live chat preview card with sample incoming/outgoing bubbles. */
export function SampleChatPreview({
  wallpaper,
  dark,
  chatColors,
  active = true,
  height = 240,
}: {
  wallpaper: ChatWallpaperChoice | null;
  dark: boolean;
  chatColors?: ChatColorConfig | null;
  active?: boolean;
  height?: number;
}) {
  const fallbackBg = dark ? "#070914" : "#F6F7FB";
  const incomingBg = chatColors
    ? (dark ? chatColors.incomingDark : chatColors.incomingLight)
    : (dark ? "#171B2C" : "#FFFFFF");
  const outgoingBg = chatColors
    ? (dark ? chatColors.outgoingDark : chatColors.outgoingLight)
    : "#6D55A5";
  const incomingText = readableTextOn(incomingBg);
  const outgoingText = readableTextOn(outgoingBg);
  const radius = bubbleStyleRadius(chatColors?.bubbleStyle);

  return (
    <View style={[styles.previewBox, { height, backgroundColor: fallbackBg, borderColor: dark ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.08)" }]}>
      <ChatWallpaperView choice={wallpaper} dark={dark} active={active} />
      <View style={styles.previewMessages}>
        <View style={[styles.sampleBubble, styles.sampleIn, { backgroundColor: incomingBg, borderRadius: radius }]}>
          <Text style={[styles.sampleText, { color: incomingText }]}>{t("themeLaunch.s1")}</Text>
          <Text style={[styles.sampleTime, { color: incomingText, opacity: 0.62 }]}>{t("themeLaunch.s4")}</Text>
        </View>
        <View style={[styles.sampleBubble, styles.sampleOut, { backgroundColor: outgoingBg, borderRadius: radius }]}>
          <Text style={[styles.sampleText, { color: outgoingText }]}>{t("themeLaunch.s2")}</Text>
          <Text style={[styles.sampleTime, { color: outgoingText, opacity: 0.72 }]}>{t("themeLaunch.s5")}</Text>
        </View>
        <View style={[styles.sampleBubble, styles.sampleIn, { backgroundColor: incomingBg, borderRadius: radius }]}>
          <Text style={[styles.sampleText, { color: incomingText }]}>{t("themeLaunch.s3")}</Text>
          <Text style={[styles.sampleTime, { color: incomingText, opacity: 0.62 }]}>{t("themeLaunch.s5")}</Text>
        </View>
      </View>
    </View>
  );
}

/** Interactive preview modal allowing users to inspect a wallpaper live and apply to this chat or all chats. */
export function WallpaperPreviewModal({
  visible,
  choice,
  allowSingleChat = false,
  onClose,
  onApplyChat,
  onApplyAll,
}: {
  visible: boolean;
  choice: ChatWallpaperChoice | null;
  allowSingleChat?: boolean;
  onClose: () => void;
  onApplyChat?: (choice: ChatWallpaperChoice) => void;
  onApplyAll: (choice: ChatWallpaperChoice) => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const chatColors = useChatColors();
  const [previewDark, setPreviewDark] = useState(colors.scheme === "dark");

  useEffect(() => {
    if (visible) setPreviewDark(colors.scheme === "dark");
  }, [visible, colors.scheme]);

  if (!choice) return null;
  const title = localizedWallpaperLabel(choice);
  const isLive = choice.kind === "live" || choice.kind === "custom-live";

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View style={[styles.modalSheet, { backgroundColor: colors.paper, borderColor: colors.line, paddingBottom: Math.max(18, insets.bottom + 12) }]}>
          <View style={styles.modalHeader}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.modalTitle, { color: colors.ink }]}>{title}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>
                {isLive ? t("themeLaunch.s6") : choice.kind === "none" ? t("themeLaunch.s7") : t("themeLaunch.s8")}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("themeLaunch.s9")}
              onPress={() => setPreviewDark((v) => !v)}
              style={[styles.schemeToggle, { borderColor: colors.line, backgroundColor: colors.bg }]}
            >
              <Ionicons name={previewDark ? "moon" : "sunny"} size={14} color={colors.purple} />
              <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "600" }}>{previewDark ? t("themeLaunch.s10") : t("themeLaunch.s11")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("themeLaunch.s12")}
              onPress={onClose}
              hitSlop={10}
              style={[styles.closeBtn, { backgroundColor: colors.bg }]}
            >
              <Ionicons name="close" size={18} color={colors.ink} />
            </Pressable>
          </View>

          <SampleChatPreview wallpaper={choice} dark={previewDark} chatColors={chatColors} active={visible} height={270} />

          <View style={styles.modalActions}>
            {allowSingleChat && onApplyChat ? (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={t("themeLaunch.s13")}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  onApplyChat(choice);
                  onClose();
                }}
                style={[styles.actionBtn, { backgroundColor: colors.bg, borderColor: colors.line, borderWidth: 1 }]}
              >
                <Text style={[styles.actionBtnText, { color: colors.ink }]}>{t("themeLaunch.s14")}</Text>
              </PressableScale>
            ) : null}
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={t("themeLaunch.s15")}
              onPress={() => {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
                onApplyAll(choice);
                onClose();
              }}
              style={[styles.actionBtn, { backgroundColor: colors.purple }]}
            >
              <Text style={[styles.actionBtnText, { color: "#FFFFFF" }]}>{t("themeLaunch.s15")}</Text>
            </PressableScale>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** Horizontal preview gallery for choosing a live or static wallpaper in Chat Info with live preview + all-chats option. */
export function ChatLiveBgPicker({
  current,
  onSelectChat,
  onSelectAll,
  onSelect,
  active = true,
}: {
  current: ChatWallpaperChoice | ChatLiveBgId | null;
  onSelectChat?: (choice: ChatWallpaperChoice | null) => void;
  onSelectAll?: (choice: ChatWallpaperChoice | null) => void;
  /** Legacy callback when only per-chat selection is wired */
  onSelect?: (id: ChatLiveBgId | null) => void;
  active?: boolean;
}) {
  const colors = useColors();
  const dark = colors.scheme === "dark";
  const [previewChoice, setPreviewChoice] = useState<ChatWallpaperChoice | null>(null);

  const normalizedCurrent: ChatWallpaperChoice | null = useMemo(() => {
    if (!current) return null;
    if (typeof current === "string") return { kind: "live", templateId: current };
    return current;
  }, [current]);

  const currentKey = wallpaperChoiceKey(normalizedCurrent);

  const openPreview = (choice: ChatWallpaperChoice) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setPreviewChoice(choice);
  };

  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.gallery}
        accessibilityLabel={t("themeLaunch.s16")}
      >
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={t("themeLaunch.s17")}
          accessibilityState={{ selected: normalizedCurrent === null || normalizedCurrent.kind === "none" }}
          onPress={() => openPreview({ kind: "none" })}
          pressedScale={0.96}
          style={[
            styles.tile,
            {
              backgroundColor: colors.bg,
              borderColor: normalizedCurrent === null || normalizedCurrent.kind === "none" ? colors.purple : colors.line,
              borderWidth: normalizedCurrent === null || normalizedCurrent.kind === "none" ? 2 : StyleSheet.hairlineWidth,
            },
          ]}
        >
          <View style={styles.defaultIconWrap}>
            <Ionicons name="color-wand-outline" size={20} color={colors.muted} />
          </View>
          <Text numberOfLines={1} style={[styles.tileName, { color: colors.ink }]}>{t("themeLaunch.s18")}</Text>
          {normalizedCurrent === null || normalizedCurrent.kind === "none" ? (
            <View style={[styles.checkBadge, { backgroundColor: colors.purple }]}>
              <Ionicons name="checkmark" size={12} color="#FFFFFF" />
            </View>
          ) : null}
        </PressableScale>

        {CHAT_LIVE_BG_TEMPLATES.map((template) => {
          const choice: ChatWallpaperChoice = { kind: "live", templateId: template.id };
          const selected = currentKey === wallpaperChoiceKey(choice);
          return (
            <PressableScale
              key={template.id}
              accessibilityRole="button"
              accessibilityLabel={t("wallpaperLaunch.liveBackground", { name: themeText(template.name) })}
              accessibilityState={{ selected }}
              onPress={() => openPreview(choice)}
              pressedScale={0.96}
              style={[
                styles.tile,
                {
                  borderColor: selected ? colors.purple : colors.line,
                  borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
                },
              ]}
            >
              <LiveScene spec={template} dark={dark} active={active} preview />
              <View style={styles.liveDot}>
                <Ionicons name="sparkles" size={9} color="#FFFFFF" />
              </View>
              <View style={styles.tileScrim}>
                <Text numberOfLines={1} style={styles.tileNameLight}>{themeText(template.name)}</Text>
              </View>
              {selected ? (
                <View style={[styles.checkBadge, { backgroundColor: colors.purple }]}>
                  <Ionicons name="checkmark" size={12} color="#FFFFFF" />
                </View>
              ) : null}
            </PressableScale>
          );
        })}

        {STATIC_WALLPAPER_PRESETS.map((preset) => {
          const choice: ChatWallpaperChoice = { kind: "static-preset", presetId: preset.id };
          const selected = currentKey === wallpaperChoiceKey(choice);
          return (
            <PressableScale
              key={preset.id}
              accessibilityRole="button"
              accessibilityLabel={t("wallpaperLaunch.staticWallpaper", { name: themeText(preset.name) })}
              accessibilityState={{ selected }}
              onPress={() => openPreview(choice)}
              pressedScale={0.96}
              style={[
                styles.tile,
                {
                  borderColor: selected ? colors.purple : colors.line,
                  borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
                },
              ]}
            >
              <StaticPresetScene preset={preset} dark={dark} />
              <View style={styles.tileScrim}>
                <Text numberOfLines={1} style={styles.tileNameLight}>{themeText(preset.name)}</Text>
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

      <WallpaperPreviewModal
        visible={previewChoice !== null}
        choice={previewChoice}
        allowSingleChat={Boolean(onSelectChat || onSelect)}
        onClose={() => setPreviewChoice(null)}
        onApplyChat={(chosen) => {
          if (onSelectChat) onSelectChat(chosen);
          else if (onSelect) onSelect(chosen.kind === "live" ? chosen.templateId : null);
        }}
        onApplyAll={(chosen) => {
          if (onSelectAll) onSelectAll(chosen.kind === "none" ? null : chosen);
          else if (onSelectChat) onSelectChat(chosen);
          else if (onSelect) onSelect(chosen.kind === "live" ? chosen.templateId : null);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  gallery: { gap: 10, paddingVertical: 4, paddingHorizontal: 2 },
  tile: {
    width: 88,
    height: 116,
    borderRadius: 16,
    overflow: "hidden",
    justifyContent: "flex-end",
  },
  defaultIconWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  liveDot: {
    position: "absolute",
    top: 6,
    left: 6,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "rgba(6,8,18,0.45)",
    alignItems: "center",
    justifyContent: "center",
  },
  tileScrim: {
    paddingHorizontal: 6,
    paddingVertical: 6,
    backgroundColor: "rgba(6,8,18,0.5)",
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
  previewBox: {
    borderRadius: 20,
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
  },
  previewMessages: {
    padding: 14,
    gap: 10,
  },
  sampleBubble: {
    maxWidth: "82%",
    paddingHorizontal: 13,
    paddingVertical: 9,
    gap: 3,
  },
  sampleIn: {
    alignSelf: "flex-start",
    borderBottomLeftRadius: 6,
  },
  sampleOut: {
    alignSelf: "flex-end",
    borderBottomRightRadius: 6,
  },
  sampleText: {
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: "500",
  },
  sampleTime: {
    fontSize: 10,
    alignSelf: "flex-end",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(4,6,14,0.68)",
    justifyContent: "flex-end",
    padding: 14,
  },
  modalSheet: {
    borderRadius: 26,
    padding: 16,
    gap: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: "700",
  },
  schemeToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  modalActions: {
    flexDirection: "row",
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  actionBtnText: {
    fontSize: 14,
    fontWeight: "700",
  },
});
