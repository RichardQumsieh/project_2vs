import type { GlowShareTarget } from "./glow-share-prefill";
/**
 * Past journeys and Memories: "On this day" and the memories reel, plus the small calendar used to pick
 * past dates. Drawn inside the Journeys host (no nested Modals); timing curves only.
 */
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { API_URL, authHeaders } from "./api";
import { appLocale, dirIcon, isRTL, t } from "./i18n";
import { useOverlayBack, useOverlayMotion } from "./journey-map";
import { coverGradient, coverPhotoId, formatRange, localToday, monthGrid, sameDay, startOfDay, yearsAgoLabelKey, type MemoriesReply } from "./journey-model";
import { journeysApi } from "./journeys-api";
import { PressableScale } from "./motion";
import { useColors, type Palette } from "./theme";

let memoriesCache: { key: string; data: MemoriesReply } | null = null;

export function useMemories(refreshKey = 0) {
  const [data, setData] = useState<MemoriesReply | null>(memoriesCache?.data ?? null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const { date, tz } = localToday(new Date());
    try {
      const reply = await journeysApi.memories(date, tz);
      memoriesCache = { key: date, data: reply };
      setData(reply); setFailed(false);
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);
  return { data, failed, reload: load };
}

function Cover({ cover, journeyId, photoId, cookie, radius }: { cover: string | null; journeyId: string; photoId?: string | null; cookie: string; radius: number }) {
  const [a, b, c] = coverGradient(cover);
  const photo = photoId ?? coverPhotoId(cover);
  const id = "mc" + journeyId.replace(/[^a-zA-Z0-9]/g, "");
  return <View style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: "hidden" }]}>
    <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="none" viewBox="0 0 100 100">
      <Defs><LinearGradient id={id} x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor={a} /><Stop offset="0.55" stopColor={b} /><Stop offset="1" stopColor={c} /></LinearGradient></Defs>
      <Rect x={0} y={0} width={100} height={100} fill={"url(#" + id + ")"} />
    </Svg>
    {photo ? <Image source={{ uri: API_URL + journeysApi.photoPath(journeyId, photo), headers: authHeaders(cookie) }} style={StyleSheet.absoluteFill} contentFit="cover" transition={260} /> : null}
  </View>;
}

/** The latest "On this day" memory as a soft card; renders nothing when there is none. */
export function OnThisDayCard({ cookie, onOpenJourney, refreshKey }: { cookie: string; onOpenJourney: (id: string) => void; refreshKey?: number }) {
  const colors = useColors();
  const { data } = useMemories(refreshKey);
  const item = data?.onThisDay[0];
  if (!item) return null;
  const photo = item.stop?.photoIds[0] ?? null;
  return <PressableScale accessibilityRole="button" accessibilityLabel={t("mem.onThisDay") + ", " + item.title} pressedScale={0.98} haptic onPress={() => onOpenJourney(item.journeyId)} style={[styles.otd, { borderColor: colors.line }]}>
    <Cover cover={item.cover} journeyId={item.journeyId} photoId={photo} cookie={cookie} radius={20} />
    <View style={[StyleSheet.absoluteFill, styles.shade]} />
    <View style={styles.otdText}>
      <View style={styles.otdEyebrowRow}><Ionicons name="time-outline" size={13} color="#fff" /><Text style={styles.otdEyebrow}>{t("mem.onThisDay")} · {t(yearsAgoLabelKey(item.yearsAgo), { count: item.yearsAgo })}</Text></View>
      <Text style={styles.otdTitle} numberOfLines={1}>{item.stop?.place ?? item.title}</Text>
      <Text style={styles.otdSub} numberOfLines={2}>{item.stop?.caption || item.stop?.note || item.title}</Text>
    </View>
  </PressableScale>;
}

