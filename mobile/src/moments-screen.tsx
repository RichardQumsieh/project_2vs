import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import type { SessionUser } from "./api";
import { GlowsRow, requestGlowComposer } from "./glows-row";
import { dirIcon, t } from "./i18n";
import type { JourneyPerson, JourneySummary } from "./journey-model";
import { journeysApi } from "./journeys-api";
import { JourneyRow, openJourneys, openMemories, useJourneysChanged } from "./journeys-ui";
import { BirthdaysCard } from "./birthdays-ui";
import { AddPeopleSheet } from "./add-people-screen";
import { MemoriesEntry, OnThisDayCard } from "./memories-ui";
import { PressableScale } from "./motion";
import { subscribeTabReselect } from "./tab-events";
import { useColors } from "./theme";
import { EmptyState, Heading, Skeleton, SkeletonGroup } from "./ui";

const PAD = 20;

/**
 * A card that invites a Glow: a deep sunset gradient with a warm sun glow on the far side and a
 * cool cyan haze behind the button. Only gradients (no strokes), drawn at the card's real pixel
 * size without a stretched viewBox, so there are no hairlines or squashed glows on any phone.
 */
function GlowHero() {
  // The art is drawn at the card's measured size. A percentage-sized Svg resolved narrower than
  // the card on Android, so the gradient stopped short of the right edge with square corners.
  const [box, setBox] = useState({ width: 0, height: 0 });
  return <PressableScale accessibilityRole="button" accessibilityLabel={t("moments.glowYourDay")} accessibilityHint={t("moments.glowYourDayCopy")} haptic pressedScale={0.98} onPress={requestGlowComposer} style={styles.hero}
    onLayout={(event) => { const { width, height } = event.nativeEvent.layout; if (Math.abs(width - box.width) > 0.5 || Math.abs(height - box.height) > 0.5) setBox({ width, height }); }}>
    {box.width ? <Svg width={box.width} height={box.height} style={StyleSheet.absoluteFill}>
      <Defs>
        <LinearGradient id="momentsHero" x1="0" y1="0" x2="1" y2="0.6">
          <Stop offset="0" stopColor="#24104F" />
          <Stop offset="0.45" stopColor="#8E1F78" />
          <Stop offset="0.8" stopColor="#E0436F" />
          <Stop offset="1" stopColor="#FF9A4D" />
        </LinearGradient>
        <RadialGradient id="momentsSun" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor="#FFE29A" stopOpacity={0.9} />
          <Stop offset="0.35" stopColor="#FFB067" stopOpacity={0.55} />
          <Stop offset="1" stopColor="#FF6F91" stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="momentsHaze" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor="#67E8F9" stopOpacity={0.35} />
          <Stop offset="1" stopColor="#67E8F9" stopOpacity={0} />
        </RadialGradient>
        <LinearGradient id="momentsShade" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#000000" stopOpacity={0} />
          <Stop offset="1" stopColor="#0B0620" stopOpacity={0.28} />
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={box.width} height={box.height} fill="url(#momentsHero)" />
      <Circle cx={box.width * 0.9} cy={box.height * 0.25} r={box.height * 0.95} fill="url(#momentsSun)" />
      <Circle cx={box.width * 0.1} cy={box.height * 0.85} r={box.height * 0.9} fill="url(#momentsHaze)" />
      <Rect x={0} y={0} width={box.width} height={box.height} fill="url(#momentsShade)" />
    </Svg> : null}
    <View style={styles.heroIcon}><Ionicons name="add" size={22} color="#FFFFFF" /></View>
    <View style={{ flex: 1 }}>
      <Text style={styles.heroTitle} maxFontSizeMultiplier={1.4}>{t("moments.glowYourDay")}</Text>
      <Text style={styles.heroCopy} maxFontSizeMultiplier={1.4} numberOfLines={2}>{t("moments.glowYourDayCopy")}</Text>
    </View>
  </PressableScale>;
}

