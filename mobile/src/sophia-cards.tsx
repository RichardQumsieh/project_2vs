/**
 * Cards Sophia shows in the studio and the mini chat window: the draft /
 * one-tap confirm card, and the generated media card (progress, preview,
 * Save, Regenerate, Send).
 */

import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import { BlurView } from "expo-blur";
import React, { useEffect, useMemo } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { Easing, FadeIn, FadeOut, LinearTransition, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { API_URL, authHeaders } from "./api";
import { chatGlassTokens, GlassOrbs } from "./chat-glass";
import { withAlpha } from "./color";
import type { SearchResults, SophiaMedia } from "./sophia-agent-api";
import { requestOpenMyFiles } from "./sophia-library-nav";
import { relativeTime } from "./sophia-cards-time";
export { relativeTime };
import type { ConfirmRequest } from "./sophia-client-tools";
import { useColors, type Palette } from "./theme";
import { t } from "./i18n";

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
  const isEmail = request?.tool === "send_email";
  const isEvent = request?.tool === "create_event" || request?.tool === "update_event";
  const isApp = request?.tool === "open_app";
  const isCall = request?.tool === "start_call" || isApp || isEvent;
  const isMedia = request?.tool === "send_media";
  const text = request ? request.text ?? "" : state.kind === "draft" ? state.text : "";
  const title = isEmail
    ? `Send this email to ${chatName}?`
    : isEvent
      ? `${request?.tool === "update_event" ? "Change this event in" : "Add to"} ${request?.event?.target ?? chatName}?`
      : isApp
        ? `Open ${request?.describe ?? chatName}?`
    : request?.tool === "start_call"
    ? `Start a call with ${chatName}?`
    : isMedia
      ? `Send this ${media?.kind ?? "media"} to ${chatName}?`
      : state.kind === "draft"
        ? `Sophia's draft for ${chatName}`
        : `Send to ${chatName}?`;
  return (
    <Animated.View entering={ENTER} exiting={EXIT} layout={LinearTransition.reduceMotion(ReduceMotion.System)} style={styles.card}>
      <View style={styles.cardHeader}>
        <Ionicons name={isEmail ? "mail-outline" : isEvent ? "calendar-outline" : isCall ? "call-outline" : isMedia ? "image-outline" : "create-outline"} size={16} color={colors.purple} />
        <Text style={styles.cardTitle} numberOfLines={2}>{title}</Text>
        {isEmail || isEvent || isApp ? null : <Ionicons name="lock-closed" size={12} color={colors.green} accessibilityLabel={t("callScreen.endToEndEncrypted")} />}
      </View>
      {isEmail && request?.email ? (
        <View style={{ gap: 2 }}>
          <Text style={styles.meta} numberOfLines={2}>{t("sophiaCards.to")}{" "}{request.email.to.join(", ")}{request.email.cc?.length ? ` · Cc: ${request.email.cc.join(", ")}` : ""}</Text>
          <Text style={[styles.cardTitle, { flex: 0 }]} numberOfLines={2}>{request.email.subject || t("sophiaCards.noSubject")}</Text>
          {request.email.account ? <Text style={styles.meta}>{t("sophiaCards.fromYour")}{" "}{request.email.account === "microsoft" ? "Outlook" : "Gmail"}</Text> : null}
        </View>
      ) : null}
      {isEvent && request?.event ? (
        <View style={{ gap: 2 }}>
          <Text style={[styles.cardTitle, { flex: 0 }]}>{request.event.title}</Text>
          {request.event.start ? <Text style={styles.meta}>{formatRange(request.event.start, request.event.end, request.event.timeZone)}</Text> : null}
          {request.event.location ? <Text style={styles.meta}>{request.event.location}</Text> : null}
          {request.event.attendees?.length ? <Text style={styles.meta}>{t("sophiaCards.invites")}{" "}{request.event.attendees.join(", ")}</Text> : null}
        </View>
      ) : null}
      {isMedia && media ? <MediaThumb media={media} cookie={cookie} /> : null}
      {!isCall ? (
        <TextInput
          value={text}
          onChangeText={onChangeText}
          multiline
          placeholder={isMedia ? t("sophiaCards.addACaptionOptional") : t("mediaComposer.message")}
          placeholderTextColor={colors.muted}
          style={styles.draftInput}
          maxLength={isMedia ? 500 : 4000}
          editable={!busy}
          accessibilityLabel={isMedia ? t("sophiaCards.caption") : t("sophiaCards.messageToSend")}
        />
      ) : null}
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" disabled={busy} onPress={onCancel} style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}>
          <Text style={styles.ghostText}>{state.kind === "draft" ? t("livingStudio.discard") : t("app.cancel")}</Text>
        </Pressable>
        {state.kind === "draft" && onEdit ? (
          <Pressable accessibilityRole="button" disabled={busy} onPress={onEdit} style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}>
            <Text style={styles.ghostText}>{t("sophiaCards.editInChat")}</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isCall ? t("sophiaCards.startCall") : t("miniAppCard.send")}
          disabled={busy || (!isCall && !isMedia && !text.trim())}
          onPress={onSend}
          style={({ pressed }) => [styles.primary, (busy || (!isCall && !isMedia && !text.trim())) && styles.disabled, pressed && styles.pressed]}
        >
          {busy ? <ActivityIndicator size="small" color={colors.mineInk} /> : <Ionicons name={isCall ? "call" : "send"} size={14} color={colors.mineInk} />}
          <Text style={styles.primaryText}>{isEvent ? (request?.tool === "update_event" ? t("promiseUi.change") : t("sophiaCards.add")) : isApp ? t("chatInfo.open") : isCall ? t("sophiaCards.call") : t("miniAppCard.send")}</Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}

function formatRange(start: string, end: string, timeZone?: string) {
  const options: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) };
  try {
    const a = new Date(start).toLocaleString(undefined, options);
    const b = end ? new Date(end).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) }) : "";
    return b ? `${a} – ${b}` : a;
  } catch {
    return start;
  }
}

