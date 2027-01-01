import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import React, { useEffect, useRef } from "react";
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, TextInput, View, type DimensionValue, type TextInputProps, type ViewStyle } from "react-native";
import { useColors } from "./theme";
import { cardSurface, inputSurface, noticeSurface, secondaryButtonSurface } from "./theme-controls";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";
import { PressableScale, useReduceMotion } from "./motion";
import { t } from "./i18n";

function useFloatingChrome() {
  const colors = useColors();
  return { colors, floating: colors.bg === "#070914" };
}

export const C = {
  bg: "#F7F6F2", paper: "#FFFFFF", ink: "#272433", muted: "#898592", faint: "#ABA7B1",
  line: "#ECE9EF", purple: "#6D55A5", purpleDark: "#57418B", lilac: "#F0ECF7", lilac2: "#E6DFF0",
  green: "#4E806B", greenWash: "#E9F2EC", amber: "#B97835", amberWash: "#F8EFE1", red: "#A65058", redWash: "#F8EAEB",
};

export function FadeIn({ children, style, onLayout }: { children: React.ReactNode; style?: ViewStyle; onLayout?: (event: { nativeEvent: { layout: { y: number } } }) => void }) {
  const opacity = useRef(new Animated.Value(0)).current;
  const y = useRef(new Animated.Value(7)).current;
  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 190, useNativeDriver: true }),
      Animated.timing(y, { toValue: 0, duration: 190, useNativeDriver: true }),
    ]).start();
  }, [opacity, y]);
  return <Animated.View onLayout={onLayout} style={[style, { opacity, transform: [{ translateY: y }] }]}>{children}</Animated.View>;
}

export function Eyebrow({ children, color }: { children: React.ReactNode; color?: string }) {
  const { colors, floating } = useFloatingChrome();
  return <Text style={[styles.eyebrow, { color: color ?? (floating ? colors.muted : C.muted) }]}>{children}</Text>;
}

export function Heading({ title, subtitle, right, titleColor, subtitleColor }: { title: string; subtitle?: string; right?: React.ReactNode; titleColor?: string; subtitleColor?: string }) {
  const { colors, floating } = useFloatingChrome();
  return <View style={styles.heading}>
    <View style={{ flex: 1 }}>
      <Text style={[styles.title, floating && { color: colors.ink }, !!titleColor && { color: titleColor }]}>{title}</Text>
      {subtitle ? <Text style={[styles.subtitle, floating && { color: colors.muted }, !!subtitleColor && { color: subtitleColor }]}>{subtitle}</Text> : null}
    </View>
    {right}
  </View>;
}

export function Card({ children, style, glassTint }: { children: React.ReactNode; style?: ViewStyle; glassTint?: "light" | "dark" }) {
  const { colors, floating } = useFloatingChrome();
  const surface = cardSurface(colors, floating);
  const dark = colors.scheme === "dark";
  return <View style={[styles.card, floating && styles.cardGlass, dark && { backgroundColor: surface.backgroundColor, borderColor: surface.borderColor }, style]}>
    {floating ? <BlurView pointerEvents="none" intensity={28} tint={glassTint ?? "dark"} style={StyleSheet.absoluteFill} /> : null}
    {children}
  </View>;
}

export function ActionButton({ title, onPress, icon, disabled, busy, secondary, tone }: {
  title: string; onPress: () => void; icon?: keyof typeof Ionicons.glyphMap; disabled?: boolean; busy?: boolean; secondary?: boolean;
  /** Optional colours for a secondary button (used by Settings only). */
  tone?: { fill: string; ink: string };
}) {
  const { colors, floating } = useFloatingChrome();
  const secondaryTone = tone ?? (colors.scheme === "dark" ? secondaryButtonSurface(colors) : undefined);
  const iconColor = secondary ? secondaryTone?.ink ?? C.purple : floating ? "#071018" : "white";
  return <PressableScale accessibilityRole="button" onPress={onPress} disabled={disabled || busy} pressedScale={0.97}
    style={({ pressed }) => [styles.button, floating && !secondary && styles.buttonNeon, secondary && styles.buttonSecondary, secondary && secondaryTone ? { backgroundColor: secondaryTone.fill } : null, pressed && !disabled && styles.buttonPressed, (disabled || busy) && styles.buttonDisabled]}>
    {busy ? <ActivityIndicator color={iconColor} size="small" /> : <>
      {icon ? <Ionicons name={icon} size={17} color={iconColor} /> : null}
      <Text style={[styles.buttonText, floating && !secondary && styles.buttonTextNeon, secondary && styles.buttonTextSecondary, secondary && secondaryTone ? { color: secondaryTone.ink } : null]}>{title}</Text>
    </>}
  </PressableScale>;
}

