import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeIn, LinearTransition, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import type { SessionUser } from "./api";
import { GlowComposer } from "./glow-composer";
import { GlowViewer } from "./glow-viewer";
import { glowsApi } from "./glows-api";
import { momentsGlowRows } from "./glow-layout";
import { bubbleColors, glowAge, normalizeFeed, type GlowFeed, type GlowItem, type GlowPersonRow } from "./glows-model";
import { cancelGlowUpload, pendingGlow, retryGlowUpload, subscribeGlowsChanged, subscribePendingGlow, type PendingGlow } from "./glows-store";
import { PressableScale, useReduceMotion } from "./motion";
import { setTabBadge } from "./tab-events";
import { useTabFocused } from "./tab-pager";
import { Skeleton, SkeletonGroup } from "./ui";
import { useColors } from "./theme";
import { dirIcon, t } from "./i18n";

/** Opens the Glow composer from anywhere (the Moments hero card, empty states). The visible row answers. */
const composerListeners = new Set<() => void>();
export function requestGlowComposer() {
  for (const listener of composerListeners) listener();
}

const TILE = 62;

/**
 * A halo instead of a ring: unseen Glows breathe as a soft cloud of their own colours behind a
 * rounded-square portrait. Seen ones settle to a quiet outline.
 */
function Halo({ colors, active, calm, tile = TILE }: { colors: string[]; active: boolean; calm: boolean; tile?: number }) {
  const breathe = useSharedValue(0.5);
  const spin = useSharedValue(0);
  useEffect(() => {
    if (!active || calm) { breathe.value = 0.5; spin.value = 0; return; }
    breathe.value = withRepeat(withTiming(1, { duration: 2600, easing: Easing.inOut(Easing.sin) }), -1, true);
    spin.value = withRepeat(withTiming(1, { duration: 14000, easing: Easing.linear }), -1, false);
    return () => { cancelAnimation(breathe); cancelAnimation(spin); };
  }, [active, breathe, calm, spin]);
  const style = useAnimatedStyle(() => ({ opacity: active ? 0.55 + breathe.value * 0.45 : 0, transform: [{ scale: 0.92 + breathe.value * 0.12 }, { rotate: spin.value * 360 + "deg" }] }));
  const d = tile + 30;
  return <Animated.View pointerEvents="none" style={[styles.halo, { width: d, height: d }, style]}>
    <Svg width={d} height={d}>
      <Defs>
        {colors.slice(0, 3).map((color, index) => <RadialGradient key={index} id={"halo" + index + color.slice(1)} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={color} stopOpacity={0.95} />
          <Stop offset="0.55" stopColor={color} stopOpacity={0.35} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </RadialGradient>)}
      </Defs>
      {colors.slice(0, 3).map((color, index) => {
        const angle = (index / 3) * Math.PI * 2;
        return <Circle key={index} cx={d / 2 + Math.cos(angle) * 9} cy={d / 2 + Math.sin(angle) * 9} r={d / 2.6} fill={"url(#halo" + index + color.slice(1) + ")"} />;
      })}
    </Svg>
  </Animated.View>;
}

