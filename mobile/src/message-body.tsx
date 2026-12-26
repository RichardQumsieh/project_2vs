import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import * as VideoThumbnails from "expo-video-thumbnails";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import {
  callLogLabel,
  parseChatPayload,
  type AlbumChatPayload,
  type CallChatPayload,
  type FileChatPayload,
  type ImageChatPayload,
  type LocationChatPayload,
  type ReplyChatPayload,
  type VideoChatPayload,
  type VoiceChatPayload,
} from "../../frontend/lib/chat-payload";
import {
  buildExternalMapsUrl,
  describeLocationAccuracy,
  formatCoordinate,
} from "../../frontend/lib/location-share";
import { api } from "./api";
import { ImageViewer } from "./image-viewer";
import { parseMiniAppFileRef, parseMiniAppPayload } from "../../frontend/lib/living/ui-spec";
import { MiniAppCard } from "./mini-app-card";
import { MiniAppFileCard } from "./mini-app-file-card";
import { DocViewerModal } from "./doc-viewer";
import { loadDecryptedAttachment } from "./doc-source";
import { ChatVideoPlayer, VoiceNotePlayer } from "./media-players";
import { parseStudioShare } from "../../frontend/lib/studio/spec";
import { StudioShareCard } from "./studio-card";
import { MusicChatCard } from "./music-chat-card";
import { parseTogetherPayload } from "../../frontend/lib/together-payload";
import { TogetherChatCard } from "./listen-together-card";
import { parsePlaylistPayload } from "../../frontend/lib/playlist-payload";
import { PlaylistChatCard } from "./playlist-chat-card";
import { fitCardWidth } from "./bubble-fit";
import { parseNegotiationPayload } from "../../frontend/lib/agents/negotiation";
import { parsePromisePayload } from "../../frontend/lib/agents/promises";
import { parseSealedPayload } from "../../frontend/lib/agents/sealed-bid";
import { PromiseBubble, SealedBubble } from "./promise-ui";
import { NegotiationBubble } from "./negotiation-bubble";
import { parseRoomPayload } from "../../frontend/lib/agents/deal-room";
import { RoomBubble } from "./room-ui";
import { parseGroupPayload } from "../../frontend/lib/agents/consensus";
import { GroupPlanBubble } from "./group-plan-ui";
import { appLocale, t } from "./i18n";
import { CollapsibleText } from "./collapsible-text";
import { SmartText } from "./smart-text-view";
import { LinkPreviewCard } from "./link-preview-ui";
import { docText } from "../../frontend/lib/docs/strings";
import { readRemoteCiphertext, writeDecryptedFile } from "./media-cache";
import { decryptAesGcmBytes, extensionForMime, sanitizeCacheFileName } from "./media-bytes";
import { useColors } from "./theme";

async function openPlaintextFile(conversationId: string, mediaId: string, expectedBytes: number, maxBytes: number, key: string, nonce: string, fileName: string) {
  const { downloadUrl } = await api.mediaDownload(conversationId, mediaId);
  const ciphertext = await readRemoteCiphertext(downloadUrl, expectedBytes, maxBytes);
  const plaintext = await decryptAesGcmBytes(ciphertext, key, nonce);
  return writeDecryptedFile(plaintext, sanitizeCacheFileName(fileName));
}

function MediaFrame({
  loading,
  failed,
  label,
  onRetry,
  fromMe,
  width,
  aspectRatio,
  children,
}: {
  loading: boolean;
  failed: boolean;
  label: string;
  onRetry: () => void;
  fromMe: boolean;
  width?: number;
  aspectRatio?: number;
  children?: React.ReactNode;
}) {
  const colors = useColors();
  if (!loading && !failed) return <>{children}</>;
  return (
    <View style={[styles.frame, width ? { width } : null, aspectRatio ? { aspectRatio, minHeight: 0 } : null, { backgroundColor: fromMe ? "rgba(255,255,255,0.14)" : colors.lilac }]} accessibilityLabel={loading ? t("loading") : t("mediaUnavailable")}>
      {loading ? <ActivityIndicator color={fromMe ? "#FFFFFF" : colors.purple} /> : <Ionicons name="image-outline" size={22} color={fromMe ? "#FFFFFF" : colors.purple} />}
      <Text style={[styles.frameLabel, { color: fromMe ? "#FFFFFF" : colors.ink }]}>{loading ? t("loading") : t("mediaUnavailable")}</Text>
      {failed ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t("retry")} onPress={onRetry} style={styles.retry}>
          <Text style={[styles.retryText, { color: fromMe ? "#FFFFFF" : colors.purple }]}>{t("retry")}</Text>
        </Pressable>
      ) : null}
      <Text style={styles.srOnly}>{label}</Text>
    </View>
  );
}

