import { Ionicons } from "@expo/vector-icons";
import {
  onSharedLocalAudio,
  pauseSharedLocalAudio,
  playSharedLocalTrack,
  resumeSharedLocalAudio,
  seekSharedLocalAudio,
  sharedLocalAudioState,
} from "./player/shared-local-audio";
import { Image } from "expo-image";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { MusicChatPayload } from "../../frontend/lib/chat-payload";
import type { ReactionSummary } from "../../frontend/lib/chat-extras";
import { api } from "./api";
import { t } from "./i18n";
import { SeekBar } from "./media-players";
import { formatClock, isAtEnd } from "./media-time";
import { resolveMusicStreamUrl, trackFromMusicPayload } from "./music-share";
import { requestOpenMusicInStudio } from "./music-share-nav";
import { useColors } from "./theme";
import { reportMusicPlayback } from "./music-history-tracker";
import { YoutubeEmbedPlayer, type YoutubeEmbedHandle } from "./youtube-embed-player";

const QUICK_REACTIONS = ["❤️", "🔥", "🎵", "✨"] as const;

export function MusicChatCard({
  conversationId,
  payload,
  fromMe,
  width,
  onReact,
  reactions,
  reactorName,
}: {
  conversationId: string;
  payload: MusicChatPayload;
  fromMe: boolean;
  width: number;
  onReact?: (emoji: string) => void;
  /** Folded reactions on this message, so a group card can say who reacted. */
  reactions?: ReactionSummary[];
  reactorName?: (actor: string) => string;
}) {
  const colors = useColors();
  const isYoutube = payload.kind === "youtube";
  const hintDurationSec = payload.durationMs ? payload.durationMs / 1000 : 0;

  // Shared playback UI state
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(hintDurationSec);
  const [scrub, setScrub] = useState<number | null>(null);

  // Resolved stream URL for generated tracks; actual playback lives in shared-local-audio
  const streamUrlRef = useRef<string | null>(null);
  const sharedKey = payload.kind === "generated" ? `chat:${conversationId}:${payload.trackId}` : null;

  // YouTube inline embed state (mounted lazily on first Play so scrolling chats stays fast)
  const [ytActive, setYtActive] = useState(false);
  const ytRef = useRef<YoutubeEmbedHandle | null>(null);

  // Mirror shared local player state when this card's generated track is active
  useEffect(() => {
    if (!sharedKey) return;
    return onSharedLocalAudio((snap) => {
      if (snap.key === sharedKey) {
        setPlaying(snap.playing);
        setTime(snap.currentTime);
        if (snap.duration > 0) setDuration(snap.duration);
      } else {
        setPlaying(false);
      }
    });
  }, [sharedKey]);

  // Report listening history for Music Profiles & Recaps
  useEffect(() => {
    if (!playing) {
      reportMusicPlayback(null, false);
      return;
    }
    reportMusicPlayback(
      {
        source: payload.kind === "youtube" ? "youtube" : "sophia",
        surface: "chat_card",
        videoId: payload.kind === "youtube" ? payload.videoId : null,
        sharedTrackId: payload.kind === "generated" ? payload.trackId : null,
        title: payload.title,
        artist: payload.artist || "Sophia Studio",
        artworkUrl: payload.artworkUrl ?? null,
        durationMs: duration > 0 ? Math.round(duration * 1000) : payload.durationMs ?? null,
      },
      true,
      duration > 0 ? Math.round(duration * 1000) : payload.durationMs ?? null,
    );
  }, [playing, duration, payload]);

  useEffect(() => {
    return () => {
      reportMusicPlayback(null, false);
    };
  }, []);

  async function ensureGeneratedStreamUrl(): Promise<string> {
    if (payload.kind !== "generated") throw new Error("Not a generated track");
    if (streamUrlRef.current) return streamUrlRef.current;
    const res = await api.musicTrackStreamUrl(payload.trackId, conversationId);
    const resolved = resolveMusicStreamUrl(res.url);
    streamUrlRef.current = resolved;
    if (res.durationMs && res.durationMs > 0) {
      setDuration(res.durationMs / 1000);
    }
    return resolved;
  }

  async function toggleGenerated() {
    if (!sharedKey) return;
    setError(null);
    const active = sharedLocalAudioState();
    if (active.key === sharedKey) {
      if (active.playing) {
        pauseSharedLocalAudio(sharedKey);
        setPlaying(false);
      } else {
        if (isAtEnd(time, duration)) {
          await seekSharedLocalAudio(0, sharedKey);
        }
        await resumeSharedLocalAudio(sharedKey);
        setPlaying(true);
      }
      return;
    }

    setLoading(true);
    try {
      const uri = await ensureGeneratedStreamUrl();
      const ok = await playSharedLocalTrack({
        key: sharedKey,
        source: "chat",
        uri,
        title: payload.title,
        artist: payload.artist || t("musicShare.studioBadge"),
        artworkUrl: payload.artworkUrl,
        durationSec: duration || hintDurationSec,
        autoplay: true,
      });
      if (!ok) throw new Error("Failed to open audio");
      setPlaying(true);
    } catch {
      streamUrlRef.current = null;
      setError(t("musicShare.unavailable"));
    } finally {
      setLoading(false);
    }
  }

  function toggleYoutube() {
    setError(null);
    if (!ytActive) {
      setYtActive(true);
      setPlaying(true);
      return;
    }
    if (playing) {
      ytRef.current?.pause();
      setPlaying(false);
    } else {
      ytRef.current?.play();
      setPlaying(true);
    }
  }

  function handleToggle() {
    if (isYoutube) {
      toggleYoutube();
    } else {
      void toggleGenerated();
    }
  }

  function handleSeek(seconds: number) {
    setTime(seconds);
    if (isYoutube) {
      ytRef.current?.seek(seconds, true);
    } else if (sharedKey && sharedLocalAudioState().key === sharedKey) {
      void seekSharedLocalAudio(seconds, sharedKey);
    }
  }

  async function handleOpenInStudio() {
    setError(null);
    // Pause inline playback so Studio takes over cleanly
    if (isYoutube) {
      ytRef.current?.pause();
      setPlaying(false);
      requestOpenMusicInStudio(trackFromMusicPayload(payload));
      return;
    }
    if (sharedKey) pauseSharedLocalAudio(sharedKey);
    setPlaying(false);
    setLoading(true);
    try {
      const uri = await ensureGeneratedStreamUrl();
      requestOpenMusicInStudio(trackFromMusicPayload(payload, uri));
    } catch {
      setError(t("musicShare.unavailable"));
    } finally {
      setLoading(false);
    }
  }

  const ink = fromMe ? "#FFFFFF" : colors.ink;
  const muted = fromMe ? "rgba(255,255,255,0.78)" : colors.muted;
  const surface = fromMe
    ? "rgba(255,255,255,0.12)"
    : colors.scheme === "dark"
      ? "rgba(255,255,255,0.06)"
      : "rgba(15,23,42,0.045)";
  const hairline = fromMe ? "rgba(255,255,255,0.22)" : colors.line;
  const trackTint = fromMe ? "#FFFFFF" : colors.purple;
  const trackBg = fromMe ? "rgba(255,255,255,0.28)" : "rgba(139,92,246,0.2)";
  const shownTime = scrub ?? time;
  const cardWidth = Math.max(220, Math.min(width, 300));
  const artwork =
    payload.artworkUrl ||
    (payload.kind === "youtube"
      ? `https://i.ytimg.com/vi/${payload.videoId}/hqdefault.jpg`
      : undefined);

  return (
    <View style={[styles.card, { width: cardWidth, backgroundColor: surface, borderColor: hairline }]}>
      <View style={styles.header}>
        {artwork ? (
          <Image source={{ uri: artwork }} style={styles.art} contentFit="cover" />
        ) : (
          <View
            style={[
              styles.art,
              styles.artFallback,
              { backgroundColor: fromMe ? "rgba(255,255,255,0.2)" : colors.purple },
            ]}
          >
            <Ionicons name="musical-notes" size={24} color="#FFFFFF" />
          </View>
        )}
        <View style={styles.meta}>
          <View style={styles.badgeRow}>
            <View
              style={[
                styles.badge,
                {
                  backgroundColor: fromMe
                    ? "rgba(255,255,255,0.18)"
                    : isYoutube
                      ? "rgba(255,0,51,0.12)"
                      : "rgba(139,92,246,0.14)",
                },
              ]}
            >
              <Ionicons
                name={isYoutube ? "logo-youtube" : "sparkles"}
                size={11}
                color={fromMe ? "#FFFFFF" : isYoutube ? "#FF0033" : colors.purple}
              />
              <Text
                style={[
                  styles.badgeText,
                  { color: fromMe ? "#FFFFFF" : isYoutube ? "#FF0033" : colors.purple },
                ]}
              >
                {isYoutube ? "YouTube" : t("musicShare.studioBadge")}
              </Text>
            </View>
            {duration > 0 ? (
              <Text style={[styles.metaClock, { color: muted }]}>
                {formatClock(duration)}
              </Text>
            ) : null}
          </View>
          <Text numberOfLines={2} style={[styles.title, { color: ink }]}>
            {payload.title}
          </Text>
          <Text numberOfLines={1} style={[styles.artist, { color: muted }]}>
            {payload.artist}
          </Text>
        </View>
      </View>

      {isYoutube && ytActive ? (
        <View style={[styles.ytFrame, { height: Math.round(((cardWidth - 20) * 9) / 16) }]}>
          <YoutubeEmbedPlayer
            ref={ytRef}
            videoId={payload.videoId}
            playing={playing}
            onTick={(sec, dur, isNowPlaying) => {
              setTime(sec);
              if (dur > 0) setDuration(dur);
              if (isNowPlaying !== null) setPlaying(isNowPlaying);
            }}
            onEnded={() => setPlaying(false)}
            onError={() => {
              setPlaying(false);
              setError(t("musicShare.youtubeError"));
            }}
          />
        </View>
      ) : null}

      <View style={styles.playerRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={playing ? t("mediaPlayers.pause") : t("mediaPlayers.play")}
          onPress={handleToggle}
          disabled={loading}
          style={[
            styles.playBtn,
            { backgroundColor: fromMe ? "rgba(255,255,255,0.22)" : colors.purple },
          ]}
        >
          {loading ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Ionicons name={playing ? "pause" : "play"} size={17} color="#FFFFFF" />
          )}
        </Pressable>
        <View style={styles.scrubberWrap}>
          <SeekBar
            time={shownTime}
            duration={Math.max(duration, 1)}
            onSeek={handleSeek}
            onScrubbing={setScrub}
            tint={trackTint}
            track={trackBg}
          />
          <View style={styles.timeRow}>
            <Text style={[styles.clockText, { color: muted }]}>{formatClock(shownTime)}</Text>
            <Text style={[styles.clockText, { color: muted }]}>
              {duration > 0 ? formatClock(duration) : "--:--"}
            </Text>
          </View>
        </View>
      </View>

      {error ? (
        <Text style={[styles.errorText, { color: fromMe ? "#FFE4E6" : "#DC2626" }]}>
          {error}
        </Text>
      ) : null}

      {reactions?.length && reactorName ? (
        <View style={styles.whoRow}>
          {reactions.map((reaction) => (
            <Text key={reaction.emoji} style={[styles.whoText, { color: muted }]}>
              {reaction.emoji} {t("musicShare.reactedBy", { names: reaction.actors.map(reactorName).join(", ") })}
            </Text>
          ))}
        </View>
      ) : null}

      {payload.note ? (
        <Text style={[styles.noteText, { color: ink }]}>{payload.note}</Text>
      ) : null}

      <View style={[styles.footer, { borderTopColor: hairline }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("musicShare.openInStudio")}
          onPress={() => void handleOpenInStudio()}
          style={[
            styles.studioBtn,
            {
              backgroundColor: fromMe
                ? "rgba(255,255,255,0.18)"
                : colors.scheme === "dark"
                  ? "rgba(139,92,246,0.2)"
                  : "rgba(124,58,237,0.1)",
            },
          ]}
        >
          <Ionicons
            name="sparkles-outline"
            size={13}
            color={fromMe ? "#FFFFFF" : colors.purple}
          />
          <Text
            style={[
              styles.studioBtnText,
              { color: fromMe ? "#FFFFFF" : colors.purple },
            ]}
          >
            {t("musicShare.openInStudio")}
          </Text>
        </Pressable>

        {onReact ? (
          <View style={styles.reactRow}>
            {QUICK_REACTIONS.map((emoji) => (
              <Pressable
                key={emoji}
                accessibilityRole="button"
                accessibilityLabel={emoji}
                onPress={() => onReact(emoji)}
                style={[styles.reactPill, { borderColor: hairline }]}
              >
                <Text style={styles.reactEmoji}>{emoji}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 10,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  art: { width: 58, height: 58, borderRadius: 12 },
  artFallback: { alignItems: "center", justifyContent: "center" },
  meta: { flex: 1, gap: 2 },
  badgeRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  badgeText: { fontSize: 10, fontWeight: "700" },
  metaClock: { fontSize: 10.5, fontWeight: "600" },
  title: { fontSize: 14.5, fontWeight: "700", lineHeight: 18 },
  artist: { fontSize: 12 },
  ytFrame: {
    width: "100%",
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "#000000",
  },
  playerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  playBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  scrubberWrap: { flex: 1, gap: 2 },
  timeRow: { flexDirection: "row", justifyContent: "space-between", marginTop: -2 },
  clockText: { fontSize: 10.5, fontWeight: "600" },
  errorText: { fontSize: 11.5, fontWeight: "600" },
  noteText: { fontSize: 13.5, lineHeight: 18 },
  whoRow: { gap: 2 },
  whoText: { fontSize: 11.5, fontWeight: "600" },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  studioBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  studioBtnText: { fontSize: 12, fontWeight: "700" },
  reactRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  reactPill: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  reactEmoji: { fontSize: 12.5 },
});
