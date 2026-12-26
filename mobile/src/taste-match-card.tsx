/**
 * Taste Match card + Blend list, shown on another person's music profile and in chat info.
 * Calm, premium UI on existing theme colors; score ring animates with withTiming (no springs).
 */

import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Defs, LinearGradient, Stop } from "react-native-svg";
import { t } from "./i18n";
import type { CopyKey } from "./i18n-en";
import {
  formatTasteReason,
  playableBlendTracks,
  scoreBand,
  tasteMatchApi,
  type BlendTrack,
  type GroupBlendResponse,
  type PairBlendResponse,
  type TasteMatchResponse,
  type TasteReason,
} from "./taste-match-api";
import { BlendPlayerModal, ListenTogetherLauncher } from "./taste-blend-player";
import { useColors, type Palette } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const LABEL_AR: Record<string, string> = {
  Worship: "الترانيم",
  Arabic: "عربي",
  "Lo-Fi & Chill": "لو-فاي وهادئ",
  "Hip-Hop & R&B": "هيب هوب وR&B",
  Electronic: "إلكتروني",
  "Acoustic & Indie": "أكوستيك وإندي",
  "Classical & Piano": "كلاسيكي وبيانو",
  "Jazz & Soul": "جاز وسول",
  Rock: "روك",
  Pop: "بوب",
  "Pop & Mix": "بوب ومنوعات",
  "Sophia Studio": "استوديو صوفيا",
  Uplifting: "مبهج",
  Chill: "هادئ",
  Energetic: "حماسي",
  Emotional: "عاطفي",
  Focused: "تركيز",
  "Night Drive": "قيادة ليلية",
  Balanced: "متوازن",
  Creative: "إبداعي",
};

function isArabic(): boolean {
  // Arabic copy uses the Arabic comma as its list separator.
  return t("tasteMatch.listSep") === "، ";
}

export function translateTasteLabel(label: string): string {
  return isArabic() ? LABEL_AR[label] ?? label : label;
}

export function reasonText(reason: TasteReason): string {
  return formatTasteReason(reason, (key, vars) => t(key as CopyKey, vars), translateTasteLabel);
}

const RING = 112;
const STROKE = 9;
const RADIUS = (RING - STROKE) / 2;
const CIRC = 2 * Math.PI * RADIUS;

