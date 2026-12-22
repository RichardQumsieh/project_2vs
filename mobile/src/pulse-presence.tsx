/**
 * Pulse quiet extras: live 3D cozy rooms and the music studio,
 * plus compact Memory and Capsules entry. Relief Kit and Talk stay off this screen.
 * Motion is timing-only. Colors come from useColors().
 */
import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import type { SessionUser } from "./api";
import { t } from "./i18n";
import { PressableScale } from "./motion";
import { setStudioOpen } from "./music-controller";
import { useColors } from "./theme";

export function PulsePresenceDock({
  profile: _profile,
  onOpenMemory,
  onOpenCapsules,
  onOpenMusicStudio,
}: {
  profile: SessionUser;
  onOpenMemory: () => void;
  onOpenCapsules: () => void;
  onOpenStudio?: () => void;
  onOpenHorizon?: () => void;
  onOpenMusicStudio?: () => void;
}) {
  function openMusicStudio() {
    if (onOpenMusicStudio) onOpenMusicStudio();
    else setStudioOpen(true);
  }

  return (
    <View style={{ paddingHorizontal: 18, paddingBottom: 10 }}>
      <View style={styles.quietBar}>
        <QuietPill icon="headset-outline" label={t("pulse.ambient")} hint={t("pulse.ambientHint")} onPress={openMusicStudio} />
        <QuietPill icon="book-outline" label={t("pulse.memory")} hint={t("memory.timelineTitle")} onPress={onOpenMemory} />
        <QuietPill icon="hourglass-outline" label={t("pulse.capsules")} hint={t("capsule.title")} onPress={onOpenCapsules} />
      </View>
    </View>
  );
}

function QuietPill({ icon, label, hint, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; hint: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label + ". " + hint} onPress={onPress} style={[styles.pill, { backgroundColor: colors.paper, borderColor: colors.line }]}>
      <Ionicons name={icon} size={14} color={colors.purple} />
      <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{label}</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  quietBar: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
});
