/**
 * Full-screen cinematic Weekly & Yearly Music Recap story sequence.
 * Uses smooth withTiming transitions (no springs/wiggle), existing theme colors,
 * and react-native-view-shot + expo-sharing / Glows upload for image sharing.
 */

import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import ViewShot from "react-native-view-shot";

type ViewShotHandle = React.ComponentRef<typeof ViewShot>;
import { DEFAULT_GLOW_DESIGN } from "./glows-model";
import { glowsApi } from "./glows-api";
import { localFileSize, uploadGlowMedia } from "./glows-upload";
import { t } from "./i18n";
import {
  musicProfileApi,
  type WeeklyRecap,
  type YearlyRecap,
} from "./music-profile-api";
import { useColors, type Palette } from "./theme";

const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
const SLIDE_DURATION_MS = 6500;

export type RecapMode = { kind: "weekly" } | { kind: "yearly"; year?: number };

type LoadedRecap =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "locked"; unlocksAt: string }
  | { status: "empty" }
  | { status: "ready"; data: WeeklyRecap | Extract<YearlyRecap, { available: true }> };

type SlideId =
  | "intro"
  | "top_artist"
  | "top_songs"
  | "streak"
  | "taste"
  | "social"
  | "summary";

function ProgressSegment({
  index,
  activeIndex,
  paused,
  durationMs,
  onComplete,
}: {
  index: number;
  activeIndex: number;
  paused: boolean;
  durationMs: number;
  onComplete: () => void;
}) {
  const fill = useSharedValue(index < activeIndex ? 1 : 0);

  useEffect(() => {
    if (index < activeIndex) {
      cancelAnimation(fill);
      fill.value = 1;
      return;
    }
    if (index > activeIndex) {
      cancelAnimation(fill);
      fill.value = 0;
      return;
    }
    if (paused) {
      cancelAnimation(fill);
      return;
    }
    fill.value = 0;
    fill.value = withTiming(1, { duration: durationMs, easing: Easing.linear });
    const timer = setTimeout(onComplete, durationMs);
    return () => {
      clearTimeout(timer);
      cancelAnimation(fill);
    };
  }, [activeIndex, durationMs, fill, index, onComplete, paused]);

  const barStyle = useAnimatedStyle(() => ({
    width: `${Math.round(fill.value * 100)}%`,
  }));

  return (
    <View style={styles.progressTrack}>
      <Animated.View style={[styles.progressFill, barStyle]} />
    </View>
  );
}

function AmbientBackdrop({ colors, variant }: { colors: Palette; variant: number }) {
  const cx1 = variant % 2 === 0 ? 60 : 240;
  const cx2 = variant % 2 === 0 ? 250 : 70;
  return (
    <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="xMidYMid slice" viewBox="0 0 300 600">
      <Defs>
        <LinearGradient id="recapBg" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#0E0B1A" stopOpacity="1" />
          <Stop offset="0.55" stopColor={colors.purpleDark} stopOpacity="0.88" />
          <Stop offset="1" stopColor="#090812" stopOpacity="1" />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="300" height="600" fill="url(#recapBg)" />
      <Circle cx={cx1} cy="120" r="140" fill={colors.purple} opacity="0.22" />
      <Circle cx={cx2} cy="470" r="160" fill={colors.lilac2} opacity="0.14" />
    </Svg>
  );
}