export function ScoreRing({ score, colors, caption }: { score: number; colors: Palette; caption?: string }) {
  const progress = useSharedValue(0);
  const shown = useSharedValue(0);
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    progress.value = withTiming(Math.max(0, Math.min(100, score)) / 100, { duration: 1100, easing: EASE });
    shown.value = 0;
    shown.value = withTiming(score, { duration: 1100, easing: EASE });
    const start = Date.now();
    const timer = setInterval(() => {
      const p = Math.min(1, (Date.now() - start) / 1100);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(Math.round(score * eased));
      if (p >= 1) clearInterval(timer);
    }, 40);
    return () => clearInterval(timer);
  }, [progress, score, shown]);

  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: CIRC * (1 - progress.value),
  }));
  const glow = useAnimatedStyle(() => ({ opacity: 0.25 + progress.value * 0.35 }));

  return (
    <View style={{ width: RING, height: RING, alignItems: "center", justifyContent: "center" }}>
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { borderRadius: RING / 2, backgroundColor: colors.lilac },
          glow,
        ]}
      />
      <Svg width={RING} height={RING} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="tasteRing" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={colors.purple} stopOpacity="1" />
            <Stop offset="1" stopColor={colors.purpleDark ?? colors.purple} stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Circle cx={RING / 2} cy={RING / 2} r={RADIUS} stroke={colors.line} strokeWidth={STROKE} fill="none" />
        <AnimatedCircle
          cx={RING / 2}
          cy={RING / 2}
          r={RADIUS}
          stroke="url(#tasteRing)"
          strokeWidth={STROKE}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${CIRC} ${CIRC}`}
          animatedProps={animatedProps}
          transform={`rotate(-90 ${RING / 2} ${RING / 2})`}
        />
      </Svg>
      <Text style={[styles.ringScore, { color: colors.ink }]}>{display}%</Text>
      {caption ? <Text style={[styles.ringCaption, { color: colors.muted }]}>{caption}</Text> : null}
    </View>
  );
}

function BreakdownBars({
  breakdown,
  colors,
}: {
  breakdown: { artists: number | null; tracks: number | null; genres: number | null; moods: number | null };
  colors: Palette;
}) {
  const rows: { key: CopyKey; value: number | null }[] = [
    { key: "tasteMatch.breakdownArtists", value: breakdown.artists },
    { key: "tasteMatch.breakdownSongs", value: breakdown.tracks },
    { key: "tasteMatch.breakdownGenres", value: breakdown.genres },
    { key: "tasteMatch.breakdownMoods", value: breakdown.moods },
  ];
  return (
    <View style={styles.bars}>
      {rows
        .filter((r) => r.value !== null)
        .map((r) => (
          <BreakdownBar key={r.key} label={t(r.key)} value={r.value ?? 0} colors={colors} />
        ))}
    </View>
  );
}

function BreakdownBar({ label, value, colors }: { label: string; value: number; colors: Palette }) {
  const w = useSharedValue(0);
  useEffect(() => {
    w.value = withTiming(Math.max(0, Math.min(100, value)) / 100, { duration: 900, easing: EASE });
  }, [value, w]);
  const style = useAnimatedStyle(() => ({ width: `${w.value * 100}%` }));
  return (
    <View style={styles.barRow}>
      <Text style={[styles.barLabel, { color: colors.muted }]} numberOfLines={1}>
        {label}
      </Text>
      <View style={[styles.barTrack, { backgroundColor: colors.line }]}>
        <Animated.View style={[styles.barFill, { backgroundColor: colors.purple }, style]} />
      </View>
      <Text style={[styles.barValue, { color: colors.ink }]}>{Math.round(value)}%</Text>
    </View>
  );
}

function personName(p: { displayName: string | null; username: string } | null | undefined, fallback = ""): string {
  if (!p) return fallback;
  return p.displayName?.trim() || "@" + p.username;
}

export function BlendList({
  tracks,
  colors,
  sideLabel,
}: {
  tracks: BlendTrack[];
  colors: Palette;
  sideLabel: (track: BlendTrack) => string;
}) {
  return (
    <View style={{ gap: 8 }}>
      {tracks.map((track, idx) => (
        <View key={track.dedupeKey} style={styles.trackRow}>
          <Text style={[styles.trackIndex, { color: colors.muted }]}>{idx + 1}</Text>
          {track.artworkUrl ? (
            <Image source={{ uri: track.artworkUrl }} style={styles.art} contentFit="cover" />
          ) : (
            <View style={[styles.art, { backgroundColor: colors.lilac, alignItems: "center", justifyContent: "center" }]}>
              <Ionicons name="musical-note" size={16} color={colors.purple} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={[styles.trackTitle, { color: track.playable ? colors.ink : colors.muted }]} numberOfLines={1}>
              {track.title}
            </Text>
            <Text style={[styles.trackArtist, { color: colors.muted }]} numberOfLines={1}>
              {track.artist}
              {track.playable ? "" : " · " + t("tasteMatch.notPlayable")}
            </Text>
          </View>
          <View
            style={[
              styles.sidePill,
              { backgroundColor: track.bucket === "shared" ? colors.purple : colors.lilac },
            ]}
          >
            <Text
              style={[styles.sidePillText, { color: track.bucket === "shared" ? "#FFFFFF" : colors.purple }]}
              numberOfLines={1}
            >
              {sideLabel(track)}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

function BlendActions({
  tracks,
  title,
  colors,
  conversationId,
}: {
  tracks: BlendTrack[];
  title: string;
  colors: Palette;
  conversationId?: string;
}) {
  const [playerOpen, setPlayerOpen] = useState(false);
  const [togetherOpen, setTogetherOpen] = useState(false);
  const queue = useMemo(() => playableBlendTracks(tracks), [tracks]);
  if (queue.length === 0) return null;
  return (
    <View style={styles.actions}>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          setPlayerOpen(true);
        }}
        style={[styles.primaryBtn, { backgroundColor: colors.purple }]}
      >
        <Ionicons name="play" size={16} color="#FFFFFF" />
        <Text style={styles.primaryBtnText}>{t("tasteMatch.playBlend")}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          setTogetherOpen(true);
        }}
        style={[styles.secondaryBtn, { borderColor: colors.purple }]}
      >
        <Ionicons name="people" size={16} color={colors.purple} />
        <Text style={[styles.secondaryBtnText, { color: colors.purple }]}>{t("tasteMatch.listenTogether")}</Text>
      </Pressable>
      <BlendPlayerModal visible={playerOpen} tracks={queue} title={title} onClose={() => setPlayerOpen(false)} />
      <ListenTogetherLauncher
        visible={togetherOpen}
        tracks={queue}
        conversationId={conversationId}
        onClose={() => setTogetherOpen(false)}
      />
    </View>
  );
}

/** Taste Match + Blend for another user's music profile. */
export function TasteMatchCard({ userId, name }: { userId: string; name?: string }) {
  const colors = useColors();
  const [match, setMatch] = useState<TasteMatchResponse | null>(null);
  const [blend, setBlend] = useState<PairBlendResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const reveal = useSharedValue(0);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const [m, b] = await Promise.all([tasteMatchApi.match(userId), tasteMatchApi.pairBlend(userId)]);
      setMatch(m);
      setBlend(b);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
      reveal.value = withTiming(1, { duration: 320, easing: EASE });
    }
  }, [reveal, userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const fade = useAnimatedStyle(() => ({ opacity: reveal.value, transform: [{ translateY: (1 - reveal.value) * 8 }] }));

  if (loading && !match) {
    return (
      <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line, alignItems: "center" }]}>
        <ActivityIndicator color={colors.purple} />
      </View>
    );
  }
  if (failed) {
    return (
      <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
        <Text style={{ color: colors.muted }}>{t("tasteMatch.loadFailed")}</Text>
        <Pressable onPress={() => void load()}>
          <Text style={{ color: colors.purple, fontWeight: "700", marginTop: 6 }}>{t("tasteMatch.retry")}</Text>
        </Pressable>
      </View>
    );
  }
  // Profile not visible to the viewer: show nothing (the profile itself explains why).
  if (!match || !match.available) return null;

  const themName = personName(match.them, name ?? "");
  const result = match.match;
  const blendTracks = blend && blend.available && blend.blend ? blend.blend.tracks : [];

  return (
    <Animated.View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }, fade]}>
      <View style={styles.headerRow}>
        <Ionicons name="pulse" size={16} color={colors.purple} />
        <Text style={[styles.heading, { color: colors.ink }]}>{t("tasteMatch.title")}</Text>
      </View>

      {result.status === "ready" ? (
        <>
          <View style={styles.scoreRow}>
            <ScoreRing score={result.score} colors={colors} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[styles.band, { color: colors.purple }]}>
                {t(("tasteMatch.band" + cap(scoreBand(result.score))) as CopyKey)}
              </Text>
              <Text style={[styles.subtitle, { color: colors.muted }]}>
                {t("tasteMatch.subtitle", { name: themName })}
              </Text>
            </View>
          </View>
          <BreakdownBars breakdown={result.breakdown} colors={colors} />
          <Text style={[styles.whyTitle, { color: colors.muted }]}>{t("tasteMatch.whyTitle")}</Text>
          <View style={{ gap: 6 }}>
            {result.reasons.map((reason, i) => (
              <View key={i} style={styles.reasonRow}>
                <View style={[styles.reasonDot, { backgroundColor: colors.purple }]} />
                <Text style={[styles.reasonText, { color: colors.ink }]}>{reasonText(reason)}</Text>
              </View>
            ))}
          </View>
        </>
      ) : (
        <View style={styles.unlock}>
          <View style={[styles.unlockIcon, { borderColor: colors.line }]}>
            <Ionicons name="lock-open-outline" size={22} color={colors.purple} />
          </View>
          <Text style={[styles.unlockTitle, { color: colors.ink }]}>{t("tasteMatch.unlockTitle")}</Text>
          <Text style={[styles.subtitle, { color: colors.muted, textAlign: "center" }]}>
            {result.missing === "you"
              ? t("tasteMatch.unlockYou")
              : result.missing === "them"
                ? t("tasteMatch.unlockThem", { name: themName })
                : t("tasteMatch.unlockBoth")}
          </Text>
        </View>
      )}

      <View style={[styles.divider, { backgroundColor: colors.line }]} />
      <View style={styles.headerRow}>
        <Ionicons name="git-merge-outline" size={16} color={colors.purple} />
        <Text style={[styles.heading, { color: colors.ink }]}>{t("tasteMatch.blendTitle")}</Text>
      </View>
      {blendTracks.length > 0 ? (
        <>
          <Text style={[styles.subtitle, { color: colors.muted }]}>
            {t("tasteMatch.blendSubtitle", { count: blendTracks.length })}
          </Text>
          <BlendActions tracks={blendTracks} title={t("tasteMatch.blendTitle")} colors={colors} />
          <BlendList
            tracks={blendTracks}
            colors={colors}
            sideLabel={(track) =>
              track.side === "shared"
                ? t("tasteMatch.sideShared")
                : track.side === "you"
                  ? t("tasteMatch.sideYou")
                  : t("tasteMatch.sideThem", { name: themName })
            }
          />
        </>
      ) : (
        <Text style={[styles.subtitle, { color: colors.muted }]}>{t("tasteMatch.blendEmpty")}</Text>
      )}
    </Animated.View>
  );
}

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Group Blend + group match summary, shown in group (and direct) chat info. */
export function GroupBlendCard({ conversationId }: { conversationId: string }) {
  const colors = useColors();
  const [data, setData] = useState<GroupBlendResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      setData(await tasteMatchApi.groupBlend(conversationId));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const isGroup = data?.conversationType !== "DIRECT";
  const title = isGroup ? t("tasteMatch.groupTitle") : t("tasteMatch.directBlendTitle");

  return (
    <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
      <View style={styles.headerRow}>
        <Ionicons name="people-circle-outline" size={17} color={colors.purple} />
        <Text style={[styles.heading, { color: colors.ink }]}>{title}</Text>
      </View>
      {loading && !data ? <ActivityIndicator color={colors.purple} /> : null}
      {failed ? (
        <Pressable onPress={() => void load()}>
          <Text style={{ color: colors.muted }}>{t("tasteMatch.loadFailed")}</Text>
          <Text style={{ color: colors.purple, fontWeight: "700" }}>{t("tasteMatch.retry")}</Text>
        </Pressable>
      ) : null}
      {data ? (
        <>
          <Text style={[styles.subtitle, { color: colors.muted }]}>{t("tasteMatch.groupSubtitle")}</Text>
          {isGroup ? (
            <View style={{ gap: 2 }}>
              <Text style={[styles.included, { color: colors.ink }]}>
                {t("tasteMatch.included", { included: data.includedCount, total: data.memberCount })}
              </Text>
              {data.includedCount < data.memberCount ? (
                <Text style={[styles.includedHint, { color: colors.muted }]}>{t("tasteMatch.includedHint")}</Text>
              ) : null}
            </View>
          ) : null}
          {data.match.status === "ready" ? (
            <View style={styles.scoreRow}>
              <ScoreRing score={data.match.score} colors={colors} caption={t("tasteMatch.groupScore")} />
              <View style={{ flex: 1, gap: 6 }}>
                {data.match.reasons.map((reason, i) => (
                  <View key={i} style={styles.reasonRow}>
                    <View style={[styles.reasonDot, { backgroundColor: colors.purple }]} />
                    <Text style={[styles.reasonText, { color: colors.ink }]}>{reasonText(reason)}</Text>
                  </View>
                ))}
                {isGroup && data.match.closestPair?.a && data.match.closestPair.b ? (
                  <Text style={[styles.includedHint, { color: colors.muted }]}>
                    {t("tasteMatch.closestPair", {
                      a: personName(data.match.closestPair.a),
                      b: personName(data.match.closestPair.b),
                      score: data.match.closestPair.score,
                    })}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : (
            <Text style={[styles.subtitle, { color: colors.muted }]}>{t("tasteMatch.groupUnlock")}</Text>
          )}
          {data.blend && data.blend.tracks.length > 0 ? (
            <>
              <BlendActions tracks={data.blend.tracks} title={title} colors={colors} conversationId={conversationId} />
              <BlendList
                tracks={data.blend.tracks}
                colors={colors}
                sideLabel={(track) =>
                  track.bucket === "shared"
                    ? t("tasteMatch.sideShared")
                    : t("tasteMatch.sideMember", { name: personName(track.contributor) })
                }
              />
            </>
          ) : (
            <Text style={[styles.subtitle, { color: colors.muted }]}>{t("tasteMatch.groupEmpty")}</Text>
          )}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, borderWidth: 1, padding: 16, gap: 12, marginTop: 12 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  heading: { fontSize: 16, fontWeight: "800", letterSpacing: 0.2 },
  scoreRow: { flexDirection: "row", alignItems: "center", gap: 16 },
  ringScore: { fontSize: 26, fontWeight: "800", fontVariant: ["tabular-nums"] },
  ringCaption: { fontSize: 10, fontWeight: "600", marginTop: -2 },
  band: { fontSize: 15, fontWeight: "800" },
  subtitle: { fontSize: 12.5, lineHeight: 18 },
  bars: { gap: 6 },
  barRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  barLabel: { width: 62, fontSize: 11.5, fontWeight: "600" },
  barTrack: { flex: 1, height: 5, borderRadius: 3, overflow: "hidden" },
  barValue: { width: 34, fontSize: 11, fontWeight: "700", textAlign: "right" },
  barFill: { height: 5, borderRadius: 3 },
  whyTitle: { fontSize: 11, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.8 },
  reasonRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  reasonDot: { width: 6, height: 6, borderRadius: 3, marginTop: 6 },
  reasonText: { flex: 1, fontSize: 13.5, lineHeight: 19 },
  unlock: { alignItems: "center", gap: 6, paddingVertical: 8 },
  unlockIcon: { width: 48, height: 48, borderRadius: 24, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  unlockTitle: { fontSize: 15, fontWeight: "800", textAlign: "center" },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 2 },
  actions: { flexDirection: "row", gap: 10 },
  primaryBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 11, borderRadius: 14 },
  primaryBtnText: { color: "#FFFFFF", fontWeight: "800", fontSize: 13.5 },
  secondaryBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 11, borderRadius: 14, borderWidth: 1.5 },
  secondaryBtnText: { fontWeight: "800", fontSize: 13.5 },
  trackRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  trackIndex: { width: 18, fontSize: 12, fontWeight: "700", textAlign: "center" },
  art: { width: 40, height: 40, borderRadius: 10 },
  trackTitle: { fontSize: 13.5, fontWeight: "700" },
  trackArtist: { fontSize: 12, marginTop: 1 },
  sidePill: { maxWidth: 96, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999 },
  sidePillText: { fontSize: 10.5, fontWeight: "700" },
  included: { fontSize: 13, fontWeight: "700" },
  includedHint: { fontSize: 11.5, lineHeight: 16 },
});
