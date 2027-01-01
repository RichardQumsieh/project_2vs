import { checkGallerySavePermission } from "./gallery-permissions";
import { Ionicons } from "@expo/vector-icons";
import { useEvent } from "expo";
import { BlurView } from "expo-blur";
import { EncodingType, readAsStringAsync } from "expo-file-system/legacy";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import * as Sharing from "expo-sharing";
import { useVideoPlayer, VideoView } from "expo-video";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { api, ApiError } from "./api";
import { withExternalActivity } from "./app-lock";
import { t } from "./i18n";
import { getCachedDecryptedUri, resolveDecryptedMedia, useDecryptedMedia } from "./media-decrypt-cache";
import { extensionForMime } from "./media-bytes";
import { SeekBar } from "./media-players";
import { formatClock, isAtEnd, nextSpeed, speedLabel, stepSeek } from "./media-time";
import { shouldResumeAfterSeek, videoControlsBottom } from "./video-controls-layout";
import {
  closestAspectRatio,
  formatMediaCounter,
  type MediaGalleryItem,
} from "./media-viewer-model";
import { useViewerChrome } from "./viewer-chrome";

const TIMING_IN = { duration: 220, easing: Easing.out(Easing.cubic) };
const TIMING_OUT = { duration: 180, easing: Easing.in(Easing.cubic) };

type ViewerProps = {
  visible: boolean;
  items: readonly MediaGalleryItem[];
  initialIndex: number;
  onClose: () => void;
  onReply?: (item: MediaGalleryItem, text: string) => Promise<void>;
  onForward?: (item: MediaGalleryItem) => void;
  isStarred?: (messageId: string) => boolean;
  onToggleStar?: (messageId: string) => void;
  onDelete?: (messageId: string) => void;
  onSendGeneratedPhoto?: (dataUrl: string, caption?: string) => Promise<void>;
};

function PhotoSlide({
  item,
  width,
  height,
  onToggleChrome,
  onSwipeDismiss,
}: {
  item: MediaGalleryItem;
  width: number;
  height: number;
  onToggleChrome: () => void;
  onSwipeDismiss: () => void;
}) {
  const file = useDecryptedMedia({
    conversationId: item.conversationId,
    mediaId: item.payload.id,
    bytes: item.payload.bytes,
    maxBytes: 6_500_000,
    key: item.payload.k,
    nonce: item.payload.n,
    mime: item.payload.mime,
    prefix: "photo",
  });

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);

  const resetZoom = () => {
    "worklet";
    scale.value = withTiming(1, TIMING_IN);
    savedScale.value = 1;
    tx.value = withTiming(0, TIMING_IN);
    ty.value = withTiming(0, TIMING_IN);
    savedTx.value = 0;
    savedTy.value = 0;
  };

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (savedScale.value > 1.2) {
        resetZoom();
      } else {
        scale.value = withTiming(2.4, TIMING_IN);
        savedScale.value = 2.4;
      }
    });

  const singleTap = Gesture.Tap()
    .numberOfTaps(1)
    .requireExternalGestureToFail(doubleTap)
    .onEnd(() => {
      runOnJS(onToggleChrome)();
    });

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = Math.min(4, Math.max(0.95, savedScale.value * e.scale));
    })
    .onEnd(() => {
      if (scale.value < 1.05) {
        resetZoom();
      } else {
        savedScale.value = scale.value;
      }
    });

  const pan = Gesture.Pan()
    .activeOffsetY([-18, 18])
    .onUpdate((e) => {
      if (savedScale.value > 1.05) {
        tx.value = savedTx.value + e.translationX;
        ty.value = savedTy.value + e.translationY;
      } else if (e.translationY > 0) {
        ty.value = e.translationY;
        const progress = Math.min(1, e.translationY / 320);
        scale.value = 1 - progress * 0.14;
      }
    })
    .onEnd((e) => {
      if (savedScale.value > 1.05) {
        savedTx.value = tx.value;
        savedTy.value = ty.value;
      } else if (e.translationY > 110 || e.velocityY > 900) {
        runOnJS(onSwipeDismiss)();
      } else {
        ty.value = withTiming(0, TIMING_IN);
        scale.value = withTiming(1, TIMING_IN);
      }
    });

  const composed = Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(doubleTap, singleTap));

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
    ],
  }));

  return (
    <View style={[styles.slide, { width, height }]}>
      {file.phase === "loading" ? (
        <ActivityIndicator size="large" color="#FFFFFF" />
      ) : file.phase === "failed" ? (
        <Pressable onPress={file.retry} style={styles.retryBtn}>
          <Ionicons name="refresh" size={20} color="#FFFFFF" />
          <Text style={styles.retryText}>{t("retry")}</Text>
        </Pressable>
      ) : (
        <GestureDetector gesture={composed}>
          <Animated.View style={[styles.mediaStage, { width, height }, animatedStyle]}>
            {file.uri ? (
              <Image
                source={{ uri: file.uri }}
                style={{ width, height }}
                contentFit="contain"
                accessibilityLabel={item.caption || t("photo")}
              />
            ) : null}
          </Animated.View>
        </GestureDetector>
      )}
    </View>
  );
}