function usePlainFile(input: {
  conversationId: string;
  mediaId: string;
  bytes: number;
  maxBytes: number;
  key: string;
  nonce: string;
  fileName: string;
}) {
  const [uri, setUri] = useState<string | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setPhase("loading");
    setUri(null);
    void openPlaintextFile(input.conversationId, input.mediaId, input.bytes, input.maxBytes, input.key, input.nonce, input.fileName)
      .then((fileUri) => {
        if (!alive) return;
        setUri(fileUri);
        setPhase("ready");
      })
      .catch((error) => {
        console.warn("[sophia-mobile] decrypted media was not cached", error);
        if (alive) setPhase("failed");
      });
    return () => {
      alive = false;
    };
  }, [attempt, input.bytes, input.conversationId, input.fileName, input.key, input.maxBytes, input.mediaId, input.nonce]);
  return { uri, phase, retry: () => setAttempt((value) => value + 1) };
}

function Caption({ text, fromMe }: { text?: string; fromMe: boolean }) {
  const colors = useColors();
  const value = text?.trim();
  if (!value) return null;
  return <SmartText text={value} style={[styles.caption, { color: fromMe ? "#FFFFFF" : colors.ink }]} linkColor={fromMe ? "#FFFFFF" : colors.purple} />;
}

function EncryptedPhotoView({ conversationId, payload, fromMe, displayWidth, showCaption = true }: { conversationId: string; payload: ImageChatPayload; fromMe: boolean; displayWidth: number; showCaption?: boolean }) {
  const aspectRatio = Math.max(0.56, Math.min(1.78, (payload.w ?? 1) / (payload.h ?? 1)));
  const file = usePlainFile({
    conversationId,
    mediaId: payload.id,
    bytes: payload.bytes,
    maxBytes: 6_500_000,
    key: payload.k,
    nonce: payload.n,
    fileName: `photo-${payload.id}.${extensionForMime(payload.mime)}`,
  });
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.mediaBlock}>
      <MediaFrame loading={file.phase === "loading"} failed={file.phase === "failed"} label={t("photo")} onRetry={file.retry} fromMe={fromMe} width={displayWidth} aspectRatio={aspectRatio}>
        <Pressable accessibilityRole="image" accessibilityLabel={payload.caption?.trim() || t("photo")} onPress={() => setOpen(true)}>
          <Image source={{ uri: file.uri ?? undefined }} style={[styles.photo, { width: displayWidth, aspectRatio }]} contentFit="cover" />
        </Pressable>
      </MediaFrame>
      {showCaption ? <Caption text={payload.caption} fromMe={fromMe} /> : null}
      <ImageViewer uri={open ? file.uri : null} mime={payload.mime} onClose={() => setOpen(false)} />
    </View>
  );
}

function EncryptedAlbumView({ conversationId, payload, fromMe, mediaWidth }: { conversationId: string; payload: AlbumChatPayload; fromMe: boolean; mediaWidth: number }) {
  const itemWidth = Math.max(48, (mediaWidth - 6) / 2);
  return (
    <View style={styles.mediaBlock}>
      <View style={[styles.albumGrid, { width: mediaWidth }]}>
        {payload.items.map((item) => (
          <EncryptedPhotoView key={item.id} conversationId={conversationId} payload={{ type: "image", ...item }} fromMe={fromMe} displayWidth={itemWidth} showCaption={false} />
        ))}
      </View>
      <Caption text={payload.caption} fromMe={fromMe} />
    </View>
  );
}