function Portrait({ name, avatarUrl, dim, tile = TILE }: { name: string; avatarUrl: string | null; dim?: boolean; tile?: number }) {
  return <View style={[styles.portrait, { width: tile, height: tile, borderRadius: tile * 0.34 }, dim && { opacity: 0.85 }]}>
    {avatarUrl ? <Image source={{ uri: avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} accessibilityIgnoresInvertColors /> : <Text style={[styles.initial, { fontSize: tile * 0.39 }]}>{name.charAt(0).toUpperCase()}</Text>}
  </View>;
}

function UploadRing({ pending, tile = TILE }: { pending: PendingGlow; tile?: number }) {
  const r = tile / 2 + 5;
  const c = 2 * Math.PI * r;
  return <Svg width={r * 2 + 4} height={r * 2 + 4} style={styles.ring} pointerEvents="none">
    <Circle cx={r + 2} cy={r + 2} r={r} stroke="rgba(168,85,247,0.25)" strokeWidth={3} fill="none" />
    <Circle cx={r + 2} cy={r + 2} r={r} stroke={pending.error ? "#EF4444" : pending.previewColor} strokeWidth={3} fill="none" strokeOpacity={pending.phase === "compressing" ? 0.7 : 1} strokeDasharray={c + " " + c} strokeDashoffset={c * (1 - Math.max(0.03, pending.progress))} strokeLinecap="round" transform={"rotate(-90 " + (r + 2) + " " + (r + 2) + ")"} />
  </Svg>;
}

function ageLabel(createdAt: string) {
  const age = glowAge(createdAt);
  return age.unit === "now" ? t("glows.justNow") : t(age.unit === "m" ? "glows.minutesAgo" : "glows.hoursAgo", { n: age.n });
}

function kindLabel(glow: GlowItem) {
  return glow.kind === "photo" ? t("glows.photoLabel") : glow.kind === "video" ? t("glows.videoLabel") : glow.kind === "sketch" ? t("glows.sketchLabel") : t("moments.textLabel");
}

/** One person's latest Glow as a card in the Moments grid: their Glow's own colours, name, what and when. */
function GlowCard({ row, onPress, width, mine = false }: { row: GlowPersonRow; onPress: () => void; width: number; mine?: boolean }) {
  const latest = row.glows[row.glows.length - 1]!;
  const name = mine ? t("glows.yourGlow") : row.person.displayName || row.person.username;
  const palette = bubbleColors(latest.design, 3);
  const id = "gc" + row.person.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12);
  const preview = (latest.design.text || latest.design.caption || "").trim();
  return <PressableScale accessibilityRole="button" accessibilityLabel={t("moments.glowBy", { name }) + ", " + kindLabel(latest) + ", " + ageLabel(latest.createdAt)} pressedScale={0.97} haptic onPress={onPress} style={[styles.card, { width }, row.allSeen && { opacity: 0.78 }]}>
    <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
      <Defs><LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
        <Stop offset="0" stopColor={palette[0] ?? "#A855F7"} />
        <Stop offset="0.55" stopColor={palette[1] ?? "#22D3EE"} />
        <Stop offset="1" stopColor={palette[2] ?? "#FF2D95"} />
      </LinearGradient></Defs>
      <Rect x={0} y={0} width="100%" height="100%" fill={"url(#" + id + ")"} />
    </Svg>
    <View style={styles.cardShade} />
    <View style={styles.cardTop}>
      <View style={styles.cardFace}><Portrait name={name} avatarUrl={row.person.avatarUrl} tile={30} /></View>
      {!row.allSeen ? <View style={styles.cardNew} /> : null}
    </View>
    {preview ? <Text numberOfLines={3} style={styles.cardText} maxFontSizeMultiplier={1.3}>{preview}</Text> : <Ionicons name={latest.kind === "video" ? "play-circle" : latest.kind === "sketch" ? "brush" : "image"} size={30} color="rgba(255,255,255,0.9)" style={{ alignSelf: "center" }} />}
    <View>
      <Text numberOfLines={1} style={styles.cardName} maxFontSizeMultiplier={1.3}>{name}</Text>
      <Text numberOfLines={1} style={styles.cardMeta} maxFontSizeMultiplier={1.3}>{kindLabel(latest)} · {ageLabel(latest.createdAt)}{row.glows.length > 1 ? " · " + row.glows.length : ""}</Text>
    </View>
  </PressableScale>;
}

/**
 * Glows: your Glow first, then contacts with unseen ones leading.
 * - "strip" (Moments): the full strip, plus a grid of everyone's latest Glow when `grid` is set.
 * - "compact" (Inbox): smaller tiles and a "See all" link to Moments, so chats stay the focus.
 * Also feeds the Moments tab badge (a dot while someone has an unseen Glow).
 */
