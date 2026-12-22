import React from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { t } from "./i18n";
import { useColors } from "./theme";

export function StudioConfirm({
  visible,
  title,
  body,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  visible: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const colors = useColors();
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onCancel}>
      <View style={styles.scrim} pointerEvents="box-none">
        <Pressable style={StyleSheet.absoluteFill} onPress={onCancel} />
        <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <Text style={[styles.title, { color: colors.ink }]}>{title}</Text>
          <Text style={[styles.body, { color: colors.muted }]}>{body}</Text>
          <View style={styles.row}>
            <Pressable onPress={onCancel} style={[styles.btn, { borderColor: colors.line }]}>
              <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("app.cancel")}</Text>
            </Pressable>
            <Pressable onPress={onConfirm} style={[styles.btn, { backgroundColor: colors.purple, borderColor: colors.purple }]}>
              <Text style={{ color: "#fff", fontWeight: "800" }}>{confirmLabel}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 80, elevation: 80 },
  card: { width: "100%", maxWidth: 360, borderWidth: 1, borderRadius: 18, padding: 18, gap: 10, zIndex: 90, elevation: 90 },
  title: { fontSize: 17, fontWeight: "800" },
  body: { fontSize: 14, lineHeight: 20 },
  row: { flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 8 },
  btn: { minHeight: 40, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
});
