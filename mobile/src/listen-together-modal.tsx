import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import {
  pauseSharedLocalAudio,
  playSharedLocalTrack,
  resumeSharedLocalAudio,
  seekSharedLocalAudio,
  setSharedAudioModalVisible,
  stopSharedLocalAudio,
} from "./player/shared-local-audio";
import { Image } from "expo-image";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { api } from "./api";
import { t } from "./i18n";
import { LivePulseDot, ParticipantAvatarStack } from "./listen-together-card";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { sendTogetherFrame, togetherApi } from "./listen-together-client";
import {
  canControlTogetherSession,
  computeExpectedPositionMs,
  isHostBuffering,
  planSyncCorrection,
  mergeTogetherChatMessage,
  shouldSendYoutubeHeartbeat,
  shouldSkipFollowerSync,
  TOGETHER_REACTIONS,
  type TogetherChatMessage,
  type TogetherControlMode,
  type TogetherReactionEvent,
  type TogetherSession,
} from "./listen-together-sync";
import { SeekBar } from "./media-players";
import { formatClock } from "./media-time";
import { resolveMusicStreamUrl } from "./music-share";
import { useColors } from "./theme";
import { reportMusicPlayback } from "./music-history-tracker";
import { YOUTUBE_EMBED_BLOCKED_ERRORS, YoutubeEmbedPlayer, type YoutubeEmbedHandle } from "./youtube-embed-player";


function FloatingReaction({
  item,
  index,
}: {
  item: TogetherReactionEvent;
  index: number;
}) {
  const translateY = useSharedValue(0);
  const opacity = useSharedValue(1);

  useEffect(() => {
    translateY.value = withTiming(-135, { duration: 1900, easing: Easing.out(Easing.cubic) });
    opacity.value = withTiming(0, { duration: 1900, easing: Easing.in(Easing.quad) });
  }, [opacity, translateY]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
    opacity: opacity.value,
  }));

  const rightOffset = 14 + (index % 4) * 28;
  return (
    <Animated.View style={[styles.floatingReaction, { right: rightOffset }, animStyle]} pointerEvents="none">
      <Text style={styles.floatingEmoji}>{item.emoji}</Text>
    </Animated.View>
  );
}