export function MusicRecapStoryModal({
  visible,
  mode,
  onClose,
}: {
  visible: boolean;
  mode: RecapMode | null;
  onClose: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [loaded, setLoaded] = useState<LoadedRecap>({ status: "loading" });
  const [slideIndex, setSlideIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [sharingState, setSharingState] = useState<"idle" | "glow" | "sheet" | "done" | "error">("idle");
  const cardRef = useRef<ViewShotHandle | null>(null);

  const slideOpacity = useSharedValue(0);
  const slideShift = useSharedValue(18);

  useEffect(() => {
    if (!visible || !mode) return;
    let alive = true;
    setLoaded({ status: "loading" });
    setSlideIndex(0);
    setSharingState("idle");

    const load = async () => {
      try {
        if (mode.kind === "weekly") {
          const res = await musicProfileApi.weeklyRecap();
          if (!alive) return;
          if (res.recap.totalPlays === 0) {
            setLoaded({ status: "empty" });
          } else {
            setLoaded({ status: "ready", data: res.recap });
          }
        } else {
          const res = await musicProfileApi.yearlyRecap(mode.year);
          if (!alive) return;
          if (!res.recap.available) {
            setLoaded({ status: "locked", unlocksAt: res.recap.unlocksAt });
          } else if (res.recap.totalPlays === 0) {
            setLoaded({ status: "empty" });
          } else {
            setLoaded({ status: "ready", data: res.recap });
          }
        }
      } catch (err) {
        if (!alive) return;
        setLoaded({
          status: "error",
          message: err instanceof Error ? err.message : t("musicRecap.shareFailed"),
        });
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [visible, mode]);

  const slides = useMemo<SlideId[]>(() => {
    if (loaded.status !== "ready") return [];
    const data = loaded.data;
    const list: SlideId[] = ["intro"];
    if (data.topArtists.length > 0) list.push("top_artist");
    if (data.topSongs.length > 0) list.push("top_songs");
    list.push("streak");
    list.push("taste");
    if (data.mostSharedFriend) list.push("social");
    list.push("summary");
    return list;
  }, [loaded]);

  const currentSlide = slides[slideIndex] ?? "intro";

  useEffect(() => {
    slideOpacity.value = 0;
    slideShift.value = 18;
    slideOpacity.value = withTiming(1, { duration: 360, easing: EASE_OUT });
    slideShift.value = withTiming(0, { duration: 360, easing: EASE_OUT });
  }, [slideIndex, loaded.status, slideOpacity, slideShift]);

  const contentAnim = useAnimatedStyle(() => ({
    opacity: slideOpacity.value,
    transform: [{ translateY: slideShift.value }],
  }));

  const goNext = useCallback(() => {
    if (slides.length === 0) return;
    if (slideIndex < slides.length - 1) {
      setSlideIndex((i) => i + 1);
    } else {
      setPaused(true);
    }
  }, [slideIndex, slides.length]);

  const goPrev = useCallback(() => {
    if (slideIndex > 0) {
      setSlideIndex((i) => i - 1);
    }
  }, [slideIndex]);

  const captureSummaryImage = useCallback(async (): Promise<string> => {
    if (!cardRef.current?.capture) throw new Error("Summary card not ready");
    return cardRef.current.capture();
  }, []);

  const handleShareSheet = useCallback(async () => {
    if (sharingState === "glow" || sharingState === "sheet") return;
    setSharingState("sheet");
    setPaused(true);
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const uri = await captureSummaryImage();
      const canShare = await Sharing.isAvailableAsync();
      if (!canShare) throw new Error("Sharing unavailable");
      await Sharing.shareAsync(uri, {
        mimeType: "image/png",
        dialogTitle: t("musicRecap.summaryTag"),
      });
      setSharingState("idle");
    } catch {
      setSharingState("error");
    }
  }, [captureSummaryImage, sharingState]);

  const handleShareToGlows = useCallback(async () => {
    if (sharingState === "glow" || sharingState === "sheet") return;
    setSharingState("glow");
    setPaused(true);
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      const uri = await captureSummaryImage();
      const byteSize = localFileSize(uri);
      if (!byteSize) throw new Error("Could not read image");
      const created = await glowsApi.create({
        kind: "photo",
        audience: "contacts",
        customUserIds: [],
        design: DEFAULT_GLOW_DESIGN,
        media: { mime: "image/png", byteSize },
      });
      await uploadGlowMedia(created.glow.id, created.upload, uri, () => undefined);
      setSharingState("done");
    } catch {
      setSharingState("error");
    }
  }, [captureSummaryImage, sharingState]);

  if (!visible || !mode) return null;

  return (
    <Modal visible={visible} animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <View style={styles.root}>
        <AmbientBackdrop colors={colors} variant={slideIndex} />

        {/* Top progress bars & close */}
        <View style={[styles.topChrome, { paddingTop: insets.top + 10 }]}>
          {slides.length > 0 ? (
            <View style={styles.progressRow}>
              {slides.map((s, idx) => (
                <ProgressSegment
                  key={s}
                  index={idx}
                  activeIndex={slideIndex}
                  paused={paused || currentSlide === "summary"}
                  durationMs={SLIDE_DURATION_MS}
                  onComplete={goNext}
                />
              ))}
            </View>
          ) : null}
          <View style={styles.headerRow}>
            <View style={styles.brandBadge}>
              <Ionicons name="sparkles" size={13} color="#FFFFFF" />
              <Text style={styles.brandText}>SOPHIA</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("musicRecap.close")}
              onPress={onClose}
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={20} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>

        {/* Tap zones for prev/next (disabled on summary slide so share buttons work cleanly) */}
        {loaded.status === "ready" && currentSlide !== "summary" ? (
          <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
            <View style={styles.tapZones}>
              <Pressable
                style={{ width: width * 0.32, height: "100%" }}
                onPress={goPrev}
                onPressIn={() => setPaused(true)}
                onPressOut={() => setPaused(false)}
              />
              <Pressable
                style={{ width: width * 0.68, height: "100%" }}
                onPress={goNext}
                onPressIn={() => setPaused(true)}
                onPressOut={() => setPaused(false)}
              />
            </View>
          </View>
        ) : null}

        {/* Slide Content */}
        <View style={[styles.stage, { paddingBottom: insets.bottom + 24 }]}>
          {loaded.status === "loading" ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color="#FFFFFF" />
              <Text style={styles.subtleText}>{t("musicRecap.loading")}</Text>
            </View>
          ) : loaded.status === "empty" ? (
            <View style={styles.centerBox}>
              <Ionicons name="musical-notes-outline" size={44} color="rgba(255,255,255,0.75)" />
              <Text style={styles.emptyText}>{t("musicRecap.empty")}</Text>
            </View>
          ) : loaded.status === "locked" ? (
            <View style={styles.centerBox}>
              <Ionicons name="lock-closed-outline" size={42} color="rgba(255,255,255,0.75)" />
              <Text style={styles.emptyText}>{t("musicRecap.lockedUntilDec")}</Text>
            </View>
          ) : loaded.status === "error" ? (
            <View style={styles.centerBox}>
              <Ionicons name="alert-circle-outline" size={42} color="#FCA5A5" />
              <Text style={styles.emptyText}>{loaded.message}</Text>
            </View>
          ) : (
            <Animated.View style={[styles.slideWrap, contentAnim]}>
              {renderSlide(currentSlide, loaded.data, colors, cardRef)}
              {currentSlide === "summary" ? (
                <View style={styles.shareBar}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void handleShareToGlows()}
                    style={[styles.sharePrimary, { backgroundColor: colors.purple }]}
                  >
                    {sharingState === "glow" ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Ionicons name="sunny-outline" size={18} color="#FFFFFF" />
                    )}
                    <Text style={styles.sharePrimaryText}>
                      {sharingState === "done" ? t("musicRecap.sharedToGlows") : t("musicRecap.shareToGlows")}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void handleShareSheet()}
                    style={styles.shareSecondary}
                  >
                    {sharingState === "sheet" ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Ionicons name="share-outline" size={18} color="#FFFFFF" />
                    )}
                    <Text style={styles.shareSecondaryText}>{t("musicRecap.shareImage")}</Text>
                  </Pressable>
                </View>
              ) : null}
              {sharingState === "error" ? (
                <Text style={styles.errorText}>{t("musicRecap.shareFailed")}</Text>
              ) : null}
            </Animated.View>
          )}
        </View>
      </View>
    </Modal>
  );
}