function compact(value: number | undefined) {
  if (value === undefined) return null;
  return value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)}M` : value >= 1_000 ? `${(value / 1_000).toFixed(1)}K` : String(value);
}

/** Live search results: title, source, time and link; tap opens the in-app browser. */
export function SearchResultCards({ results, onOpen, onDismiss }: { results: SearchResults; onOpen: (url: string) => void; onDismiss?: () => void }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const label = results.kind === "x" ? "Live from X" : results.kind === "news" ? "Live news" : results.kind === "page" ? "Page read" : "Live web search";
  return (
    <Animated.View entering={ENTER} exiting={EXIT} layout={LinearTransition.reduceMotion(ReduceMotion.System)} style={styles.card}>
      <View style={styles.cardHeader}>
        <Ionicons name={results.kind === "x" ? "logo-twitter" : results.kind === "news" ? "newspaper-outline" : "globe-outline"} size={16} color={colors.purple} />
        <Text style={styles.cardTitle} numberOfLines={1}>{label}{results.query ? ` · ${results.query}` : ""}</Text>
        {onDismiss ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("sophiaCards.hideResults")} hitSlop={8} onPress={onDismiss}>
            <Ionicons name="close" size={16} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
        {results.items.map((item) => {
          const metrics = item.metrics ? [compact(item.metrics.likes) && `♥ ${compact(item.metrics.likes)}`, compact(item.metrics.reposts) && `↻ ${compact(item.metrics.reposts)}`, compact(item.metrics.views) && `${compact(item.metrics.views)} views`].filter(Boolean).join("  ") : "";
          return (
            <Pressable
              key={item.url}
              accessibilityRole="link"
              accessibilityLabel={`${item.title}, ${item.source}. Open link`}
              onPress={() => onOpen(item.url)}
              style={({ pressed }) => [styles.result, pressed && styles.pressed]}
            >
              <Text style={styles.resultSource} numberOfLines={1}>{item.handle ? `@${item.handle}` : item.source}{item.publishedAt ? ` · ${relativeTime(item.publishedAt)}` : ""}</Text>
              <Text style={styles.resultTitle} numberOfLines={2}>{results.kind === "x" ? item.snippet || item.title : item.title}</Text>
              {results.kind !== "x" && item.snippet ? <Text style={styles.meta} numberOfLines={3}>{item.snippet}</Text> : null}
              {metrics ? <Text style={styles.meta}>{metrics}{results.approximateMetrics ? t("sophiaCards.approx") : ""}</Text> : null}
              <View style={styles.resultLink}>
                <Ionicons name="open-outline" size={12} color={colors.purple} />
                <Text style={styles.resultLinkText} numberOfLines={1}>{hostLabel(item.url)}</Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      {results.note ? <Text style={styles.meta}>{results.note}</Text> : null}
    </Animated.View>
  );
}

function hostLabel(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

function mediaSource(media: SophiaMedia, cookie: string) {
  const raw = media.streamUrl || media.fileUrl;
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return { uri: raw, headers: {} as Record<string, string> };
  return { uri: `${API_URL}${raw}`, headers: authHeaders(cookie) };
}

function isMediaActive(status: SophiaMedia["status"]): boolean {
  return status === "pending" || status === "queued" || status === "planning" || status === "rendering" || status === "stitching" || status === "uploading";
}

function longVideoStageLabel(media: SophiaMedia): string {
  if (media.status === "ready") return t("longVideo.stageReady");
  if (media.status === "canceled") return t("longVideo.stageCanceled");
  if (media.status === "failed") return t("longVideo.stageFailed");
  if (media.status === "uploading") return t("longVideo.stageUploading");
  if (media.status === "stitching") return t("longVideo.stageStitching");
  if (media.status === "planning") return t("longVideo.stagePlanning");
  if (media.status === "rendering" && media.clipCount) {
    return t("longVideo.stageRendering", {
      done: Math.min(media.clipCount, (media.completedClips ?? 0) + 1),
      total: media.clipCount,
    });
  }
  return t("longVideo.stageQueued");
}

function formatVideoDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "";
  if (seconds >= 60) {
    const mins = Math.floor(seconds / 60);
    const secs = Math.round(seconds % 60);
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }
  return `${Math.round(seconds)}s`;
}

function MediaThumb({ media, cookie }: { media: SophiaMedia; cookie: string }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const source = mediaSource(media, cookie);
  if (!source) return null;
  if (media.kind === "video") return <View style={styles.thumb}><Ionicons name="videocam" size={22} color={colors.purple} /><Text style={styles.meta}>{media.durationSeconds ? `${Math.round(media.durationSeconds)}s video` : t("mediaComposer.video")}</Text></View>;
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
  savingToGallery = false,
  sharing = false,
  canSend = true,
  onSave,
  onSaveToGallery,
  onShare,
  onRegenerate,
  onSendToChat,
  onCancel,
  onDismiss,
}: {
  media: SophiaMedia;
  cookie: string;
  /** Progress strip only (inside the mini chat window). */
  compact?: boolean;
  sending?: boolean;
  savingToGallery?: boolean;
  sharing?: boolean;
  canSend?: boolean;
  onSave?: () => void;
  onSaveToGallery?: () => void;
  onShare?: () => void;
  onRegenerate?: () => void;
  onSendToChat?: () => void;
  onCancel?: () => void;
  onDismiss?: () => void;
}) {
  const colors = useColors();
  const glass = chatGlassTokens(colors.scheme);
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const source = mediaSource(media, cookie);
  const active = isMediaActive(media.status);
  const progress = media.status === "ready" ? 100 : Math.max(3, Math.min(99, media.progress));
  const label = media.kind === "video" ? "video" : "image";
  const animProgress = useSharedValue(progress);
  useEffect(() => {
    animProgress.value = withTiming(progress, { duration: 420, easing: Easing.out(Easing.cubic) });
  }, [progress, animProgress]);
  const fillStyle = useAnimatedStyle(() => ({
    width: `${Math.round(animProgress.value)}%`,
  }));
  const durationLabel = formatVideoDuration(media.actualSeconds ?? media.requestedSeconds ?? media.durationSeconds);

  const cardInner = (
    <>
      <View style={styles.cardHeader}>
        <Ionicons name={media.kind === "video" ? "film-outline" : "image-outline"} size={16} color={colors.purple} />
        <Text style={styles.cardTitle} numberOfLines={compact ? 1 : 2}>
          {active
            ? (media.longVideo ? t("longVideo.renderingBackground") : `Making your ${label}…`)
            : media.status === "failed"
              ? `The ${label} didn't work`
              : media.status === "canceled"
                ? t("longVideo.stageCanceled")
                : media.prompt}
        </Text>
        {durationLabel ? (
          <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, backgroundColor: withAlpha(colors.purple, 0.14) }}>
            <Text style={{ color: colors.purple, fontSize: 11, fontWeight: "700" }}>{durationLabel}</Text>
          </View>
        ) : null}
        {onDismiss ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("sophiaCards.hide")} hitSlop={8} onPress={onDismiss}>
            <Ionicons name="close" size={16} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      {active ? (
        <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: progress }} style={styles.track}>
          <Animated.View style={[styles.fill, fillStyle]} />
        </View>
      ) : null}
      {active && !compact ? (
        <Text style={styles.meta}>
          {media.longVideo
            ? `${progress}% · ${longVideoStageLabel(media)}${media.estimatedCredits ? ` · ${t("longVideo.creditsReserved", { credits: media.estimatedCredits })}` : ""}`
            : `${progress}% · ${media.kind === "video" ? t("sophiaCards.videosTakeAMinute") : t("sophiaCards.aFewSeconds")}`}
        </Text>
      ) : null}
      {media.status === "failed" ? <Text style={styles.error}>{media.error ?? t("sophiaCards.theGeneratorRefusedOr")}</Text> : null}
      {media.status === "ready" && source && !compact ? (
        media.kind === "video"
          ? <VideoPreview uri={source.uri} headers={source.headers} style={styles.preview} />
          : <Image source={source} style={styles.preview} contentFit="cover" transition={200} accessibilityLabel={media.prompt} />
      ) : null}
      {media.status === "ready" && !compact ? (
        <Text style={styles.meta}>
          {media.longVideo
            ? `${t("longVideo.streamable")}${media.settledCredits ? ` · ${t("longVideo.creditsSettled", { credits: media.settledCredits })}` : ""}`
            : (media.saved ? t("sophiaCards.savedToYourSophia") : `Kept until ${new Date(media.expiresAt).toLocaleString()}`)}
          {!media.longVideo && media.sendable === false ? t("sophiaCards.tooLargeToSend") : ""}
        </Text>
      ) : null}
      {!compact ? (
        <View style={styles.actions}>
          {onCancel && media.longVideo && active ? (
            <Pressable accessibilityRole="button" onPress={onCancel} style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}>
              <Ionicons name="stop-circle-outline" size={14} color={colors.muted} />
              <Text style={styles.ghostText}>{t("longVideo.cancelRender")}</Text>
            </Pressable>
          ) : null}
          {onRegenerate && !active ? (
            <Pressable accessibilityRole="button" onPress={onRegenerate} style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}>
              <Ionicons name="refresh" size={14} color={colors.muted} />
              <Text style={styles.ghostText}>{t("sophiaCards.regenerate")}</Text>
            </Pressable>
          ) : null}
          {onSaveToGallery && media.status === "ready" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("mediaCard.saveToGallery")}
              disabled={savingToGallery}
              onPress={onSaveToGallery}
              style={({ pressed }) => [styles.primary, savingToGallery && styles.disabled, pressed && styles.pressed]}
            >
              {savingToGallery ? <ActivityIndicator size="small" color={colors.mineInk} /> : <Ionicons name="download-outline" size={14} color={colors.mineInk} />}
              <Text style={styles.primaryText}>{savingToGallery ? t("mediaCard.savingToGallery") : t("mediaCard.saveToGallery")}</Text>
            </Pressable>
          ) : null}
          {onShare && media.status === "ready" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("mediaCard.share")}
              disabled={sharing}
              onPress={onShare}
              style={({ pressed }) => [styles.ghost, sharing && styles.disabled, pressed && styles.pressed]}
            >
              {sharing ? <ActivityIndicator size="small" color={colors.ink} /> : <Ionicons name="share-outline" size={14} color={colors.ink} />}
              <Text style={styles.ghostText}>{t("mediaCard.share")}</Text>
            </Pressable>
          ) : null}
          {onSendToChat && media.status === "ready" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("mediaCard.sendToChat")}
              disabled={sending || !media.sendable || !canSend}
              onPress={onSendToChat}
              style={({ pressed }) => [styles.ghost, (sending || !media.sendable || !canSend) && styles.disabled, pressed && styles.pressed]}
            >
              {sending ? <ActivityIndicator size="small" color={colors.purple} /> : <Ionicons name="chatbubble-ellipses-outline" size={14} color={colors.purple} />}
              <Text style={[styles.ghostText, { color: colors.purple }]}>{t("mediaCard.sendToChat")}</Text>
            </Pressable>
          ) : null}
          {onSave && media.status === "ready" ? (
            <Pressable accessibilityRole="button" accessibilityLabel={media.saved ? t("mediaCard.savedInLibrary") : t("mediaCard.saveToLibrary")} accessibilityState={{ selected: media.saved }} onPress={onSave} style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}>
              <Ionicons name={media.saved ? "bookmark" : "bookmark-outline"} size={14} color={media.saved ? colors.purple : colors.muted} />
              <Text style={styles.ghostText}>{media.saved ? t("mediaCard.savedInLibrary") : t("mediaCard.saveToLibrary")}</Text>
            </Pressable>
          ) : null}
          {media.status === "ready" ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("myFiles.openInMyFiles")} onPress={() => requestOpenMyFiles(media.id)} style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}>
              <Ionicons name="folder-open-outline" size={14} color={colors.muted} />
              <Text style={styles.ghostText}>{t("myFiles.openInMyFiles")}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </>
  );

  if (media.longVideo) {
    return (
      <Animated.View
        entering={ENTER}
        exiting={EXIT}
        layout={LinearTransition.reduceMotion(ReduceMotion.System)}
        style={[styles.card, compact && styles.compactCard, { padding: 0, overflow: "hidden", backgroundColor: glass.tint, borderColor: glass.border }]}
      >
        <GlassOrbs variant={1} />
        <BlurView intensity={glass.intensity} tint={glass.dark ? "dark" : "light"} style={{ padding: compact ? 10 : 12, gap: 8 }}>
          {cardInner}
        </BlurView>
      </Animated.View>
    );
  }

  return (
    <Animated.View entering={ENTER} exiting={EXIT} layout={LinearTransition.reduceMotion(ReduceMotion.System)} style={[styles.card, compact && styles.compactCard]}>
      {cardInner}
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
    result: { width: 220, gap: 4, padding: 10, borderRadius: 12, backgroundColor: withAlpha(colors.scheme === "dark" ? "#000000" : "#FFFFFF", 0.4), borderWidth: StyleSheet.hairlineWidth, borderColor: withAlpha(colors.purple, 0.2) },
    resultSource: { color: colors.muted, fontSize: 11, fontWeight: "700" },
    resultTitle: { color: colors.ink, fontSize: 13, lineHeight: 18, fontWeight: "600" },
    resultLink: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
    resultLinkText: { color: colors.purple, fontSize: 11, fontWeight: "700", flex: 1 },
  });
}
