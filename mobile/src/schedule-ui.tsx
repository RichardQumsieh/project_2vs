/**
 * Scheduled messages UI: the "Schedule message" sheet (long-press Send) and the tray above the
 * composer listing what is scheduled in this chat, with edit, cancel and send now.
 * Timing curves only (fade and a short rise), no springs.
 */
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { Easing, FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";
import { appLocale, dirIcon, t } from "./i18n";
import { describeWhen, defaultSchedule, quickPicks, scheduleProblem, stepClock, stepDay } from "./schedule-model";
import { cancelScheduled, listScheduled, scheduleMessage, sendScheduledNow, updateScheduled, type ScheduledItem } from "./scheduled-store";
import { useColors } from "./theme";

const EASE = Easing.out(Easing.cubic);
type Row = ScheduledItem & { plaintext: string | null };

export function ScheduleSheet({ open, conversationId, initialText, editing, onClose, onDone }: {
  open: boolean; conversationId: string; initialText: string; editing?: Row | null; onClose: () => void; onDone: () => void;
}) {
  const colors = useColors();
  const locale = appLocale();
  const [text, setText] = useState(initialText);
  const [at, setAt] = useState(() => defaultSchedule(new Date()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    setText(editing?.plaintext ?? initialText);
    const start = editing ? new Date(editing.sendAt) : defaultSchedule(new Date());
    setAt(editing?.status === "failed" || start.getTime() < Date.now() + 60_000 ? defaultSchedule(new Date()) : start);
    setError("");
  }, [open, editing, initialText]);
  const problem = scheduleProblem(at, new Date());
  const confirm = async () => {
    if (busy) return;
    if (!text.trim()) { setError(t("sched.empty")); return; }
    const issue = scheduleProblem(at, new Date());
    if (issue) { setError(t(issue)); return; }
    setBusy(true); setError("");
    try {
      if (editing) await updateScheduled(editing, text.trim(), at);
      else await scheduleMessage(conversationId, text.trim(), at);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onDone();
    } catch (cause) {
      setError(cause instanceof Error && cause.message && cause.message !== "locked" && locale === "en" ? cause.message : t("sched.failed"));
    } finally { setBusy(false); }
  };
  const stepper = (unit: "hour" | "minute") => <View style={styles.stepper}>
    <Pressable accessibilityRole="button" accessibilityLabel={"+" + unit} hitSlop={6} onPress={() => setAt((v) => stepClock(v, unit, 1))} style={styles.stepBtn}><Ionicons name="chevron-up" size={20} color={colors.purple} /></Pressable>
    <Text style={[styles.clock, { color: colors.ink }]}>{String(unit === "hour" ? at.getHours() : at.getMinutes()).padStart(2, "0")}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={"-" + unit} hitSlop={6} onPress={() => setAt((v) => stepClock(v, unit, -1))} style={styles.stepBtn}><Ionicons name="chevron-down" size={20} color={colors.purple} /></Pressable>
  </View>;
  return <Modal visible={open} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
    <Pressable accessibilityRole="button" accessibilityLabel={t("app.close")} style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={onClose} />
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.host} pointerEvents="box-none">
      <Animated.View entering={FadeIn.duration(220).easing(EASE)} style={[styles.sheet, { backgroundColor: colors.bg, borderColor: colors.line }]}>
        <View style={styles.head}>
          <Ionicons name="time-outline" size={20} color={colors.purple} />
          <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>{editing ? t("sched.editTitle") : t("sched.title")}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t("app.close")} hitSlop={10} onPress={onClose}><Ionicons name="close" size={20} color={colors.muted} /></Pressable>
        </View>
        <Text style={[styles.sub, { color: colors.muted }]}>{t("sched.subtitle")}</Text>
        <TextInput value={text} onChangeText={setText} multiline maxLength={4000} placeholder={t("sched.message")} placeholderTextColor={colors.faint} accessibilityLabel={t("sched.message")}
          style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]} />
        <View style={styles.quick}>
          {quickPicks(new Date()).map((pick) => {
            const on = Math.abs(pick.at.getTime() - at.getTime()) < 30_000;
            return <Pressable key={pick.key} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => setAt(pick.at)}
              style={[styles.chip, { borderColor: on ? colors.purple : colors.line, backgroundColor: on ? colors.purple : "transparent" }]}>
              <Text style={[styles.chipText, { color: on ? "#FFFFFF" : colors.ink }]}>{t(pick.key)}</Text>
            </Pressable>;
          })}
        </View>
        <View style={[styles.when, { borderColor: colors.line, backgroundColor: colors.paper }]}>
          <View style={styles.dayRow}>
            <Pressable accessibilityRole="button" accessibilityLabel={t("sched.date") + " -1"} hitSlop={8} onPress={() => setAt((v) => stepDay(v, -1))} style={styles.stepBtn}><Ionicons name={dirIcon("chevron-back")} size={20} color={colors.ink} /></Pressable>
            <Text style={[styles.dayText, { color: colors.ink }]} numberOfLines={1}>{describeWhen(at, new Date(), locale).split(", ")[0]}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t("sched.date") + " +1"} hitSlop={8} onPress={() => setAt((v) => stepDay(v, 1))} style={styles.stepBtn}><Ionicons name={dirIcon("chevron-forward")} size={20} color={colors.ink} /></Pressable>
          </View>
          <View style={[styles.clockRow, { direction: "ltr" }]}>{stepper("hour")}<Text style={[styles.clock, { color: colors.muted }]}>:</Text>{stepper("minute")}</View>
        </View>
        <Text style={[styles.summary, { color: problem ? colors.red : colors.muted }]}>{problem ? t(problem) : t("sched.sendsAt", { when: describeWhen(at, new Date(), locale) })}</Text>
        {error ? <Text style={[styles.summary, { color: colors.red }]}>{error}</Text> : null}
        <Pressable accessibilityRole="button" disabled={busy || Boolean(problem)} onPress={() => void confirm()}
          style={({ pressed }) => [styles.primary, { backgroundColor: colors.purple, opacity: busy || problem ? 0.5 : pressed ? 0.85 : 1 }]}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>{editing ? t("sched.save") : t("sched.confirm")}</Text>}
        </Pressable>
      </Animated.View>
    </KeyboardAvoidingView>
  </Modal>;
}

