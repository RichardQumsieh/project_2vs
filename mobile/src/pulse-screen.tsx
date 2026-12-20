import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextStyle,
} from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import { API_URL, ApiError, request, type Conversation } from "./api";
import { appLocale, dirIcon, isRTL, t, type CopyKey } from "./i18n";
import { PressableScale, useReduceMotion } from "./motion";
import { pulseApi } from "./pulse-api";
import {
  SECTION_STYLE,
  editionDateLabel,
  faviconUrl,
  filterChips,
  goalProgress,
  leadStory,
  localDay,
  cardLayout,
  monogram,
  nextTurns,
  photoIndexes,
  readingMinutes,
  shareMessage,
  storiesFor,
  storyImageUrl,
  timeAgo,
  toggleSaved,
  type DiscussTurn,
  type PulseFilter,
  type PulseSavedItem,
  type PulseSectionId,
  type PulseSpark,
  type PulseStory,
  type PulseStreak,
  type PulseToday,
} from "./pulse-model";
import { sendStoryToChat, shareableChats } from "./pulse-share";
import { useColors, type Palette } from "./theme";
import { PulsePresenceDock } from "./pulse-presence";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const lang = appLocale();
const rtl = isRTL();

function sectionLabel(id: PulseSectionId) {
  return t(("pulse.section." + id) as CopyKey);
}

function agoLabel(iso: string | null) {
  const ago = timeAgo(iso, new Date());
  if (!ago) return "";
  if (ago.unit === "now") return t("pulse.timeNow");
  if (ago.unit === "minutes") return t("pulse.timeMinutes", { count: ago.count });
  if (ago.unit === "hours") return t("pulse.timeHours", { count: ago.count });
  return t("pulse.timeDays", { count: ago.count });
}

/** Text that may be in English inside the Arabic UI keeps its own direction. */
function dirFor(copyLanguage: PulseStory["copyLanguage"]): TextStyle {
  const ltr = copyLanguage !== "ar" && rtl;
  return ltr ? { writingDirection: "ltr", textAlign: "left" } : { writingDirection: rtl ? "rtl" : "ltr", textAlign: rtl ? "right" : "left" };
}

function errorText(error: unknown) {
  return error instanceof ApiError && error.message ? error.message : t("pulse.aiFailed");
}

let gradientSeq = 0;
/** A deep three-stop gradient with two soft glows, drawn behind covers. */
function CoverGradient({ section, glow = true }: { section: PulseSectionId; glow?: boolean }) {
  const id = useMemo(() => "pg" + (gradientSeq += 1), []);
  const style = SECTION_STYLE[section];
  return (
    <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="none" viewBox="0 0 100 100">
      <Defs>
        <LinearGradient id={id + "l"} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={style.colors[0]} />
          <Stop offset="0.55" stopColor={style.colors[1]} />
          <Stop offset="1" stopColor={style.colors[2]} />
        </LinearGradient>
        <RadialGradient id={id + "r"} cx="0.5" cy="0.5" r="0.5">
          <Stop offset="0" stopColor={style.accent} stopOpacity="0.55" />
          <Stop offset="1" stopColor={style.accent} stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100" height="100" fill={"url(#" + id + "l)"} />
      {glow && <Circle cx={rtl ? "18" : "82"} cy="14" r="34" fill={"url(#" + id + "r)"} />}
      {glow && <Circle cx={rtl ? "90" : "10"} cy="96" r="26" fill={"url(#" + id + "r)"} opacity={0.6} />}
    </Svg>
  );
}

/**
 * A story photo over the section gradient. The gradient stays underneath as the placeholder
 * and as the fallback when there is no photo or it fails to load.
 */
function StoryPhoto({ story, scrim = "none" }: { story: PulseStory; scrim?: "none" | "bottom" | "full" }) {
  const uri = storyImageUrl(story.imageUrl, API_URL);
  const [failed, setFailed] = useState(false);
  const reduceMotion = useReduceMotion();
  useEffect(() => { setFailed(false); }, [uri]);
  const id = useMemo(() => "ps" + (gradientSeq += 1), []);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <CoverGradient section={story.section} />
      {uri && !failed ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={reduceMotion ? 0 : 380}
          cachePolicy="disk"
          recyclingKey={story.id}
          onError={() => setFailed(true)}
          accessibilityLabel={story.imageAlt ?? undefined}
        />
      ) : null}
      {scrim !== "none" && uri && !failed ? (
        <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="none" viewBox="0 0 100 100">
          <Defs>
            <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#000" stopOpacity={scrim === "full" ? 0.35 : 0.05} />
              <Stop offset={scrim === "full" ? 0.45 : 0.4} stopColor="#000" stopOpacity={scrim === "full" ? 0.45 : 0.25} />
              <Stop offset="1" stopColor="#000" stopOpacity={0.88} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100" height="100" fill={"url(#" + id + ")"} />
        </Svg>
      ) : null}
    </View>
  );
}

function photoCredit(story: Pick<PulseStory, "imageCredit" | "sourceName" | "imageUrl">): string | null {
  if (!story.imageUrl) return null;
  return story.imageCredit ? t("pulse.photoCredit", { credit: story.imageCredit }) : t("pulse.photoFrom", { source: story.sourceName.replace(/^Hacker News · /, "") });
}

function SourceBadge({ domain, name, size = 18 }: { domain: string; name: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <View style={[styles.badge, { width: size, height: size, borderRadius: size / 2 }]}>
      {failed
        ? <Text style={[styles.badgeLetter, { fontSize: size * 0.55 }]}>{monogram(name)}</Text>
        : <Image source={{ uri: faviconUrl(domain) }} style={{ width: size - 4, height: size - 4, borderRadius: 3 }} onError={() => setFailed(true)} contentFit="contain" cachePolicy="disk" />}
    </View>
  );
}

function Shimmer({ style }: { style: object }) {
  const colors = useColors();
  const pulse = useSharedValue(0.45);
  useEffect(() => {
    pulse.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) }), -1, true);
  }, [pulse]);
  const animated = useAnimatedStyle(() => ({ opacity: pulse.value }));
  return <Animated.View style={[{ backgroundColor: colors.line, borderRadius: 12 }, style, animated]} />;
}

