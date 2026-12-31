/**
 * "Brief this chat" modal sheet for person-to-person E2EE chats.
 * Decrypted messages stay on the phone until the person explicitly asks for a brief;
 * only the selected scope is sent to POST /sophia/chat/assist (task: "brief"),
 * nothing is stored on the server, and credits are charged only on success.
 */

import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import React, { useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { BriefAnswer } from "./chat-assist-api";
import { withAlpha } from "./color";
import { t } from "./i18n";
import { useColors } from "./theme";
import { ActionButton } from "./ui";

export type BriefScope = "today" | "week" | "last50" | "last100";

export type ChatBriefState =
  | { status: "consent"; scope: BriefScope; count: number }
  | { status: "loading"; scope: BriefScope; count: number }
  | { status: "empty"; scope: BriefScope }
  | { status: "error"; scope: BriefScope; error: string }
  | { status: "ready"; scope: BriefScope; count: number; answer: BriefAnswer };

const SCOPES: readonly { id: BriefScope; labelKey: "chatBrief.scopeToday" | "chatBrief.scopeWeek" | "chatBrief.scope50" | "chatBrief.scope100" }[] = [
  { id: "today", labelKey: "chatBrief.scopeToday" },
  { id: "week", labelKey: "chatBrief.scopeWeek" },
  { id: "last50", labelKey: "chatBrief.scope50" },
  { id: "last100", labelKey: "chatBrief.scope100" },
];

function formatBriefForClipboard(chatName: string, answer: BriefAnswer): string {
  const sections: string[] = [];
  sections.push(answer.period ? `${chatName} — ${answer.period}` : chatName);
  if (answer.headline) sections.push(answer.headline);
  if (answer.keyPoints.length) {
    sections.push(`\n${t("chatBrief.keyPoints")}:\n` + answer.keyPoints.map((p) => `• ${p}`).join("\n"));
  }
  if (answer.decisions.length) {
    sections.push(`\n${t("chatBrief.decisions")}:\n` + answer.decisions.map((p) => `• ${p}`).join("\n"));
  }
  if (answer.openQuestions.length) {
    sections.push(`\n${t("chatBrief.openQuestions")}:\n` + answer.openQuestions.map((p) => `• ${p}`).join("\n"));
  }
  if (answer.forYou.length) {
    sections.push(`\n${t("chatBrief.forYou")}:\n` + answer.forYou.map((p) => `• ${p}`).join("\n"));
  }
  return sections.join("\n");
}

function BriefSection({
  title,
  items,
  icon,
  accent,
  ink,
  bg,
}: {
  title: string;
  items: readonly string[];
  icon: keyof typeof Ionicons.glyphMap;
  accent: string;
  ink: string;
  bg?: string;
}) {
  if (items.length === 0) return null;
  return (
    <View style={[styles.sectionCard, bg ? { backgroundColor: bg } : null]}>
      <View style={styles.sectionHead}>
        <Ionicons name={icon} size={14} color={accent} />
        <Text style={[styles.sectionTitle, { color: accent }]}>{title}</Text>
      </View>
      {items.map((item, idx) => (
        <View key={`${title}-${idx}`} style={styles.bulletRow}>
          <View style={[styles.bulletDot, { backgroundColor: accent }]} />
          <Text selectable style={[styles.bulletText, { color: ink }]}>{item}</Text>
        </View>
      ))}
    </View>
  );
}

export function ChatBriefSheet({
  state,
  chatName,
  onSelectScope,
  onClose,
  onAllowCloud,
  onRetry,
}: {
  state: ChatBriefState | null;
  chatName: string;
  onSelectScope: (scope: BriefScope) => void;
  onClose: () => void;
  onAllowCloud: () => void;
  onRetry: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [copied, setCopied] = useState(false);

  if (!state) return null;
  const dark = colors.scheme === "dark";
  const highlightBg = withAlpha(colors.purple, dark ? 0.16 : 0.08);
  const forYouBg = withAlpha(colors.amber, dark ? 0.18 : 0.1);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.paper,
              borderColor: colors.line,
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
        >
          <View style={styles.header}>
            <View style={{ flex: 1, gap: 2 }}>
              <View style={styles.titleRow}>
                <Ionicons name="sparkles" size={16} color={colors.purple} />
                <Text style={[styles.title, { color: colors.ink }]}>{t("chatBrief.title")}</Text>
              </View>
              <Text style={[styles.subtitle, { color: colors.muted }]} numberOfLines={1}>
                {chatName}
                {state.status === "ready" && state.answer.period ? ` · ${state.answer.period}` : ""}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("chatExtras.close")}
              hitSlop={8}
              onPress={onClose}
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={20} color={colors.muted} />
            </Pressable>
          </View>

          <View style={styles.scopeRow}>
            {SCOPES.map((item) => {
              const selected = state.scope === item.id;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => onSelectScope(item.id)}
                  style={[
                    styles.scopePill,
                    selected
                      ? { backgroundColor: withAlpha(colors.purple, dark ? 0.28 : 0.14), borderColor: colors.purple }
                      : { borderColor: colors.line },
                  ]}
                >
                  <Text style={[styles.scopeText, { color: selected ? colors.purple : colors.muted }]}>
                    {t(item.labelKey)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} showsVerticalScrollIndicator={false}>
            {state.status === "consent" ? (
              <View style={styles.centerBox}>
                <Ionicons name="shield-checkmark-outline" size={28} color={colors.purple} />
                <Text style={[styles.centerText, { color: colors.ink }]}>{t("chatBrief.privacyNote")}</Text>
                <ActionButton title={t("avatarRoom.turnOnCloudSophia")} icon="sparkles" onPress={onAllowCloud} />
              </View>
            ) : state.status === "loading" ? (
              <View style={styles.centerBox}>
                <ActivityIndicator size="small" color={colors.purple} />
                <Text style={[styles.centerText, { color: colors.muted }]}>
                  {t("chatBrief.loading", { count: state.count })}
                </Text>
              </View>
            ) : state.status === "empty" ? (
              <View style={styles.centerBox}>
                <Text style={[styles.centerText, { color: colors.muted }]}>{t("chatBrief.empty")}</Text>
              </View>
            ) : state.status === "error" ? (
              <View style={styles.centerBox}>
                <Text accessibilityRole="alert" style={[styles.errorText, { color: colors.red }]}>{state.error}</Text>
                <ActionButton title={t("chatBrief.retry")} icon="refresh-outline" onPress={onRetry} />
              </View>
            ) : (
              <>
                {state.answer.headline ? (
                  <View style={[styles.headlineBox, { backgroundColor: highlightBg, borderColor: withAlpha(colors.purple, 0.28) }]}>
                    <Text selectable style={[styles.headlineText, { color: colors.ink }]}>{state.answer.headline}</Text>
                  </View>
                ) : null}

                <BriefSection
                  title={t("chatBrief.forYou")}
                  items={state.answer.forYou}
                  icon="person-circle-outline"
                  accent={colors.amber}
                  ink={colors.ink}
                  bg={forYouBg}
                />
                <BriefSection
                  title={t("chatBrief.keyPoints")}
                  items={state.answer.keyPoints}
                  icon="list-outline"
                  accent={colors.purple}
                  ink={colors.ink}
                />
                <BriefSection
                  title={t("chatBrief.decisions")}
                  items={state.answer.decisions}
                  icon="checkmark-circle-outline"
                  accent={colors.green}
                  ink={colors.ink}
                />
                <BriefSection
                  title={t("chatBrief.openQuestions")}
                  items={state.answer.openQuestions}
                  icon="help-circle-outline"
                  accent={colors.muted}
                  ink={colors.ink}
                />

                <Text style={[styles.privacyNote, { color: colors.faint }]}>{t("chatBrief.privacyNote")}</Text>

                <View style={styles.actions}>
                  <ActionButton
                    title={copied ? t("chatBrief.copied") : t("chatBrief.copy")}
                    icon={copied ? "checkmark-outline" : "copy-outline"}
                    onPress={() => {
                      void Clipboard.setStringAsync(formatBriefForClipboard(chatName, state.answer)).then(() => {
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1800);
                      });
                    }}
                  />
                  <ActionButton title={t("chatBrief.refresh")} icon="refresh-outline" secondary onPress={onRetry} />
                </View>
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.48)",
    justifyContent: "flex-end",
  },
  sheet: {
    maxHeight: "84%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 18,
    paddingTop: 16,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginBottom: 12,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  title: {
    fontSize: 18,
    fontWeight: "800",
  },
  subtitle: {
    fontSize: 13,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  scopeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  scopePill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  scopeText: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  body: {
    flexGrow: 0,
  },
  bodyContent: {
    gap: 12,
    paddingBottom: 8,
  },
  centerBox: {
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    paddingVertical: 28,
    paddingHorizontal: 12,
  },
  centerText: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
  errorText: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
    fontWeight: "600",
  },
  headlineBox: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 13,
  },
  headlineText: {
    fontSize: 14.5,
    lineHeight: 21,
    fontWeight: "700",
  },
  sectionCard: {
    borderRadius: 14,
    padding: 10,
    gap: 7,
  },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.7,
  },
  bulletRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  bulletDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 7,
  },
  bulletText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 20,
  },
  privacyNote: {
    fontSize: 11.5,
    lineHeight: 16,
    textAlign: "center",
    paddingTop: 4,
  },
  actions: {
    flexDirection: "row",
    gap: 10,
    paddingTop: 4,
  },
});
