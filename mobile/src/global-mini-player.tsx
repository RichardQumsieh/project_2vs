import { Ionicons } from "@expo/vector-icons";
import { ChatGlassBackdrop, chatGlassTokens } from "./chat-glass";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "./i18n";
import {
  DEFAULT_FLOATING_POSITION,
  FLOATING_BUTTON_SIZE,
  FLOATING_EDGE_MARGIN,
  clampFloatingY,
  computeFloatingCoords,
  loadFloatingPlayerPosition,
  saveFloatingPlayerPosition,
  snapFloatingPosition,
  type FloatingPlayerPosition,
} from "./player/floating-player-position";
import {
  dismissPlayerBar,
  onPlayerRuntime,
  runtimeState,
  skipNext,
  skipPrevious,
  togglePlay,
} from "./player/player-runtime";
import { currentTrack } from "./player/queue-store";
import {
  onSharedLocalAudio,
  openSharedAudioOwner,
  selectGlobalMiniPlayer,
  sharedLocalAudioState,
  stopSharedLocalAudio,
  toggleSharedLocalAudio,
} from "./player/shared-local-audio";
import { requestOpenMyFiles } from "./sophia-library-nav";
import { listSavedSongs } from "./studio-library";
import { useColors } from "./theme";

const TIMING = { duration: 220, easing: Easing.out(Easing.cubic) };
const EXPANDED_MAX_WIDTH = 340;
const EXPANDED_HEIGHT = 112;

/**
 * Draggable, edge-snapping global floating music controller.
 * - Collapsed: compact glassmorphic circular button (54x54) with artwork, live dot, and drag-to-snap.
 * - Expanded: smooth glassmorphic control panel with progress bar, prev/play-pause/next, queue/open, collapse, and close.
 * - Position persists across sessions. Uses smooth withTiming only (no springs/wiggle).
 */