function Skeleton() {
  return (
    <View style={{ paddingHorizontal: 18, gap: 14 }}>
      <Shimmer style={{ height: 300, borderRadius: 26 }} />
      <View style={{ flexDirection: "row", gap: 8 }}>
        {[64, 84, 72, 96].map((w, i) => <Shimmer key={i} style={{ width: w, height: 32, borderRadius: 16 }} />)}
      </View>
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ gap: 8 }}>
          <Shimmer style={{ width: "40%", height: 12 }} />
          <Shimmer style={{ width: "92%", height: 18 }} />
          <Shimmer style={{ width: "75%", height: 14 }} />
        </View>
      ))}
    </View>
  );
}

function StreakPill({ streak, colors }: { streak: PulseStreak; colors: Palette }) {
  const progress = goalProgress(streak);
  const done = progress >= 1;
  const r = 9;
  const circumference = 2 * Math.PI * r;
  return (
    <View style={[styles.streakPill, { backgroundColor: colors.paper, borderColor: colors.line }]} accessibilityRole="text"
      accessibilityLabel={(streak.streak > 0 ? t("pulse.streakDays", { count: streak.streak }) : t("pulse.streakStart")) + ". " + t("pulse.readToday", { count: Math.min(streak.readToday, streak.goal), goal: streak.goal })}>
      <Svg width={22} height={22} viewBox="0 0 22 22">
        <Circle cx="11" cy="11" r={r} stroke={colors.line} strokeWidth="2.5" fill="none" />
        <Circle cx="11" cy="11" r={r} stroke={done ? "#FF8A3D" : colors.purple} strokeWidth="2.5" fill="none"
          strokeDasharray={circumference + " " + circumference} strokeDashoffset={circumference * (1 - progress)} strokeLinecap="round" transform="rotate(-90 11 11)" />
      </Svg>
      <Ionicons name="flame" size={15} color={streak.streak > 0 ? "#FF8A3D" : colors.faint} />
      <Text style={[styles.streakText, { color: colors.ink }]}>{streak.streak}</Text>
    </View>
  );
}

function WeekDots({ streak, colors }: { streak: PulseStreak; colors: Palette }) {
  return (
    <View style={styles.weekRow}>
      {streak.week.map((d) => (
        <View key={d.day} style={[styles.weekDot, { backgroundColor: d.count > 0 ? "#FF8A3D" : colors.line }]} />
      ))}
      <Text style={[styles.weekText, { color: colors.muted }]}>
        {goalProgress(streak) >= 1 ? t("pulse.goalDone") : t("pulse.readToday", { count: streak.readToday, goal: streak.goal })}
        {streak.best > 1 ? "  ·  " + t("pulse.bestStreak", { count: streak.best }) : ""}
      </Text>
    </View>
  );
}

function Hero({ story, onOpen }: { story: PulseStory; onOpen: () => void }) {
  return (
    <Animated.View entering={FadeInDown.duration(420).easing(EASE)}>
      <PressableScale pressedScale={0.985} onPress={onOpen} style={styles.hero} accessibilityRole="button" accessibilityLabel={t("pulse.openStory", { title: story.headline })}>
        <StoryPhoto story={story} scrim="bottom" />
        <View style={styles.heroTop}>
          <View style={styles.heroChip}>
            <Ionicons name={SECTION_STYLE[story.section].icon as keyof typeof Ionicons.glyphMap} size={12} color="#fff" />
            <Text style={styles.heroChipText}>{t("pulse.coverStory")} · {sectionLabel(story.section)}</Text>
          </View>
        </View>
        <View style={styles.heroBody}>
          <Text style={[styles.heroHeadline, dirFor(story.copyLanguage)]} numberOfLines={4}>{story.headline}</Text>
          {(story.summary ?? story.excerpt) ? <Text style={[styles.heroSummary, dirFor(story.copyLanguage)]} numberOfLines={3}>{story.summary ?? story.excerpt}</Text> : null}
          <View style={styles.metaRow}>
            <SourceBadge domain={story.domain} name={story.sourceName} />
            <Text style={styles.heroMeta} numberOfLines={1}>{story.sourceName}{story.publishedAt ? " · " + agoLabel(story.publishedAt) : ""}</Text>
          </View>
        </View>
      </PressableScale>
    </Animated.View>
  );
}

function Chips({ chips, active, onChange, colors }: { chips: PulseFilter[]; active: PulseFilter; onChange: (f: PulseFilter) => void; colors: Palette }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
      {chips.map((chip) => {
        const on = chip === active;
        const label = chip === "all" ? t("pulse.filterAll") : chip === "saved" ? t("pulse.filterSaved") : sectionLabel(chip);
        const accent = chip === "all" || chip === "saved" ? colors.purple : SECTION_STYLE[chip].colors[0];
        return (
          <PressableScale key={chip} pressedScale={0.94} onPress={() => onChange(chip)} accessibilityRole="button" accessibilityState={{ selected: on }}
            style={[styles.chip, { borderColor: on ? accent : colors.line, backgroundColor: on ? accent : colors.paper }]}>
            {chip === "saved" && <Ionicons name={on ? "bookmark" : "bookmark-outline"} size={13} color={on ? "#fff" : colors.muted} />}
            <Text style={[styles.chipText, { color: on ? "#fff" : colors.ink }]}>{label}</Text>
          </PressableScale>
        );
      })}
    </ScrollView>
  );
}

