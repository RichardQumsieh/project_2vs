import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { StyleSheet, Switch, Text, View } from "react-native";
import { api } from "./api";
import { t } from "./i18n";
import { useColors } from "./theme";

/** Profile privacy switch: off means you neither share nor see read status in one-to-one chats. */
export function ReadReceiptsRow() {
  const colors = useColors();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    api.readReceiptsSetting().then((result) => { if (alive) setEnabled(result.enabled); }, () => { if (alive) setEnabled(true); });
    return () => { alive = false; };
  }, []);
  async function change(next: boolean) {
    const previous = enabled;
    setEnabled(next);
    setBusy(true);
    try {
      await api.setReadReceipts(next);
    } catch {
      setEnabled(previous);
    } finally {
      setBusy(false);
    }
  }
  return <View style={[styles.row, { backgroundColor: colors.paper, borderColor: colors.line }]}>
    <Ionicons name="checkmark-done-outline" size={17} color={colors.muted} />
    <View style={styles.copy}>
      <Text style={[styles.title, { color: colors.ink }]}>{t("receipts.title")}</Text>
      <Text style={[styles.detail, { color: colors.muted }]}>{t("receipts.detail")}</Text>
    </View>
    <Switch accessibilityLabel={t("receipts.title")} value={enabled ?? true} disabled={enabled === null || busy} onValueChange={(next) => { void change(next); }} trackColor={{ true: colors.purple, false: colors.line }} />
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10, alignSelf: "stretch", marginTop: 10, padding: 14, borderRadius: 16, borderWidth: 1 },
  copy: { flex: 1, gap: 2 },
  title: { fontSize: 14, fontWeight: "700" },
  detail: { fontSize: 12, lineHeight: 17 },
});
