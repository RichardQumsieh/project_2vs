import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { api } from "./api";
import { useColors, type Palette } from "./theme";
import { chartBars, compactNumber, featureBars, formatDataSize, shortDay, type MyUsage, type RankedUser, type UsageSummary, type UsageTotals } from "./usage-format";

type Range = "today" | "week" | "month";
const RANGES: { id: Range; label: string }[] = [{ id: "today", label: "Today" }, { id: "week", label: "7 days" }, { id: "month", label: "30 days" }];

/**
 * You → Usage: how much you consume (AI tokens by feature, searches, uploads, messages sent).
 * Informational only, no billing. Admins (SOPHIA_ADMIN_USER_IDS on the server) also see everyone.
 */
export function UsageScreen({ cookie }: { cookie: string }) {
  const colors = useColors();
  const [mine, setMine] = useState<MyUsage | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<"me" | "all">("me");
  const [users, setUsers] = useState<RankedUser[] | null>(null);
  const [detail, setDetail] = useState<(UsageSummary & { userId: string; username: string | null }) | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      setMine(await api.usageMe(cookie));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't load your usage.");
    }
  }, [cookie]);
  const loadAll = useCallback(async () => {
    try {
      setUsers((await api.adminUsage(cookie)).users);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't load everyone's usage.");
    }
  }, [cookie]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (tab === "all" && !users) void loadAll(); }, [tab, users, loadAll]);

  async function refresh() {
    setRefreshing(true);
    await Promise.all([load(), tab === "all" ? loadAll() : Promise.resolve()]);
    setRefreshing(false);
  }
  async function openUser(userId: string) {
    try { setDetail(await api.adminUserUsage(userId, cookie)); } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn't load that user."); }
  }

  const s = styles(colors);
  if (!mine && !error) return <View style={[s.center, { flex: 1 }]}><ActivityIndicator color={colors.purple} /></View>;
  return <ScrollView contentContainerStyle={s.page} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.purple} />}>
    {error ? <View style={s.notice}><Ionicons name="alert-circle-outline" size={16} color={colors.red} /><Text style={[s.meta, { color: colors.red, flex: 1 }]}>{error}</Text></View> : null}
    {mine?.admin ? <View style={s.segment}>
      {(["me", "all"] as const).map((id) => <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: tab === id }} onPress={() => { setTab(id); setDetail(null); }} style={[s.segmentItem, tab === id && s.segmentOn]}>
        <Text style={[s.segmentText, tab === id && s.segmentTextOn]}>{id === "me" ? "Me" : "All users"}</Text>
      </Pressable>)}
    </View> : null}
    {tab === "me" && mine ? <UsageReport summary={mine} colors={colors} /> : null}
    {tab === "all" && detail ? <>
      <Pressable accessibilityRole="button" onPress={() => setDetail(null)} style={s.back}><Ionicons name="chevron-back" size={18} color={colors.purple} /><Text style={[s.meta, { color: colors.purple }]}>All users</Text></Pressable>
      <Text style={s.h1}>@{detail.username ?? detail.userId.slice(0, 8)}</Text>
      <Text style={s.meta} selectable>{detail.userId}</Text>
      <UsageReport summary={detail} colors={colors} />
    </> : null}
    {tab === "all" && !detail ? (users === null ? <ActivityIndicator color={colors.purple} /> : users.length === 0 ? <Text style={s.meta}>No usage recorded in the last 30 days.</Text> : <View style={s.card}>
      <Text style={s.cardTitle}>Last 30 days · heaviest first</Text>
      {users.map((user, index) => <Pressable key={user.userId} accessibilityRole="button" accessibilityLabel={"Usage for " + (user.username ?? user.userId)} onPress={() => void openUser(user.userId)} style={[s.userRow, index > 0 && s.divider]}>
        <Text style={s.rank}>{index + 1}</Text>
        <View style={{ flex: 1 }}>
          <Text style={s.rowTitle}>@{user.username ?? user.userId.slice(0, 8)}</Text>
          <Text style={s.meta}>{compactNumber(user.month.tokens)} tokens · {compactNumber(user.month.aiCalls)} AI · {compactNumber(user.month.messages)} msgs · {formatDataSize(user.month.uploadBytes)}</Text>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={s.rowTitle}>{compactNumber(user.today.tokens)}</Text>
          <Text style={s.meta}>today</Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={colors.faint} />
      </Pressable>)}
    </View>) : null}
    <Text style={[s.meta, { textAlign: "center" }]}>Informational only, no billing. Counts are metadata: your messages stay end-to-end encrypted. Days are UTC.</Text>
  </ScrollView>;
}

