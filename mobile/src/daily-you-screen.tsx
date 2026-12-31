/**
 * Daily You — calm, editorial daily life lessons rotating across Work, Family, Faith,
 * Character, Health, Money, Friendships & Mind, each paired with a photorealistic picture.
 *
 * Uses existing app theme colors (light & dark), GlassOrbs texture from chat-glass.tsx,
 * and smooth withTiming transitions only (no springs).
 */
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GlassOrbs, chatGlassTokens } from "./chat-glass";
import { withAlpha } from "./color";
import {
  dailyYouApi,
  formatDailyDayLabel,
  formatDailyShareText,
  mergeDailyHistory,
  resolveDailyImageSource,
  type DailyCategoryPill,
  type DailyLesson,
  type DailyYouLanguage,
} from "./daily-you-api";
import { appLocale, isRTL, t } from "./i18n";
import { useReduceMotion } from "./motion";
import { useColors } from "./theme";

const TIMING_EASE = Easing.out(Easing.cubic);

function currentDailyLang(): DailyYouLanguage {
  return appLocale().startsWith("ar") ? "ar" : "en";
}

function safeIconName(name: string): keyof typeof Ionicons.glyphMap {
  if (name in Ionicons.glyphMap) return name as keyof typeof Ionicons.glyphMap;
  return "sparkles-outline";
}

