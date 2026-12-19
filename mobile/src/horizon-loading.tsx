/**
 * Horizon loading pieces: card-shaped skeleton placeholders with a subtle shimmer,
 * a fade-in image, a cross-fade wrapper and a light inline "updating" indicator.
 *
 * Motion rules: timing curves only (no springs/bounce), and everything holds still or
 * shortens to a plain fade when the OS asks to reduce motion. Skeleton tones are derived
 * from existing theme tokens (lilac / paper / line / purple), so light and dark palettes
 * are untouched.
 */
import { Image as ExpoImage, type ImageStyle } from "expo-image";
import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View, type DimensionValue, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { t } from "./i18n";
import { useReduceMotion } from "./motion";
import { useColors } from "./theme";

const SHIMMER_MS = 1500;
const BAND_RATIO = 0.55;
let shimmerSeq = 0;

/** One placeholder block with a soft highlight band gliding across it. */
export function ShimmerBlock({
  width = "100%",
  height = 12,
  radius = 8,
  style,
}: {
  width?: DimensionValue;
  height?: number | DimensionValue;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const reduce = useReduceMotion();
  const [boxW, setBoxW] = useState(0);
  const [gradId] = useState(() => "hzShimmer" + String(++shimmerSeq));
  const progress = useSharedValue(0);

  useEffect(() => {
    if (reduce) {
      cancelAnimation(progress);
      progress.value = 0;
      return;
    }
    progress.value = 0;
    progress.value = withRepeat(withTiming(1, { duration: SHIMMER_MS, easing: Easing.inOut(Easing.quad) }), -1, false);
    return () => cancelAnimation(progress);
  }, [progress, reduce]);

  const band = Math.max(48, boxW * BAND_RATIO);
  const sweep = useAnimatedStyle(() => ({
    transform: [{ translateX: -band + progress.value * (boxW + band * 2) }],
  }));

  const dark = colors.scheme === "dark";
  const highlight = dark ? "#FFFFFF" : "#FFFFFF";
  const peak = dark ? 0.07 : 0.62;

  return (
    <View
      importantForAccessibility="no"
      accessibilityElementsHidden
      onLayout={(e) => setBoxW(e.nativeEvent.layout.width)}
      style={[
        { width, height, borderRadius: radius, backgroundColor: colors.lilac, overflow: "hidden" },
        style,
      ]}
    >
      {!reduce && boxW > 0 ? (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { width: band }, sweep]}>
          <Svg width={band} height="100%">
            <Defs>
              <LinearGradient id={gradId} x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={highlight} stopOpacity={0} />
                <Stop offset="0.5" stopColor={highlight} stopOpacity={peak} />
                <Stop offset="1" stopColor={highlight} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width={band} height="100%" fill={"url(#" + gradId + ")"} />
          </Svg>
        </Animated.View>
      ) : null}
    </View>
  );
}

/** Groups skeletons so screen readers announce a single "Loading". */
function SkeletonGroup({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={t("ui.loading")} accessibilityState={{ busy: true }} style={style}>
      {children}
    </View>
  );
}

/** Today: weather strip, smart-plan banner, one hero card and two regular cards. */
export function HorizonTodaySkeleton() {
  const colors = useColors();
  const card = { backgroundColor: colors.paper, borderColor: colors.line };
  return (
    <SkeletonGroup style={{ gap: 14 }}>
      <View style={[sk.card, card, { gap: 10 }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <ShimmerBlock width={46} height={46} radius={15} />
          <View style={{ flex: 1, gap: 8 }}>
            <ShimmerBlock width="48%" height={20} />
            <ShimmerBlock width="70%" height={11} />
          </View>
          <ShimmerBlock width={86} height={24} radius={12} />
        </View>
        <ShimmerBlock width="92%" height={11} />
        <ShimmerBlock width="40%" height={11} />
      </View>
      <ShimmerBlock height={72} radius={20} style={{ opacity: 0.9 }} />
      <View style={[sk.card, card, { gap: 10, padding: 18 }]}>
        <ShimmerBlock height={168} radius={14} />
        <View style={{ flexDirection: "row", gap: 6 }}>
          <ShimmerBlock width={64} height={20} radius={10} />
          <ShimmerBlock width={58} height={20} radius={10} />
        </View>
        <ShimmerBlock width="78%" height={20} />
        <ShimmerBlock width="46%" height={11} />
        <ShimmerBlock width="96%" height={12} />
        <ShimmerBlock width="84%" height={12} />
        <ShimmerBlock width={120} height={24} radius={12} />
      </View>
      {[0, 1].map((i) => (
        <View key={i} style={[sk.card, card, { gap: 9 }]}>
          <ShimmerBlock height={132} radius={12} />
          <View style={{ flexDirection: "row", gap: 6 }}>
            <ShimmerBlock width={64} height={20} radius={10} />
            <ShimmerBlock width={58} height={20} radius={10} />
          </View>
          <ShimmerBlock width="70%" height={17} />
          <ShimmerBlock width="42%" height={11} />
          <ShimmerBlock width="92%" height={12} />
          <ShimmerBlock width={110} height={22} radius={11} />
        </View>
      ))}
    </SkeletonGroup>
  );
}

/** Places list: rows shaped like place cards (72px thumbnail + text lines). */
export function PlacesListSkeleton({ rows = 5 }: { rows?: number }) {
  const colors = useColors();
  return (
    <SkeletonGroup style={{ gap: 10 }}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={[sk.placeRow, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <ShimmerBlock width={72} height={72} radius={14} />
          <View style={{ flex: 1, gap: 8 }}>
            <ShimmerBlock width={i % 2 === 0 ? "68%" : "56%"} height={15} />
            <ShimmerBlock width="84%" height={11} />
            <ShimmerBlock width={72} height={18} radius={9} />
          </View>
        </View>
      ))}
    </SkeletonGroup>
  );
}

/** Map placeholder: a soft block with a few pin-shaped dots. */
export function MapSkeleton({ height }: { height: number }) {
  const colors = useColors();
  return (
    <SkeletonGroup style={[sk.map, { height, borderColor: colors.line }]}>
      <ShimmerBlock width="100%" height={height} radius={20} />
      {[
        { top: "28%", left: "22%" },
        { top: "52%", left: "58%" },
        { top: "34%", left: "76%" },
        { top: "68%", left: "36%" },
      ].map((pos, i) => (
        <View
          key={i}
          style={[sk.pin, { top: pos.top as DimensionValue, left: pos.left as DimensionValue, backgroundColor: colors.paper, borderColor: colors.line }]}
        />
      ))}
    </SkeletonGroup>
  );
}

/** Fills its parent (used as the map WebView loading overlay). */
export function MapSkeletonFill() {
  return (
    <View style={StyleSheet.absoluteFill} accessible accessibilityRole="progressbar" accessibilityLabel={t("ui.loading")}>
      <ShimmerBlock width="100%" height="100%" radius={20} />
    </View>
  );
}

/** Smart Plan: three stop cards. */
export function PlanSkeleton() {
  const colors = useColors();
  return (
    <SkeletonGroup style={{ gap: 10, paddingVertical: 6 }}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={[sk.planStop, { borderColor: colors.line }]}>
          <ShimmerBlock width={64} height={10} />
          <ShimmerBlock width={i === 1 ? "62%" : "74%"} height={15} />
          <ShimmerBlock width="48%" height={11} />
        </View>
      ))}
    </SkeletonGroup>
  );
}

