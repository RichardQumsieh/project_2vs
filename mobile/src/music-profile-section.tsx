/**
 * Music Profile section embedded inside ProfileSheet (self & other users).
 * High-tech, calm UI using existing theme colors and smooth withTiming motion (no springs).
 */

import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { t } from "./i18n";
import { clearLocalMusicQueue, syncMusicPrivacySettings } from "./music-history-tracker";
import {
  musicProfileApi,
  type MusicProfileRange,
  type MusicProfileResponse,
  type MusicProfileVisibility,
  type MusicSource,
  type TopSongSummary,
} from "./music-profile-api";
import { TasteMatchCard } from "./taste-match-card";
import { MusicRecapStoryModal, type RecapMode } from "./music-recap-story";
import { useColors, type Palette } from "./theme";

const EASE_SMOOTH = Easing.bezier(0.22, 1, 0.36, 1);

function LiveEqualizer({ color }: { color: string }) {
  const b1 = useSharedValue(0.35);
  const b2 = useSharedValue(0.85);
  const b3 = useSharedValue(0.5);

  useEffect(() => {
    b1.value = withRepeat(withTiming(1, { duration: 640, easing: Easing.inOut(Easing.quad) }), -1, true);
    b2.value = withRepeat(withTiming(0.28, { duration: 520, easing: Easing.inOut(Easing.quad) }), -1, true);
    b3.value = withRepeat(withTiming(0.95, { duration: 760, easing: Easing.inOut(Easing.quad) }), -1, true);
  }, [b1, b2, b3]);

  const s1 = useAnimatedStyle(() => ({ height: Math.round(b1.value * 14) }));
  const s2 = useAnimatedStyle(() => ({ height: Math.round(b2.value * 14) }));
  const s3 = useAnimatedStyle(() => ({ height: Math.round(b3.value * 14) }));

  return (
    <View style={styles.eqWrap}>
      <Animated.View style={[styles.eqBar, { backgroundColor: color }, s1]} />
      <Animated.View style={[styles.eqBar, { backgroundColor: color }, s2]} />
      <Animated.View style={[styles.eqBar, { backgroundColor: color }, s3]} />
    </View>
  );
}

const VISIBILITY_OPTIONS: readonly {
  id: MusicProfileVisibility;
  labelKey: "musicProfile.visibilityEveryone" | "musicProfile.visibilityContacts" | "musicProfile.visibilityOnlyMe";
}[] = [
  { id: "everyone", labelKey: "musicProfile.visibilityEveryone" },
  { id: "contacts", labelKey: "musicProfile.visibilityContacts" },
  { id: "only_me", labelKey: "musicProfile.visibilityOnlyMe" },
];

