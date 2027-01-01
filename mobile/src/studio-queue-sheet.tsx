import React, { useRef, type ComponentRef, type MutableRefObject } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { t } from "./i18n";
import { StudioGlassSheet } from "./studio-glass-sheet";
import type { PlayerTrack } from "./player/types";
import { useColors } from "./theme";

export function StudioQueueSheet({
  visible,
  items,
  index,
  playing = false,
  onClose,
  onBack,
  backLabel,
  scrollPosition,
  onPlayIndex,
  onTogglePlay,
  onMove,
  onRemove,
  onClear,
  onAddFromLibrary,
  onAddFromYoutube,
}: {
  visible: boolean;
  items: PlayerTrack[];
  index: number;
  playing?: boolean;
  onClose: () => void;
  onBack?: () => void;
  backLabel?: string;
  /** Keeps the queue position while the user switches to Now playing and back. */
  scrollPosition?: MutableRefObject<number>;
  onPlayIndex: (index: number) => void;
  onTogglePlay?: () => void;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  onClear: () => void;
  onAddFromLibrary?: () => void;
  onAddFromYoutube?: () => void;
}) {
  const colors = useColors();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const restore = useRef(true);
  if (!visible) restore.current = true;
  return (
    <StudioGlassSheet visible={visible} title={`${t("studio.queue")}${items.length ? ` (${items.length})` : ""}`} onClose={onClose} onBack={onBack} backLabel={backLabel} transition={onBack ? "forward" : undefined}>
      <View style={styles.addRow}>
        {onAddFromLibrary ? (
          <Pressable onPress={onAddFromLibrary} style={[styles.addBtn, { borderColor: colors.line }]}>
            <Ionicons name="add-circle-outline" size={15} color={colors.purple} />
            <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.addFromLibrary")}</Text>
          </Pressable>
        ) : null}
        {onAddFromYoutube ? (
          <Pressable onPress={onAddFromYoutube} style={[styles.addBtn, { borderColor: colors.line }]}>
            <Ionicons name="logo-youtube" size={15} color="#FF0033" />
            <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.addFromYoutube")}</Text>
          </Pressable>
        ) : null}
      </View>
      <ScrollView
        ref={scroll}
        contentContainerStyle={styles.body}
        scrollEventThrottle={32}
        onScroll={(event) => { if (scrollPosition) scrollPosition.current = event.nativeEvent.contentOffset.y; }}
        onContentSizeChange={() => {
          if (scrollPosition && restore.current) {
            restore.current = false;
            if (scrollPosition.current > 0) scroll.current?.scrollTo({ y: scrollPosition.current, animated: false });
          }
        }}
      >
        {items.length === 0 ? <Text style={{ color: colors.muted }}>{t("studio.queueEmpty")}</Text> : null}
        {items.map((track, i) => {
          const isCurrent = i === index;
          return (
            <View key={`${track.id}-${i}`} style={[styles.row, { borderColor: isCurrent ? colors.purple : colors.line }]}>
              <Pressable
                onPress={() => (isCurrent && onTogglePlay ? onTogglePlay() : onPlayIndex(i))}
                style={styles.rowMain}
              >
                <Ionicons
                  name={isCurrent && playing ? "pause-circle" : "play-circle-outline"}
                  size={20}
                  color={isCurrent ? colors.purple : colors.muted}
                />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.ink, fontWeight: "800" }} numberOfLines={1}>{track.title}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }} numberOfLines={1}>{track.artist}</Text>
                </View>
              </Pressable>
              <View style={styles.rowActions}>
                <Pressable disabled={i === 0} onPress={() => onMove(i, Math.max(0, i - 1))} hitSlop={6}>
                  <Text style={{ color: i === 0 ? colors.faint : colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.moveUp")}</Text>
                </Pressable>
                <Pressable disabled={i === items.length - 1} onPress={() => onMove(i, Math.min(items.length - 1, i + 1))} hitSlop={6}>
                  <Text style={{ color: i === items.length - 1 ? colors.faint : colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.moveDown")}</Text>
                </Pressable>
                <Pressable onPress={() => onRemove(i)} hitSlop={6}>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{t("studio.removeFromQueue")}</Text>
                </Pressable>
              </View>
            </View>
          );
        })}
        {items.length ? (
          <Pressable onPress={onClear} style={styles.clearBtn}>
            <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("studio.clearQueue")}</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </StudioGlassSheet>
  );
}

const styles = StyleSheet.create({
  addRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, paddingBottom: 6 },
  addBtn: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  body: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 20, gap: 8 },
  row: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 6 },
  rowMain: { flexDirection: "row", alignItems: "center", gap: 8 },
  rowActions: { flexDirection: "row", flexWrap: "wrap", gap: 14, alignItems: "center", paddingStart: 28 },
  clearBtn: { paddingTop: 6, alignSelf: "flex-start" },
});
