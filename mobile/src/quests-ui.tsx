import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { QUESTS, badgeFor, questProgress, type QuestEvent, type QuestId, type QuestState } from "./quests";
import { questStore } from "./quest-store";
import { useColors } from "./theme";
import { t } from "./i18n";

export function useQuests(): QuestState {
  const [state, setState] = useState<QuestState>(questStore.get());
  useEffect(() => questStore.subscribe((next) => setState(next)), []);
  return state;
}

export function ProgressRing({ ratio, size = 56, stroke = 6, label }: { ratio: number; size?: number; stroke?: number; label?: string }) {
  const colors = useColors();
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, ratio));
  return <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }} accessibilityLabel={Math.round(clamped * 100) + "% done"}>
    <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.line} strokeWidth={stroke} fill="none" />
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.purple} strokeWidth={stroke} fill="none" strokeLinecap="round"
        strokeDasharray={circumference + " " + circumference} strokeDashoffset={circumference * (1 - clamped)} transform={"rotate(-90 " + size / 2 + " " + size / 2 + ")"} />
    </Svg>
    {label ? <Text style={{ color: colors.ink, fontWeight: "800", fontSize: size > 70 ? 18 : 12 }}>{label}</Text> : null}
  </View>;
}

/** The small, dismissible quest card on Inbox. Hidden once skipped or finished. */
export function QuestCard({ onGo, onOpenAll }: { onGo: (id: QuestId) => void; onOpenAll: () => void }) {
  const colors = useColors();
  const state = useQuests();
  const progress = questProgress(state);
  if (state.hidden || progress.complete || !progress.next) return null;
  const next = progress.next;
  return <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
    <Pressable accessibilityRole="button" accessibilityLabel={t("questsUi.seeAllQuests")} onPress={onOpenAll}>
      <ProgressRing ratio={progress.ratio} label={progress.done + "/" + progress.total} />
    </Pressable>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={[styles.kicker, { color: colors.purple }]}>{t("questsUi.nextQuest")}</Text>
      <Text numberOfLines={1} style={[styles.title, { color: colors.ink }]}>{next.emoji} {next.title}</Text>
      <Text numberOfLines={2} style={[styles.hint, { color: colors.muted }]}>{next.hint}</Text>
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={() => onGo(next.id)} style={[styles.go, { backgroundColor: colors.purple }]}><Text style={styles.goText}>{t("questsUi.letSGo")}</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={onOpenAll} style={styles.link}><Text style={[styles.linkText, { color: colors.purple }]}>{t("questsUi.allQuests")}</Text></Pressable>
      </View>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel={t("questsUi.skipTheTutorialReplay")} onPress={() => void questStore.setHidden(true)} style={styles.close}>
      <Ionicons name="close" size={18} color={colors.muted} />
    </Pressable>
  </View>;
}

/** A brief, tap-through toast when a quest completes. Never blocks touches. */
export function QuestToast({ bottom = 96 }: { bottom?: number }) {
  const colors = useColors();
  const [text, setText] = useState<string | null>(null);
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = questStore.subscribe((_state, event?: QuestEvent) => {
      if (!event?.newlyDone) return;
      const quest = QUESTS.find((q) => q.id === event.newlyDone);
      const badge = event.justCompletedAll ? badgeFor(event.state) : null;
      setText(badge ? badge.emoji + " Badge unlocked: " + badge.label + "!" : "🎉 Quest done: " + (quest?.title ?? ""));
      opacity.setValue(0);
      Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }).start();
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => Animated.timing(opacity, { toValue: 0, duration: 260, useNativeDriver: true }).start(() => setText(null)), event.justCompletedAll ? 3600 : 2400);
    });
    return () => { off(); if (timer) clearTimeout(timer); };
  }, [opacity]);
  if (!text) return null;
  const hide = () => Animated.timing(opacity, { toValue: 0, duration: 180, useNativeDriver: true }).start(() => setText(null));
  return <Animated.View pointerEvents="box-none" style={[styles.toast, { bottom, opacity, backgroundColor: colors.scheme === "dark" ? "#1A1335" : "#FFFFFF", borderColor: colors.line }]}>
    <Text numberOfLines={2} style={[styles.toastText, { color: colors.ink, paddingHorizontal: 36 }]}>{text}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={t("alertToastUi.dismiss")} hitSlop={4} onPress={hide} style={styles.toastClose}>
      <Ionicons name="close" size={20} color={colors.muted} />
    </Pressable>
  </Animated.View>;
}

