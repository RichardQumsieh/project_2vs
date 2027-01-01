import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { request, type Conversation } from "./api";
import { t } from "./i18n";
import { PressableScale } from "./motion";
import { sendStoryToChat, shareableChats } from "./pulse-share";
import { useColors } from "./theme";
import { Avatar } from "./ui";

export function HorizonShareSheet({
  text,
  onClose,
}: {
  text: string | null;
  onClose: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [chats, setChats] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);

  useEffect(() => {
    if (!text) return;
    let alive = true;
    setLoading(true);
    void request<{ conversations: Conversation[] }>("/conversations")
      .then((res) => {
        if (alive) setChats(shareableChats(res.conversations));
      })
      .catch(() => {
        if (alive) setChats([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [text]);

  async function sendTo(chat: Conversation) {
    if (!text || sendingId) return;
    setSendingId(chat.id);
    try {
      await sendStoryToChat(chat.id, text);
      onClose();
      Alert.alert(t("horizon.sharedSuccess", { name: (chat.title || chat.peer?.displayName || chat.peer?.username || "Chat") }));
    } catch {
      Alert.alert(t("horizon.shareFailed"));
    } finally {
      setSendingId(null);
    }
  }

  return (
    <Modal visible={Boolean(text)} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={[styles.backdrop, { backgroundColor: colors.scrim }]} onPress={onClose}>
        <Pressable
          style={[
            styles.sheet,
            { backgroundColor: colors.paper, borderColor: colors.line, paddingBottom: Math.max(insets.bottom, 16) + 10 },
          ]}
          onPress={() => undefined}
        >
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.ink }]}>{t("horizon.pickChatTitle")}</Text>
            <Pressable accessibilityLabel={t("a11yLaunch.close")} accessibilityRole="button" onPress={onClose} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.muted} />
            </Pressable>
          </View>
          {text ? (
            <View style={[styles.preview, { backgroundColor: colors.lilac }]}>
              <Text numberOfLines={3} style={[styles.previewText, { color: colors.ink }]}>{text}</Text>
            </View>
          ) : null}
          {loading ? (
            <ActivityIndicator color={colors.purple} style={{ marginVertical: 24 }} />
          ) : chats.length === 0 ? (
            <Text style={[styles.empty, { color: colors.muted }]}>{t("horizon.pickChatEmpty")}</Text>
          ) : (
            <ScrollView style={{ maxHeight: 280 }} contentContainerStyle={{ gap: 6 }}>
              {chats.map((chat) => {
                const name = (chat.title || chat.peer?.displayName || chat.peer?.username || "Chat");
                const busy = sendingId === chat.id;
                return (
                  <PressableScale
                    key={chat.id}
                    accessibilityRole="button"
                    onPress={() => void sendTo(chat)}
                    style={[styles.row, { borderColor: colors.line }]}
                  >
                    <Avatar title={name} size={36} />
                    <Text numberOfLines={1} style={[styles.rowName, { color: colors.ink }]}>{name}</Text>
                    {busy ? (
                      <ActivityIndicator size="small" color={colors.purple} />
                    ) : (
                      <Ionicons name="send" size={17} color={colors.purple} />
                    )}
                  </PressableScale>
                );
              })}
            </ScrollView>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, paddingHorizontal: 18, paddingTop: 16, gap: 12 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 17, fontWeight: "700" },
  preview: { borderRadius: 14, padding: 12 },
  previewText: { fontSize: 12.5, lineHeight: 18 },
  empty: { fontSize: 13.5, textAlign: "center", paddingVertical: 22 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, paddingHorizontal: 10, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  rowName: { flex: 1, fontSize: 15, fontWeight: "600" },
});