/** Image that fades in smoothly once decoded (no fade with reduce motion). */
export function FadeInImage({
  uri,
  style,
  onError,
}: {
  uri: string;
  style?: StyleProp<ImageStyle>;
  onError?: () => void;
}) {
  const reduce = useReduceMotion();
  const needsWikiUa = /wikimedia\.org|wikipedia\.org/i.test(uri);
  const source = needsWikiUa
    ? { uri, headers: { "User-Agent": "SophiaHorizon/1.0 (https://sophia-build.com)" } }
    : { uri };
  return (
    <ExpoImage
      source={source}
      style={style}
      contentFit="cover"
      transition={reduce ? 0 : { duration: 320, effect: "cross-dissolve", timing: "ease-out" }}
      onError={onError}
      recyclingKey={uri}
    />
  );
}

/** Cross-fades its children in when they mount (plain, shorter fade with reduce motion). */
export function ContentFade({ children, style, delayMs = 0 }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; delayMs?: number }) {
  const reduce = useReduceMotion();
  return (
    <Animated.View
      entering={FadeIn.duration(reduce ? 160 : 320).delay(reduce ? 0 : delayMs).easing(Easing.out(Easing.cubic))}
      style={style}
    >
      {children}
    </Animated.View>
  );
}

/** Light inline indicator shown while stale content stays visible during a refresh. */
export function InlineUpdating({ visible, label }: { visible: boolean; label?: string }) {
  const colors = useColors();
  const reduce = useReduceMotion();
  const [trackW, setTrackW] = useState(0);
  const x = useSharedValue(0);
  const shown = useSharedValue(0);

  useEffect(() => {
    shown.value = withTiming(visible ? 1 : 0, { duration: reduce ? 120 : 240, easing: Easing.out(Easing.cubic) });
  }, [visible, shown, reduce]);

  useEffect(() => {
    if (!visible || reduce) {
      cancelAnimation(x);
      x.value = 0;
      return;
    }
    x.value = 0;
    x.value = withRepeat(withTiming(1, { duration: 1200, easing: Easing.inOut(Easing.quad) }), -1, false);
    return () => cancelAnimation(x);
  }, [visible, reduce, x]);

  const wrap = useAnimatedStyle(() => ({ opacity: shown.value }));
  const seg = Math.max(40, trackW * 0.35);
  const bar = useAnimatedStyle(() => ({ transform: [{ translateX: -seg + x.value * (trackW + seg) }] }));

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
      style={[iu.wrap, wrap]}
    >
      <View onLayout={(e) => setTrackW(e.nativeEvent.layout.width)} style={[iu.track, { backgroundColor: colors.line }]}>
        {reduce ? (
          <View style={[iu.seg, { width: "100%", backgroundColor: colors.purple, opacity: 0.35 }]} />
        ) : (
          <Animated.View style={[iu.seg, { width: seg, backgroundColor: colors.purple }, bar]} />
        )}
      </View>
      {label ? <Text style={[iu.label, { color: colors.muted }]}>{label}</Text> : null}
    </Animated.View>
  );
}

const sk = StyleSheet.create({
  card: { borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, padding: 16 },
  placeRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 11, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth },
  map: { borderRadius: 20, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth },
  pin: { position: "absolute", width: 18, height: 18, borderRadius: 9, borderWidth: 2, opacity: 0.85 },
  planStop: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 15, padding: 12, gap: 7 },
});

const iu = StyleSheet.create({
  wrap: { gap: 4 },
  track: { height: 2.5, borderRadius: 2, overflow: "hidden" },
  seg: { height: "100%", borderRadius: 2 },
  label: { fontSize: 11.5, fontWeight: "600", textAlign: "center" },
});
