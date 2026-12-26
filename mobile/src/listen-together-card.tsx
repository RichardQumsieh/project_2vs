import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import React, { createContext, useContext, useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { memberColor, memberInitials } from "../../frontend/lib/group-presentation";
import type { TogetherChatPayload } from "../../frontend/lib/together-payload";
import { API_URL } from "./api";
import { t } from "./i18n";
import type { TogetherParticipant, TogetherSession } from "./listen-together-sync";
import { useColors } from "./theme";

export type TogetherContextValue = {
  activeSession: TogetherSession | null;
  selfUserId: string;
  onJoinSession: (sessionId: string) => void;
  onLeaveSession: (sessionId: string) => void;
  onEndSession: (sessionId: string) => void;
  onRestartFromCard: (payload: TogetherChatPayload) => void;
};

export const TogetherSessionContext = createContext<TogetherContextValue | null>(null);

function resolveAvatarUri(url?: string | null): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  if (url.startsWith("/")) return `${API_URL}${url}`;
  return `${API_URL}/${url}`;
}

export function LivePulseDot({ color = "#EF4444", size = 7 }: { color?: string; size?: number }) {
  const opacity = useSharedValue(1);
  useEffect(() => {
    opacity.value = withRepeat(
      withSequence(
        withTiming(0.32, { duration: 900, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 900, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      false,
    );
  }, [opacity]);
  const animStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View
      style={[
        { width: size, height: size, borderRadius: size / 2, backgroundColor: color },
        animStyle,
      ]}
    />
  );
}

export function ParticipantAvatarStack({
  participants,
  max = 4,
  size = 24,
  borderColor,
}: {
  participants: TogetherParticipant[];
  max?: number;
  size?: number;
  borderColor: string;
}) {
  const shown = participants.slice(0, max);
  const extra = participants.length - shown.length;
  return (
    <View style={styles.avatarStack}>
      {shown.map((p, idx) => {
        const uri = resolveAvatarUri(p.avatarUrl);
        const label = p.displayName || p.username || "?";
        return (
          <View
            key={p.userId}
            style={[
              styles.avatarCircle,
              {
                width: size,
                height: size,
                borderRadius: size / 2,
                marginLeft: idx === 0 ? 0 : -Math.round(size * 0.28),
                borderColor,
                backgroundColor: memberColor(p.userId),
              },
            ]}
          >
            {uri ? (
              <Image source={{ uri }} style={{ width: size - 2, height: size - 2, borderRadius: size / 2 }} contentFit="cover" />
            ) : (
              <Text style={[styles.avatarInitials, { fontSize: Math.max(9, Math.round(size * 0.42)) }]}>
                {memberInitials(label)}
              </Text>
            )}
          </View>
        );
      })}
      {extra > 0 ? (
        <View
          style={[
            styles.avatarCircle,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              marginLeft: -Math.round(size * 0.28),
              borderColor,
              backgroundColor: "rgba(100,116,139,0.85)",
            },
          ]}
        >
          <Text style={[styles.avatarInitials, { fontSize: Math.max(9, Math.round(size * 0.38)) }]}>+{extra}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** Compact glassmorphic live banner pinned above the message list while a session is active. */
export function TogetherLiveBanner({
  session,
  selfUserId,
  onJoin,
  onLeave,
  onEnd,
}: {
  session: TogetherSession;
  selfUserId: string;
  onJoin: () => void;
  onLeave: () => void;
  onEnd: () => void;
}) {
  const colors = useColors();
  const isJoined = session.participants.some((p) => p.userId === selfUserId);
  const isHost = session.hostUserId === selfUserId;
  const isDark = colors.scheme === "dark";
  const count = session.participants.length;
  const countLabel =
    count === 1
      ? t("together.participantsOne")
      : t("together.participantsMany", { count: String(count) });

  return (
    <View style={styles.bannerOuter}>
      <BlurView
        intensity={isDark ? 36 : 46}
        tint={isDark ? "dark" : "light"}
        style={[
          styles.bannerGlass,
          {
            borderColor: colors.line,
            backgroundColor: isDark ? "rgba(24,24,36,0.72)" : "rgba(255,255,255,0.78)",
          },
        ]}
      >
        <Pressable style={styles.bannerMain} onPress={onJoin} accessibilityRole="button">
          {session.media.artworkUrl ? (
            <Image source={{ uri: session.media.artworkUrl }} style={styles.bannerArt} contentFit="cover" />
          ) : (
            <View style={[styles.bannerArt, styles.bannerArtFallback, { backgroundColor: colors.purple }]}>
              <Ionicons name={session.media.kind === "youtube" ? "play" : "musical-notes"} size={16} color="#FFFFFF" />
            </View>
          )}
          <View style={styles.bannerMeta}>
            <View style={styles.bannerTopRow}>
              <View style={styles.liveChip}>
                <LivePulseDot size={6} />
                <Text style={styles.liveChipText}>{t("together.live")}</Text>
              </View>
              <Text numberOfLines={1} style={[styles.bannerSub, { color: colors.muted }]}>
                {countLabel}
              </Text>
            </View>
            <Text numberOfLines={1} style={[styles.bannerTitle, { color: colors.ink }]}>
              {session.media.title}
            </Text>
          </View>
          <ParticipantAvatarStack
            participants={session.participants}
            max={3}
            size={22}
            borderColor={isDark ? "#181824" : "#FFFFFF"}
          />
        </Pressable>

        <View style={styles.bannerActions}>
          <Pressable
            accessibilityRole="button"
            onPress={onJoin}
            style={[styles.primaryPill, { backgroundColor: colors.purple }]}
          >
            <Text style={styles.primaryPillText}>
              {isJoined ? t("together.open") : t("together.join")}
            </Text>
          </Pressable>
          {isJoined ? (
            <Pressable
              accessibilityRole="button"
              onPress={isHost ? onEnd : onLeave}
              style={[styles.ghostPill, { borderColor: colors.line }]}
            >
              <Text style={[styles.ghostPillText, { color: colors.muted }]}>
                {isHost ? t("together.endForAll") : t("together.leave")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </BlurView>
    </View>
  );
}

/** In-chat session card for PM1TOG: messages. */
export function TogetherChatCard({
  payload,
  fromMe,
  width,
}: {
  payload: TogetherChatPayload;
  fromMe: boolean;
  width: number;
}) {
  const colors = useColors();
  const ctx = useContext(TogetherSessionContext);
  const liveSession =
    ctx?.activeSession && ctx.activeSession.id === payload.sessionId ? ctx.activeSession : null;
  const isLive = Boolean(liveSession);
  const isJoined = Boolean(liveSession?.participants.some((p) => p.userId === ctx?.selfUserId));
  const isHost = Boolean(liveSession && liveSession.hostUserId === ctx?.selfUserId);

  const ink = fromMe ? "#FFFFFF" : colors.ink;
  const muted = fromMe ? "rgba(255,255,255,0.78)" : colors.muted;
  const surface = fromMe
    ? "rgba(255,255,255,0.12)"
    : colors.scheme === "dark"
      ? "rgba(255,255,255,0.06)"
      : "rgba(15,23,42,0.045)";
  const hairline = fromMe ? "rgba(255,255,255,0.22)" : colors.line;
  const cardWidth = Math.max(228, Math.min(width, 300));
  const hostName = payload.hostName || t("together.someone");
  const headline =
    payload.kind === "youtube"
      ? t("together.startedWatching", { name: hostName })
      : t("together.startedListening", { name: hostName });
  const artwork =
    payload.artworkUrl ||
    (payload.kind === "youtube" && payload.videoId
      ? `https://i.ytimg.com/vi/${payload.videoId}/hqdefault.jpg`
      : undefined);

  return (
    <View style={[styles.card, { width: cardWidth, backgroundColor: surface, borderColor: hairline }]}>
      <View style={styles.cardTop}>
        {artwork ? (
          <Image source={{ uri: artwork }} style={styles.cardArt} contentFit="cover" />
        ) : (
          <View
            style={[
              styles.cardArt,
              styles.bannerArtFallback,
              { backgroundColor: fromMe ? "rgba(255,255,255,0.2)" : colors.purple },
            ]}
          >
            <Ionicons name={payload.kind === "youtube" ? "play" : "headset"} size={22} color="#FFFFFF" />
          </View>
        )}
        <View style={styles.cardMeta}>
          <View style={styles.cardBadgeRow}>
            {isLive ? (
              <View style={styles.liveChip}>
                <LivePulseDot size={6} />
                <Text style={styles.liveChipText}>{t("together.live")}</Text>
              </View>
            ) : (
              <View style={[styles.endedChip, { backgroundColor: fromMe ? "rgba(255,255,255,0.16)" : "rgba(148,163,184,0.18)" }]}>
                <Text style={[styles.endedChipText, { color: muted }]}>{t("together.ended")}</Text>
              </View>
            )}
          </View>
          <Text numberOfLines={1} style={[styles.cardHeadline, { color: muted }]}>
            {headline}
          </Text>
          <Text numberOfLines={2} style={[styles.cardTitle, { color: ink }]}>
            {payload.title}
          </Text>
          <Text numberOfLines={1} style={[styles.cardArtist, { color: muted }]}>
            {payload.artist}
          </Text>
        </View>
      </View>

      <View style={styles.cardFooter}>
        {liveSession ? (
          <ParticipantAvatarStack
            participants={liveSession.participants}
            max={4}
            size={24}
            borderColor={fromMe ? "rgba(255,255,255,0.35)" : colors.paper}
          />
        ) : (
          <View />
        )}

        <View style={styles.cardButtons}>
          {isLive && ctx ? (
            <>
              {isJoined ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    isHost ? ctx.onEndSession(payload.sessionId) : ctx.onLeaveSession(payload.sessionId)
                  }
                  style={[styles.cardSecondaryBtn, { borderColor: hairline }]}
                >
                  <Text style={[styles.cardSecondaryText, { color: ink }]}>
                    {isHost ? t("together.endForAll") : t("together.leave")}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={() => ctx.onJoinSession(payload.sessionId)}
                style={[
                  styles.cardPrimaryBtn,
                  { backgroundColor: fromMe ? "#FFFFFF" : colors.purple },
                ]}
              >
                <Text style={[styles.cardPrimaryText, { color: fromMe ? colors.purple : "#FFFFFF" }]}>
                  {isJoined ? t("together.open") : t("together.join")}
                </Text>
              </Pressable>
            </>
          ) : ctx ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => ctx.onRestartFromCard(payload)}
              style={[styles.cardSecondaryBtn, { borderColor: hairline }]}
            >
              <Text style={[styles.cardSecondaryText, { color: ink }]}>
                {t("together.startAgain")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  avatarStack: { flexDirection: "row", alignItems: "center" },
  avatarCircle: {
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  avatarInitials: { color: "#FFFFFF", fontWeight: "700" },

  bannerOuter: { paddingHorizontal: 12, paddingTop: 6, paddingBottom: 4 },
  bannerGlass: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  bannerMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 9 },
  bannerArt: { width: 38, height: 38, borderRadius: 10 },
  bannerArtFallback: { alignItems: "center", justifyContent: "center" },
  bannerMeta: { flex: 1, gap: 2 },
  bannerTopRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  bannerTitle: { fontSize: 13, fontWeight: "700" },
  bannerSub: { fontSize: 11, fontWeight: "500" },
  bannerActions: { flexDirection: "row", alignItems: "center", gap: 6 },

  liveChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: "rgba(239,68,68,0.16)",
  },
  liveChipText: { color: "#EF4444", fontSize: 10, fontWeight: "800", letterSpacing: 0.4 },
  endedChip: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  endedChipText: { fontSize: 10, fontWeight: "700" },

  primaryPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  primaryPillText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  ghostPill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  ghostPillText: { fontSize: 12, fontWeight: "600" },

  card: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 11,
    gap: 10,
  },
  cardTop: { flexDirection: "row", gap: 10, alignItems: "center" },
  cardArt: { width: 58, height: 58, borderRadius: 12 },
  cardMeta: { flex: 1, gap: 2 },
  cardBadgeRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 1 },
  cardHeadline: { fontSize: 11, fontWeight: "600" },
  cardTitle: { fontSize: 14, fontWeight: "700", lineHeight: 18 },
  cardArtist: { fontSize: 12, fontWeight: "500" },
  cardFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  cardButtons: { flexDirection: "row", alignItems: "center", gap: 6 },
  cardPrimaryBtn: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999 },
  cardPrimaryText: { fontSize: 12, fontWeight: "700" },
  cardSecondaryBtn: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  cardSecondaryText: { fontSize: 12, fontWeight: "600" },
});
