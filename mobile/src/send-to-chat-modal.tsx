/**
 * Modal chat picker for sending a Sophia-generated image or video to an E2EE chat.
 * Shows loading, honest empty state, search (when > 4 chats), and retry on error.
 */

import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { Conversation } from "./api";
import { chatGlassTokens, GlassOrbs } from "./chat-glass";
import { withAlpha } from "./color";
import { t } from "./i18n";
import { filterPickerChats } from "./sophia-collage-model";
export { filterPickerChats };
import { useColors, type Palette } from "./theme";



export function SendToChatModal({
  visible,
  kind,
  chats,
  loading,
  error,
  openChatId,
  labelOf,
  onSelect,
  onRetry,
  onClose,
}: {
  visible: boolean;
  kind: "image" | "video";
  chats: Conversation[];
  loading: boolean;
  error: string | null;
  openChatId?: string | null;
  labelOf: (conversation: Conversation) => string;
  onSelect: (conversation: Conversation) => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const glass = chatGlassTokens(colors.scheme);
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!visible) setQuery("");
  }, [visible]);

  const rows = useMemo(
    () => filterPickerChats(chats, query, labelOf, openChatId),
    [chats, query, labelOf, openChatId],
  );
  const kindLabel = kind === "video" ? t("mediaCard.kindVideo") : t("mediaCard.kindImage");

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={[styles.sheet, { backgroundColor: colors.paper, borderColor: glass.border }]}
          onPress={(e) => e.stopPropagation()}
        >
          <GlassOrbs variant={0} />
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.purple} />
              <Text style={styles.title}>{t("mediaCard.sendToChatTitle")}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("app.cancel")}
              hitSlop={10}
              onPress={onClose}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            >
              <Ionicons name="close" size={18} color={colors.muted} />
            </Pressable>
          </View>
          <Text style={styles.subtitle}>{t("mediaCard.sendToChatSubtitle", { kind: kindLabel })}</Text>

          {chats.length > 4 ? (
            <View style={styles.searchWrap}>
              <Ionicons name="search" size={15} color={colors.muted} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder={t("mediaCard.searchChats")}
                placeholderTextColor={colors.muted}
                style={styles.searchInput}
                autoCorrect={false}
                returnKeyType="search"
              />
              {query.length > 0 ? (
                <Pressable accessibilityRole="button" accessibilityLabel={t("app.cancel")} hitSlop={8} onPress={() => setQuery("")}>
                  <Ionicons name="close-circle" size={16} color={colors.muted} />
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="small" color={colors.purple} />
              <Text style={styles.emptyText}>{t("mediaCard.loadingChats")}</Text>
            </View>
          ) : error ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{error || t("mediaCard.loadChatsFailed")}</Text>
              <Pressable accessibilityRole="button" onPress={onRetry} style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}>
                <Ionicons name="refresh" size={14} color={colors.purple} />
                <Text style={styles.retryText}>{t("groupPlanUi.tryAgain")}</Text>
              </Pressable>
            </View>
          ) : chats.length === 0 ? (
            <View style={styles.centerBox}>
              <Ionicons name="chatbubbles-outline" size={26} color={colors.muted} />
              <Text style={styles.emptyText}>{t("mediaCard.noChatsYet")}</Text>
            </View>
          ) : rows.length === 0 ? (
            <View style={styles.centerBox}>
              <Text style={styles.emptyText}>{t("mediaCard.noMatchingChats")}</Text>
            </View>
          ) : (
            <FlatList
              data={rows}
              keyExtractor={(item) => item.id}
              style={styles.list}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => {
                const isOpen = openChatId === item.id;
                const name = labelOf(item);
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${t("mediaCard.sendToChatTitle")}: ${name}`}
                    onPress={() => onSelect(item)}
                    style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                  >
                    <View style={styles.avatar}>
                      <Ionicons name={item.type === "GROUP" ? "people-outline" : "person-outline"} size={16} color={colors.purple} />
                    </View>
                    <View style={styles.rowBody}>
                      <Text style={styles.rowName} numberOfLines={1}>{name}</Text>
                    </View>
                    {isOpen ? (
                      <View style={styles.openPill}>
                        <Text style={styles.openPillText}>{t("mediaCard.currentChat")}</Text>
                      </View>
                    ) : null}
                    <Ionicons name="lock-closed" size={12} color={colors.green} />
                    <Ionicons name="send" size={14} color={colors.purple} />
                  </Pressable>
                );
              }}
            />
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function makeStyles(colors: Palette) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(8, 8, 14, 0.58)",
      justifyContent: "center",
      paddingHorizontal: 18,
    },
    sheet: {
      borderRadius: 22,
      borderWidth: 1,
      padding: 16,
      maxHeight: "72%",
      gap: 10,
      overflow: "hidden",
    },
    header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
    headerLeft: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1 },
    title: { color: colors.ink, fontSize: 16, fontWeight: "700" },
    subtitle: { color: colors.muted, fontSize: 12.5, lineHeight: 17 },
    closeBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.ink, 0.06),
    },
    searchWrap: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.bg,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    searchInput: { flex: 1, color: colors.ink, fontSize: 14, padding: 0 },
    list: { maxHeight: 320 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 10,
      paddingHorizontal: 10,
      borderRadius: 14,
    },
    rowPressed: { backgroundColor: withAlpha(colors.purple, 0.1) },
    avatar: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.purple, 0.14),
    },
    rowBody: { flex: 1 },
    rowName: { color: colors.ink, fontSize: 14.5, fontWeight: "600" },
    openPill: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: withAlpha(colors.purple, 0.14),
    },
    openPillText: { color: colors.purple, fontSize: 10.5, fontWeight: "700" },
    centerBox: { alignItems: "center", justifyContent: "center", paddingVertical: 24, gap: 10 },
    emptyText: { color: colors.muted, fontSize: 13.5, textAlign: "center", lineHeight: 19 },
    errorText: { color: colors.red, fontSize: 13.5, textAlign: "center" },
    retryBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.purple,
    },
    retryText: { color: colors.purple, fontSize: 13, fontWeight: "600" },
    pressed: { opacity: 0.72 },
  });
}