export function MusicProfileSection({
  userId,
  editable,
  personName,
}: {
  userId: string;
  editable: boolean;
  personName?: string;
}) {
  const colors = useColors();
  const [range, setRange] = useState<MusicProfileRange>("4w");
  const [data, setData] = useState<MusicProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [recapMode, setRecapMode] = useState<RecapMode | null>(null);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [pinPickerOpen, setPinPickerOpen] = useState(false);
  const [pinNote, setPinNote] = useState("");
  const [saving, setSaving] = useState(false);

  const reveal = useSharedValue(0);

  const load = useCallback(
    async (selectedRange: MusicProfileRange) => {
      try {
        const res = editable
          ? await musicProfileApi.me(selectedRange)
          : await musicProfileApi.user(userId, selectedRange);
        setData(res);
        if (editable && res.visible && res.settings) {
          syncMusicPrivacySettings(res.settings);
        }
      } catch {
        // Older server or offline: leave quiet
      } finally {
        setLoading(false);
        reveal.value = withTiming(1, { duration: 280, easing: EASE_SMOOTH });
      }
    },
    [editable, reveal, userId],
  );

  useEffect(() => {
    setLoading(true);
    void load(range);
  }, [load, range]);

  const fadeStyle = useAnimatedStyle(() => ({ opacity: reveal.value }));

  const updateSetting = useCallback(
    async (patch: {
      historyPaused?: boolean;
      profileVisibility?: MusicProfileVisibility;
      shareNowPlaying?: boolean;
    }) => {
      setSaving(true);
      try {
        void Haptics.selectionAsync();
        const { settings } = await musicProfileApi.updateSettings(patch);
        syncMusicPrivacySettings(settings);
        setData((prev) => (prev && prev.visible ? { ...prev, settings } : prev));
      } finally {
        setSaving(false);
      }
    },
    [],
  );

  const handlePinSong = useCallback(
    async (song: TopSongSummary) => {
      setSaving(true);
      try {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        const source: MusicSource =
          song.source === "sophia" ? "sophia" : song.source === "device" ? "device" : "youtube";
        const { settings } = await musicProfileApi.pinSong({
          trackKey: song.trackKey,
          source,
          videoId: song.videoId,
          sharedTrackId: song.sharedTrackId,
          title: song.title,
          artist: song.artist,
          artworkUrl: song.artworkUrl,
          note: pinNote.trim() || null,
        });
        setData((prev) => (prev && prev.visible ? { ...prev, pinnedSong: settings.pinnedSong, settings } : prev));
        setPinNote("");
        setPinPickerOpen(false);
      } finally {
        setSaving(false);
      }
    },
    [pinNote],
  );

  const handleUnpin = useCallback(async () => {
    setSaving(true);
    try {
      const { settings } = await musicProfileApi.pinSong(null);
      setData((prev) => (prev && prev.visible ? { ...prev, pinnedSong: null, settings } : prev));
    } finally {
      setSaving(false);
    }
  }, []);

  const confirmClearHistory = useCallback(() => {
    Alert.alert(
      t("musicProfile.clearHistoryTitle"),
      t("musicProfile.clearHistoryBody"),
      [
        { text: t("musicProfile.cancel"), style: "cancel" },
        {
          text: t("musicProfile.clearHistoryConfirm"),
          style: "destructive",
          onPress: () => {
            void (async () => {
              setSaving(true);
              try {
                await Promise.all([musicProfileApi.clearHistory(), clearLocalMusicQueue()]);
                await load(range);
              } finally {
                setSaving(false);
              }
            })();
          },
        },
      ],
    );
  }, [load, range]);

  if (loading && !data) {
    return (
      <View style={[styles.container, { borderColor: colors.line, backgroundColor: colors.paper }]}>
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={colors.purple} />
          <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t("musicProfile.title")}</Text>
        </View>
      </View>
    );
  }

  if (!data) return null;

  if (!data.visible) {
    return (
      <View style={[styles.container, { borderColor: colors.line, backgroundColor: colors.paper }]}>
        <View style={styles.hiddenRow}>
          <Ionicons name="lock-closed-outline" size={18} color={colors.muted} />
          <Text style={[styles.hiddenText, { color: colors.muted }]}>
            {data.reason === "contacts_only"
              ? t("musicProfile.contactsOnlyTitle")
              : t("musicProfile.privateTitle")}
          </Text>
        </View>
      </View>
    );
  }

  const hasPlays = data.stats.totalPlays > 0 || data.streak.activeDays > 0;
  const settings = data.settings;

  return (
    <Animated.View style={[styles.wrap, fadeStyle]}>
      {/* Header row */}
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          <Ionicons name="disc-outline" size={19} color={colors.purple} />
          <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t("musicProfile.title")}</Text>
        </View>
        <View style={styles.headerRight}>
          {/* 4w / All Time segmented pill */}
          <View style={[styles.segmentTrack, { backgroundColor: colors.lilac, borderColor: colors.line }]}>
            {(["4w", "all"] as const).map((r) => {
              const active = range === r;
              return (
                <Pressable
                  key={r}
                  accessibilityRole="button"
                  onPress={() => {
                    if (range !== r) {
                      void Haptics.selectionAsync();
                      setRange(r);
                    }
                  }}
                  style={[
                    styles.segmentBtn,
                    active ? { backgroundColor: colors.purple } : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentText,
                      { color: active ? "#FFFFFF" : colors.muted },
                    ]}
                  >
                    {r === "4w" ? t("musicProfile.range4w") : t("musicProfile.rangeAll")}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {editable ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("musicProfile.privacyTitle")}
              onPress={() => setPrivacyOpen((v) => !v)}
              style={[styles.iconBtn, { backgroundColor: colors.paper, borderColor: colors.line }]}
            >
              <Ionicons name="options-outline" size={17} color={colors.ink} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Live Now Playing card */}
      {data.nowPlaying ? (
        <View style={[styles.nowPlayingCard, { backgroundColor: colors.paper, borderColor: colors.purple }]}>
          {data.nowPlaying.artworkUrl ? (
            <Image source={{ uri: data.nowPlaying.artworkUrl }} style={styles.nowArt} contentFit="cover" />
          ) : (
            <View style={[styles.nowArt, { backgroundColor: colors.lilac, alignItems: "center", justifyContent: "center" }]}>
              <Ionicons name="musical-notes" size={18} color={colors.purple} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <View style={styles.liveTagRow}>
              <LiveEqualizer color={colors.purple} />
              <Text style={[styles.liveTag, { color: colors.purple }]}>{t("musicProfile.nowPlaying")}</Text>
            </View>
            <Text style={[styles.trackTitle, { color: colors.ink }]} numberOfLines={1}>
              {data.nowPlaying.title}
            </Text>
            <Text style={[styles.trackArtist, { color: colors.muted }]} numberOfLines={1}>
              {data.nowPlaying.artist}
            </Text>
          </View>
          <View style={[styles.livePill, { backgroundColor: colors.greenWash }]}>
            <Text style={[styles.livePillText, { color: colors.green }]}>{t("musicProfile.live")}</Text>
          </View>
        </View>
      ) : null}

      {/* Own-profile Privacy & History Drawer */}
      {editable && privacyOpen && settings ? (
        <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <Text style={[styles.cardHeading, { color: colors.ink }]}>{t("musicProfile.privacyTitle")}</Text>

          <Text style={[styles.settingLabel, { color: colors.muted }]}>{t("musicProfile.visibilityLabel")}</Text>
          <View style={styles.visRow}>
            {VISIBILITY_OPTIONS.map((opt) => {
              const active = settings.profileVisibility === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  disabled={saving}
                  onPress={() => void updateSetting({ profileVisibility: opt.id })}
                  style={[
                    styles.visChip,
                    {
                      backgroundColor: active ? colors.purple : colors.bg,
                      borderColor: active ? colors.purple : colors.line,
                    },
                  ]}
                >
                  <Text style={[styles.visChipText, { color: active ? "#FFFFFF" : colors.ink }]}>
                    {t(opt.labelKey)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={[styles.switchRow, { borderTopColor: colors.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.switchTitle, { color: colors.ink }]}>{t("musicProfile.shareNowPlaying")}</Text>
              <Text style={[styles.switchHint, { color: colors.muted }]}>{t("musicProfile.shareNowPlayingHint")}</Text>
            </View>
            <Switch
              value={settings.shareNowPlaying}
              disabled={saving}
              onValueChange={(v) => void updateSetting({ shareNowPlaying: v })}
              trackColor={{ false: colors.line, true: colors.purple }}
            />
          </View>

          <View style={[styles.switchRow, { borderTopColor: colors.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.switchTitle, { color: colors.ink }]}>{t("musicProfile.pauseHistory")}</Text>
              <Text style={[styles.switchHint, { color: colors.muted }]}>{t("musicProfile.pauseHistoryHint")}</Text>
            </View>
            <Switch
              value={settings.historyPaused}
              disabled={saving}
              onValueChange={(v) => void updateSetting({ historyPaused: v })}
              trackColor={{ false: colors.line, true: colors.amber }}
            />
          </View>

          <Pressable
            disabled={saving}
            onPress={confirmClearHistory}
            style={[styles.clearBtn, { backgroundColor: colors.redWash }]}
          >
            <Ionicons name="trash-outline" size={16} color={colors.red} />
            <Text style={[styles.clearBtnText, { color: colors.red }]}>{t("musicProfile.clearHistory")}</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Weekly & Yearly Recap Entry Cards (own profile) */}
      {editable && (data.recaps.weeklyAvailable || data.recaps.yearlyAvailable) ? (
        <View style={styles.recapRow}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setRecapMode({ kind: "weekly" });
            }}
            style={[styles.recapCard, { backgroundColor: colors.purple }]}
          >
            <View style={styles.recapTop}>
              <Ionicons name="sparkles" size={16} color="#FFFFFF" />
              <Text style={styles.recapBadge}>{t("musicRecap.openRecap")}</Text>
            </View>
            <Text style={styles.recapTitle}>{t("musicRecap.weeklyCardTitle")}</Text>
            <Text style={styles.recapSub} numberOfLines={2}>
              {t("musicRecap.weeklyCardSubtitle")}
            </Text>
          </Pressable>

          {data.recaps.yearlyAvailable ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setRecapMode({ kind: "yearly", year: data.recaps.yearlyYear });
              }}
              style={[styles.recapCard, { backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.purple }]}
            >
              <View style={styles.recapTop}>
                <Ionicons name="planet-outline" size={16} color={colors.purple} />
                <Text style={[styles.recapBadge, { color: colors.purple }]}>{t("musicRecap.openRecap")}</Text>
              </View>
              <Text style={[styles.recapTitle, { color: colors.ink }]}>
                {t("musicRecap.yearlyCardTitle", { year: data.recaps.yearlyYear })}
              </Text>
              <Text style={[styles.recapSub, { color: colors.muted }]} numberOfLines={2}>
                {t("musicRecap.yearlyCardSubtitle")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* Stats & Streak Strip */}
      {hasPlays ? (
        <View style={[styles.statsStrip, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <View style={styles.statCell}>
            <Text style={[styles.statVal, { color: colors.ink }]}>
              {t("musicProfile.minutes", { count: data.stats.totalMinutes })}
            </Text>
            <Text style={[styles.statSub, { color: colors.muted }]}>
              {t("musicProfile.plays", { count: data.stats.totalPlays })}
            </Text>
          </View>
          <View style={[styles.statDivider, { backgroundColor: colors.line }]} />
          <View style={styles.statCell}>
            <Text style={[styles.statVal, { color: colors.purple }]}>
              {t("musicProfile.streakDays", { count: data.streak.currentDays })}
            </Text>
            <Text style={[styles.statSub, { color: colors.muted }]}>
              {t("musicProfile.longestStreak", { count: data.streak.longestDays })}
            </Text>
          </View>
        </View>
      ) : null}

      {/* Song of the Week Pin */}
      {data.pinnedSong || editable ? (
        <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.titleGroup}>
              <Ionicons name="pin-outline" size={16} color={colors.purple} />
              <Text style={[styles.cardHeading, { color: colors.ink }]}>{t("musicProfile.songOfTheWeek")}</Text>
            </View>
            {editable ? (
              <View style={{ flexDirection: "row", gap: 10 }}>
                {data.pinnedSong ? (
                  <Pressable onPress={() => void handleUnpin()}>
                    <Text style={[styles.linkText, { color: colors.muted }]}>{t("musicProfile.unpin")}</Text>
                  </Pressable>
                ) : null}
                {data.topSongs.length > 0 ? (
                  <Pressable onPress={() => setPinPickerOpen(true)}>
                    <Text style={[styles.linkText, { color: colors.purple }]}>
                      {data.pinnedSong ? t("musicProfile.changePin") : t("musicProfile.pinSong")}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
          {data.pinnedSong ? (
            <View style={styles.pinBody}>
              {data.pinnedSong.artworkUrl ? (
                <Image source={{ uri: data.pinnedSong.artworkUrl }} style={styles.pinArt} contentFit="cover" />
              ) : (
                <View style={[styles.pinArt, { backgroundColor: colors.lilac, alignItems: "center", justifyContent: "center" }]}>
                  <Ionicons name="musical-note" size={20} color={colors.purple} />
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={[styles.trackTitle, { color: colors.ink }]} numberOfLines={1}>
                  {data.pinnedSong.title}
                </Text>
                <Text style={[styles.trackArtist, { color: colors.muted }]} numberOfLines={1}>
                  {data.pinnedSong.artist}
                </Text>
                {data.pinnedSong.note ? (
                  <Text style={[styles.pinNoteText, { color: colors.purple }]} numberOfLines={2}>
                    “{data.pinnedSong.note}”
                  </Text>
                ) : null}
              </View>
            </View>
          ) : (
            <Text style={[styles.emptyHint, { color: colors.muted }]}>{t("musicProfile.pinEmpty")}</Text>
          )}
        </View>
      ) : null}

      {/* Top Songs */}
      {data.topSongs.length > 0 ? (
        <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <Text style={[styles.cardHeading, { color: colors.ink }]}>{t("musicProfile.topSongs")}</Text>
          <View style={styles.rowsGap}>
            {data.topSongs.map((song, idx) => (
              <View key={song.trackKey} style={styles.rankRow}>
                <Text style={[styles.rankIndex, { color: colors.muted }]}>{idx + 1}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.trackTitle, { color: colors.ink }]} numberOfLines={1}>
                    {song.title}
                  </Text>
                  <Text style={[styles.trackArtist, { color: colors.muted }]} numberOfLines={1}>
                    {song.artist}
                  </Text>
                </View>
                <View style={[styles.countPill, { backgroundColor: colors.lilac }]}>
                  <Text style={[styles.countPillText, { color: colors.purple }]}>{song.playCount}×</Text>
                </View>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {/* Top Artists */}
      {data.topArtists.length > 0 ? (
        <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <Text style={[styles.cardHeading, { color: colors.ink }]}>{t("musicProfile.topArtists")}</Text>
          <View style={styles.rowsGap}>
            {data.topArtists.map((artist, idx) => (
              <View key={artist.artist} style={styles.rankRow}>
                <Text style={[styles.rankIndex, { color: colors.muted }]}>{idx + 1}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.trackTitle, { color: colors.ink }]} numberOfLines={1}>
                    {artist.artist}
                  </Text>
                  {artist.topTrackTitle ? (
                    <Text style={[styles.trackArtist, { color: colors.muted }]} numberOfLines={1}>
                      {artist.topTrackTitle}
                    </Text>
                  ) : null}
                </View>
                <Text style={[styles.artistMeta, { color: colors.muted }]}>
                  {t("musicProfile.plays", { count: artist.playCount })}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {/* Taste Match + weekly Blend (other people only) */}
      {!editable && data.visible ? <TasteMatchCard userId={userId} name={personName} /> : null}

      {/* Taste Summary / Sound DNA */}
      {data.taste.genres.length > 0 ? (
        <TasteSummaryCard taste={data.taste} colors={colors} />
      ) : null}

      {/* Recent Shares */}
      {data.recentShares.length > 0 ? (
        <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <Text style={[styles.cardHeading, { color: colors.ink }]}>{t("musicProfile.recentShares")}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
            {data.recentShares.map((item) => (
              <View
                key={item.trackId}
                style={[styles.shareChip, { backgroundColor: colors.bg, borderColor: colors.line }]}
              >
                <Ionicons name="paper-plane-outline" size={14} color={colors.purple} />
                <View style={{ maxWidth: 150 }}>
                  <Text style={[styles.shareTitle, { color: colors.ink }]} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={[styles.shareArtist, { color: colors.muted }]} numberOfLines={1}>
                    {item.artist}
                  </Text>
                </View>
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {/* Empty state */}
      {!hasPlays ? (
        <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line, alignItems: "center", paddingVertical: 22 }]}>
          <Ionicons name="headset-outline" size={28} color={colors.purple} />
          <Text style={[styles.emptyTitle, { color: colors.ink }]}>{t("musicProfile.emptyTitle")}</Text>
          <Text style={[styles.emptySubtitle, { color: colors.muted }]}>{t("musicProfile.emptySubtitle")}</Text>
        </View>
      ) : null}

      {/* Pin Song Picker Modal */}
      <Modal visible={pinPickerOpen} transparent animationType="fade" onRequestClose={() => setPinPickerOpen(false)}>
        <Pressable style={[styles.modalScrim, { backgroundColor: colors.scrim }]} onPress={() => setPinPickerOpen(false)}>
          <Pressable style={[styles.modalSheet, { backgroundColor: colors.paper, borderColor: colors.line }]} onPress={() => undefined}>
            <Text style={[styles.modalTitle, { color: colors.ink }]}>{t("musicProfile.pinPickerTitle")}</Text>
            <TextInput
              value={pinNote}
              onChangeText={setPinNote}
              placeholder={t("musicProfile.pinNotePlaceholder")}
              placeholderTextColor={colors.muted}
              maxLength={160}
              style={[styles.noteInput, { backgroundColor: colors.bg, borderColor: colors.line, color: colors.ink }]}
            />
            <ScrollView style={{ maxHeight: 280 }}>
              {data.topSongs.map((song) => (
                <Pressable
                  key={song.trackKey}
                  onPress={() => void handlePinSong(song)}
                  style={[styles.pickerRow, { borderBottomColor: colors.line }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.trackTitle, { color: colors.ink }]} numberOfLines={1}>
                      {song.title}
                    </Text>
                    <Text style={[styles.trackArtist, { color: colors.muted }]} numberOfLines={1}>
                      {song.artist}
                    </Text>
                  </View>
                  <Ionicons name="pin" size={16} color={colors.purple} />
                </Pressable>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Weekly / Yearly Recap Story Modal */}
      <MusicRecapStoryModal
        visible={Boolean(recapMode)}
        mode={recapMode}
        onClose={() => setRecapMode(null)}
      />
    </Animated.View>
  );
}

function TasteSummaryCard({
  taste,
  colors,
}: {
  taste: { genres: { label: string; percent: number }[]; moods: { label: string; percent: number }[]; topVibe: string | null };
  colors: Palette;
}) {
  const barPalette = [colors.purple, colors.green, colors.amber, colors.purpleDark, colors.muted];
  return (
    <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
      <View style={styles.cardHeaderRow}>
        <Text style={[styles.cardHeading, { color: colors.ink }]}>{t("musicProfile.tasteSummary")}</Text>
        {taste.topVibe ? (
          <View style={[styles.vibeBadge, { backgroundColor: colors.lilac }]}>
            <Text style={[styles.vibeBadgeText, { color: colors.purple }]}>{taste.topVibe}</Text>
          </View>
        ) : null}
      </View>

      {/* Proportional DNA bar */}
      <View style={styles.dnaBar}>
        {taste.genres.slice(0, 5).map((g, i) => (
          <View
            key={g.label}
            style={{
              flex: Math.max(g.percent, 8),
              height: "100%",
              backgroundColor: barPalette[i % barPalette.length],
            }}
          />
        ))}
      </View>

      {/* Genre & Mood chips */}
      <View style={styles.chipWrap}>
        {taste.genres.slice(0, 4).map((g, i) => (
          <View key={g.label} style={[styles.dnaChip, { backgroundColor: colors.bg, borderColor: colors.line }]}>
            <View style={[styles.dot, { backgroundColor: barPalette[i % barPalette.length] }]} />
            <Text style={[styles.dnaChipText, { color: colors.ink }]}>
              {g.label} {g.percent}%
            </Text>
          </View>
        ))}
        {taste.moods.slice(0, 3).map((m) => (
          <View key={m.label} style={[styles.dnaChip, { backgroundColor: colors.lilac, borderColor: "transparent" }]}>
            <Text style={[styles.dnaChipText, { color: colors.purple }]}>{m.label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: "100%", marginTop: 22, gap: 12 },
  container: { width: "100%", marginTop: 20, padding: 14, borderRadius: 18, borderWidth: 1 },
  loadingRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  hiddenRow: { flexDirection: "row", alignItems: "center", gap: 10, justifyContent: "center", paddingVertical: 6 },
  hiddenText: { fontSize: 13, fontWeight: "600" },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  titleGroup: { flexDirection: "row", alignItems: "center", gap: 7 },
  sectionTitle: { fontSize: 16, fontWeight: "800" },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  segmentTrack: { flexDirection: "row", padding: 3, borderRadius: 999, borderWidth: 1 },
  segmentBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  segmentText: { fontSize: 11, fontWeight: "700" },
  iconBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  nowPlayingCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 18,
    borderWidth: 1,
  },
  nowArt: { width: 44, height: 44, borderRadius: 12 },
  liveTagRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 2 },
  liveTag: { fontSize: 11, fontWeight: "700" },
  livePill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999 },
  livePillText: { fontSize: 10, fontWeight: "800", letterSpacing: 0.8 },
  eqWrap: { flexDirection: "row", alignItems: "flex-end", gap: 2, height: 14 },
  eqBar: { width: 2.5, borderRadius: 2 },
  recapRow: { flexDirection: "row", gap: 10 },
  recapCard: { flex: 1, padding: 14, borderRadius: 18, gap: 6 },
  recapTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  recapBadge: { color: "rgba(255,255,255,0.9)", fontSize: 11, fontWeight: "800" },
  recapTitle: { color: "#FFFFFF", fontSize: 15, fontWeight: "800", marginTop: 2 },
  recapSub: { color: "rgba(255,255,255,0.8)", fontSize: 12, lineHeight: 16 },
  statsStrip: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  statCell: { flex: 1, alignItems: "center" },
  statDivider: { width: 1, height: 28 },
  statVal: { fontSize: 17, fontWeight: "800" },
  statSub: { fontSize: 12, marginTop: 2 },
  card: { padding: 14, borderRadius: 18, borderWidth: 1, gap: 10 },
  cardHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cardHeading: { fontSize: 14, fontWeight: "800" },
  linkText: { fontSize: 13, fontWeight: "700" },
  pinBody: { flexDirection: "row", alignItems: "center", gap: 12 },
  pinArt: { width: 48, height: 48, borderRadius: 12 },
  pinNoteText: { fontSize: 12, fontStyle: "italic", marginTop: 3 },
  emptyHint: { fontSize: 13 },
  rowsGap: { gap: 10 },
  rankRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  rankIndex: { width: 18, fontSize: 13, fontWeight: "800", textAlign: "center" },
  trackTitle: { fontSize: 14, fontWeight: "700" },
  trackArtist: { fontSize: 12, marginTop: 1 },
  countPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999 },
  countPillText: { fontSize: 12, fontWeight: "800" },
  artistMeta: { fontSize: 12, fontWeight: "600" },
  vibeBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  vibeBadgeText: { fontSize: 11, fontWeight: "700" },
  dnaBar: { flexDirection: "row", height: 8, borderRadius: 999, overflow: "hidden", gap: 2 },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  dnaChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  dnaChipText: { fontSize: 12, fontWeight: "600" },
  shareChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 14,
    borderWidth: 1,
  },
  shareTitle: { fontSize: 13, fontWeight: "700" },
  shareArtist: { fontSize: 11, marginTop: 1 },
  emptyTitle: { fontSize: 15, fontWeight: "800", marginTop: 8 },
  emptySubtitle: { fontSize: 13, textAlign: "center", marginTop: 4, lineHeight: 19, maxWidth: 260 },
  settingLabel: { fontSize: 12, fontWeight: "600" },
  visRow: { flexDirection: "row", gap: 8 },
  visChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
  },
  visChipText: { fontSize: 12, fontWeight: "700" },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  switchTitle: { fontSize: 13, fontWeight: "700" },
  switchHint: { fontSize: 11, marginTop: 2, lineHeight: 15 },
  clearBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 11,
    borderRadius: 12,
    marginTop: 4,
  },
  clearBtnText: { fontSize: 13, fontWeight: "700" },
  modalScrim: { flex: 1, justifyContent: "center", paddingHorizontal: 22 },
  modalSheet: { borderRadius: 22, padding: 18, borderWidth: 1, gap: 12 },
  modalTitle: { fontSize: 16, fontWeight: "800" },
  noteInput: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