function SectionHeader({ title, subtitle, onSeeAll }: { title: string; subtitle?: string; onSeeAll?: () => void }) {
  const colors = useColors();
  return <View style={styles.sectionHeader}>
    <View style={{ flex: 1 }}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.ink }]}>{title}</Text>
      {subtitle ? <Text style={[styles.sectionSubtitle, { color: colors.muted }]}>{subtitle}</Text> : null}
    </View>
    {onSeeAll ? <PressableScale accessibilityRole="button" hitSlop={10} pressedScale={0.95} onPress={onSeeAll} style={styles.seeAll}>
      <Text style={[styles.seeAllText, { color: colors.purple }]}>{t("moments.seeAll")}</Text>
      <Ionicons name={dirIcon("chevron-forward")} size={13} color={colors.purple} />
    </PressableScale> : null}
  </View>;
}

type JourneyList = { mine: JourneySummary[]; friends: JourneySummary[]; people: Record<string, JourneyPerson> };

/**
 * Moments: the home of Glows and Journeys. Your Glow and everyone's latest at the top, then
 * friends on the move and your own journeys, with Sophia one tap away to plan the next one.
 */
export function MomentsScreen({ cookie, profile }: { cookie: string; profile: SessionUser }) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const changed = useJourneysChanged();
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [journeys, setJourneys] = useState<JourneyList | null>(null);
  const [failed, setFailed] = useState(false);
  const [addPeopleOpen, setAddPeopleOpen] = useState(false);

  const loadJourneys = useCallback(async () => {
    try { setJourneys(await journeysApi.list()); setFailed(false); }
    catch { setFailed(true); }
    finally { setRefreshing(false); }
  }, []);
  useEffect(() => { void loadJourneys(); }, [loadJourneys, changed, refreshKey]);
  useEffect(() => subscribeTabReselect("moments", () => scroll.current?.scrollTo({ y: 0, animated: true })), []);

  const moving = (journeys?.friends ?? []).filter((journey) => journey.status === "active");
  const mine = (journeys?.mine ?? []).filter((journey) => journey.status !== "ended").slice(0, 3);
  const nothing = journeys && !moving.length && !mine.length;

  return <ScrollView
    ref={scroll}
    contentContainerStyle={styles.page}
    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); setRefreshKey((value) => value + 1); }} tintColor={colors.purple} colors={[colors.purple]} />}
  >
    <Heading title={t("tabs.moments")} subtitle={t("moments.subtitle")} titleColor={colors.ink} subtitleColor={colors.muted} />
    <PressableScale accessibilityRole="button" accessibilityLabel="Add people" haptic pressedScale={0.98} onPress={() => setAddPeopleOpen(true)} style={[styles.sophia, { backgroundColor: colors.paper, borderColor: colors.line }]}>
      <View style={[styles.sophiaIcon, { backgroundColor: colors.lilac }]}><Ionicons name="person-add-outline" size={18} color={colors.purple} /></View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.sophiaTitle, { color: colors.ink }]}>Add people</Text>
        <Text style={[styles.sophiaCopy, { color: colors.muted }]}>Search @usernames, share QR/link, suggestions, or Add nearby.</Text>
      </View>
      <Ionicons name={dirIcon("chevron-forward")} size={16} color={colors.faint} />
    </PressableScale>
    <GlowHero />
    <GlowsRow cookie={cookie} profile={profile} refreshKey={refreshKey} grid gridWidth={width - PAD * 2 - 8} />

    <SectionHeader title={t("journeys.title")} subtitle={t("moments.journeysCopy")} onSeeAll={() => openJourneys()} />
    <PressableScale accessibilityRole="button" haptic pressedScale={0.98} onPress={() => openJourneys()} style={[styles.sophia, { backgroundColor: colors.paper, borderColor: colors.line }]}>
      <View style={[styles.sophiaIcon, { backgroundColor: colors.lilac }]}><Ionicons name="sparkles" size={18} color={colors.purple} /></View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.sophiaTitle, { color: colors.ink }]}>{t("moments.planWithSophia")}</Text>
        <Text style={[styles.sophiaCopy, { color: colors.muted }]}>{t("moments.planWithSophiaCopy")}</Text>
      </View>
      <Ionicons name={dirIcon("chevron-forward")} size={16} color={colors.faint} />
    </PressableScale>
    <BirthdaysCard cookie={cookie} refreshKey={refreshKey} />
    <OnThisDayCard cookie={cookie} refreshKey={refreshKey + changed} onOpenJourney={(id) => openJourneys(id)} />
    {!journeys && !failed ? <SkeletonGroup style={{ gap: 10 }}>{[0, 1].map((i) => <View key={i} style={[styles.skRow, { borderColor: colors.line }]}>
      <Skeleton width={56} height={56} radius={16} />
      <View style={{ flex: 1, gap: 8 }}><Skeleton width="60%" height={12} /><Skeleton width="85%" height={10} /></View>
    </View>)}</SkeletonGroup> : null}
    {failed ? <Text style={[styles.failed, { color: colors.muted }]}>{t("moments.loadFailed")}</Text> : null}
    {moving.length ? <Text style={[styles.label, { color: colors.muted }]}>{t("journeys.onTheMove")}</Text> : null}
    {moving.map((journey) => <JourneyRow key={journey.id} journey={journey} owner={journeys?.people[journey.ownerId]} cookie={cookie} onPress={() => openJourneys(journey.id)} />)}
    {mine.length ? <Text style={[styles.label, { color: colors.muted }]}>{t("journeys.yourJourneys")}</Text> : null}
    {mine.map((journey) => <JourneyRow key={journey.id} journey={journey} cookie={cookie} onPress={() => openJourneys(journey.id)} />)}
    <MemoriesEntry onPress={openMemories} />
    {nothing ? <EmptyState icon="trail-sign-outline" title={t("journeys.emptyTitle")} detail={t("journeys.emptyCopy")} action={<PressableScale accessibilityRole="button" haptic pressedScale={0.96} onPress={() => openJourneys()} style={[styles.newJourney, { backgroundColor: colors.purple }]}>
      <Ionicons name="add" size={16} color="#FFFFFF" /><Text style={styles.newJourneyText}>{t("journeys.newJourney")}</Text>
    </PressableScale>} /> : null}
    <AddPeopleSheet visible={addPeopleOpen} cookie={cookie} profile={profile} onClose={() => setAddPeopleOpen(false)} />
  </ScrollView>;
}