export function RoundAction({ icon, onPress, accessibilityLabel, active = false, tone }: {
  icon: keyof typeof Ionicons.glyphMap; onPress: () => void; accessibilityLabel: string; active?: boolean;
  /** Optional colours (used by the Inbox header actions only). */
  tone?: { fill: string; border: string; icon: string; activeFill: string; activeBorder: string; activeIcon: string };
}) {
  return <PressableScale accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} pressedScale={0.9}
    style={({ pressed }) => [styles.roundAction, active && styles.roundActionActive, tone ? { backgroundColor: active ? tone.activeFill : tone.fill, borderColor: active ? tone.activeBorder : tone.border } : null, pressed && { opacity: 0.85 }]}>
    <Ionicons name={icon} size={19} color={tone ? (active ? tone.activeIcon : tone.icon) : active ? C.purple : C.ink} />
  </PressableScale>;
}

export function Input({ label, style, placeholderTextColor, selectionColor, ...props }: TextInputProps & { label?: string }) {
  const colors = useColors();
  const surface = inputSurface(colors);
  const dark = colors.scheme === "dark";
  return <View style={{ gap: 8 }}>
    {label ? <Text style={[styles.inputLabel, dark && { color: surface.label }]}>{label}</Text> : null}
    <TextInput placeholderTextColor={placeholderTextColor ?? surface.placeholder} selectionColor={selectionColor ?? surface.selection}
      style={[styles.input, dark && { backgroundColor: surface.backgroundColor, borderColor: surface.borderColor, color: surface.color }, style]} {...props} />
  </View>;
}

export function Notice({ text, tone = "error" }: { text: string; tone?: "error" | "info" | "success" }) {
  const colors = useColors();
  const themed = noticeSurface(colors, tone);
  const color = colors.scheme === "dark" ? themed.color : tone === "error" ? C.red : tone === "success" ? C.green : C.purple;
  const background = colors.scheme === "dark" ? themed.backgroundColor : tone === "error" ? C.redWash : tone === "success" ? C.greenWash : C.lilac;
  return <View accessibilityRole={tone === "error" ? "alert" : undefined} style={[styles.notice, { backgroundColor: background }]}>
    <Ionicons name={tone === "error" ? "alert-circle-outline" : tone === "success" ? "checkmark-circle-outline" : "information-circle-outline"} color={color} size={18} />
    <Text style={[styles.noticeText, { color }]}>{text}</Text>
  </View>;
}

/**
 * A soft placeholder block that breathes while content loads (instead of a spinner). It holds still
 * when the OS asks to reduce motion. Screen readers hear one "Loading" for the group, not every block.
 */
export function Skeleton({ width = "100%", height = 12, radius = 8, style }: { width?: DimensionValue; height?: number; radius?: number; style?: ViewStyle }) {
  const colors = useColors();
  const reduce = useReduceMotion();
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduce) { pulse.setValue(0.5); return; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 750, useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 750, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse, reduce]);
  const opacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] });
  return <Animated.View importantForAccessibility="no" accessibilityElementsHidden style={[{ width, height, borderRadius: radius, backgroundColor: colors.lilac, opacity }, style]} />;
}

