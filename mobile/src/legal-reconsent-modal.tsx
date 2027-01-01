import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "./api";
import { isRTL } from "./i18n";
import { tLegal } from "./i18n-legal";
import {
  PRIVACY_VERSION,
  TERMS_VERSION,
  validateMobileAgeGate,
  type LegalPolicySlug,
} from "./legal-policies";
import { LegalViewerModal } from "./legal-viewer-modal";
import { useColors } from "./theme";

export function LegalReconsentModal({
  visible,
  cookie,
  needsAgeGate,
  onAccepted,
}: {
  visible: boolean;
  cookie: string;
  needsAgeGate: boolean;
  onAccepted: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const rtl = isRTL();
  const [dob, setDob] = useState("");
  const [ageConfirmed, setAgeConfirmed] = useState(!needsAgeGate);
  const [legalConfirmed, setLegalConfirmed] = useState(false);
  const [viewing, setViewing] = useState<LegalPolicySlug | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!visible) return null;

  async function submit() {
    if (busy) return;
    setError("");
    if (needsAgeGate || dob.trim().length > 0) {
      const check = validateMobileAgeGate({ dateOfBirth: dob, ageAttested18Plus: ageConfirmed });
      if (!check.ok) {
        setError(
          check.code === "underage"
            ? tLegal("errUnderage")
            : check.code === "invalid_dob"
              ? tLegal("errInvalidDob")
              : tLegal("errAgeRequired"),
        );
        return;
      }
    }
    if (!legalConfirmed) {
      setError(tLegal("errLegalRequired"));
      return;
    }

    setBusy(true);
    try {
      await api.acceptLegalConsent(
        {
          termsVersion: TERMS_VERSION,
          privacyVersion: PRIVACY_VERSION,
          ...(dob.trim() ? { dateOfBirth: dob.trim() } : {}),
          ageAttested18Plus: true,
        },
        cookie,
      );
      onAccepted();
    } catch (e) {
      setError(e instanceof Error ? e.message : tLegal("errLegalRequired"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible animationType="fade" transparent>
      <View style={[styles.backdrop, { backgroundColor: colors.bg }]}>
        <ScrollView
          contentContainerStyle={[
            styles.content,
            {
              paddingTop: Math.max(insets.top, 24) + 18,
              paddingBottom: Math.max(insets.bottom, 24) + 24,
            },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={[styles.badge, { backgroundColor: colors.paper, borderColor: colors.line }]}>
            <Ionicons name="shield-checkmark-outline" size={26} color={colors.purple} />
          </View>
          <Text style={[styles.title, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
            {tLegal("reconsentTitle")}
          </Text>
          <Text style={[styles.body, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
            {tLegal("reconsentBody")}
          </Text>

          {needsAgeGate ? (
            <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Text style={[styles.fieldLabel, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
                {tLegal("dobLabel")}
              </Text>
              <TextInput
                value={dob}
                onChangeText={setDob}
                placeholder={tLegal("dobPlaceholder")}
                placeholderTextColor={colors.muted}
                autoCapitalize="none"
                keyboardType="numbers-and-punctuation"
                style={[
                  styles.input,
                  { color: colors.ink, borderColor: colors.line, textAlign: rtl ? "right" : "left" },
                ]}
              />
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: ageConfirmed }}
                onPress={() => setAgeConfirmed((v) => !v)}
                style={[styles.checkRow, { flexDirection: rtl ? "row-reverse" : "row" }]}
              >
                <Ionicons
                  name={ageConfirmed ? "checkbox" : "square-outline"}
                  size={22}
                  color={ageConfirmed ? colors.purple : colors.muted}
                />
                <Text style={[styles.checkText, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
                  {tLegal("ageCheckLabel")}
                </Text>
              </Pressable>
            </View>
          ) : null}

          <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: legalConfirmed }}
              onPress={() => setLegalConfirmed((v) => !v)}
              style={[styles.checkRow, { flexDirection: rtl ? "row-reverse" : "row" }]}
            >
              <Ionicons
                name={legalConfirmed ? "checkbox" : "square-outline"}
                size={22}
                color={legalConfirmed ? colors.purple : colors.muted}
              />
              <Text style={[styles.checkText, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
                {tLegal("legalCheckPrefix")}
                <Text
                  style={{ color: colors.purple, fontWeight: "600" }}
                  onPress={() => setViewing("terms")}
                >
                  {tLegal("termsLink")}
                </Text>
                {tLegal("andWord")}
                <Text
                  style={{ color: colors.purple, fontWeight: "600" }}
                  onPress={() => setViewing("privacy")}
                >
                  {tLegal("privacyLink")}
                </Text>
                .
              </Text>
            </Pressable>
          </View>

          {error ? <Text style={[styles.error, { color: colors.red }]}>{error}</Text> : null}

          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void submit()}
            style={({ pressed }) => [
              styles.cta,
              { backgroundColor: colors.purple },
              (pressed || busy) && { opacity: 0.7 },
            ]}
          >
            {busy ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.ctaText}>{tLegal("reconsentCta")}</Text>
            )}
          </Pressable>
        </ScrollView>
      </View>

      <LegalViewerModal slug={viewing} onClose={() => setViewing(null)} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 14 },
  badge: {
    width: 52,
    height: 52,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 22, fontWeight: "700" },
  body: { fontSize: 14, lineHeight: 21 },
  card: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 12,
  },
  fieldLabel: { fontSize: 12, fontWeight: "600" },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  checkRow: { alignItems: "flex-start", gap: 10 },
  checkText: { flex: 1, fontSize: 13.5, lineHeight: 20 },
  error: { fontSize: 13, fontWeight: "500" },
  cta: {
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 6,
  },
  ctaText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
});