function StoryCard({ story, index, layout, saved, onOpen, onToggleSave, colors }: { story: PulseStory; index: number; layout: "feature" | "row"; saved: boolean; onOpen: () => void; onToggleSave: () => void; colors: Palette }) {
  const accent = SECTION_STYLE[story.section];
  const photo = storyImageUrl(story.imageUrl, API_URL);
  const saveButton = (
    <Pressable hitSlop={12} onPress={onToggleSave} accessibilityRole="button" accessibilityLabel={saved ? t("pulse.saved") : t("pulse.save")} accessibilityState={{ selected: saved }}>
      <Ionicons name={saved ? "bookmark" : "bookmark-outline"} size={19} color={saved ? colors.purple : colors.faint} />
    </Pressable>
  );
  if (layout === "feature" && photo) {
    return (
      <Animated.View entering={FadeInDown.duration(320).delay(Math.min(index, 6) * 45).easing(EASE)}>
        <PressableScale pressedScale={0.985} onPress={onOpen} style={[styles.featureCard, { backgroundColor: colors.paper, borderColor: colors.line }]} accessibilityRole="button" accessibilityLabel={t("pulse.openStory", { title: story.headline })}>
          <View style={styles.featureImage}>
            <StoryPhoto story={story} scrim="bottom" />
            <View style={[styles.heroChip, styles.featureChip]}>
              <Ionicons name={accent.icon as keyof typeof Ionicons.glyphMap} size={12} color="#fff" />
              <Text style={styles.heroChipText}>{sectionLabel(story.section)}</Text>
            </View>
            <View style={styles.featureCaption}>
              <Text style={[styles.featureHeadline, dirFor(story.copyLanguage)]} numberOfLines={3}>{story.headline}</Text>
            </View>
          </View>
          <View style={styles.featureBody}>
            {(story.summary ?? story.excerpt) ? <Text style={[styles.cardSummary, { color: colors.muted }, dirFor(story.copyLanguage)]} numberOfLines={2}>{story.summary ?? story.excerpt}</Text> : null}
            <View style={styles.metaRow}>
              <SourceBadge domain={story.domain} name={story.sourceName} />
              <Text style={[styles.cardMeta, { color: colors.muted, flex: 1 }]} numberOfLines={1}>{story.sourceName}{story.publishedAt ? " · " + agoLabel(story.publishedAt) : ""} · {t("pulse.minRead", { count: readingMinutes(story) })}</Text>
              {saveButton}
            </View>
          </View>
        </PressableScale>
      </Animated.View>
    );
  }
  return (
    <Animated.View entering={FadeInDown.duration(320).delay(Math.min(index, 6) * 45).easing(EASE)}>
      <PressableScale pressedScale={0.98} onPress={onOpen} style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]} accessibilityRole="button" accessibilityLabel={t("pulse.openStory", { title: story.headline })}>
        {photo ? (
          <View style={styles.thumb}>
            <StoryPhoto story={story} />
          </View>
        ) : <View style={[styles.cardStripe, { backgroundColor: accent.colors[0] }]} />}
        <View style={{ flex: 1, gap: 6 }}>
          <View style={styles.metaRow}>
            <SourceBadge domain={story.domain} name={story.sourceName} />
            <Text style={[styles.cardMeta, { color: colors.muted }]} numberOfLines={1}>{story.sourceName}{story.publishedAt ? " · " + agoLabel(story.publishedAt) : ""}</Text>
            <Text style={[styles.cardSection, { color: accent.colors[0] }]}>{sectionLabel(story.section)}</Text>
          </View>
          <Text style={[styles.cardHeadline, { color: colors.ink }, dirFor(story.copyLanguage)]} numberOfLines={3}>{story.headline}</Text>
          {!photo && (story.summary ?? story.excerpt) ? <Text style={[styles.cardSummary, { color: colors.muted }, dirFor(story.copyLanguage)]} numberOfLines={3}>{story.summary ?? story.excerpt}</Text> : null}
          <View style={[styles.metaRow, { justifyContent: "space-between" }]}>
            <Text style={[styles.cardMeta, { color: colors.faint }]}>{t("pulse.minRead", { count: readingMinutes(story) })}</Text>
            {saveButton}
          </View>
        </View>
      </PressableScale>
    </Animated.View>
  );
}

function SavedCard({ item, onOpen, onRemove, colors }: { item: PulseSavedItem; onOpen: () => void; onRemove: () => void; colors: Palette }) {
  return (
    <Animated.View entering={FadeIn.duration(240)} exiting={FadeOut.duration(180)}>
      <PressableScale pressedScale={0.98} onPress={onOpen} style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
        <View style={[styles.cardStripe, { backgroundColor: SECTION_STYLE[item.section]?.colors[0] ?? colors.purple }]} />
        <View style={{ flex: 1, gap: 6 }}>
          <View style={styles.metaRow}>
            <SourceBadge domain={item.domain} name={item.sourceName} />
            <Text style={[styles.cardMeta, { color: colors.muted }]} numberOfLines={1}>{item.sourceName} · {editionDateLabel(item.editionDate, lang)}</Text>
          </View>
          <Text style={[styles.cardHeadline, { color: colors.ink }]} numberOfLines={3}>{item.headline}</Text>
          {item.summary ? <Text style={[styles.cardSummary, { color: colors.muted }]} numberOfLines={2}>{item.summary}</Text> : null}
          <View style={[styles.metaRow, { justifyContent: "flex-end" }]}>
            <Pressable hitSlop={12} onPress={onRemove} accessibilityRole="button" accessibilityLabel={t("pulse.saved")}>
              <Ionicons name="bookmark" size={19} color={colors.purple} />
            </Pressable>
          </View>
        </View>
      </PressableScale>
    </Animated.View>
  );
}

async function openAtSource(url: string, colors: Palette) {
  try {
    await WebBrowser.openBrowserAsync(url, {
      toolbarColor: colors.bg,
      controlsColor: colors.purple,
      enableBarCollapsing: true,
      showTitle: true,
      presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
    });
  } catch {
    // The in-app browser is unavailable (rare); nothing else to do.
  }
}

function ActionTile({ icon, label, onPress, colors, active = false, busy = false }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; colors: Palette; active?: boolean; busy?: boolean }) {
  return (
    <PressableScale pressedScale={0.94} onPress={onPress} disabled={busy} style={[styles.tile, { backgroundColor: active ? colors.lilac : colors.paper, borderColor: colors.line }]} accessibilityRole="button" accessibilityLabel={label}>
      {busy ? <ActivityIndicator size="small" color={colors.purple} /> : <Ionicons name={icon} size={20} color={colors.purple} />}
      <Text style={[styles.tileText, { color: colors.ink }]} numberOfLines={2}>{label}</Text>
    </PressableScale>
  );
}

