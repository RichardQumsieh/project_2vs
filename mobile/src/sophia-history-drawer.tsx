/** Past Sophia chats (new, rename, delete, resume) and the auto-send setting. */

import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import React, { useMemo, useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion, SlideInLeft, SlideOutLeft } from "react-native-reanimated";
import { withAlpha } from "./color";
import type { SophiaConversationSummary } from "./sophia-agent-api";
import { useColors, type Palette } from "./theme";
import { t } from "./i18n";

const tap = () => void Haptics.selectionAsync().catch(() => undefined);

function when(iso: string) {
  const date = new Date(iso);
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  if (days <= 0) return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  if (days < 7) return date.toLocaleDateString([], { weekday: "long" });
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export function SophiaHistoryDrawer({
  conversations,
  activeId,
  loading,
  error,
  autoSend,
  top,
  bottom,
  onAutoSendChange,
  onNew,
  onResume,
  onRename,
  onDelete,
  onClose,
}: {
  conversations: SophiaConversationSummary[];
  activeId: string | null;
  loading: boolean;
  error: string;
  autoSend: boolean;
  top: number;
  bottom: number;
  onAutoSendChange: (value: boolean) => void;
  onNew: () => void;
  onResume: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);
  const tint = colors.scheme === "dark" ? "dark" : "light";

  function confirmDelete(item: SophiaConversationSummary) {
    tap();
    Alert.alert(t("sophiaHistoryDrawer.deleteThisChatWith"), `"${item.title}" and its messages will be removed. What she remembers about you stays (manage that in What Sophia remembers).`, [
      { text: t("app.cancel"), style: "cancel" },
      { text: t("knowledgeScreen.delete"), style: "destructive", onPress: () => onDelete(item.id) },
    ]);
  }

  function commitRename() {
    if (!editing) return;
    const title = editing.title.trim();
    setEditing(null);
    if (title) onRename(editing.id, title);
  }

  return (
    <>
      <Animated.View entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)} exiting={FadeOut.duration(150).reduceMotion(ReduceMotion.System)} style={[StyleSheet.absoluteFill, styles.scrim]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("sophiaHistoryDrawer.closePastChats")} style={StyleSheet.absoluteFill} onPress={onClose} />
      </Animated.View>
      <Animated.View
        entering={SlideInLeft.duration(240).reduceMotion(ReduceMotion.System)}
        exiting={SlideOutLeft.duration(180).reduceMotion(ReduceMotion.System)}
        style={[styles.drawer, { top, bottom }]}
      >
        <BlurView pointerEvents="none" intensity={70} tint={tint} style={StyleSheet.absoluteFill} />
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>{t("sophiaHistoryDrawer.chatsWithSophia")}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t("app.close")} hitSlop={8} onPress={onClose} style={styles.iconButton}>
            <Ionicons name="close" size={18} color={colors.ink} />
          </Pressable>
        </View>
        <Pressable accessibilityRole="button" onPress={() => { tap(); onNew(); }} style={({ pressed }) => [styles.newChat, pressed && styles.pressed]}>
          <Ionicons name="add" size={18} color={colors.mineInk} />
          <Text style={styles.newChatText}>{t("sophiaHistoryDrawer.newChat")}</Text>
        </Pressable>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <ScrollView style={styles.list} contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
          {loading && conversations.length === 0 ? <ActivityIndicator color={colors.purple} style={styles.loading} /> : null}
          {!loading && conversations.length === 0 ? <Text style={styles.empty}>{t("sophiaHistoryDrawer.yourChatsWithSophia")}</Text> : null}
          {conversations.map((item) => {
            const active = item.id === activeId;
            if (editing?.id === item.id) {
              return (
                <View key={item.id} style={[styles.row, styles.rowActive]}>
                  <TextInput
                    autoFocus
                    value={editing.title}
                    onChangeText={(title) => setEditing({ id: item.id, title })}
                    onSubmitEditing={commitRename}
                    onBlur={commitRename}
                    maxLength={80}
                    returnKeyType="done"
                    style={styles.renameInput}
                    accessibilityLabel={t("sophiaHistoryDrawer.chatName")}
                  />
                </View>
              );
            }
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityHint={t("sophiaHistoryDrawer.opensThisChatLong")}
                onPress={() => { tap(); onResume(item.id); }}
                onLongPress={() => { tap(); setEditing({ id: item.id, title: item.title }); }}
                style={({ pressed }) => [styles.row, active && styles.rowActive, pressed && styles.pressed]}
              >
                <View style={styles.rowText}>
                  <Text numberOfLines={1} style={styles.rowTitle}>{item.title}</Text>
                  <Text numberOfLines={1} style={styles.rowMeta}>{when(item.updatedAt)} · {item.messageCount} messages</Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={`Rename ${item.title}`} hitSlop={6} onPress={() => { tap(); setEditing({ id: item.id, title: item.title }); }} style={styles.rowAction}>
                  <Ionicons name="pencil-outline" size={15} color={colors.muted} />
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={`Delete ${item.title}`} hitSlop={6} onPress={() => confirmDelete(item)} style={styles.rowAction}>
                  <Ionicons name="trash-outline" size={15} color={colors.muted} />
                </Pressable>
              </Pressable>
            );
          })}
        </ScrollView>
        <View style={styles.footer}>
          <View style={styles.footerText}>
            <Text style={styles.footerTitle}>{t("sophiaHistoryDrawer.autoSend")}</Text>
            <Text style={styles.footerCopy}>{autoSend ? t("sophiaHistoryDrawer.sophiaSendsMessagesAnd") : t("sophiaHistoryDrawer.sophiaAsksForA")}</Text>
          </View>
          <Switch
            accessibilityLabel={t("sophiaHistoryDrawer.letSophiaSendWithout")}
            value={autoSend}
            onValueChange={(value) => { tap(); onAutoSendChange(value); }}
            trackColor={{ false: withAlpha(colors.muted, 0.35), true: withAlpha(colors.purple, 0.55) }}
            thumbColor={autoSend ? colors.purple : Platform.OS === "android" ? "#F4F4F5" : undefined}
          />
        </View>
      </Animated.View>
    </>
  );
}