/** The scheduled messages of this chat, above the composer. */
export function ScheduledTray({ conversationId, refreshKey, onEdit }: { conversationId: string; refreshKey: number; onEdit: (row: Row) => void }) {
  const colors = useColors();
  const locale = appLocale();
  const [rows, setRows] = useState<Row[]>([]);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const load = useCallback(() => { listScheduled(conversationId).then(setRows).catch(() => undefined); }, [conversationId]);
  useEffect(() => {
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load, refreshKey]);
  if (!rows.length) return null;
  const failed = rows.some((row) => row.status === "failed");
  const act = async (row: Row, task: () => Promise<unknown>) => {
    setBusyId(row.id);
    try { await task(); } catch { /* the list reload shows the state */ } finally { setBusyId(null); load(); }
  };
  return <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(160)} layout={LinearTransition.duration(220).easing(EASE)} style={[styles.tray, { borderColor: failed ? colors.red : colors.line, backgroundColor: colors.paper }]}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((v) => !v)} style={styles.trayHead}>
      <Ionicons name={failed ? "alert-circle-outline" : "time-outline"} size={16} color={failed ? colors.red : colors.purple} />
      <Text style={[styles.trayTitle, { color: colors.ink }]}>{t("sched.count", { count: rows.length })}</Text>
      <Text numberOfLines={1} style={[styles.trayNext, { color: colors.muted }]}>{describeWhen(new Date(rows[0]!.sendAt), new Date(), locale)}</Text>
      <Ionicons name={open ? "chevron-up" : "chevron-down"} size={16} color={colors.muted} />
    </Pressable>
    {open ? <Animated.View entering={FadeIn.duration(180)} style={styles.trayList}>
      {rows.map((row) => <View key={row.id} style={[styles.item, { borderTopColor: colors.line }]}>
        <Text numberOfLines={2} style={[styles.itemText, { color: colors.ink }]}>{row.plaintext ?? "🔒"}</Text>
        <Text style={[styles.itemMeta, { color: row.status === "failed" ? colors.red : colors.muted }]}>{row.status === "failed" ? t("sched.notSent") : t("sched.sendsAt", { when: describeWhen(new Date(row.sendAt), new Date(), locale) })}</Text>
        <View style={styles.itemActions}>
          {busyId === row.id ? <ActivityIndicator size="small" color={colors.purple} /> : <>
            {row.plaintext !== null ? <Pressable accessibilityRole="button" onPress={() => onEdit(row)} style={[styles.small, { borderColor: colors.line }]}><Text style={[styles.smallText, { color: colors.ink }]}>{t("sched.edit")}</Text></Pressable> : null}
            {row.plaintext !== null ? <Pressable accessibilityRole="button" onPress={() => void act(row, () => sendScheduledNow(row))} style={[styles.small, { borderColor: colors.line }]}><Text style={[styles.smallText, { color: colors.purple }]}>{t("sched.sendNow")}</Text></Pressable> : null}
            <Pressable accessibilityRole="button" onPress={() => void act(row, () => cancelScheduled(row))} style={[styles.small, { borderColor: colors.line }]}><Text style={[styles.smallText, { color: colors.red }]}>{t("sched.cancel")}</Text></Pressable>
          </>}
        </View>
      </View>)}
    </Animated.View> : null}
  </Animated.View>;
}

