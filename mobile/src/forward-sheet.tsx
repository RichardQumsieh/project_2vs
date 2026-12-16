import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MAX_FORWARD_TARGETS } from "../../frontend/lib/forwarding";
import { messagePreviewText } from "../../frontend/lib/chat-payload";
import { api, type Conversation } from "./api";
import { requestInboxRefresh } from "./chat-events";
import { forwardMessage } from "./forward-send";
import { t } from "./i18n";
import { useColors } from "./theme";

export function chatTitle(conversation: Conversation) {
  if (conversation.type === "GROUP") return conversation.title?.trim() || t("forward.group");
  return conversation.peer?.displayName?.trim() || conversation.peer?.username || "Chat";
}

/** Toggles a chat in the selection, keeping at most MAX_FORWARD_TARGETS. */
export function toggleTarget(current: readonly string[], id: string): { next: string[]; limited: boolean } {
  if (current.includes(id)) return { next: current.filter((item) => item !== id), limited: false };
  if (current.length >= MAX_FORWARD_TARGETS) return { next: [...current], limited: true };
  return { next: [...current, id], limited: false };
}

type Props = {
  visible: boolean;
  cookie: string;
  source: { conversationId: string; plaintext: string } | null;
  onClose: () => void;
};

/** Pick one or more chats or groups and forward a message to them (re-encrypted per chat). */
export function ForwardSheet({ visible, cookie, source, onClose }: Props) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [chats, setChats] = useState<Conversation[] | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!visible) return;
    setSelected([]);
    setQuery("");
    setNotice("");
    setProgress(null);
    let alive = true;
    api.conversations(cookie).then((result) => { if (alive) setChats(result.conversations); }, () => { if (alive) setChats([]); });
    return () => { alive = false; };
  }, [visible, cookie]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = (chats ?? []).filter((chat) => chat.type === "GROUP" || chat.peer);
    return needle ? list.filter((chat) => chatTitle(chat).toLowerCase().includes(needle) || (chat.peer?.username ?? "").toLowerCase().includes(needle)) : list;
  }, [chats, query]);

  async function send() {
    if (!source || !selected.length || progress) return;
    const targets = (chats ?? []).filter((chat) => selected.includes(chat.id));
    const failed: string[] = [];
    setProgress({ done: 0, total: targets.length });
    for (const [index, target] of targets.entries()) {
      try {
        await forwardMessage(source, target);
      } catch {
        failed.push(chatTitle(target));
      }
      setProgress({ done: index + 1, total: targets.length });
    }
    setProgress(null);
    requestInboxRefresh();
    if (failed.length) {
      Alert.alert(t("forward.failed"), failed.join(", "));
    } else {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    }
    onClose();
  }

  const busy = Boolean(progress);
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={() => { if (!busy) onClose(); }} statusBarTranslucent>
    <Pressable accessibilityLabel={t("cancel")} style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={() => { if (!busy) onClose(); }} />
    <View style={[styles.sheet, { backgroundColor: colors.paper, paddingBottom: insets.bottom + 12 }]}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.ink }]}>{t("forward.title")}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("cancel")} hitSlop={10} onPress={() => { if (!busy) onClose(); }}><Ionicons name="close" size={22} color={colors.muted} /></Pressable>
      </View>
      {source ? <Text numberOfLines={2} style={[styles.preview, { color: colors.muted, borderColor: colors.line }]}>{messagePreviewText(source.plaintext)}</Text> : null}
      <View style={[styles.search, { borderColor: colors.line }]}>
        <Ionicons name="search" size={16} color={colors.faint} />
        <TextInput value={query} onChangeText={setQuery} placeholder={t("forward.search")} placeholderTextColor={colors.faint} style={[styles.searchInput, { color: colors.ink }]} />
      </View>
      {chats === null ? <ActivityIndicator style={{ marginVertical: 24 }} color={colors.purple} /> : (
        <FlatList
          data={shown}
          keyExtractor={(item) => item.id}
          style={styles.list}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={[styles.empty, { color: colors.muted }]}>{t("forward.empty")}</Text>}
          renderItem={({ item }) => {
            const on = selected.includes(item.id);
            return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={chatTitle(item)} disabled={busy} onPress={() => {
              const result = toggleTarget(selected, item.id);
              setSelected(result.next);
              setNotice(result.limited ? t("forward.limit") : "");
            }} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
              <View style={[styles.avatar, { backgroundColor: colors.lilac }]}><Ionicons name={item.type === "GROUP" ? "people" : "person"} size={16} color={colors.purple} /></View>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={[styles.name, { color: colors.ink }]}>{chatTitle(item)}</Text>
                {item.type === "GROUP" ? <Text style={[styles.sub, { color: colors.faint }]}>{t("forward.group")}</Text> : item.peer?.username ? <Text style={[styles.sub, { color: colors.faint }]}>@{item.peer.username}</Text> : null}
              </View>
              <View style={[styles.check, { borderColor: on ? colors.purple : colors.line, backgroundColor: on ? colors.purple : "transparent" }]}>{on ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}</View>
            </Pressable>;
          }}
        />
      )}
      {notice ? <Text style={[styles.notice, { color: colors.red }]}>{notice}</Text> : null}
      <View style={styles.footer}>
        <Ionicons name="lock-closed" size={12} color={colors.faint} />
        <Text style={[styles.e2ee, { color: colors.faint }]}>{t("forward.e2ee")}</Text>
      </View>
      <Pressable accessibilityRole="button" disabled={!selected.length || busy} onPress={() => { void send(); }} style={({ pressed }) => [styles.send, { backgroundColor: colors.purple, opacity: !selected.length ? 0.45 : pressed ? 0.8 : 1 }]}>
        {busy ? <ActivityIndicator color="#FFFFFF" size="small" /> : <Ionicons name="arrow-redo" size={16} color="#FFFFFF" />}
        <Text style={styles.sendText}>{busy && progress ? t("forward.sending") + " " + progress.done + "/" + progress.total : selected.length ? t("forward.send") + " (" + selected.length + ")" : t("forward.send")}</Text>
      </Pressable>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "86%", borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 16, paddingTop: 14 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  title: { fontSize: 18, fontWeight: "800" },
  preview: { fontSize: 13, lineHeight: 18, borderLeftWidth: 3, paddingLeft: 10, marginBottom: 10 },
  search: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, height: 40, marginBottom: 6 },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 0 },
  list: { flexGrow: 0, maxHeight: 360 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  name: { fontSize: 15, fontWeight: "700" },
  sub: { fontSize: 12, marginTop: 1 },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  empty: { textAlign: "center", marginVertical: 20 },
  notice: { fontSize: 12, marginTop: 6 },
  footer: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 8 },
  e2ee: { fontSize: 11, flex: 1 },
  send: { marginTop: 10, height: 48, borderRadius: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  sendText: { color: "#FFFFFF", fontSize: 15, fontWeight: "800" },
});
