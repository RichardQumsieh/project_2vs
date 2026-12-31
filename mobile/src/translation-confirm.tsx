import { BlurView } from "expo-blur";
import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { GlassOrbs } from "./chat-glass";
import { withAlpha } from "./color";
import { isRTL, t } from "./i18n";
import { useReduceMotion } from "./motion";
import { useColors } from "./theme";

/** Confirmation before a cloud translation, matching the glass dialog used to delete a message. */
export function TranslationConfirmDialog({ visible, onCancel, onConfirm }: { visible: boolean; onCancel: () => void; onConfirm: () => void }) {
  const colors = useColors();
  const dark = colors.scheme === "dark";
  const rtl = isRTL();
  const reduceMotion = useReduceMotion();
  const progress = useSharedValue(0);
  const [mounted, setMounted] = useState(visible);
  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = withTiming(1, { duration: 200, easing: Easing.bezier(0.22, 1, 0.36, 1) });
    } else if (mounted) {
      progress.value = withTiming(0, { duration: 140, easing: Easing.in(Easing.cubic) });
      const timer = setTimeout(() => setMounted(false), 150);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [visible]);
  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const cardStyle = useAnimatedStyle(() => ({ opacity: progress.value, transform: [{ scale: reduceMotion ? 1 : 0.94 + progress.value * 0.06 }] }));
  if (!mounted) return null;
  const fill = dark ? "rgba(24, 22, 34, 0.78)" : "rgba(255, 255, 255, 0.82)";
  const pressedColor = dark ? "rgba(255, 255, 255, 0.08)" : "rgba(39, 36, 51, 0.05)";
  const text = { textAlign: "center" as const, writingDirection: rtl ? "rtl" as const : "ltr" as const };
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onCancel}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, backdropStyle]}>
        <BlurView pointerEvents="none" intensity={dark ? 32 : 24} tint={dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: dark ? "rgba(4, 4, 10, 0.55)" : "rgba(28, 24, 40, 0.32)" }]} />
      </Animated.View>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={t("app.cancel")} onPress={onCancel} />
      <View style={styles.center} pointerEvents="box-none">
        <Animated.View accessibilityViewIsModal pointerEvents={visible ? "auto" : "none"} style={[styles.dialog, { direction: rtl ? "rtl" : "ltr" }, cardStyle]}>
          <View style={[styles.glass, { backgroundColor: fill, borderColor: dark ? "rgba(255, 255, 255, 0.14)" : "rgba(39, 36, 51, 0.08)" }]}>
            <GlassOrbs variant={0} />
            <BlurView pointerEvents="none" intensity={dark ? 48 : 60} tint={dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: fill }]} />
            <View style={[styles.icon, { backgroundColor: withAlpha(colors.purple, dark ? 0.22 : 0.1) }]}>
              <Ionicons name="sparkles-outline" size={24} color={colors.purple} />
            </View>
            <Text accessibilityRole="header" style={[styles.title, text, { color: colors.ink }]}>{t("autoTranslate.betterTranslation")}</Text>
            <Text style={[styles.body, text, { color: colors.ink }]}>{t("autoTranslate.confirmBody")}</Text>
            <Text style={[styles.note, text, { color: colors.muted }]}>{t("autoTranslate.cloudNote")}</Text>
            <View style={styles.actions}>
              <Pressable accessibilityRole="button" accessibilityLabel={t("app.cancel")} disabled={!visible} onPress={onCancel}
                style={({ pressed }) => [styles.button, { backgroundColor: pressed ? pressedColor : withAlpha(colors.ink, dark ? 0.08 : 0.05) }]}>
                <Text style={[styles.buttonText, text, { color: colors.ink }]}>{t("app.cancel")}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={t("autoTranslate.confirmAction")} disabled={!visible} onPress={onConfirm}
                style={({ pressed }) => [styles.button, { backgroundColor: colors.purple }, pressed && { opacity: 0.85 }]}>
                <Text style={[styles.buttonText, text, { color: "#FFFFFF" }]}>{t("autoTranslate.confirmAction")}</Text>
              </Pressable>
            </View>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  center: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", paddingHorizontal: 28 },
  dialog: { width: "100%", maxWidth: 330, shadowColor: "#000000", shadowOpacity: 0.22, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 12 },
  glass: { borderRadius: 26, borderWidth: StyleSheet.hairlineWidth * 2, overflow: "hidden", paddingHorizontal: 18, paddingTop: 22, paddingBottom: 16, alignItems: "center" },
  icon: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", marginBottom: 12 },
  title: { alignSelf: "stretch", fontSize: 17, fontWeight: "700", marginBottom: 8 },
  body: { alignSelf: "stretch", fontSize: 15, lineHeight: 22 },
  note: { alignSelf: "stretch", fontSize: 13, lineHeight: 19, marginTop: 6 },
  actions: { alignSelf: "stretch", flexDirection: "row", gap: 10, marginTop: 20 },
  button: { flex: 1, minHeight: 46, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 8, alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: 15, fontWeight: "600" },
});