function SharePanel({ story, onDone, colors }: { story: PulseStory; onDone: (notice: string) => void; colors: Palette }) {
  const [chats, setChats] = useState<Conversation[] | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    request<{ conversations: Conversation[] }>("/conversations").then((r) => { if (live) setChats(shareableChats(r.conversations)); }).catch(() => { if (live) setChats([]); });
    return () => { live = false; };
  }, []);
  const text = shareMessage(story, t("pulse.shareLabel"));
  async function send(chat: Conversation) {
    setSending(chat.id); setError("");
    try {
      await sendStoryToChat(chat.id, text);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onDone(t("pulse.shareSent", { name: chat.peer?.displayName || chat.peer?.username || "" }));
    } catch (e) {
      setError(e instanceof Error && e.message === "locked" ? t("pulse.shareLocked") : t("pulse.shareFailed"));
    } finally {
      setSending(null);
    }
  }
  return (
    <Animated.View entering={FadeInDown.duration(260).easing(EASE)} style={[styles.panel, { backgroundColor: colors.paper, borderColor: colors.line }]}>
      <Text style={[styles.panelTitle, { color: colors.ink }]}>{t("pulse.shareTitle")}</Text>
      <Text style={[styles.panelHint, { color: colors.muted }]}>{t("pulse.shareEncrypted")}</Text>
      {chats === null ? <ActivityIndicator color={colors.purple} style={{ marginVertical: 12 }} /> : chats.length === 0
        ? <Text style={[styles.panelHint, { color: colors.muted }]}>{t("pulse.shareNoChats")}</Text>
        : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingVertical: 8 }}>
            {chats.slice(0, 20).map((chat) => {
              const name = chat.peer?.displayName || chat.peer?.username || "?";
              return (
                <PressableScale key={chat.id} pressedScale={0.92} onPress={() => void send(chat)} disabled={Boolean(sending)} style={styles.person} accessibilityRole="button" accessibilityLabel={name}>
                  <View style={[styles.personAvatar, { backgroundColor: colors.lilac }]}>
                    {chat.peer?.avatarUrl
                      ? <Image source={{ uri: chat.peer.avatarUrl }} style={styles.personAvatar} contentFit="cover" />
                      : <Text style={[styles.personLetter, { color: colors.purple }]}>{name.slice(0, 1).toUpperCase()}</Text>}
                    {sending === chat.id && <View style={styles.personBusy}><ActivityIndicator color="#fff" /></View>}
                  </View>
                  <Text style={[styles.personName, { color: colors.ink }]} numberOfLines={1}>{name}</Text>
                </PressableScale>
              );
            })}
          </ScrollView>
        )}
      {error ? <Text style={[styles.panelHint, { color: colors.red }]}>{error}</Text> : null}
      <PressableScale pressedScale={0.97} onPress={() => void Share.share({ message: text }).catch(() => undefined)} style={[styles.ghostButton, { borderColor: colors.line }]}>
        <Ionicons name="share-outline" size={16} color={colors.purple} />
        <Text style={[styles.ghostText, { color: colors.purple }]}>{t("pulse.shareOutside")}</Text>
      </PressableScale>
    </Animated.View>
  );
}

function SparkPanel({ spark, remaining, busy, error, colors }: { spark: PulseSpark | null; remaining: number | null; busy: boolean; error: string; colors: Palette }) {
  return (
    <Animated.View entering={FadeInDown.duration(260).easing(EASE)} style={[styles.panel, styles.sparkPanel]}>
      <CoverGradient section="mena" glow />
      <View style={{ gap: 8 }}>
        <View style={styles.metaRow}>
          <Ionicons name="bulb" size={16} color="#fff" />
          <Text style={styles.sparkEyebrow}>{t("pulse.sparkTitle")}</Text>
        </View>
        {busy ? (
          <View style={[styles.metaRow, { paddingVertical: 8 }]}>
            <ActivityIndicator color="#fff" />
            <Text style={styles.sparkBody}>{t("pulse.sparkThinking")}</Text>
          </View>
        ) : spark ? (
          <>
            <Text style={styles.sparkTitle}>{spark.title}</Text>
            <Text style={styles.sparkBody}>{spark.idea}</Text>
            {spark.firstStep ? (
              <View style={styles.sparkStep}>
                <Text style={styles.sparkStepLabel}>{t("pulse.sparkFirstStep")}</Text>
                <Text style={styles.sparkBody}>{spark.firstStep}</Text>
              </View>
            ) : null}
            {remaining !== null ? <Text style={styles.sparkMeta}>{t("pulse.sparkRemaining", { count: remaining })}</Text> : null}
          </>
        ) : <Text style={styles.sparkBody}>{error || t("pulse.aiFailed")}</Text>}
      </View>
    </Animated.View>
  );
}