/** A compact row that opens the memories reel. */
export function MemoriesEntry({ onPress }: { onPress: () => void }) {
  const colors = useColors();
  return <PressableScale accessibilityRole="button" pressedScale={0.98} haptic onPress={onPress} style={[styles.entry, { backgroundColor: colors.paper, borderColor: colors.line }]}>
    <View style={[styles.entryIcon, { backgroundColor: colors.lilac }]}><Ionicons name="images-outline" size={18} color={colors.purple} /></View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={[styles.entryTitle, { color: colors.ink }]}>{t("mem.title")}</Text>
      <Text style={[styles.entryCopy, { color: colors.muted }]} numberOfLines={1}>{t("mem.subtitle")}</Text>
    </View>
    <Ionicons name={dirIcon("chevron-forward")} size={16} color={colors.faint} />
  </PressableScale>;
}

export function MemoriesOverlay({ open, cookie, viewerId, onClose, onOpenJourney, onAddPast, onShareGlow }: { open: boolean; cookie: string; viewerId?: string; onClose: () => void; onOpenJourney: (id: string) => void; onAddPast: () => void; onShareGlow?: (target: GlowShareTarget) => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { mounted, style } = useOverlayMotion(open);
  useOverlayBack(open, onClose);
  const [key, setKey] = useState(0);
  useEffect(() => { if (open) setKey((k) => k + 1); }, [open]);
  const { data, failed, reload } = useMemories(key);
  if (!mounted) return null;
  const locale = appLocale();
  const tile = (width - 18 * 2 - 12) / 2;
  return <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg, zIndex: 40 }, style]}>
    <View style={[styles.top, { paddingTop: insets.top + 8, borderBottomColor: colors.line }]}>
      <PressableScale accessibilityRole="button" accessibilityLabel={t("journeys.back")} pressedScale={0.9} onPress={onClose} style={[styles.round, { backgroundColor: colors.paper, borderColor: colors.line }]}>
        <Ionicons name={dirIcon("chevron-back")} size={20} color={colors.ink} />
      </PressableScale>
      <Text style={[styles.topTitle, { color: colors.ink }]}>{t("mem.title")}</Text>
      <PressableScale accessibilityRole="button" accessibilityLabel={t("mem.addPast")} pressedScale={0.9} haptic onPress={onAddPast} style={[styles.round, { backgroundColor: colors.purple, borderColor: colors.purple }]}>
        <Ionicons name="add" size={21} color="white" />
      </PressableScale>
    </View>
    <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: insets.bottom + 40, gap: 14 }}>
      {!data && !failed ? <ActivityIndicator color={colors.purple} style={{ marginTop: 30 }} /> : null}
      {failed && !data ? <Pressable onPress={() => void reload()}><Text style={{ color: colors.muted, textAlign: "center" }}>{t("journeys.loadFailed")}</Text></Pressable> : null}
      {data?.onThisDay.length ? <>
        <Text style={[styles.label, { color: colors.muted }]}>{t("mem.onThisDay")}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12 }}>
          {data.onThisDay.map((item) => {
            const reelMatch = data.reel.find((r) => r.id === item.journeyId);
            const isOwner = reelMatch ? reelMatch.role === "owner" : (!viewerId || !item.stop || item.stop.authorId === viewerId);
            return <PressableScale key={item.journeyId + item.yearsAgo} accessibilityRole="button" pressedScale={0.97} onPress={() => onOpenJourney(item.journeyId)} style={[styles.otdTile, { width: Math.min(280, width * 0.72) }]}>
              <Cover cover={item.cover} journeyId={item.journeyId} photoId={item.stop?.photoIds[0]} cookie={cookie} radius={20} />
              <View style={[StyleSheet.absoluteFill, styles.shade]} />
              {isOwner && onShareGlow ? <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("glows.shareAsGlow")}
                hitSlop={6}
                onPress={(e) => {
                  e.stopPropagation();
                  onShareGlow({
                    sourceKind: "memory",
                    journeyId: item.journeyId,
                    title: item.title,
                    subtitle: t(yearsAgoLabelKey(item.yearsAgo), { count: item.yearsAgo }),
                    place: item.stop?.place ?? null,
                    cover: item.cover,
                    photoId: item.stop?.photoIds[0] ?? null,
                  });
                }}
                style={styles.shareGlowBadge}
              >
                <Ionicons name="sparkles" size={13} color="#FFFFFF" />
              </Pressable> : null}
              <View style={styles.otdText}>
                <Text style={styles.otdEyebrow}>{t(yearsAgoLabelKey(item.yearsAgo), { count: item.yearsAgo })}</Text>
                <Text style={styles.otdTitle} numberOfLines={1}>{item.stop?.place ?? item.title}</Text>
                <Text style={styles.otdSub} numberOfLines={1}>{item.title}</Text>
              </View>
            </PressableScale>;
          })}
        </ScrollView>
      </> : null}
      {data && data.reel.length ? <View style={styles.grid}>
        {data.reel.map((journey) => <PressableScale key={journey.id} accessibilityRole="button" accessibilityLabel={journey.title} pressedScale={0.97} onPress={() => onOpenJourney(journey.id)} style={{ width: tile, gap: 6 }}>
          <View style={[styles.reelArt, { height: tile * 1.2 }]}>
            <Cover cover={journey.cover} journeyId={journey.id} photoId={journey.photoIds[0]} cookie={cookie} radius={18} />
            {journey.role === "owner" && onShareGlow ? <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("glows.shareAsGlow")}
              hitSlop={6}
              onPress={(e) => {
                e.stopPropagation();
                onShareGlow({
                  sourceKind: "memory",
                  journeyId: journey.id,
                  title: journey.recapTitle || journey.title,
                  subtitle: formatRange(journey.startsAt, journey.endsAt, locale),
                  place: journey.places[0] ?? null,
                  cover: journey.cover,
                  photoId: journey.photoIds[0] ?? null,
                });
              }}
              style={styles.shareGlowBadge}
            >
              <Ionicons name="sparkles" size={13} color="#FFFFFF" />
            </Pressable> : null}
            {journey.photoIds.length > 1 ? <View style={styles.reelCount}><Ionicons name="images" size={11} color="#fff" /><Text style={styles.reelCountText}>{journey.photoIds.length}</Text></View> : null}
          </View>
          <Text numberOfLines={1} style={[styles.reelTitle, { color: colors.ink }]}>{journey.title}</Text>
          <Text numberOfLines={1} style={[styles.reelMeta, { color: colors.muted }]}>{formatRange(journey.startsAt, journey.endsAt, locale)}{journey.stopCount ? " · " + t("mem.moments", { count: journey.stopCount }) : ""}</Text>
        </PressableScale>)}
      </View> : null}
      {data && !data.reel.length && !data.onThisDay.length ? <View style={[styles.empty, { borderColor: colors.line }]}>
        <Ionicons name="images-outline" size={30} color={colors.purple} />
        <Text style={{ color: colors.muted, textAlign: "center", fontSize: 13, lineHeight: 19 }}>{t("mem.empty")}</Text>
        <PressableScale accessibilityRole="button" pressedScale={0.96} haptic onPress={onAddPast} style={[styles.addPast, { backgroundColor: colors.purple }]}>
          <Ionicons name="add" size={16} color="#fff" /><Text style={{ color: "#fff", fontWeight: "800" }}>{t("mem.addPast")}</Text>
        </PressableScale>
      </View> : null}
    </ScrollView>
  </Animated.View>;
}

