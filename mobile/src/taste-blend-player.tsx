/**
 * Blend solo player (plays the weekly Blend queue in order) and the Listen Together launcher.
 * Listen Together reuses the existing session modal; the host moves through the Blend with the
 * host-only "together:media" message so everyone follows.
 */

import { Ionicons } from "@expo/vector-icons";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { currentUserId, isUnlocked } from "../../frontend/lib/session";
import { encodeTogetherPayload } from "../../frontend/lib/together-payload";
import { api, getApiCookie, openSignalingSocket, type Conversation } from "./api";
import { t } from "./i18n";
import { ListenTogetherModal } from "./listen-together-modal";
import { togetherApi, sendTogetherFrame } from "./listen-together-client";
import type { TogetherMedia } from "./listen-together-sync";
import {
  buildTogetherMediaFrame,
  canChangeTogetherMedia,
  computeClockSample,
  estimateServerClockOffsetMs,
  type ClockSample,
  type TogetherReactionEvent,
  type TogetherSession,
} from "./listen-together-sync";
import { reportMusicPlayback } from "./music-history-tracker";
import { resolveMusicStreamUrl, sendPlaintextToConversation } from "./music-share";
import { nextBlendQueueIndex } from "./taste-blend-queue";
import { blendTrackToTogetherMedia, type BlendTrack } from "./taste-match-api";
import { useColors } from "./theme";
import { YoutubeEmbedPlayer } from "./youtube-embed-player";

function Artwork({ track, size }: { track: BlendTrack; size: number }) {
  const colors = useColors();
  if (track.artworkUrl) {
    return <Image source={{ uri: track.artworkUrl }} style={{ width: size, height: size, borderRadius: 14 }} contentFit="cover" />;
  }
  return (
    <View style={{ width: size, height: size, borderRadius: 14, backgroundColor: colors.lilac, alignItems: "center", justifyContent: "center" }}>
      <Ionicons name="musical-note" size={size * 0.4} color={colors.purple} />
    </View>
  );
}