function UsageReport({ summary, colors }: { summary: UsageSummary; colors: Palette }) {
  const [range, setRange] = useState<Range>("week");
  const s = styles(colors);
  const totals: UsageTotals = summary[range];
  const chart = chartBars(summary.daily);
  const bars = featureBars(summary.features);
  const stats: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string; color: string }[] = [
    { icon: "sparkles", label: "AI tokens", value: compactNumber(totals.tokens), color: colors.purple },
    { icon: "flash", label: "AI calls", value: compactNumber(totals.aiCalls + totals.mediaGenerations), color: colors.amber },
    { icon: "chatbubble", label: "Messages", value: compactNumber(totals.messages), color: colors.green },
    { icon: "search", label: "Searches", value: compactNumber(totals.searches), color: colors.purpleDark },
    { icon: "cloud-upload", label: "Uploads", value: formatDataSize(totals.uploadBytes), color: colors.red },
    { icon: "document", label: "Files", value: compactNumber(totals.uploads), color: colors.muted },
  ];
  return <>
    <View style={s.segment}>
      {RANGES.map((item) => <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: range === item.id }} onPress={() => setRange(item.id)} style={[s.segmentItem, range === item.id && s.segmentOn]}>
        <Text style={[s.segmentText, range === item.id && s.segmentTextOn]}>{item.label}</Text>
      </Pressable>)}
    </View>
    <View style={s.grid}>
      {stats.map((stat) => <View key={stat.label} style={s.stat}>
        <View style={[s.statIcon, { backgroundColor: stat.color + "22" }]}><Ionicons name={stat.icon} size={16} color={stat.color} /></View>
        <Text style={s.statValue}>{stat.value}</Text>
        <Text style={s.meta}>{stat.label}</Text>
      </View>)}
    </View>
    {totals.estimatedCalls > 0 ? <Text style={s.meta}>Tokens for {compactNumber(totals.estimatedCalls)} calls are estimates (the provider didn't report exact counts).</Text> : null}
    <View style={s.card}>
      <Text style={s.cardTitle}>Last 30 days · {chart.unit}</Text>
      <View style={s.chart} accessibilityLabel={"Daily " + chart.unit + " for the last 30 days"}>
        {chart.bars.map((bar) => <View key={bar.day} style={s.chartSlot}><View style={[s.chartBar, { height: Math.max(2, bar.height * 88), opacity: bar.value > 0 ? 1 : 0.25 }]} /></View>)}
      </View>
      <View style={s.chartAxis}><Text style={s.meta}>{shortDay(chart.bars[0]?.day ?? "")}</Text><Text style={s.meta}>{shortDay(summary.asOf)}</Text></View>
    </View>
    <View style={s.card}>
      <Text style={s.cardTitle}>By feature · 30 days</Text>
      {bars.length === 0 ? <Text style={s.meta}>Nothing yet. Chat with Sophia, build in Studio or send a photo and it shows up here.</Text> : bars.map((bar) => <View key={bar.feature} style={s.featureRow}>
        <View style={s.featureHead}><Text style={s.rowTitle}>{bar.label}</Text><Text style={s.meta}>{bar.text}</Text></View>
        <View style={s.track}><View style={[s.fill, { width: (bar.fraction * 100 + "%") as "0%" }]} /></View>
      </View>)}
    </View>
  </>;
}

const styles = (C: Palette) => StyleSheet.create({
  page: { padding: 16, gap: 14, paddingBottom: 40 },
  center: { alignItems: "center", justifyContent: "center" },
  notice: { flexDirection: "row", gap: 8, alignItems: "center", padding: 12, borderRadius: 14, backgroundColor: C.redWash },
  h1: { color: C.ink, fontSize: 22, fontWeight: "800" },
  meta: { color: C.muted, fontSize: 12, lineHeight: 17 },
  segment: { flexDirection: "row", backgroundColor: C.paper, borderRadius: 14, padding: 4, borderWidth: 1, borderColor: C.line },
  segmentItem: { flex: 1, minHeight: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  segmentOn: { backgroundColor: C.purple },
  segmentText: { color: C.muted, fontWeight: "700", fontSize: 13 },
  segmentTextOn: { color: "#FFFFFF" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  stat: { width: "31%", flexGrow: 1, backgroundColor: C.paper, borderRadius: 16, padding: 12, gap: 4, borderWidth: 1, borderColor: C.line },
  statIcon: { width: 28, height: 28, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  statValue: { color: C.ink, fontSize: 20, fontWeight: "800" },
  card: { backgroundColor: C.paper, borderRadius: 18, padding: 14, gap: 10, borderWidth: 1, borderColor: C.line },
  cardTitle: { color: C.ink, fontSize: 15, fontWeight: "800" },
  chart: { height: 92, flexDirection: "row", alignItems: "flex-end", gap: 2 },
  chartSlot: { flex: 1, justifyContent: "flex-end" },
  chartBar: { borderRadius: 3, backgroundColor: C.purple },
  chartAxis: { flexDirection: "row", justifyContent: "space-between" },
  featureRow: { gap: 6 },
  featureHead: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  rowTitle: { color: C.ink, fontSize: 14, fontWeight: "700" },
  track: { height: 8, borderRadius: 4, backgroundColor: C.lilac, overflow: "hidden" },
  fill: { height: 8, borderRadius: 4, backgroundColor: C.purple },
  userRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 },
  divider: { borderTopWidth: 1, borderTopColor: C.line },
  rank: { width: 22, color: C.faint, fontWeight: "800", textAlign: "center" },
  back: { flexDirection: "row", alignItems: "center", gap: 4 },
});