function DiscussSheet({ story, editionDate, visible, onClose, colors }: { story: PulseStory; editionDate: string; visible: boolean; onClose: () => void; colors: Palette }) {
  const insets = useSafeAreaInsets();
  const [turns, setTurns] = useState<DiscussTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => { setTurns([]); setDraft(""); setError(""); }, [story.id]);
  async function ask(text: string) {
    const next = nextTurns(turns, text);
    if (next.length === turns.length || busy) return;
    setTurns(next); setDraft(""); setBusy(true); setError("");
    try {
      const result = await pulseApi.discuss(editionDate, story.id, lang, next);
      setTurns((current) => [...current, { role: "assistant", content: result.reply }]);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      setTimeout(() => list.current?.scrollToEnd({ animated: true }), 60);
    }
  }
  const suggestions: CopyKey[] = ["pulse.discussSuggestSimple", "pulse.discussSuggestBuild", "pulse.discussSuggestRisks"];
  return (
    <Modal visible={visible} animationType="slide" transparent statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: colors.scrim }}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel={t("pulse.close")} />
        <View style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: Math.max(insets.bottom, 12) }]}>
          <View style={styles.sheetHandle} />
          <View style={[styles.metaRow, { paddingHorizontal: 18 }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.panelTitle, { color: colors.ink }]}>{t("pulse.discussTitle")}</Text>
              <Text style={[styles.panelHint, { color: colors.muted }, dirFor(story.copyLanguage)]} numberOfLines={1}>{story.headline}</Text>
            </View>
            <Pressable hitSlop={12} onPress={onClose} accessibilityRole="button" accessibilityLabel={t("pulse.close")}>
              <Ionicons name="close" size={24} color={colors.muted} />
            </Pressable>
          </View>
          <ScrollView ref={list} style={{ maxHeight: 380 }} contentContainerStyle={{ padding: 18, gap: 10 }} keyboardShouldPersistTaps="handled">
            {turns.length === 0 && (
              <View style={{ gap: 10 }}>
                <Text style={[styles.panelHint, { color: colors.muted }]}>{t("pulse.discussHint")}</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {suggestions.map((key) => (
                    <PressableScale key={key} pressedScale={0.95} onPress={() => void ask(t(key))} style={[styles.chip, { borderColor: colors.line, backgroundColor: colors.paper }]}>
                      <Text style={[styles.chipText, { color: colors.ink }]}>{t(key)}</Text>
                    </PressableScale>
                  ))}
                </View>
              </View>
            )}
            {turns.map((turn, i) => (
              <Animated.View key={i} entering={FadeInDown.duration(220).easing(EASE)}
                style={[styles.bubble, turn.role === "user" ? [styles.bubbleMine, { backgroundColor: colors.mine }] : [styles.bubbleTheirs, { backgroundColor: colors.paper, borderColor: colors.line }]]}>
                <Text style={{ color: turn.role === "user" ? colors.mineInk : colors.ink, fontSize: 15, lineHeight: 21 }}>{turn.content}</Text>
              </Animated.View>
            ))}
            {busy && <ActivityIndicator color={colors.purple} style={{ alignSelf: "flex-start" }} />}
            {error ? <Text style={[styles.panelHint, { color: colors.red }]}>{error}</Text> : null}
            <Text style={[styles.groundNote, { color: colors.faint }]}>{t("pulse.discussGrounded")}</Text>
          </ScrollView>
          <View style={[styles.inputRow, { borderColor: colors.line, backgroundColor: colors.paper }]}>
            <TextInput value={draft} onChangeText={setDraft} placeholder={t("pulse.discussPlaceholder")} placeholderTextColor={colors.faint}
              style={[styles.input, { color: colors.ink, textAlign: rtl ? "right" : "left" }]} multiline maxLength={1500} onSubmitEditing={() => void ask(draft)} />
            <PressableScale pressedScale={0.9} onPress={() => void ask(draft)} disabled={busy || !draft.trim()} style={[styles.sendButton, { backgroundColor: draft.trim() ? colors.purple : colors.line }]} accessibilityRole="button" accessibilityLabel={t("pulse.discussSend")}>
              <Ionicons name={dirIcon("arrow-forward")} size={18} color="#fff" />
            </PressableScale>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Reader({ story, editionDate, saved, onToggleSave, onClose, colors }: { story: PulseStory | null; editionDate: string; saved: boolean; onToggleSave: () => void; onClose: () => void; colors: Palette }) {
  const insets = useSafeAreaInsets();
  const [panel, setPanel] = useState<"none" | "share" | "spark">("none");
  const [discuss, setDiscuss] = useState(false);
  const [spark, setSpark] = useState<PulseSpark | null>(null);
  const [sparkBusy, setSparkBusy] = useState(false);
  const [sparkError, setSparkError] = useState("");
  const [remaining, setRemaining] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const current = useRef<PulseStory | null>(null);
  if (story) current.current = story;
  const shown = story ?? current.current;
  useEffect(() => { setPanel("none"); setSpark(null); setSparkError(""); setNotice(""); setDiscuss(false); }, [story?.id]);

  async function runSpark() {
    if (!shown) return;
    setPanel("spark"); setSparkBusy(true); setSparkError(""); setSpark(null);
    try {
      const result = await pulseApi.spark(editionDate, shown.id, lang);
      setSpark(result.spark); setRemaining(result.remaining);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e) {
      setSparkError(errorText(e));
    } finally {
      setSparkBusy(false);
    }
  }

  if (!shown) return null;
  const style = SECTION_STYLE[shown.section];
  const direction = dirFor(shown.copyLanguage);
  return (
    <Modal visible={Boolean(story)} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}>
          <View style={[styles.readerCover, { paddingTop: insets.top + 12 }]}>
            <StoryPhoto story={shown} scrim="full" />
            <View style={[styles.metaRow, { justifyContent: "space-between" }]}>
              <Pressable hitSlop={12} onPress={onClose} style={styles.roundGlass} accessibilityRole="button" accessibilityLabel={t("pulse.close")}>
                <Ionicons name="close" size={22} color="#fff" />
              </Pressable>
              <Pressable hitSlop={12} onPress={onToggleSave} style={styles.roundGlass} accessibilityRole="button" accessibilityLabel={saved ? t("pulse.saved") : t("pulse.save")}>
                <Ionicons name={saved ? "bookmark" : "bookmark-outline"} size={20} color="#fff" />
              </Pressable>
            </View>
            <View style={[styles.heroChip, { alignSelf: "flex-start", marginTop: 28 }]}>
              <Ionicons name={style.icon as keyof typeof Ionicons.glyphMap} size={12} color="#fff" />
              <Text style={styles.heroChipText}>{sectionLabel(shown.section)}</Text>
            </View>
            <Text style={[styles.readerHeadline, direction]}>{shown.headline}</Text>
            <View style={styles.metaRow}>
              <SourceBadge domain={shown.domain} name={shown.sourceName} size={20} />
              <Text style={styles.heroMeta} numberOfLines={1}>{shown.sourceName}{shown.publishedAt ? " · " + agoLabel(shown.publishedAt) : ""} · {t("pulse.minRead", { count: readingMinutes(shown) })}</Text>
            </View>
          </View>

          <View style={styles.readerBody}>
            {photoCredit(shown) ? <Text style={[styles.photoCredit, { color: colors.faint }]} numberOfLines={1}>{photoCredit(shown)}</Text> : null}
            {shown.copyLanguage === null && <Text style={[styles.notice, { color: colors.muted, backgroundColor: colors.lilac }]}>{t("pulse.sourcesOnly")}</Text>}
            {shown.copyLanguage === "en" && lang === "ar" && <Text style={[styles.notice, { color: colors.muted, backgroundColor: colors.lilac }]}>{t("pulse.englishOnly")}</Text>}
            {shown.summary ? <Text style={[styles.readerSummary, { color: colors.ink }, direction]}>{shown.summary}</Text> : null}
            {shown.why ? (
              <View style={[styles.callout, { borderColor: style.colors[0], backgroundColor: colors.paper }]}>
                <Text style={[styles.calloutLabel, { color: style.colors[0] }]}>{t("pulse.whyItMatters")}</Text>
                <Text style={[styles.calloutText, { color: colors.ink }, direction]}>{shown.why}</Text>
              </View>
            ) : null}
            {shown.think ? (
              <View style={[styles.callout, { borderColor: colors.purple, backgroundColor: colors.lilac }]}>
                <View style={styles.metaRow}>
                  <Ionicons name="telescope-outline" size={15} color={colors.purple} />
                  <Text style={[styles.calloutLabel, { color: colors.purple }]}>{t("pulse.thinkFurther")}</Text>
                </View>
                <Text style={[styles.calloutText, { color: colors.ink, fontStyle: "italic" }, direction]}>{shown.think}</Text>
              </View>
            ) : null}
            {shown.excerpt ? (
              <View style={{ gap: 6 }}>
                <Text style={[styles.calloutLabel, { color: colors.muted }]}>{t("pulse.fromTheSource")}</Text>
                <Text style={[styles.quote, { color: colors.muted, borderColor: colors.line }, { writingDirection: "ltr", textAlign: "left" }]}>“{shown.excerpt}”</Text>
                <Text style={[styles.groundNote, { color: colors.faint, writingDirection: "ltr", textAlign: "left" }]}>{shown.title} — {shown.sourceName}</Text>
              </View>
            ) : null}

            <PressableScale pressedScale={0.97} onPress={() => void openAtSource(shown.link, colors)} style={[styles.primaryButton, { backgroundColor: colors.purple }]} accessibilityRole="link">
              <Ionicons name="open-outline" size={18} color="#fff" />
              <Text style={styles.primaryText}>{t("pulse.readAtSource")}</Text>
            </PressableScale>

            <View style={styles.tiles}>
              <ActionTile icon="chatbubbles-outline" label={t("pulse.discuss")} onPress={() => setDiscuss(true)} colors={colors} />
              <ActionTile icon="bulb-outline" label={t("pulse.spark")} onPress={() => void runSpark()} colors={colors} active={panel === "spark"} busy={sparkBusy} />
              <ActionTile icon="paper-plane-outline" label={t("pulse.share")} onPress={() => setPanel(panel === "share" ? "none" : "share")} colors={colors} active={panel === "share"} />
            </View>
            {notice ? <Animated.Text entering={FadeIn.duration(200)} style={[styles.notice, { color: colors.green, backgroundColor: colors.greenWash }]}>{notice}</Animated.Text> : null}
            {panel === "share" && <SharePanel story={shown} colors={colors} onDone={(text) => { setNotice(text); setPanel("none"); }} />}
            {panel === "spark" && <SparkPanel spark={spark} remaining={remaining} busy={sparkBusy} error={sparkError} colors={colors} />}
            <Text style={[styles.groundNote, { color: colors.faint }]}>{t("pulse.sourceCredit")}</Text>
          </View>
        </ScrollView>
        <DiscussSheet story={shown} editionDate={editionDate} visible={discuss} onClose={() => setDiscuss(false)} colors={colors} />
      </View>
    </Modal>
  );
}