export function ListenTogetherModal({
  visible,
  session,
  selfUserId,
  socketRef,
  clockOffsetMs,
  reactions,
  onMinimize,
  onReopen,
  onLeave,
  onEnd,
  onHostTrackEnded,
  accessory,
}: {
  visible: boolean;
  session: TogetherSession | null;
  selfUserId: string;
  socketRef: React.MutableRefObject<WebSocket | null>;
  clockOffsetMs: number;
  reactions: TogetherReactionEvent[];
  onMinimize: () => void;
  onReopen?: () => void;
  onLeave: () => void;
  onEnd: () => void;
  /** Called on the host when the current track ends and there is no server-managed queue (e.g. Blend). */
  onHostTrackEnded?: () => void;
  /** Optional extra controls rendered above the transport controls (e.g. Blend queue navigation). */
  accessory?: React.ReactNode;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const isDark = colors.scheme === "dark";

  useEffect(() => {
    if (!session || !session.playback.playing) {
      reportMusicPlayback(null, false);
      return;
    }
    const m = session.media;
    reportMusicPlayback(
      {
        source: m.kind === "youtube" ? "youtube" : "sophia",
        surface: "listen_together",
        videoId: m.kind === "youtube" ? m.videoId : null,
        sharedTrackId: m.kind === "generated" ? m.trackId : null,
        title: m.title,
        artist: m.artist || "Sophia Studio",
        artworkUrl: m.artworkUrl ?? null,
        durationMs: m.durationMs ?? null,
      },
      true,
      m.durationMs ?? null,
    );
  }, [session?.id, session?.media, session?.playback.playing]);
  const { width } = useWindowDimensions();

  const [localTimeSec, setLocalTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [localPlaying, setLocalPlaying] = useState(false);
  const [localBuffering, setLocalBuffering] = useState(false);
  const [scrubSec, setScrubSec] = useState<number | null>(null);
  const [syncBadge, setSyncBadge] = useState<"synced" | "syncing" | "buffering">("synced");
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [loadingAudio, setLoadingAudio] = useState(false);

  const ytRef = useRef<YoutubeEmbedHandle | null>(null);
  const sharedKeyRef = useRef<string | null>(null);
  const onReopenRef = useRef(onReopen);
  onReopenRef.current = onReopen;
  const onHostTrackEndedRef = useRef(onHostTrackEnded);
  onHostTrackEndedRef.current = onHostTrackEnded;
  const endedTrackKeyRef = useRef<string | null>(null);

  const triggerHostTrackEnded = useCallback(
    (sNow: TogetherSession | null) => {
      if (!sNow || sNow.hostUserId !== selfUserId) return;
      const trackKey =
        sNow.media.kind === "youtube" ? `yt:${sNow.media.videoId}` : `gen:${sNow.media.trackId}`;
      const guardKey = `${sNow.id}:${trackKey}:${sNow.queue?.currentIndex ?? 0}`;
      if (endedTrackKeyRef.current === guardKey) return;
      endedTrackKeyRef.current = guardKey;
      if (sNow.queue) {
        sendTogetherFrame(socketRef.current, {
          type: "together:queue_nav",
          sessionId: sNow.id,
          direction: "auto",
        });
      } else {
        onHostTrackEndedRef.current?.();
      }
    },
    [selfUserId, socketRef],
  );
  const lastSeekAtRef = useRef(0);
  const lastLocalControlAtRef = useRef(0);
  const lastAppliedRateRef = useRef(1);
  const localPosRef = useRef(0);
  const localPlayingRef = useRef(false);
  const localBufferingRef = useRef(false);
  const lastSeqRef = useRef(0);
  const ytStateRef = useRef<number | null>(null);
  const lastHeartbeatPosRef = useRef<number | null>(null);
  const [ytErrorCode, setYtErrorCode] = useState<number | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const clockOffsetRef = useRef(clockOffsetMs);
  clockOffsetRef.current = clockOffsetMs;

  const isHost = Boolean(session && session.hostUserId === selfUserId);
  const canControl = canControlTogetherSession(session, selfUserId);
  const hostBuf = isHostBuffering(session);
  const isYoutube = session?.media.kind === "youtube";

  // Initialize duration hint from session media
  useEffect(() => {
    if (!session) return;
    if (session.media.durationMs && session.media.durationMs > 0) {
      setDurationSec(session.media.durationMs / 1000);
    }
    endedTrackKeyRef.current = null;
    setMediaError(null);
    setYtErrorCode(null);
    ytStateRef.current = null;
    lastHeartbeatPosRef.current = null;
  }, [session?.id, session?.media.kind, session?.media.kind === "youtube" ? session?.media.videoId : session?.media.trackId, session?.media.durationMs, session?.queue?.currentIndex]);

  // Keep global mini player aware of whether the Listen Together modal is currently visible
  useEffect(() => {
    if (sharedKeyRef.current) {
      setSharedAudioModalVisible(sharedKeyRef.current, visible);
    }
  }, [visible]);

  // Generated Studio track audio loader via shared-local-audio.
  // Stays alive while minimized or backgrounded so Listen Together Studio audio never drops.
  useEffect(() => {
    if (!session || session.media.kind !== "generated") {
      if (sharedKeyRef.current) {
        stopSharedLocalAudio(sharedKeyRef.current);
        sharedKeyRef.current = null;
      }
      return;
    }

    let cancelled = false;
    setLoadingAudio(true);
    setMediaError(null);
    const trackId = session.media.trackId;
    const convId = session.conversationId;
    const key = `together:${session.id}`;
    sharedKeyRef.current = key;

    void api
      .musicTrackStreamUrl(trackId, convId)
      .then(async (res) => {
        if (cancelled) return;
        const url = resolveMusicStreamUrl(res.url);
        const durSec = res.durationMs && res.durationMs > 0 ? res.durationMs / 1000 : (session.media.durationMs ?? 0) / 1000;
        if (durSec > 0) setDurationSec(durSec);

        const expectedMs = computeExpectedPositionMs(
          session.playback,
          Date.now() + clockOffsetRef.current,
          res.durationMs ?? session.media.durationMs,
        );
        if (expectedMs > 1000) lastSeekAtRef.current = Date.now();

        const ok = await playSharedLocalTrack({
          key,
          source: "together",
          uri: url,
          title: session.media.title,
          artist: session.media.artist || t("together.title"),
          artworkUrl: session.media.artworkUrl,
          durationSec: durSec,
          initialPositionSec: expectedMs > 1000 ? expectedMs / 1000 : 0,
          autoplay: session.playback.playing,
          onOpen: () => onReopenRef.current?.(),
          onStatus: (status) => {
            const cur = status.currentTime;
            const dur = status.duration;
            const isBuf = status.isBuffering;
            localPosRef.current = cur * 1000;
            localPlayingRef.current = status.playing;
            if (localBufferingRef.current !== isBuf) {
              localBufferingRef.current = isBuf;
              setLocalBuffering(isBuf);
              if (sessionRef.current) {
                sendTogetherFrame(socketRef.current, {
                  type: "together:buffer",
                  sessionId: sessionRef.current.id,
                  buffering: isBuf,
                });
              }
            }
            setLocalTimeSec(cur);
            if (dur > 0) setDurationSec(dur);
            setLocalPlaying(status.playing);
            if (
              (status as { didJustFinish?: boolean }).didJustFinish ||
              (dur > 1 && cur >= dur - 0.35 && !status.playing)
            ) {
              triggerHostTrackEnded(sessionRef.current);
            }
          },
        });
        if (!ok && !cancelled) setMediaError(t("together.trackError"));
        else setSharedAudioModalVisible(key, visible);
      })
      .catch(() => {
        if (!cancelled) setMediaError(t("together.trackError"));
      })
      .finally(() => {
        if (!cancelled) setLoadingAudio(false);
      });

    return () => {
      cancelled = true;
      stopSharedLocalAudio(key);
      if (sharedKeyRef.current === key) sharedKeyRef.current = null;
    };
  }, [session?.id, session?.media.kind, session?.media.kind === "generated" ? session?.media.trackId : ""]);

  // Apply follower sync correction against the host-authoritative clock.
  // Generated Studio tracks stay synced even when minimized or backgrounded.
  const runFollowerSync = useCallback(() => {
    const s = sessionRef.current;
    if (!s) return;
    if (s.media.kind === "youtube" && !visible) return;
    const now = Date.now();
    // Host is authoritative for its own updates, and any participant who just sent
    // a control action ignores the server echo so a seek never fires twice.
    if (
      shouldSkipFollowerSync({
        hostUserId: s.hostUserId,
        selfUserId,
        updatedBy: s.playback.updatedBy,
        lastLocalControlAtMs: lastLocalControlAtRef.current,
        nowMs: now,
      })
    ) {
      setSyncBadge(localBufferingRef.current ? "buffering" : "synced");
      return;
    }

    const estServerNow = now + clockOffsetRef.current;
    const expectedMs = computeExpectedPositionMs(s.playback, estServerNow, s.media.durationMs);
    const plan = planSyncCorrection({
      localPositionMs: localPosRef.current,
      localPlaying: localPlayingRef.current,
      localBuffering: localBufferingRef.current,
      expectedPositionMs: expectedMs,
      targetPlaying: s.playback.playing && !isHostBuffering(s),
      lastSeekAtMs: lastSeekAtRef.current,
      nowMs: now,
      supportsRateNudge: s.media.kind === "youtube",
      playerState: s.media.kind === "youtube" ? ytStateRef.current : 1,
    });

    if (plan.action === "hold") {
      setSyncBadge("buffering");
      return;
    }
    if (plan.action === "none") {
      setSyncBadge("synced");
      if (s.media.kind === "youtube" && Math.abs(lastAppliedRateRef.current - 1) > 0.005) {
        lastAppliedRateRef.current = 1;
        ytRef.current?.setRate(1, { silent: true });
      }
      return;
    }

    setSyncBadge("syncing");
    if (s.media.kind === "youtube") {
      if (plan.seekToMs !== undefined) {
        ytRef.current?.seek(plan.seekToMs / 1000, true, { explicit: false });
        lastSeekAtRef.current = now;
      }
      if (plan.action === "play") ytRef.current?.play();
      else if (plan.action === "pause") ytRef.current?.pause();
      else if (plan.action === "nudge") {
        if (Math.abs(lastAppliedRateRef.current - plan.playbackRate) > 0.005) {
          lastAppliedRateRef.current = plan.playbackRate;
          ytRef.current?.setRate(plan.playbackRate, { silent: true });
        }
      } else if (plan.action === "seek" && Math.abs(lastAppliedRateRef.current - 1) > 0.005) {
        lastAppliedRateRef.current = 1;
        ytRef.current?.setRate(1, { silent: true });
      }
    } else if (sharedKeyRef.current) {
      const key = sharedKeyRef.current;
      if (plan.seekToMs !== undefined) {
        void seekSharedLocalAudio(plan.seekToMs / 1000, key);
        lastSeekAtRef.current = Date.now();
      }
      if (plan.action === "play") void resumeSharedLocalAudio(key);
      else if (plan.action === "pause") pauseSharedLocalAudio(key);
    }
  }, [selfUserId, visible]);

  // Run sync whenever server pushes a new playback sequence
  useEffect(() => {
    if (!session) return;
    if (session.media.kind === "youtube" && !visible) return;
    if (session.playback.seq !== lastSeqRef.current) {
      lastSeqRef.current = session.playback.seq;
      runFollowerSync();
    }
  }, [session?.playback.seq, visible, runFollowerSync]);

  // Resync immediately when returning to the foreground after backgrounding
  useEffect(() => {
    if (!session || session.media.kind !== "generated") return;
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") runFollowerSync();
    });
    return () => sub.remove();
  }, [session?.id, session?.media.kind, runFollowerSync]);

  // Periodic drift check (every 1s) for followers & heartbeat (every 2.5s) for host
  useEffect(() => {
    if (!session) return;
    if (session.media.kind === "youtube" && !visible) return;
    const syncTimer = setInterval(() => {
      runFollowerSync();
    }, 1000);

    const heartbeatTimer = setInterval(() => {
      const s = sessionRef.current;
      if (!s || s.hostUserId !== selfUserId) return;
      if (!localPlayingRef.current) return;
      const positionMs = Math.round(localPosRef.current);
      if (s.media.kind === "youtube") {
        const expected = computeExpectedPositionMs(
          s.playback,
          Date.now() + clockOffsetRef.current,
          s.media.durationMs,
        );
        if (
          !shouldSendYoutubeHeartbeat({
            reportedPlaying: localPlayingRef.current,
            playerState: ytStateRef.current,
            positionMs,
            lastHeartbeatPositionMs: lastHeartbeatPosRef.current,
            expectedPositionMs: expected,
          })
        ) {
          return;
        }
        lastHeartbeatPosRef.current = positionMs;
      }
      sendTogetherFrame(socketRef.current, {
        type: "together:control",
        sessionId: s.id,
        action: "heartbeat",
        positionMs,
        playing: true,
      });
    }, 2500);

    return () => {
      clearInterval(syncTimer);
      clearInterval(heartbeatTimer);
    };
  }, [visible, session?.id, selfUserId, runFollowerSync, socketRef]);

  function sendControl(action: "play" | "pause" | "seek", positionSec: number, playing?: boolean) {
    if (!session || !canControl) return;
    const posMs = Math.max(0, Math.round(positionSec * 1000));
    const now = Date.now();
    lastLocalControlAtRef.current = now;
    if (action === "seek") lastSeekAtRef.current = now;
    if (isYoutube) {
      if (action === "seek") ytRef.current?.seek(positionSec, true, { explicit: true });
      if (action === "play") ytRef.current?.play();
      if (action === "pause") ytRef.current?.pause();
    } else if (sharedKeyRef.current) {
      const key = sharedKeyRef.current;
      if (action === "seek") void seekSharedLocalAudio(positionSec, key);
      if (action === "play") void resumeSharedLocalAudio(key);
      if (action === "pause") pauseSharedLocalAudio(key);
    }
    localPosRef.current = posMs;
    if (action === "play") {
      localPlayingRef.current = true;
      setLocalPlaying(true);
    } else if (action === "pause") {
      localPlayingRef.current = false;
      setLocalPlaying(false);
    }
    sendTogetherFrame(socketRef.current, {
      type: "together:control",
      sessionId: session.id,
      action,
      positionMs: posMs,
      ...(typeof playing === "boolean" ? { playing } : {}),
    });
  }

  function toggleMode() {
    if (!session || !isHost) return;
    const next: TogetherControlMode = session.controlMode === "host-only" ? "everyone" : "host-only";
    sendTogetherFrame(socketRef.current, {
      type: "together:mode",
      sessionId: session.id,
      controlMode: next,
    });
  }

  function sendReaction(emoji: string) {
    if (!session) return;
    sendTogetherFrame(socketRef.current, {
      type: "together:react",
      sessionId: session.id,
      emoji,
    });
  }

  // Persistent text-only live session chat
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<TogetherChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatUnread, setChatUnread] = useState(0);
  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const chatListRef = useRef<FlatList<TogetherChatMessage> | null>(null);

  // Load saved messages for this session when opened or session changes
  useEffect(() => {
    if (!visible || !session?.id) return;
    let cancelled = false;
    void togetherApi
      .listMessages(session.id, session.conversationId)
      .then((res) => {
        if (!cancelled && Array.isArray(res.messages)) {
          setChatMessages(res.messages);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [visible, session?.id, session?.conversationId]);

  // Listen for live together:chat frames on the shared WebSocket without overriding onmessage
  useEffect(() => {
    const ws = socketRef.current;
    const sessionId = session?.id;
    if (!ws || !sessionId || typeof ws.addEventListener !== "function") return;
    const onMessage = (event: { data?: unknown }) => {
      if (typeof event.data !== "string") return;
      try {
        const parsed = JSON.parse(event.data) as {
          type?: string;
          sessionId?: string;
          message?: TogetherChatMessage;
        };
        if (parsed.type === "together:chat" && parsed.sessionId === sessionId && parsed.message?.id) {
          setChatMessages((prev) => mergeTogetherChatMessage(prev, parsed.message!));
          if (!chatOpenRef.current && parsed.message.userId !== selfUserId) {
            setChatUnread((n) => n + 1);
          }
        }
      } catch {
        // Ignore non-JSON frames
      }
    };
    ws.addEventListener("message", onMessage as never);
    return () => {
      ws.removeEventListener("message", onMessage as never);
    };
  }, [socketRef, session?.id, selfUserId, visible]);

  async function handleSendChat() {
    if (!session || chatSending) return;
    const clean = chatDraft.trim();
    if (!clean) return;
    setChatSending(true);
    setChatDraft("");
    try {
      const res = await togetherApi.sendMessage(session.id, clean);
      if (res.message?.id) {
        setChatMessages((prev) => mergeTogetherChatMessage(prev, res.message));
      }
    } catch {
      // Restore draft if send failed
      setChatDraft(clean);
    } finally {
      setChatSending(false);
    }
  }

  if (!session) return null;

  const shownSec = scrubSec ?? localTimeSec;
  const stageWidth = Math.max(200, Math.min(width - 28, 520));
  const stageHeight = Math.max(200, Math.round((stageWidth * 9) / 16));

  const statusText = hostBuf
    ? t("together.hostBuffering")
    : localBuffering || syncBadge === "buffering"
      ? t("together.buffering")
      : syncBadge === "syncing"
        ? t("together.syncing")
        : t("together.inSync");

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onMinimize}>
      <GestureHandlerRootView style={{ flex: 1 }}>
      <BlurView
        intensity={isDark ? 65 : 75}
        tint={isDark ? "dark" : "light"}
        style={[
          styles.backdrop,
          { backgroundColor: isDark ? "rgba(10,10,18,0.92)" : "rgba(248,250,252,0.94)" },
        ]}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={[
            styles.safe,
            {
              paddingTop: Math.max(insets.top + 8, 16),
              paddingBottom: Math.max(insets.bottom + 8, 12),
            },
          ]}
        >
          {/* Top Bar */}
          <View style={styles.topBar}>
            <Pressable accessibilityRole="button" onPress={onMinimize} style={[styles.iconBtn, { borderColor: colors.line }]} accessibilityLabel={t("together.minimize")}>
              <Ionicons name="chevron-down" size={20} color={colors.ink} />
            </Pressable>

            <View style={styles.topCenter}>
              <View style={styles.liveRow}>
                <LivePulseDot size={7} />
                <Text style={styles.liveText}>{t("together.live")}</Text>
                <Text style={[styles.syncText, { color: colors.muted }]}>· {statusText}</Text>
              </View>
              <Text numberOfLines={1} style={[styles.headerTitle, { color: colors.ink }]}>
                {session.media.title}
              </Text>
            </View>

            <Pressable
              onPress={isHost ? onEnd : onLeave}
              style={[styles.endBtn, { borderColor: colors.line }]}
            >
              <Text style={styles.endBtnText}>
                {isHost ? t("together.endForAll") : t("together.leave")}
              </Text>
            </Pressable>
          </View>

          {/* Participants & Control Mode */}
          <View style={styles.metaStrip}>
            <View style={styles.participantsRow}>
              <ParticipantAvatarStack
                participants={session.participants}
                max={6}
                size={28}
                borderColor={isDark ? "#12121E" : "#FFFFFF"}
              />
              <Text style={[styles.participantCount, { color: colors.muted }]}>
                {session.participants.length === 1
                  ? t("together.participantsOne")
                  : t("together.participantsMany", { count: String(session.participants.length) })}
              </Text>
            </View>

            <Pressable
              onPress={toggleMode}
              disabled={!isHost}
              style={[
                styles.modePill,
                {
                  borderColor: colors.line,
                  backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.05)",
                },
              ]}
            >
              <Ionicons
                name={session.controlMode === "host-only" ? "lock-closed-outline" : "people-outline"}
                size={13}
                color={colors.purple}
              />
              <Text style={[styles.modePillText, { color: colors.ink }]}>
                {session.controlMode === "host-only"
                  ? t("together.hostOnly")
                  : t("together.everyone")}
              </Text>
            </Pressable>
          </View>

          {/* Media Stage + Floating Reactions Overlay */}
          <View style={styles.stageWrap}>
            <View
              style={[
                styles.stage,
                {
                  width: stageWidth,
                  height: isYoutube ? stageHeight : Math.min(stageWidth - 20, 280),
                  borderColor: colors.line,
                },
              ]}
            >
              {isYoutube && session.media.kind === "youtube" ? (
                <YoutubeEmbedPlayer
                  ref={ytRef}
                  videoId={session.media.videoId}
                  playing={session.playback.playing}
                  fullscreen
                  onTick={(sec, dur, isNowPlaying, state) => {
                    localPosRef.current = sec * 1000;
                    setLocalTimeSec(sec);
                    if (dur > 0) setDurationSec(dur);
                    if (typeof state === "number") {
                      ytStateRef.current = state;
                      // State 3 = buffering. Hold sync corrections while it buffers so a
                      // slow network never turns into repeated corrective seeks.
                      const buffering = state === 3 || state === -1;
                      if (localBufferingRef.current !== buffering) {
                        localBufferingRef.current = buffering;
                        setLocalBuffering(buffering);
                      }
                      if (state === 1) {
                        setMediaError((prev) => (prev ? null : prev));
                        setYtErrorCode(null);
                      }
                    }
                    if (isNowPlaying !== null) {
                      localPlayingRef.current = isNowPlaying;
                      setLocalPlaying(isNowPlaying);
                    }
                  }}
                  onEnded={() => {
                    triggerHostTrackEnded(sessionRef.current);
                  }}
                  onError={(code) => {
                    setYtErrorCode(typeof code === "number" ? code : null);
                    setMediaError(t("together.youtubeError"));
                  }}
                />
              ) : (
                <View style={[styles.audioStage, { backgroundColor: isDark ? "rgba(139,92,246,0.14)" : "rgba(139,92,246,0.08)" }]}>
                  {session.media.artworkUrl ? (
                    <Image source={{ uri: session.media.artworkUrl }} style={styles.audioArt} contentFit="cover" />
                  ) : (
                    <View style={[styles.audioArt, styles.audioArtFallback, { backgroundColor: colors.purple }]}>
                      <Ionicons name="musical-notes" size={54} color="#FFFFFF" />
                    </View>
                  )}
                  <Text numberOfLines={1} style={[styles.audioTitle, { color: colors.ink }]}>
                    {session.media.title}
                  </Text>
                  <Text numberOfLines={1} style={[styles.audioArtist, { color: colors.muted }]}>
                    {session.media.artist}
                  </Text>
                  {loadingAudio ? <ActivityIndicator color={colors.purple} style={{ marginTop: 10 }} /> : null}
                </View>
              )}

              {/* Floating Reactions Overlay */}
              <View style={styles.reactionsLayer} pointerEvents="none">
                {reactions.slice(-10).map((r, i) => (
                  <FloatingReaction key={r.id} item={r} index={i} />
                ))}
              </View>
            </View>
            {mediaError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{mediaError}</Text>
                {isYoutube && session.media.kind === "youtube" ? (
                  <View style={styles.errorActions}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        setMediaError(null);
                        setYtErrorCode(null);
                        ytRef.current?.reload();
                      }}
                      style={[styles.errorBtn, { borderColor: colors.line }]}
                    >
                      <Ionicons name="refresh" size={14} color={colors.ink} />
                      <Text style={[styles.errorBtnText, { color: colors.ink }]}>{t("together.tryAgain")}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        const id = session.media.kind === "youtube" ? session.media.videoId : "";
                        void Linking.openURL("https://www.youtube.com/watch?v=" + encodeURIComponent(id)).catch(() => undefined);
                      }}
                      style={[styles.errorBtn, { borderColor: colors.line }]}
                    >
                      <Ionicons name="logo-youtube" size={14} color="#FF0033" />
                      <Text style={[styles.errorBtnText, { color: colors.ink }]}>{t("together.openInYoutube")}</Text>
                    </Pressable>
                  </View>
                ) : null}
                {isYoutube && ytErrorCode !== null && YOUTUBE_EMBED_BLOCKED_ERRORS.has(ytErrorCode) ? (
                  <Text style={[styles.errorHint, { color: colors.muted }]}>{t("together.youtubeEmbedBlocked")}</Text>
                ) : null}
              </View>
            ) : null}
          </View>

          {accessory ?? null}

          {/* Transport Controls */}
          <View style={styles.controlsCard}>
            {scrubSec !== null ? (
              <View style={styles.scrubPillWrap}>
                <View style={[styles.scrubPill, { backgroundColor: colors.purple }]}>
                  <Text style={styles.scrubPillText}>
                    {formatClock(scrubSec)} / {formatClock(durationSec)}
                  </Text>
                </View>
              </View>
            ) : null}
            <SeekBar
              time={shownSec}
              duration={durationSec}
              tint={colors.purple}
              track={isDark ? "rgba(255,255,255,0.16)" : "rgba(139,92,246,0.2)"}
              onScrubbing={(sec: number | null) => {
                if (!canControl) return;
                setScrubSec(sec);
              }}
              onSeek={(sec: number) => {
                setScrubSec(null);
                if (!canControl) return;
                sendControl("seek", sec, localPlaying);
              }}
            />
            <View style={styles.timeRow}>
              <Text style={[styles.timeText, { color: colors.muted }]}>{formatClock(shownSec)}</Text>
              <Text style={[styles.timeText, { color: colors.muted }]}>{formatClock(durationSec)}</Text>
            </View>

            {session.queue ? (
              <View style={[styles.queueStrip, { borderColor: colors.line, backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.04)" }]}>
                <View style={styles.queueInfo}>
                  <Ionicons name="list" size={13} color={colors.purple} />
                  <Text style={[styles.queueName, { color: colors.ink }]} numberOfLines={1}>
                    {session.queue.playlistName || t("playlist.sharedPlaylist")}
                  </Text>
                  <Text style={[styles.queueCount, { color: colors.muted }]}>
                    {t("playlist.queueTrack")
                      .replace("{current}", String(session.queue.currentIndex + 1))
                      .replace("{total}", String(session.queue.items.length))}
                  </Text>
                </View>
                <View style={[styles.queueControls, !canControl ? { opacity: 0.45 } : null]}>
                  <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.shuffle")}
                    disabled={!canControl}
                    onPress={() =>
                      sendTogetherFrame(socketRef.current, {
                        type: "together:queue_options",
                        sessionId: session.id,
                        shuffle: !session.queue?.shuffle,
                      })
                    }
                    hitSlop={6}
                  >
                    <Ionicons
                      name="shuffle"
                      size={17}
                      color={session.queue.shuffle ? colors.purple : colors.muted}
                    />
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.previous")}
                    disabled={!canControl}
                    onPress={() =>
                      sendTogetherFrame(socketRef.current, {
                        type: "together:queue_nav",
                        sessionId: session.id,
                        direction: "prev",
                      })
                    }
                    hitSlop={6}
                  >
                    <Ionicons name="play-skip-back" size={17} color={colors.ink} />
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.next")}
                    disabled={!canControl}
                    onPress={() =>
                      sendTogetherFrame(socketRef.current, {
                        type: "together:queue_nav",
                        sessionId: session.id,
                        direction: "next",
                      })
                    }
                    hitSlop={6}
                  >
                    <Ionicons name="play-skip-forward" size={17} color={colors.ink} />
                  </Pressable>
                  <Pressable
                    disabled={!canControl}
                    onPress={() => {
                      const cur = session.queue?.repeat ?? "off";
                      const next = cur === "off" ? "all" : cur === "all" ? "one" : "off";
                      sendTogetherFrame(socketRef.current, {
                        type: "together:queue_options",
                        sessionId: session.id,
                        repeat: next,
                      });
                    }}
                    hitSlop={6}
                    style={{ position: "relative", alignItems: "center", justifyContent: "center" }}
                  >
                    <Ionicons
                      name="repeat"
                      size={17}
                      color={session.queue.repeat !== "off" ? colors.purple : colors.muted}
                    />
                    {session.queue.repeat === "one" ? (
                      <Text style={{ position: "absolute", fontSize: 8, fontWeight: "800", color: colors.purple }}>1</Text>
                    ) : null}
                  </Pressable>
                </View>
              </View>
            ) : null}

            <View style={[styles.transportRow, !canControl ? { opacity: 0.45 } : null]}>
              <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.back10")}
                disabled={!canControl}
                onPress={() => sendControl("seek", Math.max(0, shownSec - 10), localPlaying)}
                style={[styles.seekBtn, { borderColor: colors.line }]}
              >
                <Ionicons name="play-back" size={20} color={colors.ink} />
              </Pressable>

              <Pressable accessibilityRole="button" accessibilityLabel={localPlaying ? t("a11yLaunch.pause") : t("a11yLaunch.play")}
                disabled={!canControl}
                onPress={() => sendControl(localPlaying ? "pause" : "play", shownSec)}
                style={[styles.playBtn, { backgroundColor: colors.purple }]}
              >
                <Ionicons name={localPlaying ? "pause" : "play"} size={28} color="#FFFFFF" />
              </Pressable>

              <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.forward10")}
                disabled={!canControl}
                onPress={() => sendControl("seek", Math.min(durationSec || shownSec + 10, shownSec + 10), localPlaying)}
                style={[styles.seekBtn, { borderColor: colors.line }]}
              >
                <Ionicons name="play-forward" size={20} color={colors.ink} />
              </Pressable>
            </View>

            {!canControl ? (
              <Text style={[styles.hintText, { color: colors.muted }]}>
                {t("together.hostControlsHint")}
              </Text>
            ) : null}
          </View>

          {/* Live Text-Only Session Chat Panel (collapsible, saved on server) */}
          {chatOpen ? (
            <View
              style={[
                styles.chatPanel,
                {
                  borderColor: colors.line,
                  backgroundColor: isDark ? "rgba(18,18,30,0.86)" : "rgba(255,255,255,0.9)",
                },
              ]}
            >
              <View style={[styles.chatHeader, { borderBottomColor: colors.line }]}>
                <View style={styles.chatHeaderLeft}>
                  <Ionicons name="chatbubble-ellipses-outline" size={14} color={colors.purple} />
                  <Text style={[styles.chatHeaderTitle, { color: colors.ink }]}>
                    {t("together.liveChat")}
                  </Text>
                  <Text style={[styles.chatSavedTag, { color: colors.muted }]} numberOfLines={1}>
                    · {chatMessages.length}
                  </Text>
                </View>
                <Pressable accessibilityRole="button"
                  onPress={() => setChatOpen(false)}
                  hitSlop={6}
                  accessibilityLabel={t("together.close")}
                >
                  <Ionicons name="chevron-down" size={18} color={colors.muted} />
                </Pressable>
              </View>

              <FlatList
                ref={chatListRef}
                data={chatMessages}
                keyExtractor={(item) => item.id}
                style={styles.chatList}
                contentContainerStyle={styles.chatListContent}
                onContentSizeChange={() => chatListRef.current?.scrollToEnd({ animated: true })}
                ListEmptyComponent={
                  <Text style={[styles.chatEmpty, { color: colors.muted }]}>
                    {t("together.chatEmpty")}
                  </Text>
                }
                renderItem={({ item }) => {
                  const mine = item.userId === selfUserId;
                  return (
                    <View
                      style={[
                        styles.chatRow,
                        mine ? styles.chatRowMine : styles.chatRowOther,
                      ]}
                    >
                      {!mine ? (
                        <Text style={[styles.chatSender, { color: colors.purple }]} numberOfLines={1}>
                          {item.displayName}
                        </Text>
                      ) : null}
                      <View
                        style={[
                          styles.chatBubble,
                          {
                            backgroundColor: mine
                              ? colors.purple
                              : isDark
                                ? "rgba(255,255,255,0.09)"
                                : "rgba(15,23,42,0.06)",
                          },
                        ]}
                      >
                        <Text style={[styles.chatBody, { color: mine ? "#FFFFFF" : colors.ink }]}>
                          {item.body}
                        </Text>
                      </View>
                    </View>
                  );
                }}
              />

              <View style={[styles.chatInputRow, { borderTopColor: colors.line }]}>
                <TextInput
                  value={chatDraft}
                  onChangeText={setChatDraft}
                  placeholder={t("together.chatPlaceholder")}
                  placeholderTextColor={colors.muted}
                  maxLength={500}
                  returnKeyType="send"
                  onSubmitEditing={() => void handleSendChat()}
                  style={[
                    styles.chatInput,
                    {
                      color: colors.ink,
                      backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)",
                      borderColor: colors.line,
                    },
                  ]}
                />
                <Pressable accessibilityRole="button"
                  onPress={() => void handleSendChat()}
                  disabled={!chatDraft.trim() || chatSending}
                  accessibilityLabel={t("together.send")}
                  style={[
                    styles.chatSendBtn,
                    {
                      backgroundColor: colors.purple,
                      opacity: !chatDraft.trim() || chatSending ? 0.45 : 1,
                    },
                  ]}
                >
                  <Ionicons name="send" size={15} color="#FFFFFF" />
                </Pressable>
              </View>
            </View>
          ) : null}

          {/* Bottom Bar: Live Chat Toggle + Expanded Scrollable Reactions */}
          <View style={styles.bottomBar}>
            <Pressable
              onPress={() => {
                setChatOpen((v) => !v);
                setChatUnread(0);
              }}
              accessibilityRole="button"
              accessibilityLabel={t("together.liveChat")}
              style={[
                styles.chatToggleBtn,
                {
                  borderColor: chatOpen ? colors.purple : colors.line,
                  backgroundColor: chatOpen
                    ? colors.purple
                    : isDark
                      ? "rgba(255,255,255,0.08)"
                      : "rgba(255,255,255,0.86)",
                },
              ]}
            >
              <Ionicons
                name="chatbubble-ellipses-outline"
                size={16}
                color={chatOpen ? "#FFFFFF" : colors.ink}
              />
              <Text style={[styles.chatToggleText, { color: chatOpen ? "#FFFFFF" : colors.ink }]}>
                {t("together.liveChat")}
              </Text>
              {chatUnread > 0 && !chatOpen ? (
                <View style={styles.unreadDot}>
                  <Text style={styles.unreadDotText}>{chatUnread > 9 ? "9+" : chatUnread}</Text>
                </View>
              ) : null}
            </Pressable>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.reactionScroll}
              style={{ flex: 1 }}
            >
              {TOGETHER_REACTIONS.map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => sendReaction(emoji)}
                  style={[
                    styles.reactionBtn,
                    {
                      borderColor: colors.line,
                      backgroundColor: isDark ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.8)",
                    },
                  ]}
                >
                  <Text style={styles.reactionEmoji}>{emoji}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </BlurView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  safe: { flex: 1, justifyContent: "space-between", paddingHorizontal: 14, paddingBottom: 14 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingTop: 8,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  topCenter: { flex: 1, alignItems: "center" },
  liveRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  liveText: { color: "#EF4444", fontSize: 11, fontWeight: "800", letterSpacing: 0.5 },
  syncText: { fontSize: 11, fontWeight: "600" },
  headerTitle: { fontSize: 15, fontWeight: "700", marginTop: 2 },
  endBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  endBtnText: { color: "#EF4444", fontSize: 12, fontWeight: "700" },

  metaStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
  },
  participantsRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  participantCount: { fontSize: 12, fontWeight: "600" },
  modePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  modePillText: { fontSize: 11, fontWeight: "700" },

  stageWrap: { alignItems: "center", justifyContent: "center", flex: 1 },
  stage: {
    borderRadius: 20,
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: "#000",
    position: "relative",
  },
  audioStage: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
    gap: 8,
  },
  audioArt: { width: 132, height: 132, borderRadius: 24, marginBottom: 4 },
  audioArtFallback: { alignItems: "center", justifyContent: "center" },
  audioTitle: { fontSize: 17, fontWeight: "700" },
  audioArtist: { fontSize: 13, fontWeight: "500" },
  reactionsLayer: { ...StyleSheet.absoluteFill, justifyContent: "flex-end" },
  floatingReaction: { position: "absolute", bottom: 14 },
  floatingEmoji: { fontSize: 28 },
  errorText: { color: "#EF4444", fontSize: 12, marginTop: 8, textAlign: "center" },
  errorBox: { alignItems: "center", gap: 6, marginTop: 2 },
  errorActions: { flexDirection: "row", gap: 8 },
  errorBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  errorBtnText: { fontSize: 12, fontWeight: "600" },
  errorHint: { fontSize: 11, textAlign: "center", paddingHorizontal: 16 },

  controlsCard: { paddingHorizontal: 6, paddingVertical: 8, gap: 6 },
  timeRow: { flexDirection: "row", justifyContent: "space-between" },
  timeText: { fontSize: 11, fontWeight: "600" },
  queueStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 8,
  },
  queueInfo: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  queueName: {
    fontSize: 12,
    fontWeight: "700",
    flexShrink: 1,
  },
  queueCount: {
    fontSize: 11,
    fontWeight: "500",
  },
  queueControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  transportRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 24,
    marginTop: 6,
  },
  seekBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  playBtn: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  hintText: { textAlign: "center", fontSize: 12, marginTop: 4 },

  reactionTray: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 10,
    paddingTop: 4,
  },
  reactionBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  reactionEmoji: { fontSize: 20 },
  bottomBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 6,
  },
  reactionScroll: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingRight: 8,
  },
  scrubPillWrap: {
    alignItems: "center",
    marginBottom: 4,
  },
  scrubPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  scrubPillText: {
    color: "#FFFFFF",
    fontSize: 11.5,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  chatToggleBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chatToggleText: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  unreadDot: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "#EF4444",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  unreadDotText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "800",
  },
  chatPanel: {
    marginHorizontal: 14,
    marginTop: 8,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    maxHeight: 220,
  },
  chatHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  chatHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
  },
  chatHeaderTitle: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  chatSavedTag: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  chatList: {
    maxHeight: 132,
  },
  chatListContent: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
  },
  chatEmpty: {
    fontSize: 12,
    textAlign: "center",
    paddingVertical: 14,
  },
  chatRow: {
    maxWidth: "85%",
    gap: 2,
  },
  chatRowMine: {
    alignSelf: "flex-end",
    alignItems: "flex-end",
  },
  chatRowOther: {
    alignSelf: "flex-start",
    alignItems: "flex-start",
  },
  chatSender: {
    fontSize: 10.5,
    fontWeight: "700",
    paddingHorizontal: 4,
  },
  chatBubble: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 14,
  },
  chatBody: {
    fontSize: 13,
    lineHeight: 17,
  },
  chatInputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  chatInput: {
    flex: 1,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    fontSize: 13,
  },
  chatSendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
});