export function GlobalMiniPlayer({
  studioVisible,
  bottomOffset,
  onOpenStudio,
}: {
  studioVisible: boolean;
  bottomOffset: number;
  onOpenStudio: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const [studio, setStudio] = useState(() => runtimeState());
  const [shared, setShared] = useState(() => sharedLocalAudioState());
  const [expanded, setExpanded] = useState(false);
  const [savedPos, setSavedPos] = useState<FloatingPlayerPosition>(DEFAULT_FLOATING_POSITION);
  const posLoadedRef = useRef(false);

  useEffect(() => onPlayerRuntime(setStudio), []);
  useEffect(() => onSharedLocalAudio(setShared), []);

  const studioTrack = currentTrack(studio.queue);
  const model = selectGlobalMiniPlayer({
    studioVisible,
    studioTrack,
    studioPlaying: studio.queue.playing,
    studioPositionMs: studio.queue.positionMs,
    studioDurationMs: studio.queue.durationMs,
    studioCanNext: studio.queue.items.length > 1,
    studioCanPrev: studio.queue.items.length > 1,
    studioQueueCount: studio.queue.items.length,
    studioBarDismissed: studio.barDismissed,
    shared,
  });

  const bounds = useMemo(
    () => ({
      screenWidth,
      screenHeight,
      topInset: insets.top + 8,
      bottomInset: Math.max(bottomOffset, insets.bottom + 12),
      buttonSize: FLOATING_BUTTON_SIZE,
      margin: FLOATING_EDGE_MARGIN,
    }),
    [screenWidth, screenHeight, insets.top, insets.bottom, bottomOffset],
  );

  const initialCoords = computeFloatingCoords(savedPos, bounds);
  const posX = useSharedValue(initialCoords.x);
  const posY = useSharedValue(initialCoords.y);
  const startX = useSharedValue(initialCoords.x);
  const startY = useSharedValue(initialCoords.y);
  const visibility = useSharedValue(model ? 1 : 0);
  const expandProgress = useSharedValue(0);

  // Load persisted floating position once
  useEffect(() => {
    void loadFloatingPlayerPosition().then((loaded) => {
      posLoadedRef.current = true;
      setSavedPos(loaded);
      const next = computeFloatingCoords(loaded, bounds);
      posX.value = next.x;
      posY.value = next.y;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-clamp when screen dimensions or bottomOffset change
  useEffect(() => {
    if (!posLoadedRef.current) return;
    const next = computeFloatingCoords(savedPos, bounds);
    posX.value = withTiming(next.x, TIMING);
    posY.value = withTiming(next.y, TIMING);
  }, [bounds, savedPos, posX, posY]);

  useEffect(() => {
    visibility.value = withTiming(model ? 1 : 0, TIMING);
    if (!model) setExpanded(false);
  }, [model, visibility]);

  useEffect(() => {
    expandProgress.value = withTiming(expanded ? 1 : 0, TIMING);
  }, [expanded, expandProgress]);

  const commitSnap = (rawX: number, rawY: number) => {
    const snapped = snapFloatingPosition(rawX, rawY, bounds);
    setSavedPos(snapped.position);
    posX.value = withTiming(snapped.x, TIMING);
    posY.value = withTiming(snapped.y, TIMING);
    void saveFloatingPlayerPosition(snapped.position);
    void Haptics.selectionAsync().catch(() => undefined);
  };

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!expanded)
        .minDistance(6)
        .onStart(() => {
          startX.value = posX.value;
          startY.value = posY.value;
        })
        .onUpdate((event) => {
          const maxX = Math.max(FLOATING_EDGE_MARGIN, screenWidth - FLOATING_BUTTON_SIZE - FLOATING_EDGE_MARGIN);
          const nextX = Math.max(FLOATING_EDGE_MARGIN, Math.min(maxX, startX.value + event.translationX));
          const minY = bounds.topInset + FLOATING_EDGE_MARGIN;
          const maxY = Math.max(minY, screenHeight - bounds.bottomInset - FLOATING_BUTTON_SIZE - FLOATING_EDGE_MARGIN);
          const nextY = Math.max(minY, Math.min(maxY, startY.value + event.translationY));
          posX.value = nextX;
          posY.value = nextY;
        })
        .onEnd(() => {
          runOnJS(commitSnap)(posX.value, posY.value);
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [expanded, screenWidth, screenHeight, bounds],
  );

  const fabAnimStyle = useAnimatedStyle(() => ({
    opacity: visibility.value * (1 - expandProgress.value),
    transform: [
      { translateX: posX.value },
      { translateY: posY.value },
      { scale: 0.9 + 0.1 * visibility.value },
    ],
  }));

  const expandedWidth = Math.min(EXPANDED_MAX_WIDTH, screenWidth - FLOATING_EDGE_MARGIN * 2);
  const expandedTop = clampFloatingY(
    computeFloatingCoords(savedPos, bounds).y - (EXPANDED_HEIGHT - FLOATING_BUTTON_SIZE) / 2,
    { ...bounds, buttonSize: EXPANDED_HEIGHT },
  );
  const expandedLeft =
    savedPos.side === "left"
      ? FLOATING_EDGE_MARGIN
      : Math.max(FLOATING_EDGE_MARGIN, screenWidth - expandedWidth - FLOATING_EDGE_MARGIN);

  const panelAnimStyle = useAnimatedStyle(() => ({
    opacity: visibility.value * expandProgress.value,
    transform: [
      { translateY: (1 - expandProgress.value) * 8 },
      { scale: 0.96 + 0.04 * expandProgress.value },
    ],
  }));

  if (!model) return null;

  const progress = model.durationSec > 0 ? Math.max(0, Math.min(1, model.positionSec / model.durationSec)) : 0;
  const isDark = colors.scheme === "dark";

  function handleOpen() {
    if (!model) return;
    setExpanded(false);
    if (model.kind === "studio") {
      onOpenStudio();
    } else if (model.kind === "together") {
      openSharedAudioOwner();
    }
  }

  function handleToggle() {
    if (!model) return;
    void Haptics.selectionAsync().catch(() => undefined);
    if (model.kind === "studio") {
      void togglePlay();
    } else {
      void toggleSharedLocalAudio();
    }
  }

  /** Open My files on the song that is playing, when it is a saved song already stored in the cloud. */
  async function openCurrentSongInMyFiles() {
    const songId = studioTrack?.songId ?? (studioTrack?.source === "neural" ? studioTrack.id : undefined);
    let focusId: string | null = null;
    if (songId) {
      const songs = await listSavedSongs().catch(() => []);
      focusId = songs.find((song) => song.id === songId)?.audioArtifactId ?? null;
    }
    requestOpenMyFiles(focusId);
  }

  function handleClose() {
    if (!model) return;
    setExpanded(false);
    if (model.kind === "studio") {
      // Stop and hide only; the queue stays intact for the studio.
      void dismissPlayerBar();
    } else {
      stopSharedLocalAudio();
    }
  }

  // Glass: the backdrop draws blur, tint and hairline, so the surface itself stays clear.
  const glassBorder = chatGlassTokens(isDark ? "dark" : "light").border;

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {/* Compact Draggable Floating Button */}
      <GestureDetector gesture={panGesture}>
        <Animated.View
          pointerEvents={expanded ? "none" : "auto"}
          style={[styles.fabWrap, fabAnimStyle]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("player.miniPlayerOpen")}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              setExpanded(true);
            }}
            style={[
              styles.fab,
              {
                backgroundColor: "transparent",
                borderColor: "transparent",
                shadowOpacity: isDark ? 0.38 : 0.18,
              },
            ]}
          >
            {/* Clipped round glass layer behind the art; the badge stays outside the clip. */}
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: FLOATING_BUTTON_SIZE / 2, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: glassBorder }]}>
              <ChatGlassBackdrop edge="none" variant={0} />
            </View>
            {model.artworkUrl ? (
              <Image source={{ uri: model.artworkUrl }} style={styles.fabArt} contentFit="cover" />
            ) : (
              <View style={[styles.fabArt, styles.artFallback, { backgroundColor: colors.purple }]}>
                <Ionicons
                  name={model.isYoutube ? "logo-youtube" : "musical-notes"}
                  size={20}
                  color="#FFFFFF"
                />
              </View>
            )}
            <View
              style={[
                styles.fabBadge,
                {
                  backgroundColor: model.playing ? colors.purple : colors.muted,
                  borderColor: colors.paper,
                },
              ]}
            >
              <Ionicons name={model.playing ? "pause" : "play"} size={9} color="#FFFFFF" />
            </View>
          </Pressable>
        </Animated.View>
      </GestureDetector>

      {/* Expanded Floating Controls Card */}
      {expanded ? (
        <Animated.View
          pointerEvents="auto"
          style={[
            styles.panelWrap,
            {
              top: expandedTop,
              left: expandedLeft,
              width: expandedWidth,
            },
            panelAnimStyle,
          ]}
        >
          <View
            style={[
              styles.panel,
              {
                backgroundColor: "transparent",
                borderColor: glassBorder,
                shadowOpacity: isDark ? 0.42 : 0.18,
              },
            ]}
          >
            <ChatGlassBackdrop edge="none" variant={1} />
            <View
              style={[
                styles.progressTrack,
                { backgroundColor: isDark ? "rgba(255,255,255,0.1)" : "rgba(15,23,42,0.08)" },
              ]}
            >
              <View
                style={[
                  styles.progressFill,
                  { width: `${Math.round(progress * 100)}%`, backgroundColor: colors.purple },
                ]}
              />
            </View>

            <View style={styles.topRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("player.miniPlayerOpen")}
                onPress={handleOpen}
                style={styles.mainTap}
              >
                {model.artworkUrl ? (
                  <Image source={{ uri: model.artworkUrl }} style={styles.art} contentFit="cover" />
                ) : (
                  <View style={[styles.art, styles.artFallback, { backgroundColor: colors.purple }]}>
                    <Ionicons
                      name={model.isYoutube ? "logo-youtube" : "musical-notes"}
                      size={18}
                      color="#FFFFFF"
                    />
                  </View>
                )}
                <View style={styles.meta}>
                  <Text numberOfLines={1} style={[styles.title, { color: colors.ink }]}>
                    {model.title}
                  </Text>
                  <View style={styles.subRow}>
                    {model.kind === "together" ? (
                      <View style={[styles.liveDot, { backgroundColor: colors.purple }]} />
                    ) : null}
                    <Text numberOfLines={1} style={[styles.artist, { color: colors.muted }]}>
                      {model.artist}
                      {model.queueCount > 1 ? ` · ${model.queueCount}` : ""}
                    </Text>
                  </View>
                </View>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("player.miniPlayerCollapse")}
                onPress={() => setExpanded(false)}
                hitSlop={6}
                style={styles.iconBtn}
              >
                <Ionicons name="chevron-collapse-outline" size={17} color={colors.muted} />
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("player.miniPlayerClose")}
                onPress={handleClose}
                hitSlop={6}
                style={styles.iconBtn}
              >
                <Ionicons name="close" size={18} color={colors.muted} />
              </Pressable>
            </View>

            <View style={styles.controlsRow}>
              {model.kind === "studio" && model.canPrev ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("player.miniPlayerPrev")}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    void skipPrevious();
                  }}
                  hitSlop={6}
                  style={styles.iconBtn}
                >
                  <Ionicons name="play-skip-back" size={19} color={colors.ink} />
                </Pressable>
              ) : (
                <View style={styles.iconSpacer} />
              )}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={model.playing ? t("player.miniPlayerPause") : t("player.miniPlayerPlay")}
                onPress={handleToggle}
                hitSlop={6}
                style={[styles.playBtn, { backgroundColor: colors.purple }]}
              >
                <Ionicons name={model.playing ? "pause" : "play"} size={17} color="#FFFFFF" />
              </Pressable>

              {model.kind === "studio" && model.canNext ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("player.miniPlayerNext")}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    void skipNext();
                  }}
                  hitSlop={6}
                  style={styles.iconBtn}
                >
                  <Ionicons name="play-skip-forward" size={19} color={colors.ink} />
                </Pressable>
              ) : (
                <View style={styles.iconSpacer} />
              )}

              {model.kind === "studio" && !model.isYoutube ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("myFiles.openInMyFiles")}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setExpanded(false);
                    void openCurrentSongInMyFiles();
                  }}
                  hitSlop={6}
                  style={styles.iconBtn}
                >
                  <Ionicons name="folder-open-outline" size={18} color={colors.purple} />
                </Pressable>
              ) : null}

              {model.kind === "studio" ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("studio.queue")}
                  onPress={handleOpen}
                  hitSlop={6}
                  style={[styles.queuePill, { borderColor: colors.line }]}
                >
                  <Ionicons name="list-outline" size={14} color={colors.purple} />
                  <Text style={[styles.queuePillText, { color: colors.ink }]}>
                    {t("studio.queue")}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fabWrap: {
    position: "absolute",
    top: 0,
    left: 0,
    zIndex: 48,
  },
  fab: {
    width: FLOATING_BUTTON_SIZE,
    height: FLOATING_BUTTON_SIZE,
    borderRadius: FLOATING_BUTTON_SIZE / 2,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    overflow: "visible",
    shadowColor: "#000",
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 9,
  },
  fabArt: {
    width: FLOATING_BUTTON_SIZE - 8,
    height: FLOATING_BUTTON_SIZE - 8,
    borderRadius: (FLOATING_BUTTON_SIZE - 8) / 2,
  },
  fabBadge: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  panelWrap: {
    position: "absolute",
    zIndex: 49,
  },
  panel: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    shadowColor: "#000",
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 11,
  },
  progressTrack: {
    height: 3,
    width: "100%",
  },
  progressFill: {
    height: "100%",
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 6,
    gap: 8,
  },
  mainTap: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  art: {
    width: 40,
    height: 40,
    borderRadius: 11,
  },
  artFallback: {
    alignItems: "center",
    justifyContent: "center",
  },
  meta: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 13.5,
    fontWeight: "700",
  },
  subRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 1,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  artist: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  controlsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingBottom: 10,
    gap: 14,
  },
  playBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  iconSpacer: {
    width: 32,
    height: 32,
  },
  queuePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  queuePillText: {
    fontSize: 11.5,
    fontWeight: "600",
  },
});