export function GlowsRow({ cookie, profile, refreshKey, variant = "strip", grid = false, onSeeAll, gridWidth }: { cookie: string; profile: SessionUser; refreshKey?: number; variant?: "strip" | "compact"; grid?: boolean; onSeeAll?: () => void; gridWidth?: number }) {
  const colors = useColors();
  const reduce = useReduceMotion();
  const focused = useTabFocused();
  const calm = reduce || !focused;
  const tile = variant === "compact" ? 52 : TILE;
  const [feed, setFeed] = useState<GlowFeed | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [composer, setComposer] = useState(false);
  const [viewing, setViewing] = useState<{ rows: GlowPersonRow[]; start: number } | null>(null);
  const [pending, setPending] = useState(pendingGlow());

  const lastLoad = useRef(0);
  const load = useCallback(async () => {
    lastLoad.current = Date.now();
    try {
      const next = normalizeFeed(await glowsApi.feed());
      setFeed(next);
      setTabBadge("moments", next.people.some((row) => !row.allSeen) ? "dot" : null);
    } catch { /* the strip stays quiet if Glows are unavailable */ }
    finally { setLoaded(true); }
  }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);
  // Opening the tab shows fresh Glows (not only every two minutes or on pull to refresh).
  useEffect(() => {
    if (focused && Date.now() - lastLoad.current > 8_000) void load();
  }, [focused, load]);
  useEffect(() => subscribeGlowsChanged(() => { void load(); }), [load]);
  useEffect(() => subscribePendingGlow(() => setPending(pendingGlow())), []);
  useEffect(() => {
    if (!focused) return;
    const listener = () => setComposer(true);
    composerListeners.add(listener);
    return () => { composerListeners.delete(listener); };
  }, [focused]);
  useEffect(() => {
    const timer = setInterval(() => { if (AppState.currentState === "active") void load(); }, 120_000);
    return () => clearInterval(timer);
  }, [load]);

  const me = profile.displayName || profile.username;
  const mineRow: GlowPersonRow | null = feed?.mine.length ? { person: { id: profile.id, username: profile.username, displayName: profile.displayName, avatarUrl: profile.avatarUrl }, glows: feed.mine, allSeen: true, latestAt: null } : null;
  const people = feed?.people ?? [];
  const meRow = { id: profile.id, username: profile.username, displayName: profile.displayName, avatarUrl: profile.avatarUrl };
  // The Moments grid shows your own Glow first, then your contacts'. It used to list contacts
  // only, so with just your own Glow live it said "No Glows yet".
  const gridRows = momentsGlowRows(feed, meRow);

  function openMine() {
    if (pending?.error) { retryGlowUpload(); return; }
    if (mineRow) setViewing({ rows: [mineRow], start: 0 });
    else setComposer(true);
  }

  const itemWidth = tile + 22;
  const cardWidth = gridWidth ? Math.floor((gridWidth - 12) / 2) : 160;

  return <View style={[styles.wrap, variant === "compact" && { marginBottom: 10 }]}>
    <View style={styles.titleRow}>
      <Ionicons name="sparkles" size={14} color="#A855F7" />
      <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>{t("glows.title")}</Text>
      <Text style={[styles.tagline, { color: colors.muted }]} numberOfLines={1}>{variant === "compact" ? "" : t("glows.tagline")}</Text>
      {onSeeAll ? <Pressable accessibilityRole="button" accessibilityLabel={t("moments.openMoments")} hitSlop={10} onPress={onSeeAll} style={styles.seeAll}>
        <Text style={[styles.seeAllText, { color: colors.purple }]}>{t("moments.seeAll")}</Text>
        <Ionicons name={dirIcon("chevron-forward")} size={13} color={colors.purple} />
      </Pressable> : null}
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
      <Animated.View layout={LinearTransition.duration(260)} style={[styles.item, { width: itemWidth }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={mineRow ? t("glows.yourGlow") : t("glows.addGlow")} onPress={openMine} onLongPress={() => setComposer(true)} style={[styles.tileWrap, { width: tile + 14, height: tile + 14 }]}>
          <Halo tile={tile} colors={mineRow ? bubbleColors(mineRow.glows[mineRow.glows.length - 1]!.design, 3) : ["#A855F7", "#22D3EE", "#FF2D95"]} active={!!mineRow} calm={calm} />
          <Portrait tile={tile} name={me} avatarUrl={profile.avatarUrl} />
          {pending ? <UploadRing tile={tile} key={pending.phase} pending={pending} /> : null}
          <Pressable accessibilityRole="button" accessibilityLabel={t("glows.addGlow")} onPress={() => setComposer(true)} hitSlop={8} style={styles.plus}>
            <Ionicons name={pending?.error ? "refresh" : "add"} size={14} color="#FFFFFF" />
          </Pressable>
        </Pressable>
        <Text style={[styles.label, { color: colors.ink, maxWidth: tile + 20 }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>{pending ? (pending.error ? t("glows.failed").split(".")[0] : t(pending.phase === "compressing" ? "glows.compressing" : "glows.uploading", { percent: Math.round(pending.progress * 100) })) : t("glows.yourGlow")}</Text>
        {pending?.error ? <Pressable accessibilityRole="button" onPress={() => void cancelGlowUpload()}><Text style={styles.cancel}>{t("cancel")}</Text></Pressable> : null}
      </Animated.View>
      {!loaded ? [0, 1, 2, 3].map((index) => <View key={"sk" + index} style={[styles.item, { width: itemWidth }]}>
        <View style={[styles.tileWrap, { width: tile + 14, height: tile + 14 }]}><Skeleton width={tile} height={tile} radius={tile * 0.34} /></View>
        <Skeleton width={tile - 10} height={9} style={{ marginTop: 4 }} />
      </View>) : null}
      {people.map((row, index) => {
        const latest = row.glows[row.glows.length - 1]!;
        const name = row.person.displayName || row.person.username;
        return <Animated.View key={row.person.id} entering={reduce ? undefined : FadeIn.duration(300).delay(index * 40)} layout={LinearTransition.duration(260)} style={[styles.item, { width: itemWidth }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("moments.glowBy", { name })} onPress={() => setViewing({ rows: people, start: index })} style={[styles.tileWrap, { width: tile + 14, height: tile + 14 }]}>
            <Halo tile={tile} colors={bubbleColors(latest.design, 3)} active={!row.allSeen} calm={calm} />
            <View style={[styles.seenOutline, { width: tile + 8, height: tile + 8, borderRadius: (tile + 8) * 0.36, borderColor: row.allSeen ? colors.line : "transparent" }]} />
            <Portrait tile={tile} name={name} avatarUrl={row.person.avatarUrl} dim={row.allSeen} />
          </Pressable>
          <Text style={[styles.label, { maxWidth: tile + 20, color: row.allSeen ? colors.muted : colors.ink }, !row.allSeen && styles.labelStrong]} numberOfLines={1} maxFontSizeMultiplier={1.3}>{name}</Text>
        </Animated.View>;
      })}
    </ScrollView>
    {grid ? <View style={styles.gridWrap}>
      {!loaded ? <SkeletonGroup style={styles.grid}>{[0, 1, 2, 3].map((index) => <Skeleton key={index} width={cardWidth} height={190} radius={22} />)}</SkeletonGroup>
        : gridRows.length ? <>
          <Text accessibilityRole="header" style={[styles.gridTitle, { color: colors.ink }]}>{t("moments.freshGlows")}</Text>
          <View style={styles.grid}>
            {gridRows.map((row, index) => <Animated.View key={row.person.id} entering={reduce ? undefined : FadeIn.duration(280).delay(Math.min(index, 8) * 45)}>
              <GlowCard row={row} mine={row.person.id === profile.id} width={cardWidth} onPress={() => setViewing({ rows: gridRows, start: index })} />
            </Animated.View>)}
          </View>
        </>
        : <View style={[styles.emptyCard, { borderColor: colors.line, backgroundColor: colors.paper }]}>
          <View style={styles.emptyGlow}><Ionicons name="sparkles" size={22} color="#A855F7" /></View>
          <Text style={[styles.emptyTitle, { color: colors.ink }]}>{t("moments.noGlowsTitle")}</Text>
          <Text style={[styles.emptyCopy, { color: colors.muted }]}>{t("moments.noGlowsCopy")}</Text>
          <PressableScale accessibilityRole="button" haptic pressedScale={0.96} onPress={() => setComposer(true)} style={styles.emptyAction}>
            <Ionicons name="add" size={16} color="#FFFFFF" />
            <Text style={styles.emptyActionText}>{t("glows.addGlow")}</Text>
          </PressableScale>
        </View>}
    </View> : null}
    <GlowComposer visible={composer} cookie={cookie} onClose={() => setComposer(false)} />
    {viewing ? <GlowViewer rows={viewing.rows} startPerson={viewing.start} cookie={cookie} myUserId={profile.id} onClose={() => { setViewing(null); void load(); }} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 14, marginHorizontal: -4 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, marginBottom: 4 },
  title: { fontSize: 15, fontWeight: "800", letterSpacing: 0.2 },
  tagline: { fontSize: 12, flexShrink: 1, flex: 1 },
  seeAll: { flexDirection: "row", alignItems: "center", gap: 2, paddingVertical: 4 },
  seeAllText: { fontSize: 12.5, fontWeight: "700" },
  strip: { paddingHorizontal: 4, gap: 6, paddingVertical: 6 },
  item: { width: TILE + 22, alignItems: "center" },
  tileWrap: { width: TILE + 14, height: TILE + 14, alignItems: "center", justifyContent: "center" },
  halo: { position: "absolute" },
  portrait: { width: TILE, height: TILE, borderRadius: TILE * 0.34, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: "#EDE9FE", borderWidth: 2, borderColor: "rgba(255,255,255,0.85)" },
  initial: { fontSize: 24, fontWeight: "800", color: "#6D28D9" },
  seenOutline: { position: "absolute", width: TILE + 8, height: TILE + 8, borderRadius: (TILE + 8) * 0.36, borderWidth: 1.5 },
  ring: { position: "absolute" },
  plus: { position: "absolute", end: 2, bottom: 2, width: 22, height: 22, borderRadius: 11, backgroundColor: "#A855F7", alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#FFFFFF" },
  label: { fontSize: 11, marginTop: 2, maxWidth: TILE + 20 },
  labelStrong: { fontWeight: "700" },
  cancel: { fontSize: 11, color: "#EF4444", fontWeight: "700" },
  gridWrap: { paddingHorizontal: 4, marginTop: 12 },
  gridTitle: { fontSize: 15, fontWeight: "800", marginBottom: 10, marginHorizontal: 4, textAlign: "left" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  card: { height: 200, borderRadius: 22, overflow: "hidden", padding: 12, justifyContent: "space-between" },
  cardShade: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(10,8,25,0.22)" },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  cardFace: { borderRadius: 12, overflow: "hidden" },
  cardNew: { width: 10, height: 10, borderRadius: 5, backgroundColor: "#FFFFFF", shadowColor: "#FFFFFF", shadowOpacity: 0.9, shadowRadius: 6, elevation: 3 },
  cardText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700", lineHeight: 20, textAlign: "left", textShadowColor: "rgba(0,0,0,0.25)", textShadowRadius: 6 },
  cardName: { color: "#FFFFFF", fontSize: 13, fontWeight: "800", textAlign: "left" },
  cardMeta: { color: "rgba(255,255,255,0.85)", fontSize: 11, marginTop: 2, textAlign: "left" },
  emptyCard: { borderWidth: 1, borderRadius: 22, padding: 22, alignItems: "center", gap: 8 },
  emptyGlow: { width: 52, height: 52, borderRadius: 18, backgroundColor: "rgba(168,85,247,0.14)", alignItems: "center", justifyContent: "center", marginBottom: 2 },
  emptyTitle: { fontSize: 16, fontWeight: "800", textAlign: "center" },
  emptyCopy: { fontSize: 13, lineHeight: 19, textAlign: "center" },
  emptyAction: { marginTop: 6, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#A855F7", paddingHorizontal: 16, paddingVertical: 10, borderRadius: 14 },
  emptyActionText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
});