const styles = StyleSheet.create({
  host: { flex: 1, justifyContent: "flex-end" },
  sheet: { margin: 10, borderRadius: 26, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 10 },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { flex: 1, fontSize: 17, fontWeight: "800", textAlign: "left" },
  sub: { fontSize: 12.5, lineHeight: 17, textAlign: "left" },
  input: { borderWidth: 1, borderRadius: 16, padding: 12, minHeight: 64, maxHeight: 140, fontSize: 15, textAlignVertical: "top" },
  quick: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderWidth: 1, borderRadius: 18, paddingHorizontal: 12, minHeight: 36, justifyContent: "center" },
  chipText: { fontSize: 13, fontWeight: "700" },
  when: { borderWidth: 1, borderRadius: 18, paddingVertical: 6, paddingHorizontal: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  dayRow: { flexDirection: "row", alignItems: "center", flex: 1, minWidth: 0 },
  dayText: { flex: 1, textAlign: "center", fontSize: 15, fontWeight: "700" },
  clockRow: { flexDirection: "row", alignItems: "center", gap: 2 },
  stepper: { alignItems: "center" },
  stepBtn: { width: 40, height: 34, alignItems: "center", justifyContent: "center" },
  clock: { fontSize: 26, fontWeight: "800", fontVariant: ["tabular-nums"] },
  summary: { fontSize: 12.5, textAlign: "center" },
  primary: { height: 50, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  primaryText: { color: "#FFFFFF", fontWeight: "800", fontSize: 15 },
  tray: { marginHorizontal: 10, marginBottom: 6, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  trayHead: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, minHeight: 40 },
  trayTitle: { fontSize: 13, fontWeight: "800" },
  trayNext: { flex: 1, fontSize: 12, textAlign: "right" },
  trayList: { paddingHorizontal: 12, paddingBottom: 8 },
  item: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 8, gap: 4 },
  itemText: { fontSize: 14, textAlign: "left" },
  itemMeta: { fontSize: 12, textAlign: "left" },
  itemActions: { flexDirection: "row", gap: 8, marginTop: 2 },
  small: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, minHeight: 30, justifyContent: "center" },
  smallText: { fontSize: 12.5, fontWeight: "700" },
});
