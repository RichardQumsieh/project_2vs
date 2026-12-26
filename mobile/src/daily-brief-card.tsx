import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { api, ApiError, type DailyBrief } from "./api";
import { ActionButton, C, Card, Eyebrow } from "./ui";
import { briefCollapseStore } from "./brief-collapse-store";
import { useScreenColors } from "./screen-colors";
import { useColors } from "./theme";
import { t } from "./i18n";

function message(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

function prettyTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}

/**
 * Compact, collapsible Daily brief shown at the top of Inbox (the Plan tab was removed).
 * Uses the same /daily-brief API the Today page used. `refreshKey` changes when Inbox is pulled to refresh.
 * Collapsed/expanded is remembered on this device.
 * Hidden entirely when the brief is off or not included in the plan (402/404).
 */
export function DailyBriefCard({ cookie, refreshKey = 0 }: { cookie: string; refreshKey?: number }) {
  const sc = useScreenColors();
  const palette = useColors();
  const dark = sc.scheme === "dark";
  // Warm "attention" tones: the light wash on light screens, a deep amber glass on dark ones.
  const warmFill = dark ? "rgba(58, 40, 16, 0.72)" : C.amberWash;
  const warmInk = dark ? "#F6D9A6" : "#7A5222";
  const warmIcon = dark ? palette.amber : C.amber;
  const [brief, setBrief] = useState<DailyBrief | null>(null);
  const [loading, setLoading] = useState(true);
  const [hidden, setHidden] = useState(false);
  const [collapsed, setCollapsed] = useState(briefCollapseStore.current());
  const expanded = !collapsed;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setBrief(await api.dailyBrief(cookie));
      setHidden(false);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 402 || e.status === 404)) setHidden(true);
      else setError(message(e));
    } finally {
      setLoading(false);
    }
  }, [cookie]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useEffect(() => {
    const unsubscribe = briefCollapseStore.subscribe(setCollapsed);
    void briefCollapseStore.load().then(setCollapsed).catch(() => undefined);
    return unsubscribe;
  }, []);

  async function prepare() {
    setBusy(true); setError("");
    try { setBrief(await api.generateBrief(cookie)); briefCollapseStore.set(false); }
    catch (e) { setError(e instanceof ApiError && e.code === "daily_brief_plan" ? t("dailyBriefCard.dailyBriefIsIncluded") : message(e)); }
    finally { setBusy(false); }
  }

  if (hidden) return null;

  const doc = brief?.brief ?? null;
  const summary = loading ? "Putting your day together…"
    : doc ? doc.narrative
    : brief?.pendingReason === "not_connected" ? "Connect a calendar or email for your brief"
    : brief?.pendingReason === "before_brief_time" ? "Your day is still ahead"
    : "Tap to prepare today's brief";
  const dateText = doc ? new Intl.DateTimeFormat(undefined, { month: "long", day: "numeric" }).format(new Date(doc.localDate + "T12:00:00")) : null;

  return <Card glassTint={dark ? "dark" : "light"} style={{ ...styles.card, backgroundColor: sc.card, borderColor: sc.cardBorder }}>
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      accessibilityLabel={`Daily brief, ${expanded ? "collapse" : "expand"}`}
      onPress={() => briefCollapseStore.toggle()}
      style={styles.head}
    >
      <View style={[styles.icon, { backgroundColor: sc.iconTile }]}><Ionicons name="sunny-outline" size={17} color={sc.icon} /></View>
      <View style={styles.headText}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: sc.ink }]}>{t("dailyBriefCard.dailyBrief")}</Text>
          {!!dateText && <Text style={[styles.date, { color: sc.secondary }]}>{dateText}</Text>}
          {doc?.mode === "live" && <View style={[styles.liveBadge, { backgroundColor: sc.privacyWash }]}><View style={[styles.liveDot, { backgroundColor: sc.privacy }]} /><Text style={[styles.liveText, { color: sc.privacy }]}>{t("dailyBriefCard.personalized")}</Text></View>}
        </View>
        {!expanded && <Text numberOfLines={1} style={[styles.summary, { color: sc.secondary }]}>{summary}</Text>}
      </View>
      {loading && !expanded ? <ActivityIndicator size="small" color={sc.accent} /> : null}
      {!!doc?.meetings.length && !expanded && <Text style={[styles.count, { color: sc.secondary }]}>{doc.meetings.length} {doc.meetings.length === 1 ? "meeting" : "meetings"}</Text>}
      <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={17} color={sc.chevron} />
    </Pressable>

    {expanded && <View style={[styles.body, { borderTopColor: sc.separator }]}>
      {loading ? <Text style={[styles.summary, { color: sc.secondary }]}>{summary}</Text> : doc ? <>
        <Text style={[styles.narrative, { color: sc.ink }]}>{doc.narrative}</Text>
        {!!doc.meetings.length && <View style={[styles.items, { borderTopColor: sc.separator }]}>{doc.meetings.slice(0, 3).map((meeting) => <View key={meeting.id} style={styles.item}>
          <View style={styles.meetingTime}><Text style={[styles.meetingTimeText, { color: sc.accent }]}>{prettyTime(meeting.startsAt)}</Text></View>
          <View style={{ flex: 1 }}><Text style={[styles.itemTitle, { color: sc.ink }]}>{meeting.title}</Text>{!!meeting.prepNote && <Text numberOfLines={2} style={[styles.itemMeta, { color: sc.secondary }]}>{meeting.prepNote}</Text>}</View>
        </View>)}</View>}
        {!!doc.needsReply.length && <View style={[styles.subsection, { borderTopColor: sc.separator }]}><Eyebrow color={sc.secondary}>{t("dailyBriefCard.needsYourAttention")}</Eyebrow>{doc.needsReply.slice(0, 2).map((item) => <View key={item.id} style={styles.attentionRow}>
          <View style={[styles.priorityDot, { backgroundColor: sc.accent }, item.urgency === "high" && { backgroundColor: warmIcon }]} />
          <View style={{ flex: 1 }}><Text numberOfLines={1} style={[styles.itemTitle, { color: sc.ink }]}>{item.subject}</Text><Text style={[styles.itemMeta, { color: sc.secondary }]}>{item.fromAddress} · {item.reason}</Text></View>
        </View>)}</View>}
        {!!doc.overdueFollowUps?.length && <View style={[styles.followup, { backgroundColor: warmFill }]}><View style={styles.followupHead}><Ionicons name="time-outline" size={15} color={warmIcon} /><Text style={[styles.followupTitle, { color: warmInk }]}>{t("dailyBriefCard.followUpsToRevisit")}</Text></View>{doc.overdueFollowUps.slice(0, 2).map((item) => <Text key={item.id} style={[styles.followupText, { color: warmInk }]}>{item.subject} · {item.daysOverdue}{t("dailyBriefCard.dOverdue")}</Text>)}</View>}
        {!!doc.actions.length && <View style={[styles.approvalNote, { backgroundColor: warmFill }]}><Ionicons name="hand-left-outline" size={15} color={warmIcon} /><Text style={[styles.approvalText, { color: warmInk }]}>{t("dailyBriefCard.sophiaCanDraftSuggestions")}</Text></View>}
      </> : <View style={styles.empty}>
        <Text style={[styles.emptyTitle, { color: sc.ink }]}>{brief?.pendingReason === "before_brief_time" ? t("dailyBriefCard.yourDayIsStill") : t("dailyBriefCard.aClearerStartWhenever")}</Text>
        <Text style={[styles.emptyCopy, { color: sc.secondary }]}>{brief?.pendingReason === "not_connected" ? t("dailyBriefCard.connectACalendarOr") : t("dailyBriefCard.prepareABriefFrom")}</Text>
        <ActionButton title={t("dailyBriefCard.prepareMyBrief")} icon="sparkles" onPress={prepare} busy={busy} />
      </View>}
      {!!error && <Text accessibilityRole="alert" style={[styles.error, { color: sc.danger }]}>{error}</Text>}
    </View>}
  </Card>;
}

