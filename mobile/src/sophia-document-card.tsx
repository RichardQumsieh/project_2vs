import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { GlassOrbs, chatGlassTokens } from "./chat-glass";
import { isRTL, t } from "./i18n";
import {
  sophiaDocsApi,
  sophiaRoutinesApi,
  type DocumentKeyDate,
  type SophiaDocumentItem,
} from "./sophia-docs-routines-api";
import { withAlpha } from "./color";
import { useColors } from "./theme";

const CARD_EASE = Easing.out(Easing.cubic);

function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const n = (a << 16) | (b << 8) | c;
    out += chars[(n >> 18) & 63] + chars[(n >> 12) & 63]
      + (i + 1 < bytes.length ? chars[(n >> 6) & 63] : "=")
      + (i + 2 < bytes.length ? chars[n & 63] : "=");
  }
  return out;
}

export function SophiaDocumentCard({
  doc,
  cookie,
  conversationId,
  onUpdated,
  onDismiss,
}: {
  doc: SophiaDocumentItem;
  cookie: string;
  conversationId?: string | null;
  onUpdated: (next: SophiaDocumentItem) => void;
  onDismiss: () => void;
}) {
  const colors = useColors();
  const glass = chatGlassTokens(colors.scheme === "dark" ? "dark" : "light");
  const analysis = doc.analysis;

  const [addedDates, setAddedDates] = useState<Record<string, boolean>>({});
  const [formValues, setFormValues] = useState<Record<string, string | boolean>>(() => {
    const init: Record<string, string | boolean> = {};
    for (const f of analysis?.formFields ?? []) {
      if (!f.readOnly) init[f.name] = f.value;
    }
    return init;
  });
  const [filling, setFilling] = useState(false);
  const [filledCount, setFilledCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  const appear = useSharedValue(0);
  useEffect(() => {
    appear.value = withTiming(1, { duration: 220, easing: CARD_EASE });
  }, [appear]);
  const appearStyle = useAnimatedStyle(() => ({
    opacity: appear.value,
    transform: [{ translateY: (1 - appear.value) * 8 }],
  }));

  async function addKeyDateReminder(item: DocumentKeyDate) {
    setBusy(true);
    setStatusMsg("");
    try {
      await sophiaRoutinesApi.create(cookie, {
        text: item.reminderPrompt || `Remind me on ${item.date}: ${item.label}`,
        title: `${item.date} · ${item.label.slice(0, 40)}`,
        timeZone: deviceTimeZone(),
        conversationId: conversationId ?? undefined,
      });
      setAddedDates((prev) => ({ ...prev, [item.date + item.label]: true }));
    } catch (cause) {
      setStatusMsg(cause instanceof Error ? cause.message : t("routines.createFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function fillAndReview() {
    setFilling(true);
    setStatusMsg("");
    try {
      const res = await sophiaDocsApi.fill(cookie, doc.id, formValues, false);
      setFilledCount(res.filledFields.length);
      onUpdated({
        ...doc,
        filledUrl: res.filledUrl,
        analysis: analysis ? { ...analysis, formFields: res.allFields } : null,
      });
    } catch (cause) {
      setStatusMsg(cause instanceof Error ? cause.message : t("docsRoutines.uploadFailed"));
    } finally {
      setFilling(false);
    }
  }

  async function shareFilledPdf() {
    setBusy(true);
    setStatusMsg("");
    try {
      const { bytes } = await sophiaDocsApi.downloadFilledBytes(cookie, doc.id);
      const baseDir = FileSystem.cacheDirectory ?? FileSystem.documentDirectory ?? "";
      const safeName = doc.fileName.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.pdf$/i, "") + "-filled.pdf";
      const fileUri = `${baseDir}${safeName}`;
      await FileSystem.writeAsStringAsync(fileUri, uint8ToBase64(bytes), {
        encoding: FileSystem.EncodingType.Base64,
      });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, { mimeType: "application/pdf", dialogTitle: safeName });
      }
    } catch (cause) {
      setStatusMsg(cause instanceof Error ? cause.message : t("docsRoutines.uploadFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function saveDoc() {
    setBusy(true);
    try {
      await sophiaDocsApi.save(cookie, doc.id);
      onUpdated({ ...doc, saved: true });
    } catch { /* ignore */ } finally {
      setBusy(false);
    }
  }

  async function deleteDoc() {
    setBusy(true);
    try {
      await sophiaDocsApi.remove(cookie, doc.id);
      onDismiss();
    } catch { /* ignore */ } finally {
      setBusy(false);
    }
  }

  return (
    <Animated.View style={[styles.wrap, { borderColor: glass.border }, appearStyle]}>
      <GlassOrbs variant={0} />
      <BlurView pointerEvents="none" intensity={glass.intensity} tint={glass.dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: glass.tint }]} />

      <View style={styles.header}>
        <Ionicons name="document-text-outline" size={18} color={colors.purple} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={[styles.fileName, { color: colors.ink }]}>{analysis?.title || doc.fileName}</Text>
          <View style={styles.badges}>
            <Text style={[styles.metaBadge, { color: colors.purple, backgroundColor: withAlpha(colors.purple, 0.14) }]}>
              {(analysis?.docType || doc.docType).toUpperCase()}
            </Text>
            {analysis?.ocrUsed ? (
              <Text style={[styles.metaBadge, { color: colors.muted, backgroundColor: withAlpha(colors.ink, 0.08) }]}>
                {t("docCard.ocrBadge")}
              </Text>
            ) : null}
          </View>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t("app.close")} onPress={onDismiss} style={styles.iconBtn}>
          <Ionicons name="close" size={18} color={colors.muted} />
        </Pressable>
      </View>

      <ScrollView style={styles.body} contentContainerStyle={{ gap: 10, paddingBottom: 6 }} nestedScrollEnabled>
        {analysis?.summary ? (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: colors.muted }]}>{t("docCard.summary")}</Text>
            <Text style={[styles.summaryText, { color: colors.ink }]}>{analysis.summary}</Text>
          </View>
        ) : null}

        {analysis && analysis.keyDates.length > 0 ? (
          <View style={[styles.subCard, { borderColor: glass.border, backgroundColor: withAlpha(colors.purple, 0.06) }]}>
            <Text style={[styles.sectionTitle, { color: colors.purple }]}>{t("docCard.keyDates")}</Text>
            {analysis.keyDates.map((item) => {
              const key = item.date + item.label;
              const added = addedDates[key];
              return (
                <View key={key} style={[styles.dateRow, { borderTopColor: glass.border }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.dateValue, { color: colors.ink }]}>{item.date}</Text>
                    <Text style={[styles.dateLabel, { color: colors.muted }]}>{item.label}</Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={added ? t("docCard.reminderAdded") : t("docCard.addReminder")}
                    disabled={busy || added}
                    onPress={() => void addKeyDateReminder(item)}
                    style={[
                      styles.remBtn,
                      {
                        borderColor: added ? colors.green : colors.purple,
                        backgroundColor: withAlpha(added ? colors.green : colors.purple, 0.14),
                      },
                    ]}
                  >
                    <Ionicons name={added ? "checkmark" : "alarm-outline"} size={13} color={added ? colors.green : colors.purple} />
                    <Text style={[styles.remBtnText, { color: added ? colors.green : colors.purple }]}>
                      {added ? t("docCard.reminderAdded") : t("docCard.addReminder")}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : null}

        {analysis && analysis.amounts.length > 0 ? (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: colors.muted }]}>{t("docCard.amounts")}</Text>
            <View style={styles.chips}>
              {analysis.amounts.map((a, idx) => (
                <View key={idx} style={[styles.amountChip, { borderColor: glass.border }]}>
                  <Text style={[styles.amountVal, { color: colors.ink }]}>{a.amount}</Text>
                  <Text style={[styles.amountLabel, { color: colors.muted }]}>{a.label}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {analysis && analysis.riskyClauses.length > 0 ? (
          <View style={[styles.subCard, { borderColor: glass.border, backgroundColor: withAlpha("#EF4444", 0.08) }]}>
            <Text style={[styles.sectionTitle, { color: "#EF4444" }]}>{t("docCard.riskyClauses")}</Text>
            {analysis.riskyClauses.map((r, idx) => (
              <View key={idx} style={[styles.riskRow, { borderTopColor: glass.border }]}>
                <Text style={[styles.riskClause, { color: colors.ink }]}>
                  [{r.severity === "high" ? t("docCard.highRisk") : r.severity === "low" ? t("docCard.lowRisk") : t("docCard.mediumRisk")}] {r.clause}
                </Text>
                <Text style={[styles.riskDesc, { color: colors.muted }]}>{r.risk}</Text>
                {r.suggestion ? <Text style={[styles.riskTip, { color: colors.purple }]}>{r.suggestion}</Text> : null}
              </View>
            ))}
          </View>
        ) : null}

        {analysis && analysis.formFields.length > 0 ? (
          <View style={[styles.subCard, { borderColor: glass.border }]}>
            <Text style={[styles.sectionTitle, { color: colors.purple }]}>{t("docCard.formFields")}</Text>
            {analysis.formFields.filter((f) => !f.readOnly).slice(0, 12).map((field) => (
              <View key={field.name} style={styles.fieldRow}>
                <Text style={[styles.fieldLabel, { color: colors.muted }]}>{field.name}</Text>
                {field.type === "checkbox" ? (
                  <Switch
                    value={Boolean(formValues[field.name])}
                    onValueChange={(v) => setFormValues((prev) => ({ ...prev, [field.name]: v }))}
                  />
                ) : (
                  <TextInput
                    value={String(formValues[field.name] ?? "")}
                    onChangeText={(v) => setFormValues((prev) => ({ ...prev, [field.name]: v }))}
                    placeholder={field.options?.length ? field.options.join(" / ") : field.name}
                    placeholderTextColor={colors.faint}
                    style={[styles.fieldInput, { color: colors.ink, borderColor: glass.border, textAlign: isRTL() ? "right" : "left", writingDirection: isRTL() ? "rtl" : "ltr" }]}
                  />
                )}
              </View>
            ))}
            <Pressable
              accessibilityRole="button"
              disabled={filling}
              onPress={() => void fillAndReview()}
              style={[styles.primaryBtn, { backgroundColor: colors.purple, opacity: filling ? 0.55 : 1 }]}
            >
              <Text style={styles.primaryBtnText}>{filling ? t("docCard.filling") : t("docCard.fillAndReview")}</Text>
            </Pressable>
            {doc.filledUrl ? (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void shareFilledPdf()}
                style={[styles.shareBtn, { borderColor: colors.purple }]}
              >
                <Ionicons name="share-outline" size={15} color={colors.purple} />
                <Text style={[styles.shareBtnText, { color: colors.purple }]}>
                  {filledCount !== null ? t("docCard.reviewFilled", { count: filledCount }) : t("docCard.shareFilled")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {statusMsg ? <Text style={[styles.statusMsg, { color: colors.muted }]}>{statusMsg}</Text> : null}
      </ScrollView>

      <View style={[styles.footer, { borderTopColor: glass.border }]}>
        <Text numberOfLines={1} style={[styles.ephemeral, { color: colors.faint }]}>
          {doc.saved ? t("docCard.saved") : t("docCard.ephemeralNote")}
        </Text>
        <View style={styles.footerBtns}>
          {!doc.saved ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("docCard.saveDoc")} disabled={busy} onPress={() => void saveDoc()} style={[styles.footBtn, { borderColor: glass.border }]}>
              <Text style={[styles.footBtnText, { color: colors.ink }]}>{t("docCard.saveDoc")}</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel={t("docCard.delete")} disabled={busy} onPress={() => void deleteDoc()} style={[styles.footBtn, { borderColor: glass.border }]}>
            <Text style={[styles.footBtnText, { color: colors.muted }]}>{t("docCard.delete")}</Text>
          </Pressable>
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    maxHeight: 330,
    marginBottom: 8,
  },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 8 },
  fileName: { fontSize: 14, fontWeight: "700" },
  badges: { flexDirection: "row", gap: 6, marginTop: 3 },
  metaBadge: { fontSize: 10, fontWeight: "700", paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, overflow: "hidden" },
  iconBtn: { padding: 4 },
  body: { paddingHorizontal: 14 },
  section: { gap: 4 },
  sectionTitle: { fontSize: 11, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.3 },
  summaryText: { fontSize: 13, lineHeight: 19 },
  subCard: { padding: 10, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, gap: 8 },
  dateRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth },
  dateValue: { fontSize: 13, fontWeight: "700" },
  dateLabel: { fontSize: 11, lineHeight: 15 },
  remBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },
  remBtnText: { fontSize: 11, fontWeight: "700" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  amountChip: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  amountVal: { fontSize: 12, fontWeight: "700" },
  amountLabel: { fontSize: 10 },
  riskRow: { paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth, gap: 2 },
  riskClause: { fontSize: 12, fontWeight: "700" },
  riskDesc: { fontSize: 12, lineHeight: 16 },
  riskTip: { fontSize: 11, fontWeight: "600" },
  fieldRow: { gap: 4 },
  fieldLabel: { fontSize: 11, fontWeight: "600" },
  fieldInput: { fontSize: 13, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  primaryBtn: { paddingVertical: 9, borderRadius: 12, alignItems: "center" },
  primaryBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  shareBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 8, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  shareBtnText: { fontSize: 12, fontWeight: "700" },
  statusMsg: { fontSize: 11 },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, gap: 8 },
  ephemeral: { fontSize: 10, flex: 1 },
  footerBtns: { flexDirection: "row", gap: 6 },
  footBtn: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },
  footBtnText: { fontSize: 11, fontWeight: "600" },
});