export function BlendPlayerModal({
  visible,
  tracks,
  title,
  onClose,
}: {
  visible: boolean;
  tracks: BlendTrack[];
  title: string;
  onClose: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const audioRef = useRef<AudioPlayer | null>(null);
  const current = tracks[index];

  useEffect(() => {
    if (visible) {
      setIndex(0);
      setPlaying(true);
      setFinished(false);
      setError(null);
    }
  }, [visible]);

  const advance = useCallback(() => {
    setIndex((i) => {
      if (i + 1 < tracks.length) return i + 1;
      setFinished(true);
      setPlaying(false);
      return i;
    });
  }, [tracks.length]);

  // Generated Studio tracks play through the signed stream; YouTube plays in the official embed.
  useEffect(() => {
    audioRef.current?.remove();
    audioRef.current = null;
    if (!visible || !current || finished || current.source !== "sophia" || !current.sharedTrackId) return;
    let cancelled = false;
    setError(null);
    void api
      .musicTrackStreamUrl(current.sharedTrackId)
      .then((res) => {
        if (cancelled) return;
        const player = createAudioPlayer(resolveMusicStreamUrl(res.url), { updateInterval: 250 });
        audioRef.current = player;
        player.addListener("playbackStatusUpdate", (status) => {
          if (status.didJustFinish) advance();
        });
        if (playing) player.play();
      })
      .catch(() => {
        if (!cancelled) setError(t("tasteMatch.notPlayable"));
      });
    return () => {
      cancelled = true;
      audioRef.current?.remove();
      audioRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, current?.dedupeKey, finished]);

  useEffect(() => {
    const p = audioRef.current;
    if (!p) return;
    if (playing) p.play();
    else p.pause();
  }, [playing]);

  // Listening history (music profile) records Blend plays like chat cards do.
  useEffect(() => {
    if (!visible || !current || finished || !playing) {
      reportMusicPlayback(null, false);
      return;
    }
    reportMusicPlayback(
      {
        source: current.source === "youtube" ? "youtube" : "sophia",
        surface: "studio",
        videoId: current.videoId,
        sharedTrackId: current.sharedTrackId,
        title: current.title,
        artist: current.artist,
        artworkUrl: current.artworkUrl,
      },
      true,
    );
    return () => reportMusicPlayback(null, false);
  }, [visible, current, finished, playing]);

  const close = () => {
    audioRef.current?.pause();
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={close}>
      <View style={[styles.screen, { backgroundColor: colors.bg, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.topBar}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("tasteMatch.close")} onPress={close} hitSlop={10}>
            <Ionicons name="chevron-down" size={26} color={colors.ink} />
          </Pressable>
          <View style={{ alignItems: "center", flex: 1 }}>
            <Text style={[styles.topTitle, { color: colors.ink }]} numberOfLines={1}>{title}</Text>
            <Text style={[styles.topSub, { color: colors.muted }]}>{Math.min(index + 1, tracks.length)} / {tracks.length}</Text>
          </View>
          <View style={{ width: 26 }} />
        </View>

        {current ? (
          <ScrollView contentContainerStyle={{ paddingHorizontal: 18, gap: 14 }}>
            <View style={[styles.stage, { borderColor: colors.line, backgroundColor: colors.paper }]}>
              {finished ? (
                <View style={styles.stageCenter}>
                  <Ionicons name="checkmark-circle-outline" size={40} color={colors.purple} />
                  <Text style={[styles.songTitle, { color: colors.ink }]}>{t("tasteMatch.blendFinished")}</Text>
                  <Pressable
                    onPress={() => {
                      setIndex(0);
                      setFinished(false);
                      setPlaying(true);
                    }}
                    style={[styles.pillBtn, { backgroundColor: colors.purple }]}
                  >
                    <Text style={styles.pillBtnText}>{t("tasteMatch.playAgain")}</Text>
                  </Pressable>
                </View>
              ) : current.source === "youtube" && current.videoId ? (
                <YoutubeEmbedPlayer
                  key={current.videoId}
                  videoId={current.videoId}
                  playing={playing}
                  onEnded={advance}
                  onError={() => setError(t("tasteMatch.notPlayable"))}
                />
              ) : (
                <View style={styles.stageCenter}>
                  <Artwork track={current} size={180} />
                </View>
              )}
            </View>
            {error ? <Text style={{ color: colors.muted, textAlign: "center" }}>{error}</Text> : null}

            <View style={{ alignItems: "center", gap: 2 }}>
              <Text style={[styles.nowLabel, { color: colors.purple }]}>{t("tasteMatch.nowPlaying")}</Text>
              <Text style={[styles.songTitle, { color: colors.ink }]} numberOfLines={2}>{current.title}</Text>
              <Text style={[styles.songArtist, { color: colors.muted }]} numberOfLines={1}>{current.artist}</Text>
            </View>

            <View style={styles.controls}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("tasteMatch.previous")}
                disabled={index === 0}
                onPress={() => {
                  setFinished(false);
                  setIndex((i) => Math.max(0, i - 1));
                  setPlaying(true);
                }}
                style={[styles.ctrlBtn, { opacity: index === 0 ? 0.35 : 1 }]}
              >
                <Ionicons name="play-skip-back" size={26} color={colors.ink} />
              </Pressable>
              <Pressable accessibilityLabel={playing && !finished ? t("a11yLaunch.pause") : t("a11yLaunch.play")}
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync();
                  if (finished) {
                    setFinished(false);
                    setIndex(0);
                  }
                  setPlaying((p) => (finished ? true : !p));
                }}
                style={[styles.playBtn, { backgroundColor: colors.purple }]}
              >
                <Ionicons name={playing && !finished ? "pause" : "play"} size={30} color="#FFFFFF" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("tasteMatch.next")}
                disabled={index + 1 >= tracks.length}
                onPress={() => {
                  setFinished(false);
                  advance();
                  setPlaying(true);
                }}
                style={[styles.ctrlBtn, { opacity: index + 1 >= tracks.length ? 0.35 : 1 }]}
              >
                <Ionicons name="play-skip-forward" size={26} color={colors.ink} />
              </Pressable>
            </View>

            <Text style={[styles.nowLabel, { color: colors.muted }]}>{t("tasteMatch.upNext")}</Text>
            {tracks.map((track, i) => (
              <Pressable
                key={track.dedupeKey}
                onPress={() => {
                  setFinished(false);
                  setIndex(i);
                  setPlaying(true);
                }}
                style={[styles.queueRow, { borderBottomColor: colors.line, opacity: i < index ? 0.55 : 1 }]}
              >
                <Artwork track={track} size={38} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.queueTitle, { color: i === index ? colors.purple : colors.ink }]} numberOfLines={1}>{track.title}</Text>
                  <Text style={[styles.queueArtist, { color: colors.muted }]} numberOfLines={1}>{track.artist}</Text>
                </View>
                {i === index ? <Ionicons name="volume-medium" size={16} color={colors.purple} /> : null}
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
      </View>
    </Modal>
  );
}

type ChatChoice = { id: string; label: string; group: boolean; conversation: Conversation };

export function ListenTogetherLauncher({
  visible,
  tracks,
  conversationId,
  onClose,
}: {
  visible: boolean;
  tracks: BlendTrack[];
  /** When set (chat info), starts straight in this conversation. */
  conversationId?: string;
  onClose: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [choices, setChoices] = useState<ChatChoice[] | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<TogetherSession | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [queueIndex, setQueueIndex] = useState(0);
  const queueIndexRef = useRef(0);
  queueIndexRef.current = queueIndex;
  const [reactions, setReactions] = useState<TogetherReactionEvent[]>([]);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const clockSamplesRef = useRef<ClockSample[]>([]);
  const clockTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const conversationsByIdRef = useRef<Map<string, Conversation>>(new Map());
  const socketRef = useRef<WebSocket | null>(null);
  const sessionRef = useRef<TogetherSession | null>(null);
  sessionRef.current = session;
  const selfId = currentUserId() ?? "";

  const queue = tracks.map(blendTrackToTogetherMedia).filter((m): m is TogetherMedia => Boolean(m));

  const calibrateClock = useCallback(() => {
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    sendTogetherFrame(ws, { type: "together:ping", clientSentAt: Date.now() });
  }, []);

  const closeSocket = useCallback(() => {
    if (clockTimerRef.current) {
      clearInterval(clockTimerRef.current);
      clockTimerRef.current = null;
    }
    const ws = socketRef.current;
    socketRef.current = null;
    try {
      ws?.close();
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => () => closeSocket(), [closeSocket]);

  const start = useCallback(
    async (convId: string) => {
      const first = queue[0];
      if (!first) return;
      setStarting(true);
      setError(null);
      try {
        const res = await togetherApi.start(convId, { media: first, controlMode: "host-only", playing: true });
        closeSocket();
        clockSamplesRef.current = [];
        setClockOffsetMs(0);
        const cookie = await getApiCookie();
        const ws = openSignalingSocket(cookie);
        socketRef.current = ws;
        ws.onopen = () => {
          sendTogetherFrame(ws, { type: "together:join", sessionId: res.session.id });
          calibrateClock();
          setTimeout(() => calibrateClock(), 1500);
          clockTimerRef.current = setInterval(() => calibrateClock(), 25_000);
        };
        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(String(event.data)) as {
              type?: string;
              session?: TogetherSession;
              sessionId?: string;
              clientSentAt?: number;
              serverNow?: number;
            } & TogetherReactionEvent;
            if (payload.type === "together:pong" && typeof payload.clientSentAt === "number" && typeof payload.serverNow === "number") {
              const sample = computeClockSample(payload.clientSentAt, Date.now(), payload.serverNow);
              clockSamplesRef.current = [...clockSamplesRef.current.slice(-7), sample];
              setClockOffsetMs(estimateServerClockOffsetMs(clockSamplesRef.current));
            } else if (payload.type === "together:state" && payload.session && payload.session.id === sessionRef.current?.id) {
              setSession(payload.session);
            } else if (payload.type === "together:ended" && payload.sessionId === sessionRef.current?.id) {
              setSession(null);
              setModalOpen(false);
            } else if (payload.type === "together:reaction") {
              setReactions((prev) => [...prev.slice(-12), payload]);
            }
          } catch {
            // ignore malformed frames
          }
        };
        setSession(res.session);
        setQueueIndex(0);
        setReactions([]);
        setModalOpen(true);

        // Post the normal Listen Together session card in the chat so members can tap to join.
        if (isUnlocked()) {
          void (async () => {
            try {
              let chat = conversationsByIdRef.current.get(convId);
              if (!chat) {
                const list = await api.conversations(cookie ?? "");
                chat = list.conversations.find((c) => c.id === convId);
                if (chat) conversationsByIdRef.current.set(convId, chat);
              }
              if (!chat) return;
              const me = chat.members?.find((m) => m.userId === selfId);
              const hostName = me?.displayName?.trim() || (me?.username ? "@" + me.username : undefined);
              const card = encodeTogetherPayload({
                sessionId: res.session.id,
                kind: first.kind,
                videoId: first.kind === "youtube" ? first.videoId : undefined,
                trackId: first.kind === "generated" ? first.trackId : undefined,
                title: first.title,
                artist: first.artist,
                artworkUrl: first.artworkUrl,
                durationMs: first.durationMs,
                hostName,
              });
              await sendPlaintextToConversation(chat, card, { pushHint: "music" });
            } catch {
              // Non-fatal: session is already live and reachable via the active banner
            }
          })();
        }
      } catch {
        setError(t("tasteMatch.startFailed"));
      } finally {
        setStarting(false);
      }
    },
    [closeSocket, queue],
  );

  useEffect(() => {
    if (!visible) return;
    setError(null);
    if (conversationId) {
      void start(conversationId);
      return;
    }
    setChoices(null);
    void getApiCookie()
      .then((cookie) => api.conversations(cookie ?? ""))
      .then((res) => {
        const usable = res.conversations.filter(
          (c) => c.requestStatus !== "pending" && c.requestStatus !== "declined",
        );
        for (const c of usable) conversationsByIdRef.current.set(c.id, c);
        setChoices(
          usable.map((c) => ({
            id: c.id,
            group: c.type === "GROUP",
            label:
              c.type === "GROUP"
                ? c.title?.trim() || t("tasteMatch.groupChat")
                : c.peer?.displayName?.trim() || (c.peer ? "@" + c.peer.username : t("tasteMatch.groupChat")),
            conversation: c,
          })),
        );
      })
      .catch(() => setChoices([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, conversationId]);

  const isHost = canChangeTogetherMedia(session, selfId);

  const goTo = (nextIndex: number) => {
    const media = queue[nextIndex];
    if (!session || !media || !isHost) return;
    void Haptics.selectionAsync();
    if (sendTogetherFrame(socketRef.current, buildTogetherMediaFrame(session.id, media))) {
      setQueueIndex(nextIndex);
    }
  };

  const leave = async () => {
    if (session) {
      try {
        await togetherApi.leave(session.id, isHost ? { endForAll: false } : {});
      } catch {
        // ignore
      }
    }
    closeSocket();
    setSession(null);
    setModalOpen(false);
    onClose();
  };

  const end = async () => {
    if (session) {
      try {
        await togetherApi.end(session.id);
      } catch {
        // ignore
      }
    }
    closeSocket();
    setSession(null);
    setModalOpen(false);
    onClose();
  };

  const pickerVisible = visible && !modalOpen && !conversationId;

  return (
    <>
      <Modal visible={pickerVisible} transparent animationType="fade" onRequestClose={onClose}>
        <Pressable style={[styles.scrim, { backgroundColor: colors.scrim }]} onPress={onClose}>
          <Pressable style={[styles.sheet, { backgroundColor: colors.paper, borderColor: colors.line, paddingBottom: insets.bottom + 16 }]} onPress={() => undefined}>
            <View style={[styles.handle, { backgroundColor: colors.line }]} />
            <Text style={[styles.sheetTitle, { color: colors.ink }]}>{t("tasteMatch.pickChatTitle")}</Text>
            <Text style={[styles.sheetHint, { color: colors.muted }]}>{t("tasteMatch.pickChatHint")}</Text>
            {error ? <Text style={{ color: colors.red }}>{error}</Text> : null}
            {choices === null || starting ? (
              <View style={{ paddingVertical: 20, alignItems: "center", gap: 8 }}>
                <ActivityIndicator color={colors.purple} />
                {starting ? <Text style={{ color: colors.muted }}>{t("tasteMatch.starting")}</Text> : null}
              </View>
            ) : choices.length === 0 ? (
              <Text style={{ color: colors.muted, paddingVertical: 16 }}>{t("tasteMatch.noChats")}</Text>
            ) : (
              <FlatList
                data={choices}
                keyExtractor={(c) => c.id}
                style={{ maxHeight: 360 }}
                renderItem={({ item }) => (
                  <Pressable onPress={() => void start(item.id)} style={[styles.chatRow, { borderBottomColor: colors.line }]}>
                    <View style={[styles.chatIcon, { backgroundColor: colors.lilac }]}>
                      <Ionicons name={item.group ? "people" : "person"} size={16} color={colors.purple} />
                    </View>
                    <Text style={[styles.chatLabel, { color: colors.ink }]} numberOfLines={1}>{item.label}</Text>
                    <Ionicons name="play-circle" size={22} color={colors.purple} />
                  </Pressable>
                )}
              />
            )}
          </Pressable>
        </Pressable>
      </Modal>

      {conversationId && visible && !modalOpen && (starting || error) ? (
        <Modal visible transparent animationType="fade" onRequestClose={onClose}>
          <View style={[styles.scrim, styles.center, { backgroundColor: colors.scrim }]}>
            <View style={[styles.smallCard, { backgroundColor: colors.paper }]}>
              {starting ? <ActivityIndicator color={colors.purple} /> : null}
              <Text style={{ color: error ? colors.red : colors.muted }}>{error ?? t("tasteMatch.starting")}</Text>
              {error ? (
                <Pressable onPress={onClose}>
                  <Text style={{ color: colors.purple, fontWeight: "700" }}>{t("tasteMatch.close")}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </Modal>
      ) : null}

      <ListenTogetherModal
        visible={modalOpen && Boolean(session)}
        session={session}
        selfUserId={selfId}
        socketRef={socketRef}
        clockOffsetMs={clockOffsetMs}
        reactions={reactions}
        onMinimize={() => {
          setModalOpen(false);
          onClose();
        }}
        onLeave={() => void leave()}
        onEnd={() => void end()}
        onHostTrackEnded={() => {
          const next = nextBlendQueueIndex(queueIndexRef.current, queue.length, canChangeTogetherMedia(sessionRef.current, selfId));
          if (next !== null) goTo(next);
        }}
        accessory={
          session && isHost && queue.length > 1 ? (
            <View style={[styles.queueBarInner, { backgroundColor: colors.paper, borderColor: colors.line, alignSelf: "center" }]}>
              <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.previous")} disabled={queueIndex === 0} onPress={() => goTo(queueIndex - 1)} hitSlop={8} style={{ opacity: queueIndex === 0 ? 0.35 : 1 }}>
                <Ionicons name="play-skip-back" size={18} color={colors.ink} />
              </Pressable>
              <Text style={[styles.queueBarText, { color: colors.ink }]}>
                {t("tasteMatch.nextInBlend")} · {queueIndex + 1}/{queue.length}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("tasteMatch.nextInBlend")}
                disabled={queueIndex + 1 >= queue.length}
                onPress={() => goTo(queueIndex + 1)}
                hitSlop={8}
                style={{ opacity: queueIndex + 1 >= queue.length ? 0.35 : 1 }}
              >
                <Ionicons name="play-skip-forward" size={18} color={colors.purple} />
              </Pressable>
            </View>
          ) : null
        }
      />

    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  topBar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingBottom: 10 },
  topTitle: { fontSize: 15, fontWeight: "800" },
  topSub: { fontSize: 11.5, marginTop: 1 },
  stage: { width: "100%", aspectRatio: 16 / 10, borderRadius: 20, borderWidth: 1, overflow: "hidden" },
  stageCenter: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  nowLabel: { fontSize: 11, fontWeight: "800", letterSpacing: 0.8, textTransform: "uppercase" },
  songTitle: { fontSize: 19, fontWeight: "800", textAlign: "center" },
  songArtist: { fontSize: 13.5 },
  controls: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 28 },
  ctrlBtn: { padding: 8 },
  playBtn: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center" },
  pillBtn: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 999 },
  pillBtnText: { color: "#FFFFFF", fontWeight: "800" },
  queueRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  queueTitle: { fontSize: 13.5, fontWeight: "700" },
  queueArtist: { fontSize: 12 },
  scrim: { flex: 1, justifyContent: "flex-end" },
  center: { justifyContent: "center", alignItems: "center" },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, padding: 18, gap: 8 },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 6 },
  sheetTitle: { fontSize: 17, fontWeight: "800" },
  sheetHint: { fontSize: 12.5, lineHeight: 18 },
  chatRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth },
  chatIcon: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  chatLabel: { flex: 1, fontSize: 14.5, fontWeight: "600" },
  smallCard: { padding: 20, borderRadius: 18, gap: 10, alignItems: "center" },
  queueBar: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  queueBarInner: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, borderWidth: 1 },
  queueBarText: { fontSize: 12.5, fontWeight: "700" },
});