const styles = StyleSheet.create({
  card: { padding: 0, marginBottom: 14, overflow: "hidden" },
  head: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 12, minHeight: 56 },
  icon: { width: 32, height: 32, borderRadius: 11, backgroundColor: C.lilac, alignItems: "center", justifyContent: "center" },
  headText: { flex: 1, minWidth: 0 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { color: C.ink, fontSize: 13, fontWeight: "700" },
  date: { color: C.muted, fontSize: 11 },
  summary: { color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 2 },
  count: { color: C.muted, fontSize: 10 },
  liveBadge: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 9, backgroundColor: C.greenWash },
  liveDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: C.green },
  liveText: { color: C.green, fontSize: 8, fontWeight: "800", letterSpacing: 0.6 },
  body: { paddingHorizontal: 14, paddingBottom: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 12 },
  narrative: { color: C.ink, fontSize: 13, lineHeight: 20 },
  items: { marginTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  item: { flexDirection: "row", alignItems: "flex-start", gap: 11, paddingTop: 11 },
  meetingTime: { width: 47 },
  meetingTimeText: { color: C.purple, fontSize: 11, fontWeight: "700", paddingTop: 1 },
  itemTitle: { color: C.ink, fontSize: 12, fontWeight: "700" },
  itemMeta: { color: C.muted, fontSize: 10, lineHeight: 15, marginTop: 3 },
  subsection: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, marginTop: 13, paddingTop: 12, gap: 11 },
  attentionRow: { flexDirection: "row", alignItems: "flex-start", gap: 9 },
  priorityDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.purple, marginTop: 4 },
  followup: { marginTop: 12, backgroundColor: C.amberWash, borderRadius: 12, padding: 11, gap: 6 },
  followupHead: { flexDirection: "row", alignItems: "center", gap: 7 },
  followupTitle: { color: "#875C29", fontSize: 12, fontWeight: "700" },
  followupText: { color: "#8C652E", fontSize: 11 },
  approvalNote: { flexDirection: "row", alignItems: "flex-start", gap: 8, backgroundColor: C.amberWash, borderRadius: 12, padding: 11, marginTop: 12 },
  approvalText: { flex: 1, color: "#8C652E", fontSize: 10, lineHeight: 15 },
  empty: { alignItems: "flex-start" },
  emptyTitle: { color: C.ink, fontFamily: "Georgia", fontSize: 16 },
  emptyCopy: { color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 5, marginBottom: 13 },
  error: { color: C.red, fontSize: 11, marginTop: 10 },
});
