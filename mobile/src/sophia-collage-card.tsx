/**
 * Photo & video collage card for Sophia's chat (`find_media` tool).
 *
 * - Renders a clean masonry / 3-up grid of backend-proxied photos (up to 9)
 *   plus a horizontal strip of 2–3 videos with play badges and durations.
 * - Tapping any photo opens a fullscreen swipeable lightbox with source credit,
 *   "Open source", "Save to gallery", and "Share".
 * - Tapping a YouTube video opens the existing in-app `YoutubeEmbedPlayer`
 *   (`/yt-player`); non-YouTube videos open externally.
 */

import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  FlatList,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";
import { API_URL, authHeaders } from "./api";
import { chatGlassTokens, GlassOrbs } from "./chat-glass";
import { withAlpha } from "./color";
import { dirIcon, t } from "./i18n";
import type { CollageImage, CollageVideo, MediaCollage } from "./sophia-agent-api";
import { collageRowsFor, type CollageRowSpec } from "./sophia-collage-model";
export { collageRowsFor, type CollageRowSpec };
import { saveRemoteMediaToGallery, shareRemoteMedia } from "./sophia-media-actions";
import { useColors, type Palette } from "./theme";
import { useViewerChrome } from "./viewer-chrome";
import { YoutubeEmbedPlayer } from "./youtube-embed-player";

const ENTER = FadeIn.duration(220).reduceMotion(ReduceMotion.System);
const EXIT = FadeOut.duration(150).reduceMotion(ReduceMotion.System);



export function collageCountLabel(imagesCount: number, videosCount: number): string {
  const parts: string[] = [];
  if (imagesCount === 1) parts.push(t("collage.onePhoto"));
  else if (imagesCount > 1) parts.push(t("collage.photosCount", { count: imagesCount }));
  if (videosCount === 1) parts.push(t("collage.oneVideo"));
  else if (videosCount > 1) parts.push(t("collage.videosCount", { count: videosCount }));
  return parts.join(" · ");
}

function proxySource(pathOrUrl: string, cookie: string) {
  const uri = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : `${API_URL}${pathOrUrl}`;
  return { uri, headers: authHeaders(cookie) };
}

