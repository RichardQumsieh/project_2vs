import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { t } from "./i18n";
import {
  clearPlayerQueue,
  onPlayerRuntime,
  runtimeState,
  skipNext,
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
import { useColors } from "./theme";

const TIMING = { duration: 220, easing: Easing.out(Easing.cubic) };

/**
 * Persistent global mini player rendered above the tab bar for active local
 * audio (Sophia Studio tracks, chat music cards, and minimized Listen Together
 * Studio sessions). Smooth withTiming transitions, no springs, existing theme colors.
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
  const [studio, setStudio] = useState(() => runtimeState());
  const [shared, setShared] = useState(() => sharedLocalAudioState());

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
    shared,
  });

  const shown = Boolean(model);
  const visibility = useSharedValue(shown ? 1 : 0);
  const animatedBottom = useSharedValue(bottomOffset);

  useEffect(() => {
    visibility.value = withTiming(shown ? 1 : 0, TIMING);
  }, [shown, visibility]);

  useEffect(() => {
    animatedBottom.value = withTiming(bottomOffset, TIMING);
  }, [bottomOffset, animatedBottom]);

  const containerStyle = useAnimatedStyle(() => ({
    bottom: animatedBottom.value,
    opacity: visibility.value,
    transform: [{ translateY: (1 - visibility.value) * 14 }],
  }));

  if (!model) return null;

  const progress = model.durationSec > 0 ? Math.max(0, Math.min(1, model.positionSec / model.durationSec)) : 0;
  const isDark = colors.scheme === "dark";

  function handleOpen() {
    if (!model) return;
    if (model.kind === "studio") {
      onOpenStudio();
    } else if (model.kind === "together") {
      openSharedAudioOwner();
    }
  }

  function handleToggle() {
    if (!model) return;
    if (model.kind === "studio") {
      void togglePlay();
    } else {
      void toggleSharedLocalAudio();
    }
  }

  function handleClose() {
    if (!model) return;
    if (model.kind === "studio") {
      void clearPlayerQueue();
    } else {
      stopSharedLocalAudio();
    }
  }

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[styles.wrap, containerStyle]}
    >
      <View
        style={[
          styles.bar,
          {
            backgroundColor: colors.paper,
            borderColor: colors.line,
            shadowOpacity: isDark ? 0.34 : 0.14,
          },
        ]}
      >
        <View style={[styles.progressTrack, { backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.07)" }]}>
          <View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%`, backgroundColor: colors.purple }]} />
        </View>

        <View style={styles.row}>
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
                <Ionicons name="musical-notes" size={18} color="#FFFFFF" />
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
                </Text>
              </View>
            </View>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={model.playing ? t("player.miniPlayerPause") : t("player.miniPlayerPlay")}
            onPress={handleToggle}
            hitSlop={6}
            style={[styles.playBtn, { backgroundColor: colors.purple }]}
          >
            <Ionicons name={model.playing ? "pause" : "play"} size={16} color="#FFFFFF" />
          </Pressable>

          {model.canNext ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("player.miniPlayerNext")}
              onPress={() => { void skipNext(); }}
              hitSlop={6}
              style={styles.iconBtn}
            >
              <Ionicons name="play-skip-forward" size={18} color={colors.ink} />
            </Pressable>
          ) : null}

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
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 12,
    right: 12,
    zIndex: 45,
  },
  bar: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    shadowColor: "#000",
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  progressTrack: {
    height: 2.5,
    width: "100%",
  },
  progressFill: {
    height: "100%",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 8,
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
    width: 38,
    height: 38,
    borderRadius: 10,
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
  playBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  iconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
});