/** Wraps skeleton blocks so assistive tech announces a single "Loading". */
export function SkeletonGroup({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={t("ui.loading")} accessibilityState={{ busy: true }} style={style}>{children}</View>;
}

export function LoadingLine({ label = t("ui.loading") }: { label?: string }) {
  return <SkeletonGroup style={styles.loadingSkeleton}>
    <Skeleton width="62%" height={14} />
    <Skeleton width="88%" height={10} />
    <Skeleton width="40%" height={10} />
    <Text style={styles.loadingText} maxFontSizeMultiplier={1.6}>{label}</Text>
  </SkeletonGroup>;
}

export function EmptyState({ icon, title, detail, action, tone }: { icon: keyof typeof Ionicons.glyphMap; title: string; detail: string; action?: React.ReactNode; tone?: { tile: string; icon: string; title: string; detail: string } }) {
  const { colors, floating } = useFloatingChrome();
  return <View style={styles.empty}>
    <View style={styles.emptyArt} importantForAccessibility="no" accessibilityElementsHidden>
      <Svg width={96} height={96} style={StyleSheet.absoluteFill}>
        <Defs><RadialGradient id="emptyHalo" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={colors.purple} stopOpacity={0.22} />
          <Stop offset="0.6" stopColor={colors.purple} stopOpacity={0.07} />
          <Stop offset="1" stopColor={colors.purple} stopOpacity={0} />
        </RadialGradient></Defs>
        <Circle cx={48} cy={48} r={48} fill="url(#emptyHalo)" />
        <Circle cx={20} cy={26} r={3} fill={colors.purple} opacity={0.35} />
        <Circle cx={78} cy={20} r={2} fill={colors.purple} opacity={0.3} />
        <Circle cx={82} cy={70} r={3.5} fill={colors.purple} opacity={0.22} />
      </Svg>
      <View style={[styles.emptyIcon, { marginBottom: 0 }, tone ? { backgroundColor: tone.tile } : null]}><Ionicons name={icon} size={22} color={tone ? tone.icon : floating ? colors.purple : C.purple} /></View>
    </View>
    <Text style={[styles.emptyTitle, floating && { color: colors.ink }, tone ? { color: tone.title } : null]}>{title}</Text>
    <Text style={[styles.emptyDetail, floating && { color: colors.muted }, tone ? { color: tone.detail } : null]}>{detail}</Text>{action}
  </View>;
}

export function Avatar({ title, size = 50, group = false }: { title: string; size?: number; group?: boolean }) {
  const initial = title.trim().charAt(0).toLocaleUpperCase() || "S";
  return <View style={[styles.avatar, { width: size, height: size, borderRadius: group ? size / 2 : size * 0.36 }]}>
    {group ? <Ionicons name="people" size={size * 0.4} color={C.purple} /> : <Text style={[styles.avatarText, { fontSize: size * 0.38 }]}>{initial}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  loadingSkeleton: { gap: 9, paddingVertical: 14 },
  emptyArt: { width: 96, height: 96, alignItems: "center", justifyContent: "center", marginBottom: -6 },
  eyebrow: { fontSize: 10, lineHeight: 14, letterSpacing: 1.2, fontWeight: "700" },
  heading: { flexDirection: "row", alignItems: "center", gap: 16, marginBottom: 22 },
  title: { color: C.ink, fontFamily: "Georgia", fontSize: 29, lineHeight: 35, letterSpacing: -0.6 },
  subtitle: { color: C.muted, fontSize: 13, lineHeight: 19, marginTop: 5 },
  card: { backgroundColor: C.paper, borderRadius: 22, padding: 18, borderWidth: 1, borderColor: C.line, overflow: "hidden" },
  cardGlass: {
    backgroundColor: "rgba(255,255,255,0.9)",
    borderColor: "rgba(186, 230, 253, 0.7)",
    shadowColor: "#22D3EE",
    shadowOpacity: 0.28,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
  },
  button: { minHeight: 49, paddingHorizontal: 18, borderRadius: 15, backgroundColor: C.purple, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9 },
  buttonNeon: {
    backgroundColor: "#67E8F9",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.55)",
    shadowColor: "#22D3EE",
    shadowOpacity: 0.55,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 0 },
    elevation: 6,
  },
  buttonSecondary: { backgroundColor: C.lilac },
  buttonPressed: { backgroundColor: C.purpleDark },
  buttonDisabled: { opacity: 0.55 },
  buttonText: { color: "white", fontSize: 14, fontWeight: "700" },
  buttonTextNeon: { color: "#071018" },
  buttonTextSecondary: { color: C.purple },
  roundAction: { width: 44, height: 44, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: "white", borderWidth: 1, borderColor: C.line },
  roundActionActive: { backgroundColor: C.lilac, borderColor: C.lilac2 },
  inputLabel: { color: C.muted, fontSize: 10, letterSpacing: 1.05, fontWeight: "700" },
  input: { minHeight: 51, borderWidth: 1, borderColor: C.line, borderRadius: 15, backgroundColor: "white", paddingHorizontal: 15, color: C.ink, fontSize: 15 },
  notice: { flexDirection: "row", alignItems: "flex-start", padding: 13, borderRadius: 14, gap: 9 },
  noticeText: { flex: 1, fontSize: 13, lineHeight: 19 },
  loading: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, paddingVertical: 24 },
  loadingText: { color: C.muted, fontSize: 13 },
  empty: { alignItems: "center", paddingVertical: 36, paddingHorizontal: 18 },
  emptyIcon: { width: 48, height: 48, borderRadius: 17, backgroundColor: C.lilac, alignItems: "center", justifyContent: "center", marginBottom: 13 },
  emptyTitle: { color: C.ink, fontFamily: "Georgia", fontSize: 18, textAlign: "center" },
  emptyDetail: { color: C.muted, fontSize: 13, lineHeight: 19, textAlign: "center", marginTop: 7, maxWidth: 280 },
  avatar: { backgroundColor: C.lilac, alignItems: "center", justifyContent: "center" },
  avatarText: { color: C.purple, fontFamily: "Georgia" },
});
