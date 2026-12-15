import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import React, { useCallback, useEffect, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeIn, LinearTransition, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";
import type { SessionUser } from "./api";
import { GlowComposer } from "./glow-composer";
import { GlowViewer } from "./glow-viewer";
import { glowsApi } from "./glows-api";
import { bubbleColors, type GlowFeed, type GlowPersonRow } from "./glows-model";
import { cancelGlowUpload, pendingGlow, retryGlowUpload, subscribeGlowsChanged, subscribePendingGlow, type PendingGlow } from "./glows-store";
import { useReduceMotion } from "./motion";
import { useColors } from "./theme";
import { t } from "./i18n";

const TILE = 62;

/**
 * A halo instead of a ring: unseen Glows breathe as a soft cloud of their own colours behind a
 * rounded-square portrait. Seen ones settle to a quiet outline.
 */
function Halo({ colors, active, calm }: { colors: string[]; active: boolean; calm: boolean }) {
  const breathe = useSharedValue(0.5);
  const spin = useSharedValue(0);
  useEffect(() => {
    if (!active || calm) { breathe.value = 0.5; spin.value = 0; return; }
    breathe.value = withRepeat(withTiming(1, { duration: 2600, easing: Easing.inOut(Easing.sin) }), -1, true);
    spin.value = withRepeat(withTiming(1, { duration: 14000, easing: Easing.linear }), -1, false);
    return () => { cancelAnimation(breathe); cancelAnimation(spin); };
  }, [active, breathe, calm, spin]);
  const style = useAnimatedStyle(() => ({ opacity: active ? 0.55 + breathe.value * 0.45 : 0, transform: [{ scale: 0.92 + breathe.value * 0.12 }, { rotate: spin.value * 360 + "deg" }] }));
  const d = TILE + 30;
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

function Portrait({ name, avatarUrl, dim }: { name: string; avatarUrl: string | null; dim?: boolean }) {
  return <View style={[styles.portrait, dim && { opacity: 0.85 }]}>
    {avatarUrl ? <Image source={{ uri: avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} /> : <Text style={styles.initial}>{name.charAt(0).toUpperCase()}</Text>}
  </View>;
}

function UploadRing({ pending }: { pending: PendingGlow }) {
  const r = TILE / 2 + 5;
  const c = 2 * Math.PI * r;
  return <Svg width={r * 2 + 4} height={r * 2 + 4} style={styles.ring} pointerEvents="none">
    <Circle cx={r + 2} cy={r + 2} r={r} stroke="rgba(168,85,247,0.25)" strokeWidth={3} fill="none" />
    <Circle cx={r + 2} cy={r + 2} r={r} stroke={pending.error ? "#EF4444" : pending.previewColor} strokeWidth={3} fill="none" strokeOpacity={pending.phase === "compressing" ? 0.7 : 1} strokeDasharray={c + " " + c} strokeDashoffset={c * (1 - Math.max(0.03, pending.progress))} strokeLinecap="round" transform={"rotate(-90 " + (r + 2) + " " + (r + 2) + ")"} />
  </Svg>;
}

/** The Glows strip at the top of Inbox: your Glow first, then contacts with unseen ones leading. */
export function GlowsRow({ cookie, profile, refreshKey }: { cookie: string; profile: SessionUser; refreshKey?: number }) {
  const colors = useColors();
  const calm = useReduceMotion();
  const [feed, setFeed] = useState<GlowFeed | null>(null);
  const [composer, setComposer] = useState(false);
  const [viewing, setViewing] = useState<{ rows: GlowPersonRow[]; start: number } | null>(null);
  const [pending, setPending] = useState(pendingGlow());

  const load = useCallback(async () => {
    try { setFeed(await glowsApi.feed()); } catch { /* the strip stays quiet if Glows are unavailable */ }
  }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useEffect(() => subscribeGlowsChanged(() => { void load(); }), [load]);
  useEffect(() => subscribePendingGlow(() => setPending(pendingGlow())), []);
  useEffect(() => {
    const timer = setInterval(() => { if (AppState.currentState === "active") void load(); }, 120_000);
    return () => clearInterval(timer);
  }, [load]);

  const me = profile.displayName || profile.username;
  const mineRow: GlowPersonRow | null = feed?.mine.length ? { person: { id: profile.id, username: profile.username, displayName: profile.displayName, avatarUrl: profile.avatarUrl }, glows: feed.mine, allSeen: true, latestAt: null } : null;

  function openMine() {
    if (pending?.error) { retryGlowUpload(); return; }
    if (mineRow) setViewing({ rows: [mineRow], start: 0 });
    else setComposer(true);
  }

  return <View style={styles.wrap}>
    <View style={styles.titleRow}>
      <Ionicons name="sparkles" size={14} color="#A855F7" />
      <Text style={[styles.title, { color: colors.ink }]}>{t("glows.title")}</Text>
      <Text style={[styles.tagline, { color: colors.muted }]} numberOfLines={1}>{t("glows.tagline")}</Text>
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
      <Animated.View layout={LinearTransition.duration(260)} style={styles.item}>
        <Pressable accessibilityRole="button" accessibilityLabel={mineRow ? t("glows.yourGlow") : t("glows.addGlow")} onPress={openMine} onLongPress={() => setComposer(true)} style={styles.tileWrap}>
          <Halo colors={mineRow ? bubbleColors(mineRow.glows[mineRow.glows.length - 1]!.design, 3) : ["#A855F7", "#22D3EE", "#FF2D95"]} active={!!mineRow} calm={calm} />
          <Portrait name={me} avatarUrl={profile.avatarUrl} />
          {pending ? <UploadRing key={pending.phase} pending={pending} /> : null}
          <Pressable accessibilityRole="button" accessibilityLabel={t("glows.addGlow")} onPress={() => setComposer(true)} hitSlop={8} style={styles.plus}>
            <Ionicons name={pending?.error ? "refresh" : "add"} size={14} color="#FFFFFF" />
          </Pressable>
        </Pressable>
        <Text style={[styles.label, { color: colors.ink }]} numberOfLines={1}>{pending ? (pending.error ? t("glows.failed").split(".")[0] : t(pending.phase === "compressing" ? "glows.compressing" : "glows.uploading", { percent: Math.round(pending.progress * 100) })) : t("glows.yourGlow")}</Text>
        {pending?.error ? <Pressable accessibilityRole="button" onPress={() => void cancelGlowUpload()}><Text style={styles.cancel}>{t("cancel")}</Text></Pressable> : null}
      </Animated.View>
      {(feed?.people ?? []).map((row, index) => {
        const latest = row.glows[row.glows.length - 1]!;
        const name = row.person.displayName || row.person.username;
        return <Animated.View key={row.person.id} entering={FadeIn.duration(300).delay(index * 40)} layout={LinearTransition.duration(260)} style={styles.item}>
          <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={() => setViewing({ rows: feed!.people, start: index })} style={styles.tileWrap}>
            <Halo colors={bubbleColors(latest.design, 3)} active={!row.allSeen} calm={calm} />
            <View style={[styles.seenOutline, { borderColor: row.allSeen ? colors.line : "transparent" }]} />
            <Portrait name={name} avatarUrl={row.person.avatarUrl} dim={row.allSeen} />
          </Pressable>
          <Text style={[styles.label, { color: row.allSeen ? colors.muted : colors.ink }, !row.allSeen && styles.labelStrong]} numberOfLines={1}>{name}</Text>
        </Animated.View>;
      })}
    </ScrollView>
    <GlowComposer visible={composer} cookie={cookie} onClose={() => setComposer(false)} />
    {viewing ? <GlowViewer rows={viewing.rows} startPerson={viewing.start} cookie={cookie} myUserId={profile.id} onClose={() => { setViewing(null); void load(); }} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 14, marginHorizontal: -4 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, marginBottom: 4 },
  title: { fontSize: 15, fontWeight: "800", letterSpacing: 0.2 },
  tagline: { fontSize: 12, flexShrink: 1 },
  strip: { paddingHorizontal: 4, gap: 6, paddingVertical: 6 },
  item: { width: TILE + 22, alignItems: "center" },
  tileWrap: { width: TILE + 14, height: TILE + 14, alignItems: "center", justifyContent: "center" },
  halo: { position: "absolute" },
  portrait: { width: TILE, height: TILE, borderRadius: TILE * 0.34, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: "#EDE9FE", borderWidth: 2, borderColor: "rgba(255,255,255,0.85)" },
  initial: { fontSize: 24, fontWeight: "800", color: "#6D28D9" },
  seenOutline: { position: "absolute", width: TILE + 8, height: TILE + 8, borderRadius: (TILE + 8) * 0.36, borderWidth: 1.5 },
  ring: { position: "absolute" },
  plus: { position: "absolute", right: 2, bottom: 2, width: 22, height: 22, borderRadius: 11, backgroundColor: "#A855F7", alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#FFFFFF" },
  label: { fontSize: 11, marginTop: 2, maxWidth: TILE + 20 },
  labelStrong: { fontWeight: "700" },
  cancel: { fontSize: 11, color: "#EF4444", fontWeight: "700" },
});