/** A small month calendar for picking a past day (future days are disabled). */
export function CalendarPicker({ value, onChange, min, max, colors }: { value: Date; onChange: (date: Date) => void; min?: Date; max?: Date; colors: Palette }) {
  const [view, setView] = useState(() => new Date(value.getFullYear(), value.getMonth(), 1));
  useEffect(() => { setView(new Date(value.getFullYear(), value.getMonth(), 1)); }, [value]);
  const locale = appLocale();
  const weekStart: 0 | 6 = locale === "ar" ? 6 : 0;
  const weeks = useMemo(() => monthGrid(view.getFullYear(), view.getMonth(), weekStart), [view, weekStart]);
  const title = new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { month: "long", year: "numeric" }).format(view);
  const dayNames = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { weekday: "narrow" }).format(new Date(2026, 0, 4 + ((i + weekStart) % 7))));
  const lo = min ? startOfDay(min).getTime() : -Infinity;
  const hi = max ? startOfDay(max).getTime() : Infinity;
  const shift = (delta: number) => setView((v) => new Date(v.getFullYear(), v.getMonth() + delta, 1));
  return <View style={[styles.cal, { borderColor: colors.line, backgroundColor: colors.paper }]}>
    <View style={styles.calHead}>
      <Pressable accessibilityLabel={t("a11yLaunch.previousMonth")} accessibilityRole="button" hitSlop={10} onPress={() => shift(-1)}><Ionicons name={isRTL() ? "chevron-forward" : "chevron-back"} size={18} color={colors.ink} /></Pressable>
      <Text style={{ color: colors.ink, fontWeight: "800", fontSize: 14 }}>{title}</Text>
      <Pressable accessibilityLabel={t("a11yLaunch.nextMonth")} accessibilityRole="button" hitSlop={10} onPress={() => shift(1)}><Ionicons name={isRTL() ? "chevron-back" : "chevron-forward"} size={18} color={colors.ink} /></Pressable>
    </View>
    <View style={styles.calRow}>{dayNames.map((name, i) => <Text key={i} style={[styles.calCell, { color: colors.faint, fontSize: 11 }]}>{name}</Text>)}</View>
    {weeks.map((week, w) => <View key={w} style={styles.calRow}>{week.map((day, i) => {
      if (!day) return <View key={i} style={styles.calCell} />;
      const date = new Date(view.getFullYear(), view.getMonth(), day);
      const disabled = date.getTime() < lo || date.getTime() > hi;
      const selected = sameDay(date, value);
      return <Pressable key={i} accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled} onPress={() => onChange(date)} style={styles.calCell}>
        <View style={[styles.calDay, selected && { backgroundColor: colors.purple }]}><Text style={{ color: selected ? "#fff" : disabled ? colors.faint : colors.ink, fontWeight: selected ? "800" : "500", fontSize: 13, opacity: disabled ? 0.45 : 1 }}>{day}</Text></View>
      </Pressable>;
    })}</View>)}
  </View>;
}

