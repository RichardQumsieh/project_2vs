/**
 * Cards Sophia shows in the studio and the mini chat window: the draft /
 * one-tap confirm card, and the generated media card (progress, preview,
 * Save, Regenerate, Send).
 */

import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import React, { useMemo } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition, ReduceMotion } from "react-native-reanimated";
import { API_URL, authHeaders } from "./api";
import { withAlpha } from "./color";
import type { SophiaMedia } from "./sophia-agent-api";
import type { ConfirmRequest } from "./sophia-client-tools";
import { useColors, type Palette } from "./theme";

const ENTER = FadeIn.duration(200).reduceMotion(ReduceMotion.System);
const EXIT = FadeOut.duration(150).reduceMotion(ReduceMotion.System);

export type DraftCardState =
  | { kind: "confirm"; request: ConfirmRequest }
  | { kind: "draft"; chatId: string; chatName: string; text: string };

/** Draft or one-tap confirm. Nothing is sent until the person taps Send. */
export function DraftCard({
  state,
  media,
  cookie,
  busy,
  onChangeText,
  onSend,
  onEdit,
  onCancel,
}: {
  state: DraftCardState;
  media?: SophiaMedia | null;
  cookie: string;
  busy?: boolean;
  onChangeText: (text: string) => void;
  onSend: () => void;
  /** Draft only: move the text into the chat's own composer. */
  onEdit?: () => void;
  onCancel: () => void;
}) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const request = state.kind === "confirm" ? state.request : null;
  const chatName = request ? request.chatName : state.kind === "draft" ? state.chatName : "";
  const isCall = request?.tool === "start_call";
  const isMedia = request?.tool === "send_media";
  const text = request ? request.text ?? "" : state.kind === "draft" ? state.text : "";
  const title = isCall
    ? `Start a call with ${chatName}?`
    : isMedia
      ? `Send this ${media?.kind ?? "media"} to ${chatName}?`
      : state.kind === "draft"
        ? `Sophia's draft for ${chatName}`
        : `Send to ${chatName}?`;
  return (
    <Animated.View entering={ENTER} exiting={EXIT} layout={LinearTransition.reduceMotion(ReduceMotion.System)} style={styles.card}>
      <View style={styles.cardHeader}>
        <Ionicons name={isCall ? "call-outline" : isMedia ? "image-outline" : "create-outline"} size={16} color={colors.purple} />
        <Text style={styles.cardTitle} numberOfLines={2}>{title}</Text>
        <Ionicons name="lock-closed" size={12} color={colors.green} accessibilityLabel="End-to-end encrypted" />
      </View>
      {isMedia && media ? <MediaThumb media={media} cookie={cookie} /> : null}
      {!isCall ? (
        <TextInput
          value={text}
          onChangeText={onChangeText}
          multiline
          placeholder={isMedia ? "Add a caption (optional)" : "Message"}
          placeholderTextColor={colors.muted}
          style={styles.draftInput}
          maxLength={isMedia ? 500 : 4000}
          editable={!busy}
          accessibilityLabel={isMedia ? "Caption" : "Message to send"}
        />
      ) : null}
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" disabled={busy} onPress={onCancel} style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}>
          <Text style={styles.ghostText}>{state.kind === "draft" ? "Discard" : "Cancel"}</Text>
        </Pressable>
        {state.kind === "draft" && onEdit ? (
          <Pressable accessibilityRole="button" disabled={busy} onPress={onEdit} style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}>
            <Text style={styles.ghostText}>Edit in chat</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isCall ? "Start call" : "Send"}
          disabled={busy || (!isCall && !isMedia && !text.trim())}
          onPress={onSend}
          style={({ pressed }) => [styles.primary, (busy || (!isCall && !isMedia && !text.trim())) && styles.disabled, pressed && styles.pressed]}
        >
          {busy ? <ActivityIndicator size="small" color={colors.mineInk} /> : <Ionicons name={isCall ? "call" : "send"} size={14} color={colors.mineInk} />}
          <Text style={styles.primaryText}>{isCall ? "Call" : "Send"}</Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}

function mediaSource(media: SophiaMedia, cookie: string) {
  return media.fileUrl ? { uri: `${API_URL}${media.fileUrl}`, headers: authHeaders(cookie) } : null;
}

function MediaThumb({ media, cookie }: { media: SophiaMedia; cookie: string }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const source = mediaSource(media, cookie);
  if (!source) return null;
  if (media.kind === "video") return <View style={styles.thumb}><Ionicons name="videocam" size={22} color={colors.purple} /><Text style={styles.meta}>{media.durationSeconds ? `${Math.round(media.durationSeconds)}s video` : "Video"}</Text></View>;
  return <Image source={source} style={styles.thumbImage} contentFit="cover" accessibilityLabel={media.prompt} />;
}

function VideoPreview({ uri, headers, style }: { uri: string; headers: Record<string, string>; style: object }) {
  const player = useVideoPlayer({ uri, headers }, (next) => {
    next.loop = true;
    next.muted = true;
    next.play();
  });
  return <VideoView player={player} style={style} nativeControls contentFit="cover" />;
}

