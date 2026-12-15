/** Bottom sheets for editing, new polls, Sophia's catch-up and the cloud opt-in. */
import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import Animated, { FadeIn, FadeInDown, FadeOut } from "react-native-reanimated";
import { cleanPoll, encodePoll, maxEditBody, maxPollOption, maxPollOptions, maxPollQuestion } from "../../frontend/lib/chat-extras";
import type { CatchUpAnswer } from "./chat-assist-api";
import { extrasLayout } from "./chat-extras-ui";
import { withAlpha } from "./color";
import { t } from "./i18n";
import { useColors, type Palette } from "./theme";

function Sheet({ open, onClose, children, title }: { open: boolean; onClose: () => void; children: React.ReactNode; title?: string }) {
  const colors = useColors();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.fill}>
        <Pressable style={[styles.fill, { backgroundColor: colors.scrim }]} onPress={onClose} accessibilityLabel={t("chatExtras.close")} />
        <View style={[styles.sheet, { backgroundColor: colors.paper }]}>
          <View style={[styles.handle, { backgroundColor: colors.line }]} />
          {title ? <Text style={[styles.title, { color: colors.ink }]} accessibilityRole="header">{title}</Text> : null}
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function PrimaryButton({ label, onPress, disabled, colors, icon }: { label: string; onPress: () => void; disabled?: boolean; colors: Palette; icon?: React.ComponentProps<typeof Ionicons>["name"] }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: Boolean(disabled) }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.primary, { backgroundColor: colors.purple }, (disabled || pressed) && { opacity: disabled ? 0.45 : 0.85 }]}>
      {icon ? <Ionicons name={icon} size={16} color="#FFFFFF" /> : null}
      <Text style={styles.primaryText}>{label}</Text>
    </Pressable>
  );
}

function QuietButton({ label, onPress, colors }: { label: string; onPress: () => void; colors: Palette }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.quiet, pressed && { opacity: 0.7 }]}>
      <Text style={[styles.quietText, { color: colors.muted }]}>{label}</Text>
    </Pressable>
  );
}

export function EditMessageSheet({ open, initial, onSave, onClose }: { open: boolean; initial: string; onSave: (text: string) => void; onClose: () => void }) {
  const colors = useColors();
  const [text, setText] = useState(initial);
  useEffect(() => { if (open) setText(initial); }, [initial, open]);
  const trimmed = text.trim();
  const unchanged = trimmed === initial.trim();
  return (
    <Sheet open={open} onClose={onClose} title={t("chatExtras.editTitle")}>
      <TextInput
        value={text}
        onChangeText={setText}
        autoFocus
        multiline
        maxLength={maxEditBody}
        selectionColor={colors.purple}
        style={[styles.input, styles.editInput, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.bg }]}
        accessibilityLabel={t("chatExtras.editTitle")}
      />
      <Text style={[styles.hint, { color: colors.muted }]}>{t("chatExtras.editHint")}</Text>
      <PrimaryButton label={t("chatExtras.save")} icon="checkmark" colors={colors} disabled={!trimmed || unchanged} onPress={() => onSave(trimmed)} />
      <QuietButton label={t("cancel")} onPress={onClose} colors={colors} />
    </Sheet>
  );
}

export function PollComposerSheet({ open, onSend, onClose }: { open: boolean; onSend: (plaintext: string) => Promise<unknown> | void; onClose: () => void }) {
  const colors = useColors();
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [multi, setMulti] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    setQuestion("");
    setOptions(["", ""]);
    setMulti(false);
    setError("");
  }, [open]);
  const valid = Boolean(cleanPoll({ question, options, multi }));

  async function send() {
    if (!valid || busy) { setError(t("chatExtras.pollNeedsMore")); return; }
    setBusy(true);
    try {
      await onSend(encodePoll({ question, options, multi }));
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("chatExtras.pollNeedsMore"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={t("chatExtras.newPoll")}>
      <ScrollView style={styles.pollScroll} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.pollContent}>
        <TextInput
          value={question}
          onChangeText={setQuestion}
          placeholder={t("chatExtras.pollQuestion")}
          placeholderTextColor={colors.faint}
          maxLength={maxPollQuestion}
          autoFocus
          selectionColor={colors.purple}
          style={[styles.input, styles.questionInput, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.bg }]}
        />
        {options.map((option, index) => (
          <Animated.View key={index} entering={FadeInDown.duration(200)} exiting={FadeOut.duration(140)} layout={extrasLayout} style={styles.optionRow}>
            <TextInput
              value={option}
              onChangeText={(value) => setOptions((current) => current.map((item, at) => (at === index ? value : item)))}
              placeholder={t("chatExtras.pollOption", { number: index + 1 })}
              placeholderTextColor={colors.faint}
              maxLength={maxPollOption}
              selectionColor={colors.purple}
              returnKeyType="next"
              style={[styles.input, styles.optionInput, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.bg }]}
            />
            {options.length > 2 ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t("chatExtras.removeOption", { number: index + 1 })} hitSlop={8}
                onPress={() => setOptions((current) => current.filter((_, at) => at !== index))} style={styles.removeOption}>
                <Ionicons name="close-circle" size={20} color={colors.faint} />
              </Pressable>
            ) : null}
          </Animated.View>
        ))}
        {options.length < maxPollOptions ? (
          <Pressable accessibilityRole="button" onPress={() => setOptions((current) => [...current, ""])} style={({ pressed }) => [styles.addOption, pressed && { opacity: 0.7 }]}>
            <Ionicons name="add-circle-outline" size={18} color={colors.purple} />
            <Text style={[styles.addOptionText, { color: colors.purple }]}>{t("chatExtras.addOption")}</Text>
          </Pressable>
        ) : null}
        <View style={styles.switchRow}>
          <Text style={[styles.switchLabel, { color: colors.ink }]}>{t("chatExtras.allowMultiple")}</Text>
          <Switch value={multi} onValueChange={setMulti} trackColor={{ true: colors.purple, false: colors.line }} thumbColor="#FFFFFF" accessibilityLabel={t("chatExtras.allowMultiple")} />
        </View>
      </ScrollView>
      {error ? <Text style={[styles.hint, { color: colors.red }]} accessibilityRole="alert">{error}</Text> : null}
      <PrimaryButton label={t("chatExtras.sendPoll")} icon="send" colors={colors} disabled={!valid || busy} onPress={() => void send()} />
      <QuietButton label={t("cancel")} onPress={onClose} colors={colors} />
    </Sheet>
  );
}