type VideoControlsHandle = {
  togglePlay: () => void;
  seekTo: (sec: number) => void;
  cycleSpeed: () => void;
  toggleMute: () => void;
  setScrub: (sec: number | null) => void;
};

type VideoControlsState = {
  playing: boolean;
  atEnd: boolean;
  current: number;
  duration: number;
  speed: number;
  muted: boolean;
};

function VideoSlide({
  item,
  active,
  stageKey,
  width,
  height,
  onToggleChrome,
  onSwipeDismiss,
  onControlsState,
  controlsRef,
}: {
  item: MediaGalleryItem;
  active: boolean;
  stageKey: string;
  width: number;
  height: number;
  onToggleChrome: () => void;
  onSwipeDismiss: () => void;
  onControlsState: (state: VideoControlsState | null) => void;
  controlsRef: React.MutableRefObject<VideoControlsHandle | null>;
}) {
  const file = useDecryptedMedia({
    conversationId: item.conversationId,
    mediaId: item.payload.id,
    bytes: item.payload.bytes,
    maxBytes: 6_500_000,
    key: item.payload.k,
    nonce: item.payload.n,
    mime: item.payload.mime,
    prefix: "video",
  });

  const ty = useSharedValue(0);
  const scale = useSharedValue(1);

  const dismissPan = Gesture.Pan()
    .activeOffsetY([22, 1000])
    .failOffsetX([-20, 20])
    .onUpdate((e) => {
      if (e.translationY > 0) {
        ty.value = e.translationY;
        scale.value = 1 - Math.min(1, e.translationY / 320) * 0.14;
      }
    })
    .onEnd((e) => {
      if (e.translationY > 110 || e.velocityY > 900) {
        runOnJS(onSwipeDismiss)();
      } else {
        ty.value = withTiming(0, TIMING_IN);
        scale.value = withTiming(1, TIMING_IN);
      }
    });

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: ty.value }, { scale: scale.value }],
  }));

  if (file.phase === "loading") {
    return (
      <View style={[styles.slide, { width, height }]}>
        <ActivityIndicator size="large" color="#FFFFFF" />
      </View>
    );
  }
  if (file.phase === "failed" || !file.uri) {
    return (
      <View style={[styles.slide, { width, height }]}>
        <Pressable onPress={file.retry} style={styles.retryBtn}>
          <Ionicons name="refresh" size={20} color="#FFFFFF" />
          <Text style={styles.retryText}>{t("retry")}</Text>
        </Pressable>
      </View>
    );
  }

  // Only the video itself sits inside the swipe-down gesture (and its transform). The
  // controls are drawn by MediaViewerModal above the bottom action bar, outside both.
  return (
    <View style={[styles.slide, { width, height }]}>
      <GestureDetector gesture={dismissPan}>
        <Animated.View style={[styles.slide, { width, height }, animStyle]}>
          <FullscreenVideoStage
            key={stageKey + ":" + file.uri}
            uri={file.uri}
            active={active}
            width={width}
            height={height}
            onToggleChrome={onToggleChrome}
            onControlsState={onControlsState}
            controlsRef={controlsRef}
          />
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

function FullscreenVideoStage({
  uri,
  active,
  width,
  height,
  onToggleChrome,
  onControlsState,
  controlsRef,
}: {
  uri: string;
  active: boolean;
  width: number;
  height: number;
  onToggleChrome: () => void;
  onControlsState: (state: VideoControlsState | null) => void;
  controlsRef: React.MutableRefObject<VideoControlsHandle | null>;
}) {
  const player = useVideoPlayer(uri, (p) => {
    p.timeUpdateEventInterval = 0.25;
    p.loop = false;
  });
  const playing = useEvent(player, "playingChange", { isPlaying: player.playing }).isPlaying;
  const timeUpdate = useEvent(player, "timeUpdate", {
    currentTime: player.currentTime,
    currentLiveTimestamp: null,
    currentOffsetFromLive: null,
    bufferedPosition: 0,
  });
  const [speed, setSpeed] = useState(1);
  const [muted, setMuted] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  const [ended, setEnded] = useState(false);
  const playingRef = useRef(false);
  playingRef.current = playing;

  useEffect(() => {
    if (active) {
      player.play();
    } else {
      player.pause();
    }
  }, [active, player]);

  useEffect(() => {
    const sub = player.addListener("playToEnd", () => setEnded(true));
    return () => sub.remove();
  }, [player]);

  // Stop playback as soon as this stage goes away (viewer closed, swiped to another item).
  // useVideoPlayer then releases the native player itself, so the next open (keyed per open)
  // starts from a fresh player instead of a stuck one.
  useEffect(() => {
    return () => {
      try {
        player.pause();
      } catch {
        // Already released.
      }
    };
  }, [player]);

  const duration = Math.max(0, player.duration || 0);
  const current = scrub ?? timeUpdate.currentTime;
  const atEnd = ended || (!playing && isAtEnd(timeUpdate.currentTime, duration));

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(duration || sec, sec));
    const resume = shouldResumeAfterSeek({ wasPlaying: playingRef.current, ended: atEnd, target: clamped, duration });
    player.currentTime = clamped;
    setEnded(false);
    if (resume) player.play();
  };

  const togglePlay = () => {
    if (atEnd) {
      setEnded(false);
      // replay() rewinds to the start; play() makes sure it actually starts again.
      player.replay();
      player.play();
    } else if (playing) {
      player.pause();
    } else {
      player.play();
    }
  };

  const cycleSpeed = () => {
    const next = nextSpeed(speed);
    try {
      player.playbackRate = next;
    } catch {
      // Some devices reject a rate change while idle; the label still follows the choice.
    }
    setSpeed(next);
  };

  // Keep the chosen speed if the platform resets the rate when playback (re)starts.
  useEffect(() => {
    if (playing && Math.abs((player.playbackRate || 1) - speed) > 0.01) {
      try {
        player.playbackRate = speed;
      } catch {
        // Ignore.
      }
    }
  }, [playing, speed, player]);

  const toggleMute = () => {
    const next = !muted;
    player.muted = next;
    setMuted(next);
  };

  const latest = useRef({ togglePlay, seekTo, cycleSpeed, toggleMute });
  latest.current = { togglePlay, seekTo, cycleSpeed, toggleMute };

  useEffect(() => {
    if (!active) return;
    const handle: VideoControlsHandle = {
      togglePlay: () => latest.current.togglePlay(),
      seekTo: (sec) => latest.current.seekTo(sec),
      cycleSpeed: () => latest.current.cycleSpeed(),
      toggleMute: () => latest.current.toggleMute(),
      setScrub,
    };
    controlsRef.current = handle;
    return () => {
      if (controlsRef.current === handle) controlsRef.current = null;
      onControlsState(null);
    };
  }, [active, controlsRef, onControlsState]);

  useEffect(() => {
    if (!active) return;
    onControlsState({ playing, atEnd, current, duration, speed, muted });
  }, [active, playing, atEnd, current, duration, speed, muted, onControlsState]);

  return (
    <View style={{ width, height, justifyContent: "center", alignItems: "center" }}>
      <Pressable onPress={onToggleChrome} style={{ width, height, justifyContent: "center", alignItems: "center" }}>
        <VideoView
          player={player}
          style={{ width, height: height * 0.72 }}
          contentFit="contain"
          nativeControls={false}
          // TextureView draws inside the normal view hierarchy, so it works inside a Modal and a
          // transformed view (the default SurfaceView can swallow touches or freeze on Android).
          surfaceType="textureView"
          pointerEvents="none"
        />
      </Pressable>
    </View>
  );
}