/**
 * Pulse: the daily innovation magazine tab. One AI-edited edition per day for everyone,
 * cached on the server; this screen reads it, tracks a reading streak and offers
 * save, share-to-chat, "Discuss with Sophia" and "Spark an idea".
 */
export function PulseScreen({ topInset = 0, profile, onOpenMemory, onOpenCapsules, onOpenStudio, onOpenHorizon }: { topInset?: number; cookie?: string; profile?: import("./api").SessionUser; onOpenMemory?: () => void; onOpenCapsules?: () => void; onOpenStudio?: () => void; onOpenHorizon?: () => void } = {}) {
  const colors = useColors();
  const reduceMotion = useReduceMotion();
  const [data, setData] = useState<PulseToday | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<PulseFilter>("all");
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [savedItems, setSavedItems] = useState<PulseSavedItem[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [savedOpen, setSavedOpen] = useState<PulseStory | null>(null);
  const [streak, setStreak] = useState<PulseStreak | null>(null);

  const load = useCallback(async (mode: "initial" | "refresh") => {
    if (mode === "refresh") setRefreshing(true);
    setError("");
    try {
      const today = await pulseApi.today(lang, localDay(new Date()));
      setData(today);
      setSavedIds(today.me.savedIds);
      setStreak(today.me);
      setSavedItems(null);
    } catch (e) {
      setError(e instanceof ApiError && e.status !== 0 && e.message ? e.message : t("pulse.loadFailed"));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load("initial"); }, [load]);

  useEffect(() => {
    if (filter !== "saved" || savedItems) return;
    let live = true;
    pulseApi.saved().then((r) => { if (live) setSavedItems(r.items); }).catch(() => { if (live) setSavedItems([]); });
    return () => { live = false; };
  }, [filter, savedItems]);

  const edition = data?.edition ?? null;
  const lead = edition ? leadStory(edition) : null;
  const stories = useMemo(() => (edition ? storiesFor(edition, filter) : []), [edition, filter]);
  const chips = useMemo(() => filterChips(edition), [edition]);
  const openStory = savedOpen ?? (edition && openId ? edition.stories.find((s) => s.id === openId) ?? null : null);

  async function toggleSave(story: Pick<PulseStory, "id">, editionDate: string) {
    const was = savedIds.includes(story.id);
    setSavedIds((ids) => toggleSaved(ids, story.id));
    void Haptics.selectionAsync().catch(() => undefined);
    try {
      if (was) {
        await pulseApi.unsave(story.id);
        setSavedItems((items) => items?.filter((i) => i.itemId !== story.id) ?? null);
      } else {
        const result = await pulseApi.save(editionDate, story.id, lang);
        setSavedItems((items) => (items ? [result.item, ...items] : null));
      }
    } catch {
      setSavedIds((ids) => toggleSaved(ids, story.id));
    }
  }

  function open(story: PulseStory) {
    setOpenId(story.id);
    if (!edition) return;
    pulseApi.read(edition.date, story.id, localDay(new Date())).then((r) => setStreak(r.streak)).catch(() => undefined);
  }

  function openSaved(item: PulseSavedItem) {
    if (edition && item.editionDate === edition.date) {
      const live = edition.stories.find((s) => s.id === item.itemId);
      if (live) { open(live); return; }
    }
    void openAtSource(item.link, colors);
  }

  const header = (
    <View>
      <View style={[styles.masthead, { paddingTop: topInset + 8 }]}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.mastTitle, { color: colors.ink }]}>{t("pulse.title")}</Text>
          <Text style={[styles.mastDate, { color: colors.muted }]} numberOfLines={1}>
            {edition ? editionDateLabel(edition.date, lang) + " · " + t("pulse.storyCount", { count: edition.stories.length }) : t("pulse.tagline")}
          </Text>
        </View>
        {streak && <StreakPill streak={streak} colors={colors} />}
      </View>
      {streak && <WeekDots streak={streak} colors={colors} />}
      {profile && onOpenMemory && onOpenCapsules && onOpenStudio && onOpenHorizon ? (
        <PulsePresenceDock profile={profile} onOpenMemory={onOpenMemory} onOpenCapsules={onOpenCapsules} onOpenStudio={onOpenStudio} onOpenHorizon={onOpenHorizon} />
      ) : null}
      {data?.stale && <Text style={[styles.notice, styles.inset, { color: colors.muted, backgroundColor: colors.lilac }]}>{t("pulse.staleEdition")}</Text>}
      {edition?.mode === "sources" && <Text style={[styles.notice, styles.inset, { color: colors.muted, backgroundColor: colors.lilac }]}>{t("pulse.sourcesOnly")}</Text>}
      {filter === "all" && lead && <View style={styles.inset}><Hero story={lead} onOpen={() => open(lead)} /></View>}
      {filter === "all" && edition?.editorNote ? (
        <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(500).delay(150)} style={[styles.note, styles.inset, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <View style={styles.metaRow}>
            <Ionicons name="create-outline" size={14} color={colors.purple} />
            <Text style={[styles.calloutLabel, { color: colors.purple }]}>{t("pulse.editorsNote")}</Text>
          </View>
          <Text style={[styles.noteText, { color: colors.ink }]}>{edition.editorNote}</Text>
        </Animated.View>
      ) : null}
      {edition && <Chips chips={chips} active={filter} onChange={setFilter} colors={colors} />}
    </View>
  );

  if (loading) {
    return <View style={[styles.root, { backgroundColor: colors.bg, paddingTop: topInset + 12 }]}><Skeleton /></View>;
  }

  if (!edition) {
    return (
      <ScrollView style={[styles.root, { backgroundColor: colors.bg }]} contentContainerStyle={[styles.center, { paddingTop: topInset + 80 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load("refresh")} tintColor={colors.purple} colors={[colors.purple]} />}>
        <Ionicons name="newspaper-outline" size={42} color={colors.faint} />
        <Text style={[styles.emptyTitle, { color: colors.ink }]}>{t("pulse.title")}</Text>
        <Text style={[styles.emptyDetail, { color: colors.muted }]}>{error || t("pulse.loadFailed")}</Text>
        <PressableScale pressedScale={0.96} onPress={() => { setLoading(true); void load("initial"); }} style={[styles.primaryButton, { backgroundColor: colors.purple, alignSelf: "center", paddingHorizontal: 22 }]}>
          <Text style={styles.primaryText}>{t("pulse.tryAgain")}</Text>
        </PressableScale>
      </ScrollView>
    );
  }

  const savedMode = filter === "saved";
  const photos = photoIndexes(stories);
  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      {savedMode ? (
        <FlatList
          data={savedItems ?? []}
          keyExtractor={(item) => item.itemId}
          ListHeaderComponent={header}
          contentContainerStyle={{ paddingBottom: 120 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setSavedItems(null); void load("refresh"); }} tintColor={colors.purple} colors={[colors.purple]} />}
          renderItem={({ item }) => (
            <View style={styles.inset}>
              <SavedCard item={item} colors={colors} onOpen={() => openSaved(item)} onRemove={() => void toggleSave({ id: item.itemId }, item.editionDate)} />
            </View>
          )}
          ListEmptyComponent={savedItems === null
            ? <ActivityIndicator color={colors.purple} style={{ marginTop: 30 }} />
            : (
              <View style={styles.center}>
                <Ionicons name="bookmark-outline" size={34} color={colors.faint} />
                <Text style={[styles.emptyTitle, { color: colors.ink }]}>{t("pulse.noSaved")}</Text>
                <Text style={[styles.emptyDetail, { color: colors.muted }]}>{t("pulse.noSavedDetail")}</Text>
              </View>
            )}
        />
      ) : (
        <FlatList
          data={stories}
          keyExtractor={(item) => item.id}
          ListHeaderComponent={header}
          contentContainerStyle={{ paddingBottom: 120 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load("refresh")} tintColor={colors.purple} colors={[colors.purple]} />}
          renderItem={({ item, index }) => (
            <View style={styles.inset}>
              <StoryCard story={item} index={index} layout={cardLayout(item, photos.get(item.id) ?? 0)} saved={savedIds.includes(item.id)} colors={colors} onOpen={() => open(item)} onToggleSave={() => void toggleSave(item, edition.date)} />
            </View>
          )}
          ListEmptyComponent={<Text style={[styles.emptyDetail, { color: colors.muted, marginTop: 30 }]}>{t("pulse.empty")}</Text>}
          ListFooterComponent={<Text style={[styles.groundNote, styles.inset, { color: colors.faint, marginTop: 18 }]}>{t("pulse.sourceCredit")}</Text>}
        />
      )}
      <Reader
        story={openStory}
        editionDate={edition.date}
        saved={openStory ? savedIds.includes(openStory.id) : false}
        onToggleSave={() => { if (openStory) void toggleSave(openStory, edition.date); }}
        onClose={() => { setOpenId(null); setSavedOpen(null); }}
        colors={colors}
      />
    </View>
  );
}