export type CatchUpState =
  | { status: "consent"; count: number }
  | { status: "loading"; count: number }
  | { status: "ready"; count: number; answer: CatchUpAnswer }
  | { status: "error"; count: number; error: string };

/** Sophia's summary of what you missed, with one-tap suggested replies. */
export function CatchUpSheet({ state, onClose, onAllow, onRetry, onUseReply }: {
  state: CatchUpState | null;
  onClose: () => void;
  onAllow: () => void;
  onRetry: () => void;
  onUseReply: (text: string) => void;
}) {
  const colors = useColors();
  const open = Boolean(state);
  return (
    <Sheet open={open} onClose={onClose}>
      <View style={styles.catchHead}>
        <View style={[styles.sparkle, { backgroundColor: withAlpha(colors.purple, 0.14) }]}><Ionicons name="sparkles" size={17} color={colors.purple} /></View>
        <Text style={[styles.title, styles.catchTitle, { color: colors.ink }]} accessibilityRole="header">
          {state?.status === "consent" ? t("chatExtras.consentTitle") : t("chatExtras.catchUpTitle")}
        </Text>
      </View>
      {state?.status === "consent" ? (
        <Animated.View entering={FadeIn.duration(180)} style={styles.block}>
          <Text style={[styles.body, { color: colors.muted }]}>{t("chatExtras.consentBody")}</Text>
          <PrimaryButton label={t("chatExtras.consentAllow")} icon="sparkles" colors={colors} onPress={onAllow} />
          <QuietButton label={t("chatExtras.consentNotNow")} onPress={onClose} colors={colors} />
        </Animated.View>
      ) : state?.status === "loading" ? (
        <Animated.View entering={FadeIn.duration(180)} style={styles.loading}>
          <ActivityIndicator color={colors.purple} />
          <Text style={[styles.body, { color: colors.muted }]}>{t("chatExtras.catchUpReading", { count: state.count })}</Text>
        </Animated.View>
      ) : state?.status === "error" ? (
        <Animated.View entering={FadeIn.duration(180)} style={styles.block}>
          <Text style={[styles.body, { color: colors.red }]} accessibilityRole="alert">{state.error}</Text>
          <PrimaryButton label={t("chatExtras.tryAgain")} icon="refresh" colors={colors} onPress={onRetry} />
          <QuietButton label={t("chatExtras.close")} onPress={onClose} colors={colors} />
        </Animated.View>
      ) : state?.status === "ready" ? (
        <ScrollView style={styles.catchScroll} contentContainerStyle={styles.block}>
          {state.answer.urgent ? (
            <View style={[styles.urgent, { backgroundColor: colors.amberWash }]}>
              <Ionicons name="alert-circle" size={14} color={colors.amber} />
              <Text style={[styles.urgentText, { color: colors.amber }]}>{t("chatExtras.urgent")}</Text>
            </View>
          ) : null}
          {state.answer.summary.map((line, index) => (
            <Animated.View key={index} entering={FadeInDown.duration(240).delay(index * 70)} style={styles.bulletRow}>
              <View style={[styles.bullet, { backgroundColor: colors.purple }]} />
              <Text selectable style={[styles.body, styles.bulletText, { color: colors.ink }]}>{line}</Text>
            </Animated.View>
          ))}
          {state.answer.replies.length ? (
            <Animated.View entering={FadeIn.duration(220).delay(state.answer.summary.length * 70 + 80)} style={styles.replies}>
              <Text style={[styles.repliesLabel, { color: colors.muted }]}>{t("chatExtras.catchUpReplies")}</Text>
              <View style={styles.replyWrap}>
                {state.answer.replies.map((reply) => (
                  <Pressable key={reply} accessibilityRole="button" onPress={() => onUseReply(reply)}
                    style={({ pressed }) => [styles.replyChip, { borderColor: colors.lilac2, backgroundColor: colors.lilac }, pressed && { opacity: 0.75 }]}>
                    <Text style={[styles.replyText, { color: colors.purpleDark }]}>{reply}</Text>
                  </Pressable>
                ))}
              </View>
            </Animated.View>
          ) : null}
          <QuietButton label={t("chatExtras.close")} onPress={onClose} colors={colors} />
        </ScrollView>
      ) : null}
    </Sheet>
  );
}