const styles = StyleSheet.create({
  otd: { height: 132, borderRadius: 20, overflow: "hidden", borderWidth: 1 },
  otdTile: { height: 170, borderRadius: 20, overflow: "hidden" },
  shade: { backgroundColor: "rgba(8,6,16,0.38)" },
  otdText: { position: "absolute", start: 14, end: 14, bottom: 12, gap: 3 },
  otdEyebrowRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  otdEyebrow: { color: "rgba(255,255,255,0.92)", fontSize: 11.5, fontWeight: "700", textAlign: "left" },
  otdTitle: { color: "#fff", fontSize: 17, fontWeight: "800", textAlign: "left" },
  otdSub: { color: "rgba(255,255,255,0.86)", fontSize: 12, lineHeight: 16, textAlign: "left" },
  entry: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 20, borderWidth: 1 },
  entryIcon: { width: 40, height: 40, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  entryTitle: { fontSize: 14, fontWeight: "700", textAlign: "left" },
  entryCopy: { fontSize: 12, marginTop: 2, textAlign: "left" },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  topTitle: { fontSize: 17, fontWeight: "800" },
  round: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  label: { fontSize: 12, fontWeight: "800", letterSpacing: 0.4, textTransform: "uppercase", textAlign: "left" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 4 },
  reelArt: { borderRadius: 18, overflow: "hidden" },
  shareGlowBadge: { position: "absolute", top: 8, start: 8, width: 28, height: 28, borderRadius: 14, backgroundColor: "rgba(18,12,40,0.68)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.35)", alignItems: "center", justifyContent: "center", zIndex: 2 },
  reelCount: { position: "absolute", top: 8, end: 8, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 10, backgroundColor: "rgba(0,0,0,0.45)" },
  reelCountText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  reelTitle: { fontSize: 13.5, fontWeight: "800", textAlign: "left" },
  reelMeta: { fontSize: 11.5, textAlign: "left" },
  empty: { alignItems: "center", gap: 12, padding: 24, borderRadius: 22, borderWidth: 1, borderStyle: "dashed", marginTop: 20 },
  addPast: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 16 },
  cal: { borderWidth: 1, borderRadius: 18, padding: 10, gap: 2 },
  calHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 6, paddingBottom: 6 },
  calRow: { flexDirection: "row" },
  calCell: { flex: 1, alignItems: "center", justifyContent: "center", height: 36, textAlign: "center" },
  calDay: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
});