function makeStyles(colors: Palette) {
  const glass = withAlpha(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF", colors.scheme === "dark" ? 0.7 : 0.8);
  const line = withAlpha(colors.scheme === "dark" ? "#FFFFFF" : colors.ink, colors.scheme === "dark" ? 0.14 : 0.08);
  const field = withAlpha(colors.scheme === "dark" ? "#FFFFFF" : colors.ink, colors.scheme === "dark" ? 0.08 : 0.05);
  return StyleSheet.create({
    scrim: { backgroundColor: "rgba(0,0,0,0.25)" },
    drawer: {
      position: "absolute",
      left: 8,
      width: "82%",
      maxWidth: 360,
      borderRadius: 24,
      overflow: "hidden",
      backgroundColor: glass,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: line,
    },
    header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 },
    title: { flex: 1, color: colors.ink, fontSize: 17, fontWeight: "700" },
    iconButton: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
    newChat: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 42, marginHorizontal: 16, borderRadius: 21, backgroundColor: colors.purple },
    newChatText: { color: colors.mineInk, fontWeight: "700", fontSize: 14 },
    error: { color: colors.muted, fontSize: 12, paddingHorizontal: 16, paddingTop: 8 },
    list: { flex: 1, marginTop: 8 },
    listContent: { paddingHorizontal: 8, paddingBottom: 8, gap: 2 },
    loading: { marginTop: 24 },
    empty: { color: colors.muted, fontSize: 13, lineHeight: 19, padding: 12 },
    row: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 56, paddingLeft: 12, paddingRight: 4, borderRadius: 14 },
    rowActive: { backgroundColor: withAlpha(colors.purple, 0.14) },
    rowText: { flex: 1, minWidth: 0 },
    rowTitle: { color: colors.ink, fontSize: 14, fontWeight: "600" },
    rowMeta: { color: colors.muted, fontSize: 11, marginTop: 2 },
    rowAction: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
    renameInput: { flex: 1, minHeight: 40, borderRadius: 10, paddingHorizontal: 10, color: colors.ink, backgroundColor: field, fontSize: 14 },
    footer: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: line },
    footerText: { flex: 1 },
    footerTitle: { color: colors.ink, fontSize: 14, fontWeight: "700" },
    footerCopy: { color: colors.muted, fontSize: 11, lineHeight: 15, marginTop: 2 },
    pressed: { opacity: 0.75 },
  });
}