export function DailyYouScreen({ cookie }: { cookie: string }) {
  const colors = useColors();
  const dark = colors.scheme === "dark";
  const glass = useMemo(() => chatGlassTokens(colors.scheme), [colors.scheme]);
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const rtl = isRTL();
  const lang = currentDailyLang();

  const [todayLesson, setTodayLesson] = useState<DailyLesson | null>(null);
  const [selectedLesson, setSelectedLesson] = useState<DailyLesson | null>(null);
  const [categories, setCategories] = useState<DailyCategoryPill[]>([]);
  const [history, setHistory] = useState<DailyLesson[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Smooth withTiming entrance & card swap opacity (no springs)
  const cardOpacity = useSharedValue(0);
  const cardOffsetY = useSharedValue(10);

  const animateCardIn = useCallback(() => {
    if (reduceMotion) {
      cardOpacity.value = 1;
      cardOffsetY.value = 0;
      return;
    }
    cardOpacity.value = 0;
    cardOffsetY.value = 10;
    cardOpacity.value = withTiming(1, { duration: 280, easing: TIMING_EASE });
    cardOffsetY.value = withTiming(0, { duration: 300, easing: TIMING_EASE });
  }, [cardOpacity, cardOffsetY, reduceMotion]);

  const cardAnimStyle = useAnimatedStyle(() => ({
    opacity: cardOpacity.value,
    transform: [{ translateY: cardOffsetY.value }],
  }));

  const loadAll = useCallback(
    async (opts: { isRefresh?: boolean } = {}) => {
      if (opts.isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const [todayRes, historyRes] = await Promise.all([
          dailyYouApi.getToday(cookie, lang),
          dailyYouApi.getHistory(cookie, lang, { limit: 14 }).catch(() => ({ items: [], nextCursor: null })),
        ]);
        setTodayLesson(todayRes.lesson);
        setSelectedLesson((prev) => {
          if (!prev || prev.id === todayRes.lesson.id) return todayRes.lesson;
          const updatedArchive = historyRes.items.find((i) => i.id === prev.id);
          return updatedArchive ?? todayRes.lesson;
        });
        setCategories(todayRes.categories);
        setHistory(historyRes.items);
        setNextCursor(historyRes.nextCursor);
        animateCardIn();
      } catch (err) {
        setError(err instanceof Error && err.message ? err.message : t("dailyYou.errorTitle"));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [animateCardIn, cookie, lang],
  );

  useEffect(() => {
    void loadAll();
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, [loadAll]);

  const activeLesson = selectedLesson ?? todayLesson;
  const viewingArchive = Boolean(activeLesson && todayLesson && activeLesson.id !== todayLesson.id);

  const handleSelectLesson = useCallback(
    (lesson: DailyLesson) => {
      setSelectedLesson(lesson);
      animateCardIn();
      scrollRef.current?.scrollTo({ y: 0, animated: !reduceMotion });
      void Haptics.selectionAsync().catch(() => undefined);
    },
    [animateCardIn, reduceMotion],
  );

  const handleLoadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await dailyYouApi.getHistory(cookie, lang, { limit: 14, cursor: nextCursor });
      setHistory((prev) => mergeDailyHistory(prev, res.items));
      setNextCursor(res.nextCursor);
    } catch {
      // keep current archive silently
    } finally {
      setLoadingMore(false);
    }
  }, [cookie, lang, loadingMore, nextCursor]);

  const handleBookmark = useCallback(async () => {
    if (!activeLesson || bookmarkBusy) return;
    setBookmarkBusy(true);
    const nextState = !activeLesson.bookmarked;
    try {
      const res = await dailyYouApi.toggleBookmark(cookie, activeLesson.id, nextState);
      const patch = (item: DailyLesson | null): DailyLesson | null =>
        item && item.id === activeLesson.id ? { ...item, bookmarked: res.bookmarked, artifactId: res.artifactId } : item;
      setTodayLesson(patch);
      setSelectedLesson(patch);
      setHistory((prev) => prev.map((i) => (i.id === activeLesson.id ? { ...i, bookmarked: res.bookmarked, artifactId: res.artifactId } : i)));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
    } finally {
      setBookmarkBusy(false);
    }
  }, [activeLesson, bookmarkBusy, cookie]);

  const handleCopy = useCallback(async () => {
    if (!activeLesson) return;
    await Clipboard.setStringAsync(formatDailyShareText(activeLesson));
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setCopiedId(activeLesson.id);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedId(null), 2000);
  }, [activeLesson]);

  const handleShare = useCallback(async () => {
    if (!activeLesson) return;
    try {
      await Share.share({
        title: activeLesson.title,
        message: formatDailyShareText(activeLesson),
      });
    } catch {
      // user cancelled share sheet
    }
  }, [activeLesson]);

  const surfaceFill = dark ? withAlpha(colors.paper, 0.78) : withAlpha(colors.paper, 0.88);
  const surfaceBorder = glass.border;
  const subtleFill = dark ? withAlpha(colors.ink, 0.06) : withAlpha(colors.ink, 0.04);
  const textAlignStyle = rtl ? styles.textRight : styles.textLeft;
  const rowDirStyle = rtl ? styles.rowReverse : styles.row;

  const heroImageSource = useMemo(
    () => (activeLesson ? resolveDailyImageSource(activeLesson, cookie) : null),
    [activeLesson, cookie],
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <GlassOrbs variant={0} />
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 42 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadAll({ isRefresh: true })}
            tintColor={colors.purple}
          />
        }
      >
        {/* Top Rhythm Strip */}
        {categories.length > 0 ? (
          <View style={styles.rhythmWrap}>
            <Text style={[styles.sectionEyebrow, { color: colors.faint }, textAlignStyle]}>
              {t("dailyYou.rhythmTitle")}
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={[styles.rhythmRow, rtl && styles.rowReverse]}
            >
              {categories.map((cat) => {
                const isSelected = activeLesson ? activeLesson.category === cat.id : cat.active;
                return (
                  <View
                    key={cat.id}
                    style={[
                      styles.rhythmPill,
                      {
                        backgroundColor: isSelected ? withAlpha(colors.purple, dark ? 0.24 : 0.14) : subtleFill,
                        borderColor: isSelected ? withAlpha(colors.purple, 0.55) : surfaceBorder,
                      },
                    ]}
                  >
                    <Ionicons
                      name={safeIconName(cat.icon)}
                      size={13}
                      color={isSelected ? colors.purple : colors.faint}
                    />
                    <Text
                      style={[
                        styles.rhythmPillText,
                        { color: isSelected ? colors.ink : colors.muted },
                        isSelected && styles.rhythmPillTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      {cat.label}
                    </Text>
                  </View>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        {/* Back to today pill when reading an archive lesson */}
        {viewingArchive && todayLesson ? (
          <View style={[styles.backTodayRow, rowDirStyle]}>
            <Pressable
              accessibilityRole="button"
              onPress={() => handleSelectLesson(todayLesson)}
              style={({ pressed }) => [
                styles.backTodayPill,
                {
                  backgroundColor: withAlpha(colors.purple, dark ? 0.22 : 0.12),
                  borderColor: withAlpha(colors.purple, 0.4),
                },
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name={rtl ? "arrow-forward" : "arrow-back"} size={14} color={colors.purple} />
              <Text style={[styles.backTodayText, { color: colors.purple }]}>{t("dailyYou.backToToday")}</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Loading state */}
        {loading && !activeLesson ? (
          <View style={[styles.stateCard, { backgroundColor: surfaceFill, borderColor: surfaceBorder }]}>
            <ActivityIndicator size="large" color={colors.purple} />
            <Text style={[styles.stateTitle, { color: colors.ink }]}>{t("dailyYou.loading")}</Text>
            <Text style={[styles.stateSub, { color: colors.muted }]}>{t("dailyYou.loadingSub")}</Text>
          </View>
        ) : null}

        {/* Honest error state (zero fallbacks) */}
        {!loading && error && !activeLesson ? (
          <View style={[styles.stateCard, { backgroundColor: surfaceFill, borderColor: surfaceBorder }]}>
            <View style={[styles.errorIconWrap, { backgroundColor: withAlpha(colors.purple, 0.12) }]}>
              <Ionicons name="cloud-offline-outline" size={26} color={colors.purple} />
            </View>
            <Text style={[styles.stateTitle, { color: colors.ink }]}>{t("dailyYou.errorTitle")}</Text>
            <Text style={[styles.stateSub, { color: colors.muted }]}>{error}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void loadAll()}
              style={({ pressed }) => [
                styles.retryBtn,
                { backgroundColor: colors.purple },
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="refresh-outline" size={16} color="#FFFFFF" />
              <Text style={styles.retryBtnText}>{t("dailyYou.retry")}</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Hero Lesson Card */}
        {activeLesson ? (
          <Animated.View
            style={[
              styles.heroCard,
              {
                backgroundColor: surfaceFill,
                borderColor: surfaceBorder,
              },
              cardAnimStyle,
            ]}
          >
            {/* 16:9 Photorealistic Hero Image */}
            {heroImageSource ? (
              <View style={styles.heroImageFrame}>
                <Image
                  source={heroImageSource}
                  style={styles.heroImage}
                  contentFit="cover"
                  transition={260}
                />
                {/* Soft bottom scrim */}
                <View style={styles.heroBottomScrim} pointerEvents="none" />
                {/* Frosted top badges */}
                <View style={[styles.heroTopBadges, rowDirStyle]}>
                  <BlurView
                    intensity={Platform.OS === "ios" ? 42 : 28}
                    tint={dark ? "dark" : "light"}
                    style={[styles.heroBadgeBlur, { borderColor: withAlpha("#FFFFFF", 0.24) }]}
                  >
                    <Ionicons name={safeIconName(activeLesson.categoryIcon)} size={13} color="#FFFFFF" />
                    <Text style={styles.heroBadgeText}>{activeLesson.categoryLabel}</Text>
                  </BlurView>
                  <BlurView
                    intensity={Platform.OS === "ios" ? 38 : 24}
                    tint="dark"
                    style={[styles.heroBadgeBlur, { borderColor: withAlpha("#FFFFFF", 0.18) }]}
                  >
                    <Text style={styles.heroDateText}>
                      {formatDailyDayLabel(activeLesson.dayKey, activeLesson.language)}
                    </Text>
                  </BlurView>
                </View>
              </View>
            ) : null}

            {/* Editorial Body */}
            <View style={styles.heroBody}>
              <Text style={[styles.lessonEyebrow, { color: colors.purple }, textAlignStyle]}>
                {viewingArchive ? t("dailyYou.archiveEyebrow") : t("dailyYou.eyebrow")} · {activeLesson.categorySubtitle}
              </Text>

              <Text selectable style={[styles.lessonTitle, { color: colors.ink }, textAlignStyle]}>
                {activeLesson.title}
              </Text>

              <Text selectable style={[styles.lessonHook, { color: colors.muted }, textAlignStyle]}>
                {activeLesson.hook}
              </Text>

              <View style={[styles.divider, { backgroundColor: colors.line }]} />

              {/* Short paragraphs */}
              <View style={styles.paragraphsWrap}>
                {activeLesson.paragraphs.map((para, idx) => (
                  <Text
                    key={`p-${idx}`}
                    selectable
                    style={[styles.paragraph, { color: colors.ink }, textAlignStyle]}
                  >
                    {para}
                  </Text>
                ))}
              </View>

              {/* Today's Practice (2-3 actionable steps) */}
              {activeLesson.actions.length > 0 ? (
                <View style={[styles.practiceBox, { backgroundColor: subtleFill, borderColor: surfaceBorder }]}>
                  <View style={[styles.practiceHeader, rowDirStyle]}>
                    <Ionicons name="compass-outline" size={16} color={colors.purple} />
                    <Text style={[styles.practiceTitle, { color: colors.ink }]}>{t("dailyYou.practiceTitle")}</Text>
                  </View>
                  <View style={styles.actionsList}>
                    {activeLesson.actions.map((action, idx) => (
                      <View key={`a-${idx}`} style={[styles.actionRow, rowDirStyle]}>
                        <View style={[styles.actionNum, { backgroundColor: withAlpha(colors.purple, dark ? 0.24 : 0.14) }]}>
                          <Text style={[styles.actionNumText, { color: colors.purple }]}>{idx + 1}</Text>
                        </View>
                        <Text selectable style={[styles.actionText, { color: colors.ink }, textAlignStyle]}>
                          {action}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {/* Optional Scripture or Quote */}
              {activeLesson.quote ? (
                <View
                  style={[
                    styles.quoteBox,
                    rtl ? styles.quoteBoxRtl : styles.quoteBoxLtr,
                    { borderColor: colors.purple, backgroundColor: withAlpha(colors.purple, dark ? 0.1 : 0.05) },
                  ]}
                >
                  <Text selectable style={[styles.quoteText, { color: colors.ink }, textAlignStyle]}>
                    “{activeLesson.quote.text}”
                  </Text>
                  <Text selectable style={[styles.quoteSource, { color: colors.faint }, textAlignStyle]}>
                    — {activeLesson.quote.source}
                  </Text>
                </View>
              ) : null}

              {/* Action Bar: Bookmark (My files), Copy, Share */}
              <View style={[styles.actionBar, { borderTopColor: colors.line }, rowDirStyle]}>
                <Pressable
                  accessibilityRole="button"
                  disabled={bookmarkBusy}
                  onPress={() => void handleBookmark()}
                  style={({ pressed }) => [
                    styles.toolBtn,
                    {
                      backgroundColor: activeLesson.bookmarked
                        ? withAlpha(colors.purple, dark ? 0.24 : 0.14)
                        : subtleFill,
                      borderColor: activeLesson.bookmarked ? withAlpha(colors.purple, 0.5) : surfaceBorder,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name={activeLesson.bookmarked ? "bookmark" : "bookmark-outline"}
                    size={16}
                    color={activeLesson.bookmarked ? colors.purple : colors.muted}
                  />
                  <Text
                    style={[
                      styles.toolBtnText,
                      { color: activeLesson.bookmarked ? colors.purple : colors.ink },
                    ]}
                  >
                    {activeLesson.bookmarked ? t("dailyYou.bookmarked") : t("dailyYou.bookmark")}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => void handleCopy()}
                  style={({ pressed }) => [
                    styles.toolBtn,
                    { backgroundColor: subtleFill, borderColor: surfaceBorder },
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name={copiedId === activeLesson.id ? "checkmark-outline" : "copy-outline"}
                    size={16}
                    color={copiedId === activeLesson.id ? colors.purple : colors.muted}
                  />
                  <Text
                    style={[
                      styles.toolBtnText,
                      { color: copiedId === activeLesson.id ? colors.purple : colors.ink },
                    ]}
                  >
                    {copiedId === activeLesson.id ? t("dailyYou.copied") : t("dailyYou.copy")}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => void handleShare()}
                  style={({ pressed }) => [
                    styles.toolBtn,
                    { backgroundColor: subtleFill, borderColor: surfaceBorder },
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons name="share-outline" size={16} color={colors.muted} />
                  <Text style={[styles.toolBtnText, { color: colors.ink }]}>{t("dailyYou.share")}</Text>
                </Pressable>
              </View>

              {activeLesson.bookmarked ? (
                <Text style={[styles.savedNote, { color: colors.faint }, textAlignStyle]}>
                  {t("dailyYou.savedHint")}
                </Text>
              ) : null}
            </View>
          </Animated.View>
        ) : null}

        {/* Past Days Archive */}
        <View style={styles.archiveSection}>
          <Text style={[styles.sectionTitle, { color: colors.ink }, textAlignStyle]}>
            {t("dailyYou.pastTitle")}
          </Text>

          {history.length === 0 && !loading ? (
            <View style={[styles.emptyArchive, { backgroundColor: surfaceFill, borderColor: surfaceBorder }]}>
              <Ionicons name="calendar-outline" size={20} color={colors.faint} />
              <Text style={[styles.emptyArchiveText, { color: colors.muted }, textAlignStyle]}>
                {t("dailyYou.pastEmpty")}
              </Text>
            </View>
          ) : (
            <View style={styles.archiveList}>
              {history.map((item) => {
                const thumb = resolveDailyImageSource(item, cookie);
                const isSelected = activeLesson?.id === item.id;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    onPress={() => handleSelectLesson(item)}
                    style={({ pressed }) => [
                      styles.archiveCard,
                      rowDirStyle,
                      {
                        backgroundColor: surfaceFill,
                        borderColor: isSelected ? withAlpha(colors.purple, 0.55) : surfaceBorder,
                      },
                      pressed && styles.pressed,
                    ]}
                  >
                    {thumb ? (
                      <Image source={thumb} style={styles.archiveThumb} contentFit="cover" transition={200} />
                    ) : (
                      <View style={[styles.archiveThumb, { backgroundColor: subtleFill, alignItems: "center", justifyContent: "center" }]}>
                        <Ionicons name={safeIconName(item.categoryIcon)} size={20} color={colors.purple} />
                      </View>
                    )}
                    <View style={styles.archiveTextCol}>
                      <View style={[styles.archiveMetaRow, rowDirStyle]}>
                        <Text style={[styles.archiveCat, { color: colors.purple }]} numberOfLines={1}>
                          {item.categoryLabel}
                        </Text>
                        <Text style={[styles.archiveDate, { color: colors.faint }]}>
                          {formatDailyDayLabel(item.dayKey, item.language)}
                        </Text>
                        {item.bookmarked ? (
                          <Ionicons name="bookmark" size={12} color={colors.purple} />
                        ) : null}
                      </View>
                      <Text style={[styles.archiveTitle, { color: colors.ink }, textAlignStyle]} numberOfLines={2}>
                        {item.title}
                      </Text>
                      <Text style={[styles.archiveHook, { color: colors.muted }, textAlignStyle]} numberOfLines={2}>
                        {item.hook}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}

              {nextCursor ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={loadingMore}
                  onPress={() => void handleLoadMore()}
                  style={({ pressed }) => [
                    styles.loadMoreBtn,
                    { backgroundColor: subtleFill, borderColor: surfaceBorder },
                    pressed && styles.pressed,
                  ]}
                >
                  {loadingMore ? (
                    <ActivityIndicator size="small" color={colors.purple} />
                  ) : (
                    <Text style={[styles.loadMoreText, { color: colors.ink }]}>{t("dailyYou.loadMore")}</Text>
                  )}
                </Pressable>
              ) : null}
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 12, gap: 16 },
  row: { flexDirection: "row" },
  rowReverse: { flexDirection: "row-reverse" },
  textLeft: { textAlign: "left" },
  textRight: { textAlign: "right" },
  pressed: { opacity: 0.78 },

  rhythmWrap: { gap: 8 },
  sectionEyebrow: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.9,
    textTransform: "uppercase",
    paddingHorizontal: 2,
  },
  rhythmRow: { gap: 8, paddingVertical: 2 },
  rhythmPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  rhythmPillText: { fontSize: 12, fontWeight: "500" },
  rhythmPillTextActive: { fontWeight: "700" },

  backTodayRow: { alignItems: "center" },
  backTodayPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  backTodayText: { fontSize: 13, fontWeight: "600" },

  stateCard: {
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 42,
    paddingHorizontal: 24,
    alignItems: "center",
    gap: 10,
  },
  errorIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  stateTitle: { fontSize: 18, fontWeight: "700", textAlign: "center" },
  stateSub: { fontSize: 14, lineHeight: 20, textAlign: "center", maxWidth: 300 },
  retryBtn: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
  },
  retryBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },

  heroCard: {
    borderRadius: 26,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  heroImageFrame: {
    width: "100%",
    aspectRatio: 16 / 9,
    backgroundColor: "#141418",
    position: "relative",
  },
  heroImage: {
    width: "100%",
    height: "100%",
  },
  heroBottomScrim: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 54,
    backgroundColor: "rgba(0,0,0,0.22)",
  },
  heroTopBadges: {
    position: "absolute",
    top: 12,
    left: 12,
    right: 12,
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  heroBadgeBlur: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(18, 18, 22, 0.34)",
  },
  heroBadgeText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  heroDateText: { color: "rgba(255,255,255,0.92)", fontSize: 12, fontWeight: "600" },

  heroBody: {
    padding: 20,
    gap: 14,
  },
  lessonEyebrow: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.7,
    textTransform: "uppercase",
  },
  lessonTitle: {
    fontSize: 25,
    lineHeight: 32,
    fontWeight: "800",
    letterSpacing: -0.4,
  },
  lessonHook: {
    fontSize: 16,
    lineHeight: 24,
    fontStyle: "italic",
    fontWeight: "500",
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 2,
  },
  paragraphsWrap: {
    gap: 13,
  },
  paragraph: {
    fontSize: 15.5,
    lineHeight: 25,
    fontWeight: "400",
  },

  practiceBox: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 15,
    gap: 12,
    marginTop: 4,
  },
  practiceHeader: {
    alignItems: "center",
    gap: 7,
  },
  practiceTitle: {
    fontSize: 14,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  actionsList: {
    gap: 10,
  },
  actionRow: {
    alignItems: "flex-start",
    gap: 10,
  },
  actionNum: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  actionNumText: { fontSize: 12, fontWeight: "700" },
  actionText: { flex: 1, fontSize: 14.5, lineHeight: 21.5 },

  quoteBox: {
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 15,
    gap: 6,
  },
  quoteBoxLtr: {
    borderLeftWidth: 3,
  },
  quoteBoxRtl: {
    borderRightWidth: 3,
  },
  quoteText: {
    fontSize: 15,
    lineHeight: 23,
    fontStyle: "italic",
    fontWeight: "500",
  },
  quoteSource: {
    fontSize: 12.5,
    fontWeight: "600",
  },

  actionBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 14,
    marginTop: 2,
    gap: 9,
  },
  toolBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  toolBtnText: { fontSize: 13, fontWeight: "600" },
  savedNote: { fontSize: 12, marginTop: -6 },

  archiveSection: { gap: 10, marginTop: 4 },
  sectionTitle: { fontSize: 18, fontWeight: "700", paddingHorizontal: 2 },
  emptyArchive: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  emptyArchiveText: { flex: 1, fontSize: 13.5, lineHeight: 20 },
  archiveList: { gap: 10 },
  archiveCard: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 11,
    gap: 12,
    alignItems: "center",
  },
  archiveThumb: {
    width: 96,
    height: 68,
    borderRadius: 13,
  },
  archiveTextCol: {
    flex: 1,
    gap: 3,
  },
  archiveMetaRow: {
    alignItems: "center",
    gap: 6,
  },
  archiveCat: { fontSize: 11.5, fontWeight: "700" },
  archiveDate: { fontSize: 11.5, fontWeight: "500" },
  archiveTitle: { fontSize: 14.5, fontWeight: "700", lineHeight: 19 },
  archiveHook: { fontSize: 12.5, lineHeight: 17 },

  loadMoreBtn: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  loadMoreText: { fontSize: 13.5, fontWeight: "600" },
});