function renderSlide(
  slide: SlideId,
  data: WeeklyRecap | Extract<YearlyRecap, { available: true }>,
  colors: Palette,
  cardRef: React.RefObject<ViewShotHandle | null>,
) {
  const isYearly = data.kind === "yearly";

  if (slide === "intro") {
    return (
      <View style={styles.slideCard}>
        <Text style={styles.tag}>
          {isYearly
            ? t("musicRecap.introTagYearly", { year: data.year })
            : t("musicRecap.introTagWeekly")}
        </Text>
        <Text style={styles.heroNumber}>{data.totalMinutes}</Text>
        <Text style={styles.heroLabel}>{t("musicRecap.minutesListened")}</Text>
        <View style={styles.pillRow}>
          <View style={styles.glassPill}>
            <Text style={styles.glassPillText}>
              {t("musicRecap.tracksExplored", { plays: data.totalPlays, tracks: data.uniqueTracks })}
            </Text>
          </View>
        </View>
      </View>
    );
  }

  if (slide === "top_artist") {
    const artist = data.topArtists[0]!;
    return (
      <View style={styles.slideCard}>
        <Text style={styles.tag}>{t("musicRecap.topArtistTag")}</Text>
        <View style={[styles.artistOrb, { borderColor: colors.purple }]}>
          <Ionicons name="mic-outline" size={44} color="#FFFFFF" />
        </View>
        <Text style={styles.bigTitle} numberOfLines={2}>
          {artist.artist}
        </Text>
        <Text style={styles.subCaption}>
          {t("musicProfile.plays", { count: artist.playCount })} ·{" "}
          {t("musicProfile.minutes", { count: Math.max(1, Math.round(artist.totalPlayedMs / 60_000)) })}
        </Text>
        {artist.topTrackTitle ? (
          <View style={[styles.glassPill, { marginTop: 18 }]}>
            <Text style={styles.glassPillText} numberOfLines={1}>
              ♪ {artist.topTrackTitle}
            </Text>
          </View>
        ) : null}
      </View>
    );
  }

  if (slide === "top_songs") {
    const maxPlays = Math.max(1, data.topSongs[0]?.playCount ?? 1);
    return (
      <View style={styles.slideCard}>
        <Text style={styles.tag}>{t("musicRecap.topSongsTag")}</Text>
        <View style={styles.listStack}>
          {data.topSongs.slice(0, 5).map((song, idx) => (
            <View key={song.trackKey} style={styles.songRow}>
              <Text style={styles.rankNum}>{idx + 1}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.songTitle} numberOfLines={1}>
                  {song.title}
                </Text>
                <Text style={styles.songArtist} numberOfLines={1}>
                  {song.artist}
                </Text>
                <View style={styles.miniBarBg}>
                  <View
                    style={[
                      styles.miniBarFill,
                      {
                        width: `${Math.max(12, Math.round((song.playCount / maxPlays) * 100))}%`,
                        backgroundColor: colors.purple,
                      },
                    ]}
                  />
                </View>
              </View>
              <Text style={styles.playBadge}>{song.playCount}×</Text>
            </View>
          ))}
        </View>
      </View>
    );
  }

  if (slide === "streak") {
    return (
      <View style={styles.slideCard}>
        <Text style={styles.tag}>{t("musicRecap.streakTag")}</Text>
        <View style={styles.dualStatRow}>
          <View style={styles.statBox}>
            <Text style={styles.statBig}>{data.streak.currentDays}d</Text>
            <Text style={styles.statSmall}>{t("musicRecap.currentStreakLabel")}</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statBig}>{data.streak.longestDays}d</Text>
            <Text style={styles.statSmall}>{t("musicRecap.longestStreakLabel")}</Text>
          </View>
        </View>
        {!isYearly && data.peakDay ? (
          <View style={[styles.glassPill, { marginTop: 22 }]}>
            <Text style={styles.glassPillText}>
              {t("musicRecap.peakDayLabel", { day: data.peakDay })}
            </Text>
          </View>
        ) : null}
      </View>
    );
  }

  if (slide === "taste") {
    return (
      <View style={styles.slideCard}>
        <Text style={styles.tag}>
          {isYearly ? t("musicRecap.evolutionTag") : t("musicRecap.tasteTag")}
        </Text>
        {data.taste.topVibe ? <Text style={styles.bigTitle}>{data.taste.topVibe}</Text> : null}

        {isYearly && data.firstSongOfYear ? (
          <View style={styles.firstSongBox}>
            <Text style={styles.firstSongTag}>
              {t("musicRecap.firstSongLabel", { year: data.year })}
            </Text>
            <Text style={styles.songTitle} numberOfLines={1}>
              {data.firstSongOfYear.title}
            </Text>
            <Text style={styles.songArtist} numberOfLines={1}>
              {data.firstSongOfYear.artist}
            </Text>
          </View>
        ) : null}

        {isYearly ? (
          <View style={styles.quarterGrid}>
            {data.tasteEvolution.map((q) => (
              <View key={q.quarter} style={styles.quarterCard}>
                <Text style={styles.quarterLabel}>{q.quarter}</Text>
                <Text style={styles.quarterGenre} numberOfLines={1}>
                  {q.topGenre ?? "—"}
                </Text>
                <Text style={styles.quarterMin}>{t("musicProfile.minutes", { count: q.minutes })}</Text>
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.listStack}>
            {data.taste.genres.slice(0, 4).map((g) => (
              <View key={g.label} style={styles.genreRow}>
                <Text style={styles.songTitle}>{g.label}</Text>
                <Text style={styles.playBadge}>{g.percent}%</Text>
              </View>
            ))}
          </View>
        )}
      </View>
    );
  }

  if (slide === "social" && data.mostSharedFriend) {
    const friend = data.mostSharedFriend;
    return (
      <View style={styles.slideCard}>
        <Text style={styles.tag}>{t("musicRecap.socialTag")}</Text>
        <View style={[styles.artistOrb, { borderColor: colors.green }]}>
          <Ionicons name="people-outline" size={42} color="#FFFFFF" />
        </View>
        <Text style={styles.subCaption}>{t("musicRecap.mostSharedFriend")}</Text>
        <Text style={styles.bigTitle}>{friend.displayName || friend.username}</Text>
        <View style={[styles.glassPill, { marginTop: 14 }]}>
          <Text style={styles.glassPillText}>
            {t("musicRecap.sharedCount", { count: friend.shareCount })}
          </Text>
        </View>
      </View>
    );
  }

  // Shareable Summary Card
  return (
    <ViewShot ref={cardRef} options={{ format: "png", quality: 0.96, result: "tmpfile" }} style={styles.summaryCard}>
      <View style={styles.summaryHeader}>
        <Text style={styles.summaryTag}>{t("musicRecap.summaryTag")}</Text>
        <Text style={styles.summaryPeriod}>
          {isYearly ? String(data.year) : data.weekKey}
        </Text>
      </View>

      <View style={styles.summaryMetrics}>
        <View>
          <Text style={styles.summaryBig}>{data.totalMinutes}</Text>
          <Text style={styles.summaryLabel}>{t("musicRecap.minutesListened")}</Text>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={styles.summaryBig}>{data.streak.longestDays}d</Text>
          <Text style={styles.summaryLabel}>{t("musicRecap.longestStreakLabel")}</Text>
        </View>
      </View>

      {data.topArtists[0] ? (
        <View style={styles.summaryBlock}>
          <Text style={styles.summaryBlockTag}>{t("musicRecap.topArtistTag")}</Text>
          <Text style={styles.summaryArtist} numberOfLines={1}>
            {data.topArtists[0].artist}
          </Text>
        </View>
      ) : null}

      {data.topSongs.length > 0 ? (
        <View style={styles.summaryBlock}>
          <Text style={styles.summaryBlockTag}>{t("musicRecap.topSongsTag")}</Text>
          {data.topSongs.slice(0, 3).map((s, idx) => (
            <Text key={s.trackKey} style={styles.summaryTrack} numberOfLines={1}>
              {idx + 1}. {s.title} — {s.artist}
            </Text>
          ))}
        </View>
      ) : null}

      {data.taste.topVibe ? (
        <View style={[styles.summaryVibe, { borderColor: colors.purple }]}>
          <Text style={styles.summaryVibeText}>{data.taste.topVibe}</Text>
        </View>
      ) : null}
    </ViewShot>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0E0B1A" },
  topChrome: { paddingHorizontal: 16, zIndex: 10 },
  progressRow: { flexDirection: "row", gap: 5, marginBottom: 12 },
  progressTrack: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.22)",
    overflow: "hidden",
  },
  progressFill: { height: "100%", backgroundColor: "#FFFFFF", borderRadius: 2 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  brandBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  brandText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700", letterSpacing: 1.4 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(255,255,255,0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  tapZones: { flex: 1, flexDirection: "row" },
  stage: { flex: 1, justifyContent: "center", paddingHorizontal: 22 },
  centerBox: { alignItems: "center", gap: 14 },
  subtleText: { color: "rgba(255,255,255,0.8)", fontSize: 15 },
  emptyText: { color: "#FFFFFF", fontSize: 16, textAlign: "center", lineHeight: 23, maxWidth: 280 },
  slideWrap: { width: "100%" },
  slideCard: { alignItems: "center", width: "100%" },
  tag: {
    color: "rgba(255,255,255,0.72)",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 2,
    marginBottom: 14,
  },
  heroNumber: { color: "#FFFFFF", fontSize: 74, fontWeight: "800", letterSpacing: -2 },
  heroLabel: { color: "rgba(255,255,255,0.85)", fontSize: 18, fontWeight: "500", marginTop: 4 },
  bigTitle: { color: "#FFFFFF", fontSize: 30, fontWeight: "800", textAlign: "center", marginTop: 8 },
  subCaption: { color: "rgba(255,255,255,0.75)", fontSize: 14, marginTop: 8 },
  pillRow: { marginTop: 22 },
  glassPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.13)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
  },
  glassPillText: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
  artistOrb: {
    width: 104,
    height: 104,
    borderRadius: 52,
    borderWidth: 2,
    backgroundColor: "rgba(255,255,255,0.1)",
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 14,
  },
  listStack: { width: "100%", gap: 12, marginTop: 10 },
  songRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.09)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  rankNum: { color: "rgba(255,255,255,0.65)", fontSize: 16, fontWeight: "800", width: 20, textAlign: "center" },
  songTitle: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  songArtist: { color: "rgba(255,255,255,0.68)", fontSize: 12, marginTop: 2 },
  miniBarBg: { height: 4, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.14)", marginTop: 7, overflow: "hidden" },
  miniBarFill: { height: "100%", borderRadius: 2 },
  playBadge: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  dualStatRow: { flexDirection: "row", gap: 14, width: "100%", marginTop: 10 },
  statBox: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 24,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.1)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.15)",
  },
  statBig: { color: "#FFFFFF", fontSize: 40, fontWeight: "800" },
  statSmall: { color: "rgba(255,255,255,0.72)", fontSize: 13, marginTop: 6 },
  firstSongBox: {
    width: "100%",
    padding: 14,
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.1)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    marginTop: 16,
  },
  firstSongTag: { color: "rgba(255,255,255,0.65)", fontSize: 11, fontWeight: "700", letterSpacing: 1, marginBottom: 4 },
  quarterGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, width: "100%", marginTop: 16 },
  quarterCard: {
    width: "48%",
    padding: 12,
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.09)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.13)",
  },
  quarterLabel: { color: "rgba(255,255,255,0.6)", fontSize: 11, fontWeight: "800" },
  quarterGenre: { color: "#FFFFFF", fontSize: 14, fontWeight: "700", marginTop: 4 },
  quarterMin: { color: "rgba(255,255,255,0.7)", fontSize: 12, marginTop: 2 },
  genreRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.09)",
  },
  summaryCard: {
    width: "100%",
    borderRadius: 24,
    padding: 20,
    backgroundColor: "#141126",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    gap: 16,
  },
  summaryHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  summaryTag: { color: "rgba(255,255,255,0.7)", fontSize: 11, fontWeight: "800", letterSpacing: 1.6 },
  summaryPeriod: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  summaryMetrics: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 },
  summaryBig: { color: "#FFFFFF", fontSize: 34, fontWeight: "800" },
  summaryLabel: { color: "rgba(255,255,255,0.68)", fontSize: 12 },
  summaryBlock: { gap: 4 },
  summaryBlockTag: { color: "rgba(255,255,255,0.58)", fontSize: 10, fontWeight: "700", letterSpacing: 1.4 },
  summaryArtist: { color: "#FFFFFF", fontSize: 20, fontWeight: "800" },
  summaryTrack: { color: "rgba(255,255,255,0.9)", fontSize: 13, fontWeight: "600", marginTop: 2 },
  summaryVibe: {
    alignSelf: "flex-start",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  summaryVibeText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  shareBar: { flexDirection: "row", gap: 10, marginTop: 18 },
  sharePrimary: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    borderRadius: 16,
  },
  sharePrimaryText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  shareSecondary: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.14)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
  },
  shareSecondaryText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  errorText: { color: "#FCA5A5", fontSize: 13, textAlign: "center", marginTop: 10 },
});