/** You → Quests: every quest, the badge, skip/show and replay. */
export function QuestsScreen({ onGo }: { onGo: (id: QuestId) => void }) {
  const colors = useColors();
  const state = useQuests();
  const progress = questProgress(state);
  const badge = badgeFor(state);
  return <ScrollView contentContainerStyle={styles.page}>
    <View style={styles.hero}>
      <ProgressRing ratio={progress.ratio} size={96} stroke={9} label={progress.done + "/" + progress.total} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.heroTitle, { color: colors.ink }]}>{progress.complete ? t("questsUi.allQuestsDone") : t("questsUi.getToKnowSophia")}</Text>
        <Text style={[styles.hint, { color: colors.muted }]}>{t("questsUi.sixLittleToursOf")}</Text>
        {badge ? <View style={[styles.badge, { backgroundColor: colors.lilac }]}><Text style={[styles.badgeText, { color: colors.ink }]}>{badge.emoji} {badge.label}</Text></View> : null}
      </View>
    </View>
    {QUESTS.map((quest) => {
      const done = state.done[quest.id] !== undefined;
      return <View key={quest.id} style={[styles.row, { borderColor: colors.line, backgroundColor: colors.paper }]}>
        <Text style={styles.rowEmoji}>{quest.emoji}</Text>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={[styles.title, { color: colors.ink }, done && { textDecorationLine: "line-through", color: colors.muted }]}>{quest.title}</Text>
          <Text numberOfLines={2} style={[styles.hint, { color: colors.muted }]}>{quest.hint}</Text>
        </View>
        {done
          ? <Ionicons name="checkmark-circle" size={26} color={colors.green} accessibilityLabel={t("dateTimePicker.done")} />
          : <Pressable accessibilityRole="button" accessibilityLabel={"Start: " + quest.title} onPress={() => onGo(quest.id)} style={[styles.go, { backgroundColor: colors.purple }]}><Text style={styles.goText}>{t("questsUi.go")}</Text></Pressable>}
      </View>;
    })}
    <View style={styles.footer}>
      <Pressable accessibilityRole="button" onPress={() => void questStore.setHidden(!state.hidden)} style={[styles.footerButton, { borderColor: colors.line }]}>
        <Text style={[styles.linkText, { color: colors.ink }]}>{state.hidden ? t("questsUi.showQuestCard") : t("questsUi.hideQuestCard")}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => void questStore.replay()} style={[styles.footerButton, { borderColor: colors.line }]}>
        <Text style={[styles.linkText, { color: colors.purple }]}>{t("questsUi.replayTutorial")}</Text>
      </Pressable>
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", gap: 12, alignItems: "flex-start", borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, padding: 12, marginBottom: 12 },
  kicker: { fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6 },
  title: { fontSize: 15, fontWeight: "800" },
  hint: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  actions: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  go: { minHeight: 44, minWidth: 56, paddingHorizontal: 14, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  goText: { color: "#FFFFFF", fontWeight: "800", fontSize: 13 },
  link: { minHeight: 44, paddingHorizontal: 8, justifyContent: "center" },
  linkText: { fontWeight: "700", fontSize: 13 },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center", marginTop: -10, marginRight: -10 },
  toast: { position: "absolute", left: 20, right: 20, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingVertical: 12, elevation: 6, shadowColor: "#000", shadowOpacity: 0.16, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
  toastText: { fontSize: 14, fontWeight: "700", textAlign: "center" },
  toastClose: { position: "absolute", right: 0, top: 0, bottom: 0, width: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  page: { padding: 16, gap: 10, paddingBottom: 40 },
  hero: { flexDirection: "row", gap: 16, alignItems: "center", marginBottom: 8 },
  heroTitle: { fontSize: 20, fontWeight: "900" },
  badge: { alignSelf: "flex-start", borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5, marginTop: 8 },
  badgeText: { fontWeight: "800", fontSize: 13 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 12 },
  rowEmoji: { fontSize: 24 },
  footer: { flexDirection: "row", gap: 10, marginTop: 8 },
  footerButton: { flex: 1, minHeight: 44, borderWidth: 1, borderRadius: 14, alignItems: "center", justifyContent: "center" },
});
