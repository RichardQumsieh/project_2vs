import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "./i18n";
import { useColors } from "./theme";

export function StudioGlassSheet({
  visible,
  title,
  onClose,
  onBack,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  /** When set, shows a back arrow that returns to the screen this sheet was opened from (e.g. the queue). */
  onBack?: () => void;
  children: React.ReactNode;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  if (!visible) return null;
  const dark = colors.scheme === "dark";
  return (
    <View style={styles.overlay} pointerEvents="box-none">
      <Pressable style={styles.scrim} onPress={onClose} />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12), borderColor: dark ? "rgba(255,255,255,0.16)" : "rgba(20,16,24,0.12)" }]}>
        <BlurView intensity={42} tint={dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
        <View style={[styles.glass, { backgroundColor: dark ? "rgba(12,10,16,0.42)" : "rgba(255,255,255,0.46)" }]} />
        <View style={styles.header}>
          <View style={styles.titleRow}>
            {onBack ? (
              <Pressable
                onPress={onBack}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={t("studio.backToQueue")}
                style={[styles.backBtn, { borderColor: dark ? "rgba(255,255,255,0.16)" : "rgba(20,16,24,0.12)", backgroundColor: dark ? "rgba(255,255,255,0.08)" : "rgba(20,16,24,0.05)" }]}
              >
                <Ionicons name="chevron-back" size={18} color={colors.ink} />
              </Pressable>
            ) : null}
            <Text style={[styles.title, { color: colors.ink }]} numberOfLines={1}>{title}</Text>
          </View>
          <Pressable onPress={onClose} hitSlop={12} accessibilityLabel={t("ambient.close")}>
            <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.close")}</Text>
          </Pressable>
        </View>
        <View style={styles.body}>{children}</View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, justifyContent: "flex-end", zIndex: 40, elevation: 40 },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(6,5,8,0.18)" },
  sheet: { maxHeight: "72%", height: "70%", borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: "hidden", borderWidth: 1 },
  glass: { ...StyleSheet.absoluteFill },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 1 },
  backBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  title: { fontWeight: "800", fontSize: 16, flexShrink: 1 },
  body: { flex: 1, paddingHorizontal: 4 },
});
