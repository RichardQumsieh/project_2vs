import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { t } from "./i18n";
import { StudioGlassSheet } from "./studio-glass-sheet";
import type { PlayerTrack } from "./player/types";
import { useColors } from "./theme";

export function StudioQueueSheet({
  visible,
  items,
  index,
  onClose,
  onPlayIndex,
  onMove,
  onRemove,
  onClear,
}: {
  visible: boolean;
  items: PlayerTrack[];
  index: number;
  onClose: () => void;
  onPlayIndex: (index: number) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  onClear: () => void;
}) {
  const colors = useColors();
  return (
    <StudioGlassSheet visible={visible} title={t("studio.queue")} onClose={onClose}>
      <ScrollView contentContainerStyle={styles.body}>
        {items.length === 0 ? <Text style={{ color: colors.muted }}>{t("studio.queueEmpty")}</Text> : null}
        {items.map((track, i) => (
          <View key={`${track.id}-${i}`} style={[styles.row, { borderColor: i === index ? colors.purple : colors.line }]}>
            <Pressable onPress={() => onPlayIndex(i)} style={{ flex: 1 }}>
              <Text style={{ color: colors.ink, fontWeight: "800" }}>{track.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{track.artist}</Text>
            </Pressable>
            <Pressable onPress={() => onMove(i, Math.max(0, i - 1))}><Text style={{ color: colors.ink }}>{t("studio.moveUp")}</Text></Pressable>
            <Pressable onPress={() => onMove(i, Math.min(items.length - 1, i + 1))}><Text style={{ color: colors.ink }}>{t("studio.moveDown")}</Text></Pressable>
            <Pressable onPress={() => onRemove(i)}><Text style={{ color: colors.muted }}>{t("studio.removeFromQueue")}</Text></Pressable>
          </View>
        ))}
        {items.length ? <Pressable onPress={onClear}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("studio.clearQueue")}</Text></Pressable> : null}
      </ScrollView>
    </StudioGlassSheet>
  );
}

const styles = StyleSheet.create({
  body: { padding: 16, gap: 8 },
  row: { borderWidth: 1, borderRadius: 12, padding: 10, flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "center" },
});
