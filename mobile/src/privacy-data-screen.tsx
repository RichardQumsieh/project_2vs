import { Ionicons } from "@expo/vector-icons";
import { cacheDirectory, EncodingType, writeAsStringAsync } from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { listAllLocalMessages } from "../../frontend/lib/idb.native";
import { isUnlocked } from "../../frontend/lib/session";
import { api } from "./api";
import { appLocale, dirIcon, isRTL } from "./i18n";
import { tLegal } from "./i18n-legal";
import { t } from "./i18n";
import { loadDeviceVoiceFallback, saveDeviceVoiceFallback } from "./voice-fallback-pref";
import {
  ALL_POLICY_SLUGS,
  CLOUD_SOPHIA_CONSENT_VERSION,
  CLOUD_SOPHIA_PURPOSE,
  getMobileLegalPolicy,
  type LegalPolicySlug,
} from "./legal-policies";
import { LegalViewerModal } from "./legal-viewer-modal";
import { clearLocalSearchIndex } from "./local-search";
import { useColors } from "./theme";

export function PrivacyDataScreen({
  cookie,
  onAccountDeleted,
}: {
  cookie: string;
  onAccountDeleted: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const rtl = isRTL();
  const locale = appLocale().startsWith("ar") ? "ar" : "en";

  const [cloudAiOn, setCloudAiOn] = useState<boolean>(false);
  const [cloudLoading, setCloudLoading] = useState<boolean>(true);
  const [memoryOn, setMemoryOn] = useState<boolean>(true);
  const [memoryLoading, setMemoryLoading] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [deviceVoiceOn, setDeviceVoiceOn] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    void loadDeviceVoiceFallback().then((value) => {
      if (active) setDeviceVoiceOn(value);
    });
    return () => {
      active = false;
    };
  }, []);
  const [viewingSlug, setViewingSlug] = useState<LegalPolicySlug | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .legalConsent(cookie)
      .then((res) => {
        if (active) setCloudAiOn(Boolean(res.cloudSophiaConsentActive));
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setCloudLoading(false);
      });
    api
      .sophiaMemorySettings(cookie)
      .then((res) => {
        if (active) setMemoryOn(res.memoryEnabled !== false);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setMemoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [cookie]);

  async function toggleMemory(next: boolean) {
    setBusyAction("memory");
    setNotice(null);
    try {
      const res = await api.setSophiaMemoryEnabled(next, cookie);
      setMemoryOn(res.memoryEnabled);
      setNotice(tLegal("memoryUpdated"));
    } catch {
      Alert.alert(tLegal("exportFailed"));
    } finally {
      setBusyAction(null);
    }
  }

  async function toggleCloudAi(next: boolean) {
    setBusyAction("cloud");
    setNotice(null);
    try {
      await api.setCloudSophiaConsent(
        next
          ? {
              action: "grant",
              purposeText: CLOUD_SOPHIA_PURPOSE,
              versionId: CLOUD_SOPHIA_CONSENT_VERSION,
            }
          : {
              action: "withdraw",
              purposeText: CLOUD_SOPHIA_PURPOSE,
              versionId: CLOUD_SOPHIA_CONSENT_VERSION,
            },
        cookie,
      );
      setCloudAiOn(next);
      setNotice(tLegal("aiConsentUpdated"));
    } catch {
      Alert.alert(tLegal("exportFailed"));
    } finally {
      setBusyAction(null);
    }
  }

  async function shareJsonFile(filename: string, data: unknown) {
    const base = cacheDirectory ?? "";
    const path = `${base}${filename}`;
    await writeAsStringAsync(path, JSON.stringify(data, null, 2), {
      encoding: EncodingType.UTF8,
    });
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(path, {
        mimeType: "application/json",
        dialogTitle: filename,
      });
    }
    setNotice(tLegal("exportDone"));
  }

  async function handleExportServerData() {
    if (busyAction) return;
    setBusyAction("export-server");
    setNotice(null);
    try {
      const payload = await api.exportAccountData(cookie);
      await shareJsonFile("sophia-data-export.json", payload);
    } catch {
      Alert.alert(tLegal("exportFailed"));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleExportLocalChats() {
    if (busyAction) return;
    setBusyAction("export-local");
    setNotice(null);
    try {
      if (!isUnlocked()) {
        Alert.alert(tLegal("exportEmptyLocal"));
        return;
      }
      const messages = await listAllLocalMessages();
      if (!messages.length) {
        Alert.alert(tLegal("exportEmptyLocal"));
        return;
      }
      await shareJsonFile("sophia-local-e2ee-chats.json", {
        exportedAt: new Date().toISOString(),
        note: "Decrypted locally from your device SQLCipher database. Never uploaded to Sophia servers.",
        messageCount: messages.length,
        messages,
      });
    } catch {
      Alert.alert(tLegal("exportFailed"));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteAccount() {
    if (deleteText.trim() !== "DELETE" || busyAction) return;
    setBusyAction("delete");
    try {
      await api.deleteAccount({ confirm: "DELETE" }, cookie);
      clearLocalSearchIndex();
      setDeleteOpen(false);
      setDeleteText("");
      onAccountDeleted();
    } catch {
      Alert.alert(tLegal("deleteFailed"));
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={[
        styles.container,
        { paddingBottom: Math.max(insets.bottom, 24) + 24 },
      ]}
    >
      {notice ? (
        <View style={[styles.notice, { backgroundColor: colors.paper, borderColor: colors.purple }]}>
          <Ionicons name="checkmark-circle-outline" size={16} color={colors.purple} />
          <Text style={[styles.noticeText, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
            {notice}
          </Text>
        </View>
      ) : null}

      {/* Accessibility: device-voice fallback, off by default */}
      <Text style={[styles.sectionLabel, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
        {t("a11y.heading")}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
        <View style={[styles.rowBetween, { flexDirection: rtl ? "row-reverse" : "row" }]}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[styles.rowTitle, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
              {t("a11y.deviceVoiceFallback")}
            </Text>
            <Text style={[styles.rowMeta, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
              {t("a11y.deviceVoiceFallbackBody")}
            </Text>
          </View>
          <Switch
            accessibilityLabel={t("a11y.deviceVoiceFallback")}
            value={deviceVoiceOn}
            onValueChange={(v) => {
              setDeviceVoiceOn(v);
              void saveDeviceVoiceFallback(v);
            }}
            trackColor={{ false: colors.line, true: colors.purple }}
          />
        </View>
      </View>

      {/* Cloud AI consent (integrates with existing CloudSophiaConsent) */}
      <Text style={[styles.sectionLabel, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
        {tLegal("aiConsentHeading")}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
        <View style={[styles.rowBetween, { flexDirection: rtl ? "row-reverse" : "row" }]}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[styles.rowTitle, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
              {tLegal("aiConsentTitle")}
            </Text>
            <Text style={[styles.rowMeta, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
              {tLegal("aiConsentBody")}
            </Text>
          </View>
          {cloudLoading || busyAction === "cloud" ? (
            <ActivityIndicator size="small" color={colors.purple} />
          ) : (
            <Switch
              value={cloudAiOn}
              onValueChange={(v) => void toggleCloudAi(v)}
              trackColor={{ false: colors.line, true: colors.purple }}
            />
          )}
        </View>
      </View>

      {/* AI memory opt-out */}
      <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
        <View style={[styles.rowBetween, { flexDirection: rtl ? "row-reverse" : "row" }]}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[styles.rowTitle, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
              {tLegal("memoryTitle")}
            </Text>
            <Text style={[styles.rowMeta, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
              {tLegal("memoryBody")}
            </Text>
          </View>
          {memoryLoading || busyAction === "memory" ? (
            <ActivityIndicator size="small" color={colors.purple} />
          ) : (
            <Switch
              value={memoryOn}
              onValueChange={(v) => void toggleMemory(v)}
              trackColor={{ false: colors.line, true: colors.purple }}
            />
          )}
        </View>
      </View>

      {/* GDPR Data Export */}
      <Text style={[styles.sectionLabel, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
        {tLegal("exportHeading")}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
        <Pressable
          accessibilityRole="button"
          disabled={busyAction !== null}
          onPress={() => void handleExportServerData()}
          style={({ pressed }) => [
            styles.actionRow,
            { borderBottomColor: colors.line, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: rtl ? "row-reverse" : "row" },
            pressed && { opacity: 0.65 },
          ]}
        >
          <Ionicons name="download-outline" size={20} color={colors.purple} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.rowTitle, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
              {tLegal("exportServerTitle")}
            </Text>
            <Text style={[styles.rowMeta, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
              {tLegal("exportServerBody")}
            </Text>
          </View>
          {busyAction === "export-server" ? (
            <ActivityIndicator size="small" color={colors.purple} />
          ) : (
            <Ionicons name={dirIcon("chevron-forward")} size={17} color={colors.muted} />
          )}
        </Pressable>

        <Pressable
          accessibilityRole="button"
          disabled={busyAction !== null}
          onPress={() => void handleExportLocalChats()}
          style={({ pressed }) => [
            styles.actionRow,
            { flexDirection: rtl ? "row-reverse" : "row" },
            pressed && { opacity: 0.65 },
          ]}
        >
          <Ionicons name="lock-closed-outline" size={20} color={colors.purple} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.rowTitle, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
              {tLegal("exportLocalTitle")}
            </Text>
            <Text style={[styles.rowMeta, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
              {tLegal("exportLocalBody")}
            </Text>
          </View>
          {busyAction === "export-local" ? (
            <ActivityIndicator size="small" color={colors.purple} />
          ) : (
            <Ionicons name={dirIcon("chevron-forward")} size={17} color={colors.muted} />
          )}
        </Pressable>
      </View>

      {/* Policies */}
      <Text style={[styles.sectionLabel, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
        {tLegal("policiesHeading")}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
        {ALL_POLICY_SLUGS.map((slug, idx) => {
          const doc = getMobileLegalPolicy(slug, locale);
          const isLast = idx === ALL_POLICY_SLUGS.length - 1;
          return (
            <Pressable
              key={slug}
              accessibilityRole="button"
              onPress={() => setViewingSlug(slug)}
              style={({ pressed }) => [
                styles.policyRow,
                !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
                { flexDirection: rtl ? "row-reverse" : "row" },
                pressed && { opacity: 0.65 },
              ]}
            >
              <Ionicons name="document-text-outline" size={18} color={colors.purple} />
              <Text style={[styles.rowTitle, { flex: 1, color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
                {doc.title}
              </Text>
              <Ionicons name={dirIcon("chevron-forward")} size={17} color={colors.muted} />
            </Pressable>
          );
        })}
      </View>

      {/* Danger Zone: Delete Account */}
      <Text style={[styles.sectionLabel, { color: colors.red, textAlign: rtl ? "right" : "left" }]}>
        {tLegal("dangerHeading")}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.red }]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setDeleteText("");
            setDeleteOpen(true);
          }}
          style={({ pressed }) => [
            styles.actionRow,
            { flexDirection: rtl ? "row-reverse" : "row" },
            pressed && { opacity: 0.65 },
          ]}
        >
          <Ionicons name="trash-outline" size={20} color={colors.red} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.rowTitle, { color: colors.red, textAlign: rtl ? "right" : "left" }]}>
              {tLegal("deleteTitle")}
            </Text>
            <Text style={[styles.rowMeta, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
              {tLegal("deleteBody")}
            </Text>
          </View>
          <Ionicons name={dirIcon("chevron-forward")} size={17} color={colors.red} />
        </Pressable>
      </View>

      <LegalViewerModal slug={viewingSlug} onClose={() => setViewingSlug(null)} />

      {/* Typed confirmation modal for permanent deletion */}
      <Modal visible={deleteOpen} animationType="fade" transparent onRequestClose={() => setDeleteOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { backgroundColor: colors.paper, borderColor: colors.line }]}>
            <Text style={[styles.modalTitle, { color: colors.red, textAlign: rtl ? "right" : "left" }]}>
              {tLegal("deletePromptTitle")}
            </Text>
            <Text style={[styles.rowMeta, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
              {tLegal("deletePromptBody")}
            </Text>
            <TextInput
              value={deleteText}
              onChangeText={setDeleteText}
              placeholder={tLegal("deletePlaceholder")}
              placeholderTextColor={colors.muted}
              autoCapitalize="characters"
              style={[
                styles.deleteInput,
                { color: colors.ink, borderColor: colors.line, textAlign: rtl ? "right" : "left" },
              ]}
            />
            <View style={[styles.modalActions, { flexDirection: rtl ? "row-reverse" : "row" }]}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setDeleteOpen(false)}
                style={[styles.modalBtn, { borderColor: colors.line, borderWidth: StyleSheet.hairlineWidth }]}
              >
                <Text style={{ color: colors.ink, fontWeight: "600" }}>{tLegal("deleteCancelBtn")}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={deleteText.trim() !== "DELETE" || busyAction === "delete"}
                onPress={() => void handleDeleteAccount()}
                style={[
                  styles.modalBtn,
                  { backgroundColor: colors.red },
                  (deleteText.trim() !== "DELETE" || busyAction === "delete") && { opacity: 0.4 },
                ]}
              >
                {busyAction === "delete" ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={{ color: "#FFFFFF", fontWeight: "700" }}>{tLegal("deleteConfirmBtn")}</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 10 },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.6,
    marginTop: 8,
    marginHorizontal: 4,
  },
  card: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  rowBetween: { alignItems: "center", gap: 12, padding: 14 },
  actionRow: { alignItems: "center", gap: 12, padding: 14 },
  policyRow: { alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 13 },
  rowTitle: { fontSize: 15, fontWeight: "600" },
  rowMeta: { fontSize: 12.5, lineHeight: 18 },
  notice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
  },
  noticeText: { flex: 1, fontSize: 13, fontWeight: "500" },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "center",
    padding: 20,
  },
  modalBox: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
    gap: 12,
  },
  modalTitle: { fontSize: 17, fontWeight: "700" },
  deleteInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    fontWeight: "600",
  },
  modalActions: { gap: 10, marginTop: 4 },
  modalBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
});