export function MediaCollageCard({
  collage,
  cookie,
}: {
  collage: MediaCollage;
  cookie: string;
}) {
  const colors = useColors();
  const glass = chatGlassTokens(colors.scheme);
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [activeVideo, setActiveVideo] = useState<CollageVideo | null>(null);
  const [videoPlaying, setVideoPlaying] = useState(true);
  const [videoError, setVideoError] = useState<string | null>(null);

  const rows = useMemo(() => collageRowsFor(collage.images.length), [collage.images.length]);
  const countText = useMemo(
    () => collageCountLabel(collage.images.length, collage.videos.length),
    [collage.images.length, collage.videos.length],
  );

  const openVideo = useCallback((video: CollageVideo) => {
    if (video.videoId) {
      setVideoError(null);
      setVideoPlaying(true);
      setActiveVideo(video);
    } else if (video.watchUrl) {
      void Linking.openURL(video.watchUrl).catch(() => undefined);
    }
  }, []);

  if (collage.images.length === 0 && collage.videos.length === 0) {
    return (
      <Animated.View entering={ENTER} exiting={EXIT} style={[styles.card, { backgroundColor: glass.tint, borderColor: glass.border }]}>
        <Text style={styles.emptyText}>{t("collage.nothingFound")}</Text>
      </Animated.View>
    );
  }

  return (
    <>
      <Animated.View
        entering={ENTER}
        exiting={EXIT}
        style={[styles.card, { backgroundColor: glass.tint, borderColor: glass.border }]}
      >
        <GlassOrbs variant={1} />
        <View style={styles.header}>
          <Ionicons name="images-outline" size={16} color={colors.purple} />
          <Text style={styles.queryTitle} numberOfLines={1}>{collage.query}</Text>
          {countText ? (
            <View style={styles.countPill}>
              <Text style={styles.countPillText}>{countText}</Text>
            </View>
          ) : null}
        </View>

        {rows.length > 0 ? (
          <View style={styles.grid}>
            {rows.map((row, rowIdx) => (
              <View key={rowIdx} style={[styles.gridRow, { height: row.height }]}>
                {row.indices.map((imgIndex, colIdx) => {
                  const item = collage.images[imgIndex];
                  if (!item) return null;
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      accessibilityLabel={item.title}
                      onPress={() => setViewerIndex(imgIndex)}
                      style={({ pressed }) => [
                        styles.tile,
                        { flex: row.weights[colIdx] ?? 1 },
                        pressed && styles.pressed,
                      ]}
                    >
                      <Image
                        source={proxySource(item.proxyThumbnailUrl, cookie)}
                        style={styles.tileImage}
                        contentFit="cover"
                        transition={200}
                        accessibilityLabel={item.title}
                      />
                      {item.sourceDomain ? (
                        <View style={styles.domainBadge}>
                          <Text style={styles.domainBadgeText} numberOfLines={1}>{item.sourceDomain}</Text>
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
        ) : null}

        {collage.videos.length > 0 ? (
          <View style={styles.videoSection}>
            <View style={styles.videoHeadingRow}>
              <Ionicons name="play-circle-outline" size={14} color={colors.purple} />
              <Text style={styles.videoHeading}>{t("collage.videosHeading")}</Text>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.videoStrip}
            >
              {collage.videos.map((video) => (
                <Pressable
                  key={video.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${t("collage.watchVideo")}: ${video.title}`}
                  onPress={() => openVideo(video)}
                  style={({ pressed }) => [styles.videoCard, pressed && styles.pressed]}
                >
                  <View style={styles.videoThumbWrap}>
                    <Image
                      source={proxySource(video.proxyThumbnailUrl, cookie)}
                      style={styles.videoThumb}
                      contentFit="cover"
                      transition={200}
                    />
                    <View style={styles.playOverlay}>
                      <View style={styles.playCircle}>
                        <Ionicons name="play" size={18} color="#FFFFFF" style={{ marginLeft: 2 }} />
                      </View>
                    </View>
                    {video.durationLabel ? (
                      <View style={styles.durationPill}>
                        <Text style={styles.durationText}>{video.durationLabel}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.videoTitle} numberOfLines={2}>{video.title}</Text>
                  <Text style={styles.videoMeta} numberOfLines={1}>
                    {video.channel ? `${video.channel} · ${video.sourceDomain}` : video.sourceDomain}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        ) : null}
      </Animated.View>

      {viewerIndex !== null ? (
        <CollageLightboxModal
          images={collage.images}
          initialIndex={viewerIndex}
          cookie={cookie}
          onClose={() => setViewerIndex(null)}
        />
      ) : null}

      {activeVideo && activeVideo.videoId ? (
        <Modal
          visible
          animationType="fade"
          transparent
          statusBarTranslucent
          navigationBarTranslucent
          onRequestClose={() => setActiveVideo(null)}
        >
          <View style={styles.videoModalBackdrop}>
            <View style={[styles.videoModalCard, { backgroundColor: colors.paper, borderColor: glass.border }]}>
              <View style={styles.videoModalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.videoModalTitle} numberOfLines={2}>{activeVideo.title}</Text>
                  {activeVideo.channel ? (
                    <Text style={styles.videoModalSub} numberOfLines={1}>{activeVideo.channel}</Text>
                  ) : null}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("collage.closeViewer")}
                  hitSlop={10}
                  onPress={() => setActiveVideo(null)}
                  style={styles.videoModalClose}
                >
                  <Ionicons name="close" size={20} color={colors.ink} />
                </Pressable>
              </View>
              <View style={styles.videoStage}>
                <YoutubeEmbedPlayer
                  videoId={activeVideo.videoId}
                  playing={videoPlaying}
                  fullscreen
                  onError={() => setVideoError(t("collage.openOnWeb", { domain: activeVideo.sourceDomain || "YouTube" }))}
                />
              </View>
              <View style={styles.videoModalFooter}>
                {videoError ? <Text style={styles.videoModalError}>{videoError}</Text> : <View style={{ flex: 1 }} />}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void Linking.openURL(activeVideo.watchUrl).catch(() => undefined)}
                  style={({ pressed }) => [styles.openSourceBtn, pressed && styles.pressed]}
                >
                  <Ionicons name="open-outline" size={14} color={colors.purple} />
                  <Text style={styles.openSourceText}>{t("collage.openOnWeb", { domain: activeVideo.sourceDomain || "YouTube" })}</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

function CollageLightboxModal({
  images,
  initialIndex,
  cookie,
  onClose,
}: {
  images: CollageImage[];
  initialIndex: number;
  cookie: string;
  onClose: () => void;
}) {
  const chrome = useViewerChrome();
  const screenWidth = Dimensions.get("window").width;
  const listRef = useRef<FlatList<CollageImage>>(null);
  const [index, setIndex] = useState(Math.max(0, Math.min(images.length - 1, initialIndex)));
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const current = images[index] ?? images[0];

  const onMomentumEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const next = Math.round(event.nativeEvent.contentOffset.x / Math.max(1, screenWidth));
      setIndex(Math.max(0, Math.min(images.length - 1, next)));
      setNotice(null);
    },
    [images.length, screenWidth],
  );

  const stepTo = useCallback(
    (target: number) => {
      const clamped = Math.max(0, Math.min(images.length - 1, target));
      setIndex(clamped);
      setNotice(null);
      listRef.current?.scrollToIndex({ index: clamped, animated: true });
    },
    [images.length],
  );

  const handleSave = useCallback(async () => {
    if (!current || saving) return;
    setSaving(true);
    setNotice(null);
    const res = await saveRemoteMediaToGallery({
      urlOrPath: current.proxyImageUrl,
      cookie,
      id: current.id,
      kind: "image",
    });
    setSaving(false);
    if (res.ok) {
      setNotice(t("mediaCard.savedToGallery"));
    } else if (res.reason === "permission") {
      setNotice(t("mediaCard.galleryPermission"));
    } else {
      setNotice(t("mediaCard.saveFailed"));
    }
  }, [cookie, current, saving]);

  const handleShare = useCallback(async () => {
    if (!current || sharing) return;
    setSharing(true);
    setNotice(null);
    const res = await shareRemoteMedia({
      urlOrPath: current.proxyImageUrl,
      cookie,
      id: current.id,
      kind: "image",
      dialogTitle: current.title,
    });
    setSharing(false);
    if (!res.ok) {
      setNotice(t("mediaCard.shareFailed"));
    }
  }, [cookie, current, sharing]);

  return (
    <Modal visible animationType="fade" transparent statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <View style={[lightboxStyles.root, { paddingBottom: chrome.paddingBottom }]}>
        <View
          style={[
            lightboxStyles.toolbar,
            { paddingTop: chrome.paddingTop, paddingLeft: chrome.paddingLeft, paddingRight: chrome.paddingRight },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("collage.closeViewer")}
            onPress={onClose}
            style={lightboxStyles.iconBtn}
          >
            <Ionicons name="close" size={24} color="#FFFFFF" />
          </Pressable>
          <Text style={lightboxStyles.counter}>
            {t("collage.photoOf", { current: index + 1, total: images.length })}
          </Text>
          <View style={lightboxStyles.toolbarActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("mediaCard.saveToGallery")}
              disabled={saving}
              onPress={() => void handleSave()}
              style={lightboxStyles.iconBtn}
            >
              {saving ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Ionicons name="download-outline" size={22} color="#FFFFFF" />}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("mediaCard.share")}
              disabled={sharing}
              onPress={() => void handleShare()}
              style={lightboxStyles.iconBtn}
            >
              {sharing ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Ionicons name="share-outline" size={22} color="#FFFFFF" />}
            </Pressable>
          </View>
        </View>

        <View style={lightboxStyles.stage}>
          <FlatList
            ref={listRef}
            data={images}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            initialScrollIndex={index}
            getItemLayout={(_, idx) => ({ length: screenWidth, offset: screenWidth * idx, index: idx })}
            onMomentumScrollEnd={onMomentumEnd}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => (
              <View style={[lightboxStyles.slide, { width: screenWidth }]}>
                <Image
                  source={proxySource(item.proxyImageUrl, cookie)}
                  placeholder={proxySource(item.proxyThumbnailUrl, cookie)}
                  style={lightboxStyles.fullImage}
                  contentFit="contain"
                  transition={180}
                  accessibilityLabel={item.title}
                />
              </View>
            )}
          />
          {images.length > 1 && index > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("collage.previousPhoto")}
              onPress={() => stepTo(index - 1)}
              style={[lightboxStyles.navArrow, lightboxStyles.navLeft]}
            >
              <Ionicons name={dirIcon("chevron-back")} size={22} color="#FFFFFF" />
            </Pressable>
          ) : null}
          {images.length > 1 && index < images.length - 1 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("collage.nextPhoto")}
              onPress={() => stepTo(index + 1)}
              style={[lightboxStyles.navArrow, lightboxStyles.navRight]}
            >
              <Ionicons name={dirIcon("chevron-forward")} size={22} color="#FFFFFF" />
            </Pressable>
          ) : null}
        </View>

        {notice ? <Text style={lightboxStyles.notice}>{notice}</Text> : null}

        {current ? (
          <View style={lightboxStyles.footer}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={lightboxStyles.caption} numberOfLines={2}>{current.title}</Text>
              <Text style={lightboxStyles.credit} numberOfLines={1}>
                {t("collage.sourceCredit", { domain: current.credit || current.sourceDomain || "web" })}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("collage.openSource")}
              onPress={() => void Linking.openURL(current.sourceUrl).catch(() => undefined)}
              style={lightboxStyles.sourceBtn}
            >
              <Ionicons name="open-outline" size={14} color="#FFFFFF" />
              <Text style={lightboxStyles.sourceBtnText}>{t("collage.openSource")}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const lightboxStyles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0A0A10" },
  toolbar: {
    minHeight: 56,
    paddingHorizontal: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  toolbarActions: { flexDirection: "row", alignItems: "center" },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  counter: { color: "rgba(255,255,255,0.88)", fontSize: 13.5, fontWeight: "600" },
  stage: { flex: 1, position: "relative" },
  slide: { flex: 1, alignItems: "center", justifyContent: "center" },
  fullImage: { width: "100%", height: "100%" },
  navArrow: {
    position: "absolute",
    top: "46%",
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(0,0,0,0.48)",
    alignItems: "center",
    justifyContent: "center",
  },
  navLeft: { left: 12 },
  navRight: { right: 12 },
  notice: { color: "#FFFFFF", textAlign: "center", fontSize: 13, paddingVertical: 6 },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: "rgba(18,18,28,0.86)",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.12)",
  },
  caption: { color: "#FFFFFF", fontSize: 13.5, fontWeight: "600", lineHeight: 18 },
  credit: { color: "rgba(255,255,255,0.68)", fontSize: 12 },
  sourceBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  sourceBtnText: { color: "#FFFFFF", fontSize: 12.5, fontWeight: "600" },
});

function makeStyles(colors: Palette) {
  return StyleSheet.create({
    card: {
      borderRadius: 20,
      borderWidth: 1,
      padding: 12,
      gap: 10,
      overflow: "hidden",
      marginTop: 4,
    },
    header: { flexDirection: "row", alignItems: "center", gap: 8 },
    queryTitle: { flex: 1, color: colors.ink, fontSize: 13.5, fontWeight: "700" },
    countPill: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: withAlpha(colors.purple, 0.14),
    },
    countPillText: { color: colors.purple, fontSize: 11, fontWeight: "700" },
    grid: { gap: 5 },
    gridRow: { flexDirection: "row", gap: 5 },
    tile: {
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: withAlpha(colors.ink, 0.06),
      position: "relative",
    },
    tileImage: { width: "100%", height: "100%" },
    domainBadge: {
      position: "absolute",
      left: 6,
      bottom: 6,
      maxWidth: "85%",
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: "rgba(10,10,16,0.62)",
    },
    domainBadgeText: { color: "#FFFFFF", fontSize: 9.5, fontWeight: "600" },
    videoSection: { gap: 8, paddingTop: 2 },
    videoHeadingRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    videoHeading: { color: colors.muted, fontSize: 12, fontWeight: "700" },
    videoStrip: { gap: 10, paddingRight: 4 },
    videoCard: {
      width: 204,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.paper,
      overflow: "hidden",
      paddingBottom: 8,
      gap: 4,
    },
    videoThumbWrap: {
      width: "100%",
      height: 114,
      backgroundColor: "#111118",
      position: "relative",
    },
    videoThumb: { width: "100%", height: "100%" },
    playOverlay: {
      position: "absolute", top: 0, right: 0, bottom: 0, left: 0,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(0,0,0,0.18)",
    },
    playCircle: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: "rgba(12,12,20,0.72)",
      borderWidth: 1.5,
      borderColor: "rgba(255,255,255,0.85)",
      alignItems: "center",
      justifyContent: "center",
    },
    durationPill: {
      position: "absolute",
      right: 6,
      bottom: 6,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 5,
      backgroundColor: "rgba(10,10,16,0.8)",
    },
    durationText: { color: "#FFFFFF", fontSize: 10.5, fontWeight: "700" },
    videoTitle: {
      color: colors.ink,
      fontSize: 12.5,
      fontWeight: "600",
      lineHeight: 16,
      paddingHorizontal: 8,
      paddingTop: 2,
    },
    videoMeta: { color: colors.muted, fontSize: 11, paddingHorizontal: 8 },
    emptyText: { color: colors.muted, fontSize: 13 },
    videoModalBackdrop: {
      flex: 1,
      backgroundColor: "rgba(8,8,14,0.76)",
      justifyContent: "center",
      paddingHorizontal: 14,
    },
    videoModalCard: {
      borderRadius: 20,
      borderWidth: 1,
      overflow: "hidden",
      padding: 14,
      gap: 10,
    },
    videoModalHeader: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
    videoModalTitle: { color: colors.ink, fontSize: 14.5, fontWeight: "700", lineHeight: 19 },
    videoModalSub: { color: colors.muted, fontSize: 12, marginTop: 2 },
    videoModalClose: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.ink, 0.08),
    },
    videoStage: {
      width: "100%",
      aspectRatio: 16 / 9,
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: "#000000",
    },
    videoModalFooter: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    videoModalError: { color: colors.muted, fontSize: 12, flex: 1 },
    openSourceBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.line,
    },
    openSourceText: { color: colors.purple, fontSize: 12, fontWeight: "600" },
    pressed: { opacity: 0.78 },
  });
}