/** Generated media: live progress while it renders, then a preview with actions. */
export function MediaCard({
  media,
  cookie,
  compact = false,
  sending = false,
  canSend = true,
  onSave,
  onRegenerate,
  onSend,
  onDismiss,
}: {
  media: SophiaMedia;
  cookie: string;
  /** Progress strip only (inside the mini chat window). */
  compact?: boolean;
  sending?: boolean;
  canSend?: boolean;
  onSave?: () => void;
  onRegenerate?: () => void;
  onSend?: () => void;
  onDismiss?: () => void;
}) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const source = mediaSource(media, cookie);
  const progress = media.status === "ready" ? 100 : Math.max(3, Math.min(99, media.progress));
  const label = media.kind === "video" ? "video" : "image";
  return (
    <Animated.View entering={ENTER} exiting={EXIT} layout={LinearTransition.reduceMotion(ReduceMotion.System)} style={[styles.card, compact && styles.compactCard]}>
      <View style={styles.cardHeader}>
        <Ionicons name={media.kind === "video" ? "film-outline" : "image-outline"} size={16} color={colors.purple} />
        <Text style={styles.cardTitle} numberOfLines={compact ? 1 : 2}>
          {media.status === "pending" ? `Making your ${label}…` : media.status === "failed" ? `The ${label} didn't work` : media.prompt}
        </Text>
        {onDismiss ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Hide" hitSlop={8} onPress={onDismiss}>
            <Ionicons name="close" size={16} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      {media.status === "pending" ? (
        <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: progress }} style={styles.track}>
          <View style={[styles.fill, { width: `${progress}%` }]} />
        </View>
      ) : null}
      {media.status === "pending" && !compact ? <Text style={styles.meta}>{progress}% · {media.kind === "video" ? "videos take a minute or two" : "a few seconds"}</Text> : null}
      {media.status === "failed" ? <Text style={styles.error}>{media.error ?? "The generator refused or failed."}</Text> : null}
      {media.status === "ready" && source && !compact ? (
        media.kind === "video"
          ? <VideoPreview uri={source.uri} headers={source.headers} style={styles.preview} />
          : <Image source={source} style={styles.preview} contentFit="cover" transition={200} accessibilityLabel={media.prompt} />
      ) : null}
      {media.status === "ready" && !compact ? (
        <Text style={styles.meta}>
          {media.saved ? "Saved to your Sophia media" : `Kept until ${new Date(media.expiresAt).toLocaleString()}`}
          {!media.sendable ? " · too large to send in a chat" : ""}
        </Text>
      ) : null}
      {!compact ? (
        <View style={styles.actions}>
          {onRegenerate && media.status !== "pending" ? (
            <Pressable accessibilityRole="button" onPress={onRegenerate} style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}>
              <Ionicons name="refresh" size={14} color={colors.muted} />
              <Text style={styles.ghostText}>Regenerate</Text>
            </Pressable>
          ) : null}
          {onSave && media.status === "ready" ? (
            <Pressable accessibilityRole="button" accessibilityState={{ selected: media.saved }} onPress={onSave} style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}>
              <Ionicons name={media.saved ? "bookmark" : "bookmark-outline"} size={14} color={media.saved ? colors.purple : colors.muted} />
              <Text style={styles.ghostText}>{media.saved ? "Saved" : "Save"}</Text>
            </Pressable>
          ) : null}
          {onSend && media.status === "ready" ? (
            <Pressable
              accessibilityRole="button"
              disabled={sending || !media.sendable || !canSend}
              onPress={onSend}
              style={({ pressed }) => [styles.primary, (sending || !media.sendable || !canSend) && styles.disabled, pressed && styles.pressed]}
            >
              {sending ? <ActivityIndicator size="small" color={colors.mineInk} /> : <Ionicons name="send" size={14} color={colors.mineInk} />}
              <Text style={styles.primaryText}>Send</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </Animated.View>
  );
}

function makeStyles(colors: Palette) {
  const field = withAlpha(colors.scheme === "dark" ? "#FFFFFF" : colors.ink, colors.scheme === "dark" ? 0.08 : 0.05);
  return StyleSheet.create({
    card: { gap: 8, padding: 12, marginTop: 8, borderRadius: 16, backgroundColor: field, borderWidth: StyleSheet.hairlineWidth, borderColor: withAlpha(colors.purple, 0.25) },
    compactCard: { padding: 10, gap: 6, marginTop: 0 },
    cardHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
    cardTitle: { flex: 1, color: colors.ink, fontSize: 13, lineHeight: 18, fontWeight: "600" },
    draftInput: {
      minHeight: 44,
      maxHeight: 120,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      fontSize: 14,
      color: colors.ink,
      backgroundColor: withAlpha(colors.scheme === "dark" ? "#000000" : "#FFFFFF", 0.35),
    },
    actions: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 6, flexWrap: "wrap" },
    ghost: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36, paddingHorizontal: 10 },
    ghostText: { color: colors.muted, fontWeight: "700", fontSize: 13 },
    primary: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: colors.purple },
    primaryText: { color: colors.mineInk, fontWeight: "700", fontSize: 13 },
    disabled: { opacity: 0.45 },
    pressed: { opacity: 0.75 },
    track: { height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: withAlpha(colors.purple, 0.15) },
    fill: { height: 6, borderRadius: 3, backgroundColor: colors.purple },
    meta: { color: colors.muted, fontSize: 11, lineHeight: 15 },
    error: { color: colors.red ?? colors.ink, fontSize: 12, lineHeight: 17 },
    preview: { width: "100%", aspectRatio: 16 / 10, borderRadius: 12, backgroundColor: withAlpha(colors.ink, 0.08) },
    thumb: { flexDirection: "row", alignItems: "center", gap: 8, padding: 8, borderRadius: 10, backgroundColor: withAlpha(colors.purple, 0.1) },
    thumbImage: { width: "100%", height: 120, borderRadius: 10 },
  });
}
