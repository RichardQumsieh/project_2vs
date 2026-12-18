import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, type Conversation } from "./api";
import { PressableScale } from "./motion";
import { useColors } from "./theme";

export function MessageRequestsBanner({
  count,
  onPress,
}: {
  count: number;
  onPress: () => void;
}) {
  const colors = useColors();
  if (count <= 0) return null;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${count} message request${count === 1 ? "" : "s"}`}
      onPress={onPress}
      style={[styles.banner, { backgroundColor: colors.paper, borderColor: colors.line }]}
    >
      <View style={[styles.iconWrap, { backgroundColor: colors.lilac }]}>
        <Ionicons name="mail-unread-outline" size={18} color={colors.purple} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.bannerTitle, { color: colors.ink }]}>Message requests</Text>
        <Text style={[styles.bannerSub, { color: colors.muted }]}>
          {count === 1 ? "1 person wants to chat with you" : `${count} people want to chat with you`}
        </Text>
      </View>
      <View style={[styles.badge, { backgroundColor: colors.purple }]}>
        <Text style={styles.badgeText}>{count}</Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.faint} />
    </PressableScale>
  );
}

export function MessageRequestsSheet({
  visible,
  cookie,
  requests,
  onClose,
  onAccepted,
  onChanged,
}: {
  visible: boolean;
  cookie: string;
  requests: Conversation[];
  onClose: () => void;
  onAccepted: (conversation: Conversation) => void;
  onChanged: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function accept(row: Conversation) {
    setBusyId(row.id);
    setError("");
    try {
      const res = await api.acceptMessageRequest(cookie, row.id);
      onChanged();
      onAccepted(res.conversation);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not accept request.");
    } finally {
      setBusyId(null);
    }
  }

  async function decline(row: Conversation) {
    setBusyId(row.id);
    setError("");
    try {
      await api.declineMessageRequest(cookie, row.id);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not decline request.");
    } finally {
      setBusyId(null);
    }
  }

  function confirmBlock(row: Conversation) {
    const peer = row.peer;
    if (!peer) return;
    const label = peer.displayName || "@" + peer.username;
    Alert.alert("Block " + label + "?", "They won't be able to find you, message you, call you, or see your Glows.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Block",
        style: "destructive",
        onPress: () => {
          setBusyId(row.id);
          setError("");
          void api.blockUser(peer.id)
            .then(() => onChanged())
            .catch((cause) => setError(cause instanceof Error ? cause.message : "Could not block user."))
            .finally(() => setBusyId(null));
        },
      },
    ]);
  }

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <View style={[styles.scrim, { backgroundColor: colors.scrim }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close message requests" />
        <View style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: Math.max(24, insets.bottom + 12) }]}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: colors.ink }]}>Message requests</Text>
              <Text style={[styles.sub, { color: colors.muted }]}>
                Accept to move the chat to your inbox, or decline or block.
              </Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={22} color={colors.muted} />
            </Pressable>
          </View>
          {error ? <Text style={[styles.error, { color: colors.red }]}>{error}</Text> : null}
          <ScrollView contentContainerStyle={styles.list}>
            {requests.length === 0 ? (
              <Text style={[styles.empty, { color: colors.muted }]}>No pending message requests.</Text>
            ) : requests.map((row) => {
              const peer = row.peer;
              const name = peer?.displayName || peer?.username || "Someone";
              const busy = busyId === row.id;
              return (
                <View key={row.id} style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                  <View style={styles.cardTop}>
                    <View style={[styles.avatar, { backgroundColor: colors.lilac }]}>
                      <Text style={[styles.avatarText, { color: colors.purple }]}>{name.slice(0, 1).toUpperCase()}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.name, { color: colors.ink }]} numberOfLines={1}>{name}</Text>
                      {peer ? <Text style={[styles.handle, { color: colors.muted }]}>@{peer.username}</Text> : null}
                    </View>
                  </View>
                  <View style={styles.actions}>
                    <PressableScale
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => void accept(row)}
                      style={[styles.btn, { backgroundColor: colors.purple }]}
                    >
                      {busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.btnPrimaryText}>Accept</Text>}
                    </PressableScale>
                    <PressableScale
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => void decline(row)}
                      style={[styles.btn, { borderColor: colors.line, borderWidth: 1 }]}
                    >
                      <Text style={[styles.btnSecondaryText, { color: colors.ink }]}>Decline</Text>
                    </PressableScale>
                    <PressableScale
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => confirmBlock(row)}
                      style={[styles.btn, { borderColor: colors.line, borderWidth: 1 }]}
                    >
                      <Text style={[styles.btnSecondaryText, { color: colors.red }]}>Block</Text>
                    </PressableScale>
                  </View>
                </View>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 16, borderWidth: 1, marginBottom: 10 },
  iconWrap: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  bannerTitle: { fontSize: 14, fontWeight: "700" },
  bannerSub: { fontSize: 12, marginTop: 2 },
  badge: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: "center", justifyContent: "center" },
  badgeText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  scrim: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, maxHeight: "82%" },
  header: { flexDirection: "row", alignItems: "flex-start", gap: 12, marginBottom: 14 },
  title: { fontSize: 20, fontWeight: "800" },
  sub: { fontSize: 13, lineHeight: 18, marginTop: 3 },
  error: { fontSize: 13, marginBottom: 10 },
  list: { gap: 10, paddingBottom: 16 },
  empty: { textAlign: "center", fontSize: 14, paddingVertical: 28 },
  card: { padding: 14, borderRadius: 16, borderWidth: 1, gap: 12 },
  cardTop: { flexDirection: "row", alignItems: "center", gap: 12 },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 17, fontWeight: "800" },
  name: { fontSize: 15, fontWeight: "700" },
  handle: { fontSize: 13, marginTop: 1 },
  actions: { flexDirection: "row", gap: 8 },
  btn: { flex: 1, paddingVertical: 10, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  btnPrimaryText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
  btnSecondaryText: { fontWeight: "700", fontSize: 13 },
});