/** One-time cloud opt-in before translating. */
export function AssistConsentSheet({ open, onAllow, onClose }: { open: boolean; onAllow: () => void; onClose: () => void }) {
  const colors = useColors();
  return (
    <Sheet open={open} onClose={onClose} title={t("chatExtras.consentTitle")}>
      <Text style={[styles.body, { color: colors.muted }]}>{t("chatExtras.consentBody")}</Text>
      <PrimaryButton label={t("chatExtras.consentAllow")} icon="language" colors={colors} onPress={onAllow} />
      <QuietButton label={t("chatExtras.consentNotNow")} onPress={onClose} colors={colors} />
    </Sheet>
  );
}

/** The floating "Catch me up" pill at the top of a busy chat. */
export function CatchUpPill({ count, onPress, onDismiss }: { count: number; onPress: () => void; onDismiss: () => void }) {
  const colors = useColors();
  return (
    <Animated.View entering={FadeInDown.duration(260)} exiting={FadeOut.duration(160)} style={styles.pillWrap} pointerEvents="box-none">
      <View style={[styles.pill, { backgroundColor: colors.paper, borderColor: colors.lilac2, shadowColor: colors.purple }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("chatExtras.catchUp") + ", " + t("chatExtras.catchUpCount", { count })} onPress={onPress} style={({ pressed }) => [styles.pillMain, pressed && { opacity: 0.75 }]}>
          <Ionicons name="sparkles" size={14} color={colors.purple} />
          <Text style={[styles.pillText, { color: colors.ink }]}>{t("chatExtras.catchUp")}</Text>
          <Text style={[styles.pillCount, { color: colors.muted }]}>{t("chatExtras.catchUpCount", { count })}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t("chatExtras.dismiss")} hitSlop={8} onPress={onDismiss} style={styles.pillClose}>
          <Ionicons name="close" size={14} color={colors.muted} />
        </Pressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopStartRadius: 24, borderTopEndRadius: 24, paddingHorizontal: 18, paddingTop: 8, paddingBottom: Platform.OS === "ios" ? 34 : 22, gap: 10, maxHeight: "88%" },
  handle: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 6 },
  title: { fontSize: 17, fontWeight: "700", textAlign: "center" },
  input: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, textAlign: "auto" },
  editInput: { minHeight: 96, maxHeight: 220, textAlignVertical: "top" },
  questionInput: { fontWeight: "600" },
  hint: { fontSize: 12, lineHeight: 17 },
  primary: { minHeight: 48, borderRadius: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7 },
  primaryText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  quiet: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  quietText: { fontSize: 15, fontWeight: "600" },
  pollScroll: { maxHeight: 380 },
  pollContent: { gap: 8 },
  optionRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  optionInput: { flex: 1 },
  removeOption: { padding: 4 },
  addOption: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40 },
  addOptionText: { fontSize: 14, fontWeight: "600" },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 },
  switchLabel: { fontSize: 14, flex: 1 },
  catchHead: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  catchTitle: { flexShrink: 1 },
  sparkle: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  block: { gap: 10 },
  loading: { alignItems: "center", gap: 10, paddingVertical: 22 },
  body: { fontSize: 14, lineHeight: 21 },
  catchScroll: { maxHeight: 460 },
  urgent: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  urgentText: { fontSize: 12, fontWeight: "700" },
  bulletRow: { flexDirection: "row", alignItems: "flex-start", gap: 9 },
  bullet: { width: 6, height: 6, borderRadius: 3, marginTop: 8 },
  bulletText: { flex: 1 },
  replies: { gap: 7, marginTop: 4 },
  repliesLabel: { fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.4 },
  replyWrap: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  replyChip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
  replyText: { fontSize: 13, fontWeight: "600" },
  pillWrap: { position: "absolute", top: 8, start: 0, end: 0, alignItems: "center", zIndex: 5 },
  pill: { flexDirection: "row", alignItems: "center", borderRadius: 999, borderWidth: 1, paddingStart: 12, paddingEnd: 6, minHeight: 36, shadowOpacity: 0.16, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  pillMain: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36 },
  pillText: { fontSize: 13, fontWeight: "700" },
  pillCount: { fontSize: 12 },
  pillClose: { width: 28, height: 28, alignItems: "center", justifyContent: "center", marginStart: 4 },
});