export default PulseScreen;

const styles = StyleSheet.create({
  root: { flex: 1 },
  inset: { marginHorizontal: 18 },
  center: { alignItems: "center", gap: 10, padding: 28 },
  masthead: { flexDirection: "row", alignItems: "center", paddingHorizontal: 18, paddingBottom: 6, gap: 12 },
  mastTitle: { fontSize: 34, fontWeight: "800", letterSpacing: -0.8 },
  mastDate: { fontSize: 13, fontWeight: "600", marginTop: 2 },
  streakPill: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 18, paddingHorizontal: 10, paddingVertical: 6 },
  streakText: { fontSize: 15, fontWeight: "800" },
  weekRow: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 18, paddingBottom: 12 },
  weekDot: { width: 8, height: 8, borderRadius: 4 },
  weekText: { fontSize: 12, fontWeight: "600", marginStart: 6, flexShrink: 1 },
  hero: { minHeight: 320, borderRadius: 26, overflow: "hidden", padding: 20, justifyContent: "space-between", marginBottom: 14 },
  heroTop: { flexDirection: "row" },
  heroChip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(255,255,255,0.18)", borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5 },
  heroChipText: { color: "#fff", fontSize: 12, fontWeight: "700", letterSpacing: 0.3 },
  heroBody: { gap: 10, marginTop: 60 },
  heroHeadline: { color: "#fff", fontSize: 27, lineHeight: 33, fontWeight: "800", letterSpacing: -0.4 },
  heroSummary: { color: "rgba(255,255,255,0.86)", fontSize: 15, lineHeight: 21 },
  heroMeta: { color: "rgba(255,255,255,0.8)", fontSize: 12.5, fontWeight: "600", flexShrink: 1 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  badge: { backgroundColor: "#fff", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  badgeLetter: { color: "#272433", fontWeight: "800" },
  note: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 8, marginBottom: 12 },
  noteText: { fontSize: 15, lineHeight: 22, fontStyle: "italic" },
  chips: { gap: 8, paddingHorizontal: 18, paddingVertical: 10 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 },
  chipText: { fontSize: 13.5, fontWeight: "700" },
  card: { flexDirection: "row", gap: 12, borderWidth: 1, borderRadius: 20, padding: 14, marginBottom: 12, overflow: "hidden" },
  cardStripe: { width: 4, borderRadius: 2 },
  thumb: { width: 96, alignSelf: "stretch", minHeight: 96, borderRadius: 14, overflow: "hidden" },
  featureCard: { borderWidth: 1, borderRadius: 22, marginBottom: 12, overflow: "hidden" },
  featureImage: { height: 220, justifyContent: "flex-end" },
  featureChip: { position: "absolute", top: 12, start: 12 },
  featureCaption: { padding: 14, paddingTop: 40 },
  featureHeadline: { color: "#fff", fontSize: 21, lineHeight: 27, fontWeight: "800", letterSpacing: -0.3 },
  featureBody: { padding: 14, gap: 10 },
  photoCredit: { fontSize: 11.5, lineHeight: 15, marginBottom: -8 },
  cardMeta: { fontSize: 12, fontWeight: "600", flexShrink: 1 },
  cardSection: { fontSize: 11.5, fontWeight: "800", marginStart: "auto" },
  cardHeadline: { fontSize: 17.5, lineHeight: 23, fontWeight: "800", letterSpacing: -0.2 },
  cardSummary: { fontSize: 14, lineHeight: 20 },
  notice: { fontSize: 13, lineHeight: 18, borderRadius: 14, padding: 12, marginBottom: 12, overflow: "hidden" },
  readerCover: { paddingHorizontal: 20, paddingBottom: 24, gap: 14, overflow: "hidden" },
  roundGlass: { width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.18)", alignItems: "center", justifyContent: "center" },
  readerHeadline: { color: "#fff", fontSize: 29, lineHeight: 36, fontWeight: "800", letterSpacing: -0.5 },
  readerBody: { padding: 20, gap: 16 },
  readerSummary: { fontSize: 17.5, lineHeight: 27 },
  callout: { borderStartWidth: 3, borderRadius: 14, padding: 14, gap: 6 },
  calloutLabel: { fontSize: 12, fontWeight: "800", letterSpacing: 0.6, textTransform: "uppercase" },
  calloutText: { fontSize: 15.5, lineHeight: 23 },
  quote: { fontSize: 14.5, lineHeight: 21, borderStartWidth: 2, paddingStart: 12 },
  groundNote: { fontSize: 11.5, lineHeight: 16 },
  primaryButton: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 16, paddingVertical: 15 },
  primaryText: { color: "#fff", fontSize: 16, fontWeight: "800" },
  tiles: { flexDirection: "row", gap: 10 },
  tile: { flex: 1, alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 6, minHeight: 78, justifyContent: "center" },
  tileText: { fontSize: 12.5, fontWeight: "700", textAlign: "center" },
  panel: { borderWidth: 1, borderRadius: 20, padding: 16, gap: 8, overflow: "hidden" },
  panelTitle: { fontSize: 17, fontWeight: "800" },
  panelHint: { fontSize: 13, lineHeight: 18 },
  person: { width: 66, alignItems: "center", gap: 6 },
  personAvatar: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  personLetter: { fontSize: 20, fontWeight: "800" },
  personBusy: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.35)", alignItems: "center", justifyContent: "center" },
  personName: { fontSize: 12, fontWeight: "600" },
  ghostButton: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderWidth: 1, borderRadius: 14, paddingVertical: 11, marginTop: 4 },
  ghostText: { fontSize: 14, fontWeight: "700" },
  sparkPanel: { borderWidth: 0 },
  sparkEyebrow: { color: "#fff", fontSize: 12, fontWeight: "800", letterSpacing: 0.6, textTransform: "uppercase" },
  sparkTitle: { color: "#fff", fontSize: 21, fontWeight: "800" },
  sparkBody: { color: "rgba(255,255,255,0.92)", fontSize: 15, lineHeight: 22, flexShrink: 1 },
  sparkStep: { backgroundColor: "rgba(0,0,0,0.22)", borderRadius: 12, padding: 12, gap: 4 },
  sparkStepLabel: { color: "#FFD58F", fontSize: 11.5, fontWeight: "800", letterSpacing: 0.5, textTransform: "uppercase" },
  sparkMeta: { color: "rgba(255,255,255,0.7)", fontSize: 12 },
  sheet: { borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingTop: 8 },
  sheetHandle: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: "rgba(127,127,127,0.35)", marginBottom: 10 },
  bubble: { maxWidth: "86%", borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
  bubbleMine: { alignSelf: "flex-end" },
  bubbleTheirs: { alignSelf: "flex-start", borderWidth: 1 },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, borderWidth: 1, borderRadius: 22, marginHorizontal: 14, paddingStart: 14, padding: 6 },
  input: { flex: 1, fontSize: 15.5, maxHeight: 110, paddingVertical: 8 },
  sendButton: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  emptyTitle: { fontSize: 18, fontWeight: "800", textAlign: "center" },
  emptyDetail: { fontSize: 14, lineHeight: 20, textAlign: "center" },
});