function EncryptedVideoView({ conversationId, payload, fromMe, mediaWidth }: { conversationId: string; payload: VideoChatPayload; fromMe: boolean; mediaWidth: number }) {
  const file = usePlainFile({
    conversationId,
    mediaId: payload.id,
    bytes: payload.bytes,
    maxBytes: 6_500_000,
    key: payload.k,
    nonce: payload.n,
    fileName: `video-${payload.id}.${extensionForMime(payload.mime)}`,
  });
  const [poster, setPoster] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!file.uri) return;
    let alive = true;
    void VideoThumbnails.getThumbnailAsync(file.uri, { time: 0, quality: 0.6 })
      .then((thumb) => {
        if (alive) setPoster(thumb.uri);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [file.uri]);
  return (
    <View style={styles.mediaBlock}>
      <MediaFrame loading={file.phase === "loading"} failed={file.phase === "failed"} label={t("video")} onRetry={file.retry} fromMe={fromMe} width={mediaWidth} aspectRatio={16 / 9}>
        {playing && file.uri ? (
          <ChatVideoPlayer uri={file.uri} width={mediaWidth} />
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel={t("video")} onPress={() => setPlaying(true)} style={[styles.video, { width: mediaWidth, height: mediaWidth * 9 / 16 }]}>
            {poster ? <Image source={{ uri: poster }} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
            <View style={styles.playBadge}><Ionicons name="play" size={18} color="#FFFFFF" /></View>
          </Pressable>
        )}
      </MediaFrame>
      <Caption text={payload.caption} fromMe={fromMe} />
    </View>
  );
}

function EncryptedVoiceView({ conversationId, payload, fromMe, mediaWidth }: { conversationId: string; payload: VoiceChatPayload; fromMe: boolean; mediaWidth: number }) {
  const colors = useColors();
  const file = usePlainFile({
    conversationId,
    mediaId: payload.id,
    bytes: payload.bytes,
    maxBytes: 6_500_000,
    key: payload.k,
    nonce: payload.n,
    fileName: `voice-${payload.id}.${extensionForMime(payload.mime)}`,
  });
  return (
    <View style={styles.mediaBlock}>
      <MediaFrame loading={file.phase === "loading"} failed={file.phase === "failed"} label={t("voiceNote")} onRetry={file.retry} fromMe={fromMe} width={mediaWidth}>
        <View style={[styles.voiceBox, { width: mediaWidth, backgroundColor: fromMe ? "rgba(255,255,255,0.16)" : colors.lilac }]}>
          <VoiceNotePlayer uri={file.uri} duration={payload.duration} wave={payload.wave ?? []} ink={fromMe ? "#FFFFFF" : colors.purple} accent={fromMe ? "rgba(255,255,255,0.28)" : colors.purple} track={fromMe ? "rgba(255,255,255,0.3)" : "rgba(109,85,165,0.25)"} />
        </View>
      </MediaFrame>
      <Caption text={payload.caption} fromMe={fromMe} />
    </View>
  );
}

function EncryptedFileView({ conversationId, payload, fromMe, mediaWidth }: { conversationId: string; payload: FileChatPayload; fromMe: boolean; mediaWidth: number }) {
  const colors = useColors();
  const [viewing, setViewing] = useState(false);
  const plainSize = Math.max(0, payload.bytes - 16);

  return (
    <View style={styles.mediaBlock}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${docText(appLocale(), "previewFile")}: ${payload.name}`} onPress={() => setViewing(true)} style={[styles.fileBtn, { width: mediaWidth, backgroundColor: fromMe ? "rgba(255,255,255,0.16)" : colors.lilac }]}>
        <Ionicons name="document-text-outline" size={18} color={fromMe ? "#FFFFFF" : colors.purple} />
        <Text style={[styles.voiceLabel, { color: fromMe ? "#FFFFFF" : colors.ink }]} numberOfLines={2}>{payload.name}</Text>
        <Ionicons name="eye-outline" size={17} color={fromMe ? "#FFFFFF" : colors.purple} />
      </Pressable>
      {payload.containsExternalLinks ? <Text style={[styles.meta, { color: fromMe ? "#DDD5EB" : colors.faint }]}>{t("messageBody.containsExternalLinks")}</Text> : null}
      <Caption text={payload.caption} fromMe={fromMe} />
      {viewing ? (
        <DocViewerModal
          visible
          name={payload.name}
          mime={payload.mime}
          size={plainSize}
          load={() => loadDecryptedAttachment(conversationId, payload)}
          onClose={() => setViewing(false)}
        />
      ) : null}
    </View>
  );
}

function CallView({ payload, fromMe }: { payload: CallChatPayload; fromMe: boolean }) {
  const colors = useColors();
  return (
    <View style={[styles.voiceBtn, { backgroundColor: fromMe ? "rgba(255,255,255,0.16)" : colors.lilac }]}>
      <Ionicons name={payload.mode === "video" ? "videocam" : "call"} size={16} color={fromMe ? "#FFFFFF" : colors.purple} />
      <Text style={[styles.voiceLabel, { color: fromMe ? "#FFFFFF" : colors.ink }]}>{callLogLabel(payload)}</Text>
    </View>
  );
}

function ReplyView({ payload, fromMe }: { payload: ReplyChatPayload; fromMe: boolean }) {
  const colors = useColors();
  return (
    <View style={styles.mediaBlock}>
      <View style={[styles.replyBox, { borderStartColor: fromMe ? "#E8DFF8" : colors.purple }]}>
        {payload.refs.map((ref) => (
          <Text key={ref.id} style={[styles.replyRef, { color: fromMe ? "#DDD5EB" : colors.muted }]} numberOfLines={2}>
            {ref.sender?.trim() || (ref.fromMe ? t("app.you") : t("chatInfo.member"))} · {ref.preview}
          </Text>
        ))}
      </View>
      {payload.body ? <CollapsibleText text={payload.body} style={[styles.body, { color: fromMe ? "#FFFFFF" : colors.ink }]} toggleColor={fromMe ? "#FFFFFF" : colors.purple}>
        <SmartText text={payload.body} style={[styles.body, { color: fromMe ? "#FFFFFF" : colors.ink }]} linkColor={fromMe ? "#FFFFFF" : colors.purple} />
      </CollapsibleText> : null}
    </View>
  );
}

export function NativeMessageBody({
  conversationId,
  plaintext,
  fromMe,
  onRetry,
  color,
  mediaWidth = 220,
  cardMaxWidth,
  messageId,
  onReact,
  reactions,
  reactorName,
}: {
  conversationId: string;
  plaintext: string;
  fromMe: boolean;
  onRetry?: () => void;
  color?: string;
  mediaWidth?: number;
  /** Widest a card inside this bubble may be (bubble content width). Cards never exceed it. */
  cardMaxWidth?: number;
  /** The message this body belongs to; lets live previews (Sketch → 3D) know when they are on screen. */
  messageId?: string;
  onReact?: (emoji: string) => void;
  reactions?: import("../../frontend/lib/chat-extras").ReactionSummary[];
  reactorName?: (actor: string) => string;
}) {
  const colors = useColors();
  const studioShare = parseStudioShare(plaintext);
  if (studioShare) return <StudioShareCard conversationId={conversationId} shareRef={studioShare} fromMe={fromMe} width={fitCardWidth(Math.max(mediaWidth + 50, 280), cardMaxWidth)} messageId={messageId} />;
  const miniApp = parseMiniAppPayload(plaintext);
  if (miniApp) return <MiniAppCard app={miniApp} conversationId={conversationId} autoStart={fromMe || miniApp.author === "builtin"} width={fitCardWidth(Math.max(mediaWidth + 50, 270), cardMaxWidth)} />;
  const miniAppFile = parseMiniAppFileRef(plaintext);
  if (miniAppFile) return <MiniAppFileCard conversationId={conversationId} fileRef={miniAppFile} fromMe={fromMe} width={fitCardWidth(Math.max(mediaWidth + 50, 270), cardMaxWidth)} />;
  const groupMove = parseGroupPayload(plaintext);
  if (groupMove) return <GroupPlanBubble conversationId={conversationId} message={groupMove} fromMe={fromMe} maxWidth={cardMaxWidth} />;
  const roomMove = parseRoomPayload(plaintext);
  if (roomMove) return <RoomBubble conversationId={conversationId} message={roomMove} fromMe={fromMe} maxWidth={cardMaxWidth} />;
  const sealedBid = parseSealedPayload(plaintext);
  if (sealedBid) return <SealedBubble conversationId={conversationId} message={sealedBid} fromMe={fromMe} maxWidth={cardMaxWidth} />;
  const promise = parsePromisePayload(plaintext);
  if (promise) return <PromiseBubble payload={promise} fromMe={fromMe} maxWidth={cardMaxWidth} />;
  const together = parseTogetherPayload(plaintext);
  if (together) return <TogetherChatCard payload={together} fromMe={fromMe} width={fitCardWidth(Math.max(mediaWidth + 40, 270), cardMaxWidth)} />;
  const playlist = parsePlaylistPayload(plaintext);
  if (playlist) return <PlaylistChatCard payload={playlist} fromMe={fromMe} />;
  const negotiation = parseNegotiationPayload(plaintext);
  if (negotiation) return <NegotiationBubble conversationId={conversationId} message={negotiation} fromMe={fromMe} maxWidth={cardMaxWidth} />;
  const payload = parseChatPayload(plaintext);
  if (payload.type === "image") return <EncryptedPhotoView conversationId={conversationId} payload={payload} fromMe={fromMe} displayWidth={mediaWidth} />;
  if (payload.type === "album") return <EncryptedAlbumView conversationId={conversationId} payload={payload} fromMe={fromMe} mediaWidth={mediaWidth} />;
  if (payload.type === "video") return <EncryptedVideoView conversationId={conversationId} payload={payload} fromMe={fromMe} mediaWidth={mediaWidth} />;
  if (payload.type === "voice") return <EncryptedVoiceView conversationId={conversationId} payload={payload} fromMe={fromMe} mediaWidth={mediaWidth} />;
  if (payload.type === "music") return <MusicChatCard conversationId={conversationId} payload={payload} fromMe={fromMe} width={fitCardWidth(Math.max(mediaWidth + 40, 270), cardMaxWidth)} onReact={onReact} reactions={reactions} reactorName={reactorName} />;
  if (payload.type === "file") return <EncryptedFileView conversationId={conversationId} payload={payload} fromMe={fromMe} mediaWidth={mediaWidth} />;
  if (payload.type === "reply") return <ReplyView payload={payload} fromMe={fromMe} />;
  if (payload.type === "call") return <CallView payload={payload} fromMe={fromMe} />;
  if (payload.type === "system") return null;
  if (payload.type === "waiting") {
    return (
      <View style={styles.mediaBlock}>
        <Text style={{ color: fromMe ? "#FFFFFF" : colors.ink }}>{t("waitingMessage")}</Text>
        {onRetry ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("retry")} onPress={onRetry} style={styles.retry}>
            <Text style={[styles.retryText, { color: fromMe ? "#FFFFFF" : colors.purple }]}>{t("retry")}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }
const ink = color ?? (fromMe ? "#FFFFFF" : colors.ink);
  if (payload.type === "location") {
    return <LocationView payload={payload} fromMe={fromMe} ink={ink} />;
  }
  const body = <CollapsibleText selectable text={payload.text} style={[styles.body, { color: ink }]} toggleColor={fromMe ? "#FFFFFF" : colors.purple}>
    <SmartText selectable text={payload.text} style={[styles.body, { color: ink }]} linkColor={fromMe ? ink : colors.purple} />
  </CollapsibleText>;
  if (payload.preview) return <View>{body}<LinkPreviewCard preview={payload.preview} fromMe={fromMe} maxWidth={cardMaxWidth} /></View>;
  return body;
}

function LocationView({ payload, fromMe, ink }: { payload: LocationChatPayload; fromMe: boolean; ink: string }) {
  const colors = useColors();
  const accuracy = describeLocationAccuracy(payload.accuracy);
  const mapsUrl = buildExternalMapsUrl(payload.lat, payload.lon);
  return (
    <View style={styles.mediaBlock}>
      <Text style={[styles.body, { color: ink }]}>{payload.name?.trim() || t("messageBody.sharedLocation")}</Text>
      <Text style={[styles.meta, { color: fromMe ? "#DDD5EB" : colors.faint, fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }) }]}>
        {formatCoordinate(payload.lat)}, {formatCoordinate(payload.lon)}
      </Text>
      {accuracy ? <Text style={[styles.meta, { color: fromMe ? "#DDD5EB" : colors.faint }]}>{accuracy}</Text> : null}
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={t("messageBody.openSharedLocationIn")}
        onPress={() => void Linking.openURL(mapsUrl).catch(() => undefined)}
        style={styles.retry}
      >
        <Text style={[styles.retryText, { color: fromMe ? "#FFFFFF" : colors.purple }]}>{t("messageBody.openInOpenstreetmap")}</Text>
      </Pressable>
      {payload.caption?.trim() ? <Text style={[styles.caption, { color: ink }]}>{payload.caption.trim()}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  voiceBox: { borderRadius: 16 },
  mediaBlock: { gap: 6 },
  frame: { minHeight: 132, borderRadius: 14, alignItems: "center", justifyContent: "center", gap: 8, padding: 12 },
  frameLabel: { fontSize: 13, fontWeight: "600", textAlign: "center" },
  retry: { minHeight: 44, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  retryText: { fontSize: 13, fontWeight: "700" },
  srOnly: { height: 0, width: 0, opacity: 0 },
  photo: { borderRadius: 14, backgroundColor: "#1A1F2C" },
  albumGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  video: { borderRadius: 14, backgroundColor: "#11141C", overflow: "hidden", alignItems: "center", justifyContent: "center" },
  playBadge: { width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center" },
  waveRow: { flex: 1, height: 22, flexDirection: "row", alignItems: "center", gap: 2 },
  waveBar: { width: 3, borderRadius: 2 },
  caption: { fontSize: 15, lineHeight: 21 },
  meta: { fontSize: 11 },
  voiceBtn: { minHeight: 44, borderRadius: 12, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", gap: 8 },
  fileBtn: { minHeight: 44, borderRadius: 12, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", gap: 8 },
  voiceLabel: { fontSize: 13, fontWeight: "600", flexShrink: 1 },
  replyBox: { borderStartWidth: 3, paddingStart: 8, gap: 4 },
  replyRef: { fontSize: 12, lineHeight: 16 },
  body: { fontSize: 16, lineHeight: 22 },
});
