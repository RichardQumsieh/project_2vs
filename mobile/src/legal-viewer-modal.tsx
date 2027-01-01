import { Ionicons } from "@expo/vector-icons";
import * as WebBrowser from "expo-web-browser";
import React, { useEffect } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { appLocale, isRTL } from "./i18n";
import { tLegal } from "./i18n-legal";
import { getMobileLegalPolicy, legalWebUrl, type LegalPolicySlug } from "./legal-policies";
import { useColors } from "./theme";

export function LegalViewerModal({
  slug,
  onClose,
}: {
  slug: LegalPolicySlug | null;
  onClose: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const rtl = isRTL();
  const locale = appLocale().startsWith("ar") ? "ar" : "en";
  const opacity = useSharedValue(0);

  useEffect(() => {
    opacity.value = withTiming(slug ? 1 : 0, {
      duration: 180,
      easing: Easing.out(Easing.cubic),
    });
  }, [slug, opacity]);

  const fadeStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  if (!slug) return null;
  const doc = getMobileLegalPolicy(slug, locale);

  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <Animated.View style={[styles.backdrop, fadeStyle, { backgroundColor: colors.bg }]}>
        <View
          style={[
            styles.header,
            {
              paddingTop: Math.max(insets.top, 14) + 6,
              borderBottomColor: colors.line,
              flexDirection: rtl ? "row-reverse" : "row",
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tLegal("close")}
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.6 }]}
          >
            <Ionicons name="close" size={22} color={colors.ink} />
          </Pressable>
          <Text
            style={[styles.headerTitle, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}
            numberOfLines={1}
          >
            {doc.title}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tLegal("openOnWeb")}
            hitSlop={10}
            onPress={() => void WebBrowser.openBrowserAsync(legalWebUrl(slug) + "?lang=" + locale)}
            style={({ pressed }) => [styles.webBtn, { borderColor: colors.line }, pressed && { opacity: 0.65 }]}
          >
            <Ionicons name="open-outline" size={14} color={colors.purple} />
            <Text style={[styles.webBtnText, { color: colors.purple }]}>{tLegal("openOnWeb")}</Text>
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            { paddingBottom: Math.max(insets.bottom, 24) + 24 },
          ]}
        >
          <View style={[styles.metaRow, { flexDirection: rtl ? "row-reverse" : "row" }]}>
            <Text style={[styles.metaPill, { color: colors.muted, borderColor: colors.line }]}>
              {tLegal("versionLabel")}: {doc.version}
            </Text>
            <Text style={[styles.metaPill, { color: colors.muted, borderColor: colors.line }]}>
              {tLegal("effectiveLabel")}: {doc.effectiveDate}
            </Text>
          </View>

          <View style={[styles.summaryCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
            <Text style={[styles.summaryText, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
              {doc.summary}
            </Text>
          </View>

          {doc.sections.map((section) => (
            <View
              key={section.id}
              style={[styles.sectionCard, { backgroundColor: colors.paper, borderColor: colors.line }]}
            >
              <Text style={[styles.sectionHeading, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>
                {section.heading}
              </Text>
              {section.paragraphs.map((p, idx) => (
                <Text
                  key={idx}
                  selectable
                  style={[styles.paragraph, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}
                >
                  {p}
                </Text>
              ))}
              {section.bullets?.map((b, idx) => (
                <Text
                  key={`b-${idx}`}
                  selectable
                  style={[styles.bullet, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}
                >
                  • {b}
                </Text>
              ))}
            </View>
          ))}
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  header: {
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconBtn: {
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: "600",
  },
  webBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  webBtnText: {
    fontSize: 12,
    fontWeight: "600",
  },
  scroll: {
    padding: 16,
    gap: 12,
  },
  metaRow: {
    flexWrap: "wrap",
    gap: 8,
  },
  metaPill: {
    fontSize: 11,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  summaryCard: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
  },
  summaryText: {
    fontSize: 14,
    lineHeight: 21,
    fontWeight: "500",
  },
  sectionCard: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 8,
  },
  sectionHeading: {
    fontSize: 15,
    fontWeight: "700",
  },
  paragraph: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  bullet: {
    fontSize: 13,
    lineHeight: 19,
    paddingHorizontal: 4,
  },
});