/** Glass transport controls for the fullscreen video, drawn above the bottom action bar. */
function VideoControlsDock({
  state,
  bottom,
  controlsRef,
}: {
  state: VideoControlsState;
  bottom: number;
  controlsRef: React.MutableRefObject<VideoControlsHandle | null>;
}) {
  const { playing, atEnd, current, duration, speed, muted } = state;
  return (
    <View style={[styles.videoControlsDock, { bottom }]} pointerEvents="box-none">
      <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} pointerEvents="none" />
      <View style={styles.videoScrubRow}>
        <Text style={styles.videoClock}>{formatClock(current)}</Text>
        <View style={styles.videoSeekWrap}>
          <SeekBar
            time={current}
            duration={duration}
            onSeek={(sec) => controlsRef.current?.seekTo(sec)}
            onScrubbing={(sec) => controlsRef.current?.setScrub(sec)}
          />
        </View>
        <Text style={styles.videoClock}>{formatClock(duration)}</Text>
      </View>
      <View style={styles.videoButtonsRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("mediaPlayers.back10Seconds")}
          hitSlop={6}
          onPress={() => controlsRef.current?.seekTo(stepSeek(current, -10, duration))}
          style={styles.videoCtrlBtn}
        >
          <Ionicons name="play-back" size={20} color="#FFFFFF" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={playing ? t("mediaViewer.pauseVideo") : t("mediaViewer.playVideo")}
          hitSlop={6}
          onPress={() => controlsRef.current?.togglePlay()}
          style={styles.videoPlayBtn}
        >
          <Ionicons name={atEnd ? "refresh" : playing ? "pause" : "play"} size={22} color="#0B0A10" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("mediaPlayers.forward10Seconds")}
          hitSlop={6}
          onPress={() => controlsRef.current?.seekTo(stepSeek(current, 10, duration))}
          style={styles.videoCtrlBtn}
        >
          <Ionicons name="play-forward" size={20} color="#FFFFFF" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={speedLabel(speed)}
          hitSlop={6}
          onPress={() => controlsRef.current?.cycleSpeed()}
          style={styles.videoPillBtn}
        >
          <Text style={styles.videoPillText}>{speedLabel(speed)}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={muted ? t("mediaViewer.unmute") : t("mediaViewer.mute")}
          hitSlop={6}
          onPress={() => controlsRef.current?.toggleMute()}
          style={styles.videoCtrlBtn}
        >
          <Ionicons name={muted ? "volume-mute" : "volume-high"} size={20} color="#FFFFFF" />
        </Pressable>
      </View>
    </View>
  );
}

