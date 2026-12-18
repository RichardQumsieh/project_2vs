import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, StyleSheet, Text, View } from "react-native";
import { api } from "./api";
import { PressableScale } from "./motion";
import { useColors } from "./theme";

/** Block or unblock someone from their profile card or chat info. */
export function BlockUserAction({
  userId,
  label,
  onChanged,
}: {
  userId: string;
  label: string;
  onChanged?: (blocked: boolean) => void;
}) {
  const colors = useColors();
  const [blocked, setBlocked] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void api.blockStatus(userId)
      .then((res) => { if (alive) setBlocked(res.blockedByMe); })
      .catch(() => { if (alive) setBlocked(false); });
    return () => { alive = false; };
  }, [userId]);

  function toggle() {
    if (busy || blocked === null) return;
    if (blocked) {
      Alert.alert("Unblock " + label + "?", "They will be able to find you and send message requests again.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Unblock",
          onPress: () => {
            setBusy(true);
            void api.unblockUser(userId)
              .then(() => { setBlocked(false); onChanged?.(false); })
              .catch(() => undefined)
              .finally(() => setBusy(false));
          },
        },
      ]);
      return;
    }
    Alert.alert("Block " + label + "?", "They won't be able to find you, message you, call you, or see your Glows.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Block",
        style: "destructive",
        onPress: () => {
          setBusy(true);
          void api.blockUser(userId)
            .then(() => { setBlocked(true); onChanged?.(true); })
            .catch(() => undefined)
            .finally(() => setBusy(false));
        },
      },
    ]);
  }

  if (blocked === null) return null;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={blocked ? "Unblock " + label : "Block " + label}
      onPress={toggle}
      style={[styles.row, { backgroundColor: colors.paper, borderColor: colors.line }]}
    >
      <Ionicons name={blocked ? "checkmark-circle-outline" : "ban-outline"} size={18} color={blocked ? colors.purple : colors.red} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.title, { color: blocked ? colors.purple : colors.red }]}>
          {blocked ? "Unblock " + label : "Block " + label}
        </Text>
        <Text style={[styles.sub, { color: colors.muted }]}>
          {blocked ? "Currently blocked from finding, messaging, calling, or viewing your Glows." : "Stop them from finding, messaging, calling, or seeing your Glows."}
        </Text>
      </View>
      {busy ? <ActivityIndicator size="small" color={colors.muted} /> : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 16, borderWidth: 1, marginTop: 10, alignSelf: "stretch" },
  title: { fontSize: 14, fontWeight: "700" },
  sub: { fontSize: 12, lineHeight: 17, marginTop: 2 },
});