const styles = StyleSheet.create({
  page: { padding: PAD, paddingTop: 26, paddingBottom: 48, gap: 12 },
  hero: { alignSelf: "stretch", minHeight: 112, borderRadius: 24, overflow: "hidden", backgroundColor: "#B4206F", flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 18, marginBottom: 6 },
  heroIcon: { width: 44, height: 44, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.22)", borderWidth: 1, borderColor: "rgba(255,255,255,0.5)", alignItems: "center", justifyContent: "center" },
  heroTitle: { color: "#FFFFFF", fontSize: 18, fontWeight: "800", textAlign: "left" },
  heroCopy: { color: "rgba(255,255,255,0.88)", fontSize: 12.5, lineHeight: 17, marginTop: 3, textAlign: "left" },
  sectionHeader: { flexDirection: "row", alignItems: "flex-end", marginTop: 14 },
  sectionTitle: { fontSize: 19, fontWeight: "800", textAlign: "left" },
  sectionSubtitle: { fontSize: 12.5, marginTop: 2, textAlign: "left" },
  seeAll: { flexDirection: "row", alignItems: "center", gap: 2, paddingVertical: 4 },
  seeAllText: { fontSize: 12.5, fontWeight: "700" },
  sophia: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 20, borderWidth: 1 },
  sophiaIcon: { width: 40, height: 40, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  sophiaTitle: { fontSize: 14, fontWeight: "700", textAlign: "left" },
  sophiaCopy: { fontSize: 12, lineHeight: 17, marginTop: 2, textAlign: "left" },
  skRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 20, borderWidth: 1 },
  failed: { textAlign: "center", fontSize: 13, paddingVertical: 12 },
  label: { fontSize: 11, fontWeight: "700", letterSpacing: 0.8, textTransform: "uppercase", marginTop: 4, textAlign: "left" },
  newJourney: { marginTop: 12, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 14 },
  newJourneyText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
});