export function MediaViewerModal({
  visible,
  items,
  initialIndex,
  onClose,
  onReply,
  onForward,
  isStarred,
  onToggleStar,
  onDelete,
  onSendGeneratedPhoto,
}: ViewerProps) {
  const { width, height } = useWindowDimensions();
  const chrome = useViewerChrome();
  const listRef = useRef<FlatList<MediaGalleryItem>>(null);
  const [index, setIndex] = useState(initialIndex);
  const [showChrome, setShowChrome] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [replySending, setReplySending] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiPreview, setAiPreview] = useState<string | null>(null);
  const [aiSending, setAiSending] = useState(false);
  // Bumped on every open so each open gets a fresh video player (released on close).
  const [openSeq, setOpenSeq] = useState(0);
  const [bottomBarHeight, setBottomBarHeight] = useState(0);
  const [videoState, setVideoState] = useState<VideoControlsState | null>(null);
  const videoControlsRef = useRef<VideoControlsHandle | null>(null);
  // Inside a Modal, Android ignores adjustResize, so the reply composer is lifted by hand
  // to sit just above the keyboard, with a smooth withTiming.
  const replyLift = useSharedValue(0);
  const replyLiftStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -replyLift.value }] }));
  const pausedForReply = useRef(false);
  useEffect(() => {
    if (!replyOpen) {
      replyLift.value = withTiming(0, TIMING_OUT);
      return;
    }
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const shown = Keyboard.addListener(showEvent, (event) => {
      const height = Math.max(0, event.endCoordinates?.height ?? 0);
      replyLift.value = withTiming(height, { duration: event.duration && event.duration > 0 ? event.duration : 220, easing: Easing.out(Easing.cubic) });
    });
    const hidden = Keyboard.addListener(hideEvent, () => {
      replyLift.value = withTiming(0, TIMING_OUT);
    });
    const metrics = Keyboard.metrics?.();
    if (metrics && metrics.height > 0) replyLift.value = withTiming(metrics.height, TIMING_IN);
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, [replyOpen, replyLift]);

  // Pause the video while writing a reply; resume it when the reply closes if it was playing.
  useEffect(() => {
    if (replyOpen) {
      if (videoState?.playing) {
        videoControlsRef.current?.togglePlay();
        pausedForReply.current = true;
      }
    } else if (pausedForReply.current) {
      pausedForReply.current = false;
      if (videoState && !videoState.playing && !videoState.atEnd) videoControlsRef.current?.togglePlay();
    }
    // Only react to opening/closing the reply composer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replyOpen]);

  const onVideoControlsState = useCallback((state: VideoControlsState | null) => {
    setVideoState((current) => {
      if (state === null) return current === null ? current : null;
      if (
        current &&
        current.playing === state.playing &&
        current.atEnd === state.atEnd &&
        current.current === state.current &&
        current.duration === state.duration &&
        current.speed === state.speed &&
        current.muted === state.muted
      ) {
        return current;
      }
      return state;
    });
  }, []);

  const backdropOpacity = useSharedValue(0);
  const contentScale = useSharedValue(0.94);

  useEffect(() => {
    if (visible) {
      setOpenSeq((n) => n + 1);
      const clamped = Math.max(0, Math.min(Math.max(0, items.length - 1), initialIndex));
      setIndex(clamped);
      setShowChrome(true);
      setNotice(null);
      setReplyOpen(false);
      setReplyText("");
      setAiPreview(null);
      backdropOpacity.value = withTiming(1, TIMING_IN);
      contentScale.value = withTiming(1, TIMING_IN);
    } else {
      backdropOpacity.value = 0;
      contentScale.value = 0.94;
    }
  }, [visible, initialIndex, items.length, backdropOpacity, contentScale]);

  const animateClose = useCallback(() => {
    backdropOpacity.value = withTiming(0, TIMING_OUT);
    contentScale.value = withTiming(0.94, TIMING_OUT, (finished) => {
      if (finished) runOnJS(onClose)();
    });
  }, [backdropOpacity, contentScale, onClose]);

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((current) => (current === msg ? null : current));
    }, 2600);
  }, []);

  const currentItem = items[index] ?? items[0];

  const ensureLocalUri = useCallback(async (item: MediaGalleryItem): Promise<string> => {
    const cached = getCachedDecryptedUri(item.payload.id);
    if (cached) return cached;
    return resolveDecryptedMedia({
      conversationId: item.conversationId,
      mediaId: item.payload.id,
      bytes: item.payload.bytes,
      maxBytes: 6_500_000,
      key: item.payload.k,
      nonce: item.payload.n,
      fileName: `${item.kind === "video" ? "video" : "photo"}-${item.payload.id}.${extensionForMime(item.payload.mime)}`,
    });
  }, []);

  const handleSave = async () => {
    if (!currentItem) return;
    try {
      const uri = await ensureLocalUri(currentItem);
      const perm = await checkGallerySavePermission(() => withExternalActivity(() => requestPermissionsAsync(true)));
      if (!perm.granted) {
        flashNotice(t("couldNotSave"));
        return;
      }
      await Asset.create(uri);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      flashNotice(t("saved"));
    } catch {
      flashNotice(t("couldNotSave"));
    }
  };

  const handleShare = async () => {
    if (!currentItem) return;
    try {
      const uri = await ensureLocalUri(currentItem);
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        flashNotice(t("couldNotShare"));
        return;
      }
      await withExternalActivity(() => Sharing.shareAsync(uri, { mimeType: currentItem.payload.mime }));
    } catch {
      flashNotice(t("couldNotShare"));
    }
  };

  const handleGenerateSimilar = async () => {
    if (!currentItem || currentItem.kind !== "image" || aiBusy) return;
    setAiBusy(true);
    setNotice(t("mediaViewer.generatingSimilar"));
    try {
      const uri = await ensureLocalUri(currentItem);
      const b64 = await readAsStringAsync(uri, { encoding: EncodingType.Base64 });
      const mime = currentItem.payload.mime === "image/png"
        ? "image/png"
        : currentItem.payload.mime === "image/webp"
          ? "image/webp"
          : "image/jpeg";
      const dataUrl = `data:${mime};base64,${b64}`;
      const aspectRatio = closestAspectRatio(currentItem.payload.w, currentItem.payload.h);
      const res = await api.generateSimilarImage({ image: dataUrl, aspectRatio });
      setNotice(null);
      setAiPreview(res.image);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (error) {
      setNotice(null);
      if (error instanceof ApiError && error.status === 422) {
        Alert.alert(t("mediaViewer.restrictedTitle"), t("mediaViewer.restrictedBody"));
      } else {
        flashNotice(error instanceof ApiError && error.message ? error.message : t("mediaViewer.generateFailed"));
      }
    } finally {
      setAiBusy(false);
    }
  };

  const handleSendAiPreview = async () => {
    if (!aiPreview || !onSendGeneratedPhoto || aiSending) return;
    setAiSending(true);
    try {
      await onSendGeneratedPhoto(aiPreview);
      setAiPreview(null);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      flashNotice(t("mediaViewer.sentToChat"));
    } catch {
      flashNotice(t("mediaViewer.generateFailed"));
    } finally {
      setAiSending(false);
    }
  };

  const handleSendReply = async () => {
    if (!currentItem || !onReply || !replyText.trim() || replySending) return;
    setReplySending(true);
    try {
      await onReply(currentItem, replyText.trim());
      setReplyText("");
      setReplyOpen(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      flashNotice(t("mediaViewer.sentToChat"));
    } catch {
      flashNotice(t("couldNotShare"));
    } finally {
      setReplySending(false);
    }
  };

  const onMomentumEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(e.nativeEvent.contentOffset.x / Math.max(1, width));
    if (next !== index && next >= 0 && next < items.length) {
      setIndex(next);
    }
  };

  const backdropStyle = useAnimatedStyle(() => ({ opacity: backdropOpacity.value }));
  const stageAnimStyle = useAnimatedStyle(() => ({ transform: [{ scale: contentScale.value }] }));

  const starred = currentItem && isStarred ? isStarred(currentItem.messageId) : false;

  const renderItem = useCallback(
    ({ item, index: itemIdx }: ListRenderItemInfo<MediaGalleryItem>) => {
      if (item.kind === "video") {
        return (
          <VideoSlide
            item={item}
            active={visible && itemIdx === index && !aiPreview}
            stageKey={"open-" + openSeq}
            width={width}
            height={height}
            onToggleChrome={() => setShowChrome((c) => !c)}
            onSwipeDismiss={animateClose}
            onControlsState={onVideoControlsState}
            controlsRef={videoControlsRef}
          />
        );
      }
      return (
        <PhotoSlide
          item={item}
          width={width}
          height={height}
          onToggleChrome={() => setShowChrome((c) => !c)}
          onSwipeDismiss={animateClose}
        />
      );
    },
    [visible, index, aiPreview, width, height, animateClose, openSeq, onVideoControlsState],
  );

  if (!visible || !items.length) return null;

  return (
    <Modal visible={visible} transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={animateClose}>
      <GestureHandlerRootView style={styles.flex}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <Animated.View style={[styles.flex, stageAnimStyle]}>
            <FlatList
              ref={listRef}
              data={items}
              keyExtractor={(item) => item.key}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              initialScrollIndex={Math.max(0, Math.min(items.length - 1, initialIndex))}
              getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
              onMomentumScrollEnd={onMomentumEnd}
              renderItem={renderItem}
              windowSize={3}
              maxToRenderPerBatch={2}
              removeClippedSubviews
            />

            {showChrome ? (
              <View style={[styles.topBar, { paddingTop: chrome.paddingTop, paddingLeft: chrome.paddingLeft, paddingRight: chrome.paddingRight }]}>
                <BlurView intensity={34} tint="dark" style={StyleSheet.absoluteFill} />
                <Pressable accessibilityRole="button" accessibilityLabel={t("cancel")} onPress={animateClose} style={styles.topIconBtn}>
                  <Ionicons name="close" size={22} color="#FFFFFF" />
                </Pressable>
                <View style={styles.topCenter}>
                  <Text style={styles.topSender} numberOfLines={1}>{currentItem?.senderName}</Text>
                  <Text style={styles.topCounter}>{formatMediaCounter(index, items.length)}</Text>
                </View>
                {onToggleStar && currentItem ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={starred ? t("mediaViewer.starred") : t("mediaViewer.star")}
                    onPress={() => onToggleStar(currentItem.messageId)}
                    style={styles.topIconBtn}
                  >
                    <Ionicons name={starred ? "star" : "star-outline"} size={21} color={starred ? "#F5C451" : "#FFFFFF"} />
                  </Pressable>
                ) : (
                  <View style={styles.topIconBtn} />
                )}
              </View>
            ) : null}

            {notice ? (
              <View style={[styles.toast, { top: chrome.paddingTop + 62 }]}>
                <BlurView intensity={44} tint="dark" style={StyleSheet.absoluteFill} />
                {aiBusy ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
                <Text style={styles.toastText}>{notice}</Text>
              </View>
            ) : null}

            {showChrome && !replyOpen && currentItem ? (
              <View
                style={[styles.bottomBar, { paddingBottom: Math.max(12, chrome.paddingBottom) }]}
                onLayout={(event) => {
                  const next = Math.round(event.nativeEvent.layout.height);
                  setBottomBarHeight((current) => (current === next ? current : next));
                }}
              >
                <BlurView intensity={38} tint="dark" style={StyleSheet.absoluteFill} pointerEvents="none" />
                {currentItem.caption ? (
                  <Text style={styles.captionText} numberOfLines={3}>{currentItem.caption}</Text>
                ) : null}
                <View style={styles.actionsRow}>
                  {onReply ? (
                    <ActionPill icon="return-up-back" label={t("mediaViewer.reply")} onPress={() => setReplyOpen(true)} />
                  ) : null}
                  {onForward ? (
                    <ActionPill icon="arrow-redo-outline" label={t("mediaViewer.forward")} onPress={() => { animateClose(); onForward(currentItem); }} />
                  ) : null}
                  <ActionPill icon="share-outline" label={t("mediaViewer.share")} onPress={() => void handleShare()} />
                  <ActionPill icon="download-outline" label={t("mediaViewer.save")} onPress={() => void handleSave()} />
                  {currentItem.kind === "image" ? (
                    <ActionPill
                      icon="sparkles-outline"
                      label={t("mediaViewer.generateSimilar")}
                      onPress={() => void handleGenerateSimilar()}
                      disabled={aiBusy}
                    />
                  ) : null}
                  {onDelete && currentItem.fromMe ? (
                    <ActionPill
                      icon="trash-outline"
                      label={t("mediaViewer.delete")}
                      danger
                      onPress={() => { animateClose(); onDelete(currentItem.messageId); }}
                    />
                  ) : null}
                </View>
              </View>
            ) : null}

            {videoState && currentItem?.kind === "video" && !replyOpen && !aiPreview ? (
              <VideoControlsDock
                state={videoState}
                controlsRef={videoControlsRef}
                bottom={videoControlsBottom({
                  bottomBarVisible: showChrome,
                  bottomBarHeight,
                  bottomInset: chrome.paddingBottom,
                })}
              />
            ) : null}

            {replyOpen && currentItem ? (
              <Animated.View style={[styles.replySheetWrap, replyLiftStyle]}>
                <View style={[styles.replySheet, { paddingBottom: Math.max(14, chrome.paddingBottom) }]}>
                  <BlurView intensity={55} tint="dark" style={StyleSheet.absoluteFill} />
                  <View style={styles.replyHeader}>
                    <Text style={styles.replyTitle} numberOfLines={1}>
                      {t("mediaViewer.replyToPhoto")} · {formatMediaCounter(index, items.length)}
                    </Text>
                    <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.closeReply")} onPress={() => setReplyOpen(false)} style={styles.replyClose}>
                      <Ionicons name="close" size={18} color="#FFFFFF" />
                    </Pressable>
                  </View>
                  <View style={styles.replyInputRow}>
                    <TextInput
                      value={replyText}
                      onChangeText={setReplyText}
                      placeholder={t("mediaViewer.replyPlaceholder")}
                      placeholderTextColor="rgba(255,255,255,0.5)"
                      style={styles.replyInput}
                      autoFocus
                      multiline
                      maxLength={2000}
                    />
                    <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.sendReply")}
                      disabled={!replyText.trim() || replySending}
                      onPress={() => void handleSendReply()}
                      style={[styles.replySendBtn, (!replyText.trim() || replySending) && { opacity: 0.45 }]}
                    >
                      {replySending ? <ActivityIndicator size="small" color="#0B0A10" /> : <Ionicons name="arrow-up" size={18} color="#0B0A10" />}
                    </Pressable>
                  </View>
                </View>
              </Animated.View>
            ) : null}

            {aiPreview ? (
              <View style={styles.aiOverlay}>
                <BlurView intensity={60} tint="dark" style={StyleSheet.absoluteFill} />
                <View style={styles.aiCard}>
                  <Text style={styles.aiTitle}>{t("mediaViewer.similarPreviewTitle")}</Text>
                  <Image source={{ uri: aiPreview }} style={styles.aiImage} contentFit="contain" />
                  <View style={styles.aiActions}>
                    <Pressable onPress={() => setAiPreview(null)} style={styles.aiDiscardBtn}>
                      <Text style={styles.aiDiscardText}>{t("mediaViewer.discard")}</Text>
                    </Pressable>
                    {onSendGeneratedPhoto ? (
                      <Pressable disabled={aiSending} onPress={() => void handleSendAiPreview()} style={styles.aiSendBtn}>
                        {aiSending ? <ActivityIndicator size="small" color="#0B0A10" /> : <Ionicons name="send" size={15} color="#0B0A10" />}
                        <Text style={styles.aiSendText}>{t("mediaViewer.sendToChat")}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              </View>
            ) : null}
          </Animated.View>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}

function ActionPill({
  icon,
  label,
  onPress,
  danger,
  disabled,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.actionPill, pressed && { opacity: 0.72 }, disabled && { opacity: 0.45 }]}
    >
      <Ionicons name={icon} size={20} color={danger ? "#FF7B7B" : "#FFFFFF"} />
      <Text style={[styles.actionLabel, danger && { color: "#FF7B7B" }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: "#09080E" },
  slide: { alignItems: "center", justifyContent: "center" },
  mediaStage: { alignItems: "center", justifyContent: "center" },
  topBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingBottom: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    overflow: "hidden",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(255,255,255,0.12)",
  },
  topIconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  topCenter: { flex: 1, alignItems: "center", gap: 2 },
  topSender: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  topCounter: { color: "rgba(255,255,255,0.72)", fontSize: 12, fontWeight: "600" },
  bottomBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    paddingTop: 10,
    paddingHorizontal: 10,
    overflow: "hidden",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.12)",
  },
  captionText: { color: "#FFFFFF", fontSize: 14, lineHeight: 20, marginBottom: 10, paddingHorizontal: 8 },
  actionsRow: { flexDirection: "row", justifyContent: "space-around", alignItems: "center", gap: 2 },
  actionPill: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 6, gap: 4, minWidth: 48 },
  actionLabel: { color: "rgba(255,255,255,0.88)", fontSize: 10, fontWeight: "600" },
  toast: {
    position: "absolute",
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.18)",
  },
  toastText: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
  retryBtn: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.14)" },
  retryText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  videoControlsDock: {
    position: "absolute",
    zIndex: 20,
    elevation: 20,
    left: 16,
    right: 16,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.16)",
    gap: 6,
  },
  videoScrubRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  videoSeekWrap: { flex: 1 },
  videoClock: { color: "#FFFFFF", fontSize: 11, fontVariant: ["tabular-nums"], fontWeight: "600", minWidth: 34, textAlign: "center" },
  videoButtonsRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 6 },
  videoCtrlBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  videoPlayBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  videoPillBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.16)" },
  videoPillText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  replySheetWrap: { position: "absolute", bottom: 0, left: 0, right: 0 },
  replySheet: {
    paddingTop: 12,
    paddingHorizontal: 14,
    overflow: "hidden",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.16)",
    gap: 10,
  },
  replyHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  replyTitle: { color: "rgba(255,255,255,0.88)", fontSize: 13, fontWeight: "600" },
  replyClose: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  replyInputRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  replyInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 110,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: "rgba(255,255,255,0.12)",
    color: "#FFFFFF",
    fontSize: 15,
  },
  replySendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  aiOverlay: {
    position: "absolute", top: 0, right: 0, bottom: 0, left: 0,
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  aiCard: {
    width: "100%",
    maxWidth: 380,
    borderRadius: 22,
    backgroundColor: "rgba(18,17,26,0.92)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.18)",
    padding: 16,
    gap: 14,
  },
  aiTitle: { color: "#FFFFFF", fontSize: 16, fontWeight: "700", textAlign: "center" },
  aiImage: { width: "100%", aspectRatio: 1, borderRadius: 14, backgroundColor: "#14131D" },
  aiActions: { flexDirection: "row", gap: 10 },
  aiDiscardBtn: {
    flex: 1,
    height: 44,
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  aiDiscardText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  aiSendBtn: {
    flex: 1.4,
    height: 44,
    borderRadius: 14,
    backgroundColor: "#FFFFFF",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  aiSendText: { color: "#0B0A10", fontSize: 14, fontWeight: "700" },
});
