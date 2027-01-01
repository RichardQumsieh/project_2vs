import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, type ContentReportReason, type ContentReportTargetType } from "./api";
import { isRTL } from "./i18n";
import { tLegal, type LegalTextKey } from "./i18n-legal";
import { useColors } from "./theme";

export type ReportTarget = {
  targetType: ContentReportTargetType;
  targetId: string;
  targetUserId?: string;
  conversationId?: string;
  excerpt?: string;
  displayLabel?: string;
};

const AI_REASONS: ContentReportReason[] = [
  "inaccurate",
  "self_harm",
  "csae",
  "hate",
  "harassment",
  "violence",
  "sexual",
  "other",
];

const USER_REASONS: ContentReportReason[] = [
  "csae",
  "harassment",
  "hate",
  "violence",
  "sexual",
  "spam",
  "self_harm",
  "other",
];

export function ReportContentModal({
  target,
  cookie,
  onClose,
  onBlocked,
}: {
  target: ReportTarget | null;
  cookie: string;
  onClose: () => void;
  onBlocked?: (userId: string) => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const rtl = isRTL();
  const isAi = target?.targetType === "ai_message" || target?.targetType === "ai_media";
  const reasons = isAi ? AI_REASONS : USER_REASONS;
  const [reason, setReason] = useState<ContentReportReason>(isAi ? "inaccurate" : "harassment");
  const [details, setDetails] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(!isAi && Boolean(target?.targetUserId));
  const [busy, setBusy] = useState(false);

  if (!target) return null;

  async function submit() {
    if (!target || busy) return;
    setBusy(true);
    try {
      await api.submitContentReport(
        {
          targetType: target.targetType,
          targetId: target.targetId,
          targetUserId: target.targetUserId,
          conversationId: target.conversationId,
          reason,
          details: details.trim() || undefined,
          excerpt: target.excerpt ? target.excerpt.slice(0, 600) : undefined,
        },
        cookie,
      );
      if (!isAi && alsoBlock && target.targetUserId) {
        await api.blockUser(target.targetUserId).catch(() => undefined);
        onBlocked?.(target.targetUserId);
      }
      setDetails("");
      onClose();
      Alert.alert(tLegal("reportSubmitted"));
    } catch {
      Alert.alert(tLegal("reportFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.paper,
              borderColor: colors.line,
              paddingBottom: Math.max(insets.bottom, 16) + 8,
            },
          ]}
        >
          <View style={[styles.header, { flexDirection: rtl ? "row-reverse" : "row" }]}>
            <Text style={[styles.title, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
              {isAi ? tLegal("reportModalTitleAi") : tLegal("reportModalTitleUser")}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tLegal("close")}
              hitSlop={10}
              onPress={onClose}
            >
              <Ionicons name="close" size={22} color={colors.muted} />
            </Pressable>
          </View>
          <Text style={[styles.subtitle, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
            {tLegal("reportSubtitle")}
          </Text>

          <ScrollView style={styles.reasonList} keyboardShouldPersistTaps="handled">
            {reasons.map((r) => {
              const selected = r === reason;
              const key = `reason_${r}` as LegalTextKey;
              return (
                <Pressable
                  key={r}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  onPress={() => setReason(r)}
                  style={[
                    styles.reasonRow,
                    {
                      borderColor: selected ? colors.purple : colors.line,
                      flexDirection: rtl ? "row-reverse" : "row",
                    },
                  ]}
                >
                  <Ionicons
                    name={selected ? "radio-button-on" : "radio-button-off"}
                    size={18}
                    color={selected ? colors.purple : colors.muted}
                  />
                  <Text style={[styles.reasonText, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
                    {tLegal(key)}
                  </Text>
                </Pressable>
              );
            })}

            <TextInput
              value={details}
              onChangeText={setDetails}
              placeholder={tLegal("reportDetailsPlaceholder")}
              placeholderTextColor={colors.muted}
              multiline
              maxLength={1000}
              style={[
                styles.detailsInput,
                { color: colors.ink, borderColor: colors.line, textAlign: rtl ? "right" : "left" },
              ]}
            />

            {!isAi && target.targetUserId ? (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: alsoBlock }}
                onPress={() => setAlsoBlock((v) => !v)}
                style={[styles.blockRow, { flexDirection: rtl ? "row-reverse" : "row" }]}
              >
                <Ionicons
                  name={alsoBlock ? "checkbox" : "square-outline"}
                  size={20}
                  color={alsoBlock ? colors.red : colors.muted}
                />
                <Text style={[styles.reasonText, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
                  {tLegal("reportAlsoBlock")}
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>

          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void submit()}
            style={({ pressed }) => [
              styles.submitBtn,
              { backgroundColor: colors.red },
              (pressed || busy) && { opacity: 0.7 },
            ]}
          >
            {busy ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.submitText}>{tLegal("reportSubmit")}</Text>
            )}
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
    maxHeight: "86%",
    gap: 10,
  },
  header: { alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 17, fontWeight: "700", flex: 1 },
  subtitle: { fontSize: 13, lineHeight: 18 },
  reasonList: { maxHeight: 340 },
  reasonRow: {
    alignItems: "center",
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
  },
  reasonText: { flex: 1, fontSize: 14 },
  detailsInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 12,
    minHeight: 72,
    fontSize: 13.5,
    marginTop: 4,
    textAlignVertical: "top",
  },
  blockRow: { alignItems: "center", gap: 10, marginTop: 12, marginBottom: 4 },
  submitBtn: {
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  submitText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
});
