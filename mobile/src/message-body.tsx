import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import * as VideoThumbnails from "expo-video-thumbnails";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, I18nManager,
} from "react-native";
import { bidiText, directionStyle } from "./bidi";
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
import { BlurView } from "expo-blur";
import { useChatMedia } from "./chat-media-context";
import { GlassOrbs } from "./chat-glass";
import { useDecryptedMedia } from "./media-decrypt-cache";
import { MediaViewerModal } from "./media-viewer-modal";
import { aspectRatioForMedia, computeAlbumTiles, formatVideoDuration, type MediaGalleryItem } from "./media-viewer-model";
import { parseMiniAppFileRef, parseMiniAppPayload } from "../../frontend/lib/living/ui-spec";
import { MiniAppCard } from "./mini-app-card";
import { MiniAppFileCard } from "./mini-app-file-card";
import { DocViewerModal } from "./doc-viewer";
import { loadDecryptedAttachment } from "./doc-source";
import { VoiceNotePlayer } from "./media-players";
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

function EncryptedPhotoView({
  conversationId,
  payload,
  fromMe,
  displayWidth,
  showCaption = true,
  messageId,
  edgeToEdge = false,
}: {
  conversationId: string;
  payload: ImageChatPayload;
  fromMe: boolean;
  displayWidth: number;
  showCaption?: boolean;
  messageId?: string;
  edgeToEdge?: boolean;
}) {
  const chatMedia = useChatMedia();
  const aspectRatio = aspectRatioForMedia(payload.w, payload.h, 1);
  const file = useDecryptedMedia({
    conversationId,
    mediaId: payload.id,
    bytes: payload.bytes,
    maxBytes: 6_500_000,
    key: payload.k,
    nonce: payload.n,
    mime: payload.mime,
    prefix: "photo",
  });
  const [standaloneOpen, setStandaloneOpen] = useState(false);

  const handleOpen = () => {
    if (chatMedia && messageId) {
      chatMedia.openViewer(messageId, payload.id);
    } else {
      setStandaloneOpen(true);
    }
  };

  const standaloneItems: MediaGalleryItem[] = standaloneOpen
    ? [{
        key: `standalone:${payload.id}`,
        messageId: messageId ?? payload.id,
        conversationId,
        kind: "image",
        payload,
        fromMe,
        senderName: fromMe ? t("app.you") : t("chatInfo.member"),
        createdAt: "",
        caption: payload.caption?.trim() || undefined,
      }]
    : [];

  return (
    <View style={edgeToEdge ? styles.mediaBlockFlush : styles.mediaBlock}>
      <MediaFrame loading={file.phase === "loading"} failed={file.phase === "failed"} label={t("photo")} onRetry={file.retry} fromMe={fromMe} width={displayWidth} aspectRatio={aspectRatio}>
        <Pressable accessibilityRole="image" accessibilityLabel={payload.caption?.trim() || t("photo")} onPress={handleOpen}>
          <Image
            source={{ uri: file.uri ?? undefined }}
            style={[edgeToEdge ? styles.photoFlush : styles.photo, { width: displayWidth, aspectRatio }]}
            contentFit="cover"
          />
        </Pressable>
      </MediaFrame>
      {showCaption ? <Caption text={payload.caption} fromMe={fromMe} /> : null}
      {standaloneOpen ? (
        <MediaViewerModal
          visible
          items={standaloneItems}
          initialIndex={0}
          onClose={() => setStandaloneOpen(false)}
        />
      ) : null}
    </View>
  );
}

function AlbumTile({
  conversationId,
  item,
  fromMe,
  width,
  height,
  overflowCount = 0,
  onPress,
}: {
  conversationId: string;
  item: AlbumChatPayload["items"][number];
  fromMe: boolean;
  width: number;
  height: number;
  overflowCount?: number;
  onPress: () => void;
}) {
  const file = useDecryptedMedia({
    conversationId,
    mediaId: item.id,
    bytes: item.bytes,
    maxBytes: 6_500_000,
    key: item.k,
    nonce: item.n,
    mime: item.mime,
    prefix: "photo",
  });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={overflowCount > 0 ? t("mediaViewer.viewAllPhotos", { count: overflowCount + 4 }) : t("photo")}
      onPress={onPress}
      style={[styles.albumTile, { width, height }]}
    >
      <MediaFrame loading={file.phase === "loading"} failed={file.phase === "failed"} label={t("photo")} onRetry={file.retry} fromMe={fromMe} width={width} aspectRatio={width / Math.max(1, height)}>
        <Image source={{ uri: file.uri ?? undefined }} style={StyleSheet.absoluteFill} contentFit="cover" />
      </MediaFrame>
      {overflowCount > 0 ? (
        <View style={styles.albumOverflow}>
          <BlurView intensity={26} tint="dark" style={StyleSheet.absoluteFill} />
          <Text style={styles.albumOverflowText}>+{overflowCount}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function EncryptedAlbumView({
  conversationId,
  payload,
  fromMe,
  mediaWidth,
  messageId,
  edgeToEdge = false,
}: {
  conversationId: string;
  payload: AlbumChatPayload;
  fromMe: boolean;
  mediaWidth: number;
  messageId?: string;
  edgeToEdge?: boolean;
}) {
  const chatMedia = useChatMedia();
  const layout = computeAlbumTiles(payload.items);
  const gap = 3;
  const half = Math.floor((mediaWidth - gap) / 2);

  const openPhoto = (mediaId: string) => {
    if (chatMedia && messageId) {
      chatMedia.openViewer(messageId, mediaId);
    }
  };

  const openFullAlbum = () => {
    if (chatMedia && messageId) {
      chatMedia.openAlbum(messageId, payload, fromMe);
    } else if (layout.visible[0]) {
      openPhoto(layout.visible[0].id);
    }
  };

  return (
    <View style={edgeToEdge ? styles.mediaBlockFlush : styles.mediaBlock}>
      {layout.mode === "single" && layout.visible[0] ? (
        <AlbumTile
          conversationId={conversationId}
          item={layout.visible[0]}
          fromMe={fromMe}
          width={mediaWidth}
          height={Math.round(mediaWidth * 0.85)}
          onPress={() => openPhoto(layout.visible[0]!.id)}
        />
      ) : layout.mode === "pair" ? (
        <View style={[styles.albumRow, { width: mediaWidth, gap }]}>
          {layout.visible.map((item) => (
            <AlbumTile
              key={item.id}
              conversationId={conversationId}
              item={item}
              fromMe={fromMe}
              width={half}
              height={Math.round(half * 1.18)}
              onPress={() => openPhoto(item.id)}
            />
          ))}
        </View>
      ) : layout.mode === "triple" ? (
        <View style={{ width: mediaWidth, gap }}>
          <AlbumTile
            conversationId={conversationId}
            item={layout.visible[0]!}
            fromMe={fromMe}
            width={mediaWidth}
            height={Math.round(mediaWidth * 0.56)}
            onPress={() => openPhoto(layout.visible[0]!.id)}
          />
          <View style={[styles.albumRow, { width: mediaWidth, gap }]}>
            {layout.visible.slice(1, 3).map((item) => (
              <AlbumTile
                key={item.id}
                conversationId={conversationId}
                item={item}
                fromMe={fromMe}
                width={half}
                height={half}
                onPress={() => openPhoto(item.id)}
              />
            ))}
          </View>
        </View>
      ) : (
        <View style={[styles.albumGridCompact, { width: mediaWidth, gap }]}>
          {layout.visible.map((item, idx) => {
            const isOverflowTile = idx === 3 && layout.overflowCount > 0;
            return (
              <AlbumTile
                key={item.id}
                conversationId={conversationId}
                item={item}
                fromMe={fromMe}
                width={half}
                height={half}
                overflowCount={isOverflowTile ? layout.overflowCount : 0}
                onPress={isOverflowTile ? openFullAlbum : () => openPhoto(item.id)}
              />
            );
          })}
        </View>
      )}
      <Caption text={payload.caption} fromMe={fromMe} />
    </View>
  );
}

function EncryptedVideoView({
  conversationId,
  payload,
  fromMe,
  mediaWidth,
  messageId,
  edgeToEdge = false,
}: {
  conversationId: string;
  payload: VideoChatPayload;
  fromMe: boolean;
  mediaWidth: number;
  messageId?: string;
  edgeToEdge?: boolean;
}) {
  const chatMedia = useChatMedia();
  const file = useDecryptedMedia({
    conversationId,
    mediaId: payload.id,
    bytes: payload.bytes,
    maxBytes: 6_500_000,
    key: payload.k,
    nonce: payload.n,
    mime: payload.mime,
    prefix: "video",
  });
  const [poster, setPoster] = useState<string | null>(null);
  const [thumbRatio, setThumbRatio] = useState<number>(4 / 3);
  const [standaloneOpen, setStandaloneOpen] = useState(false);

  useEffect(() => {
    if (!file.uri) return;
    let alive = true;
    void VideoThumbnails.getThumbnailAsync(file.uri, { time: 0, quality: 0.72 })
      .then((thumb) => {
        if (!alive) return;
        setPoster(thumb.uri);
        if (thumb.width > 0 && thumb.height > 0) {
          setThumbRatio(aspectRatioForMedia(thumb.width, thumb.height, 4 / 3));
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [file.uri]);

  const handleOpen = () => {
    if (chatMedia && messageId) {
      chatMedia.openViewer(messageId, payload.id);
    } else {
      setStandaloneOpen(true);
    }
  };

  const standaloneItems: MediaGalleryItem[] = standaloneOpen
    ? [{
        key: `standalone:${payload.id}`,
        messageId: messageId ?? payload.id,
        conversationId,
        kind: "video",
        payload,
        fromMe,
        senderName: fromMe ? t("app.you") : t("chatInfo.member"),
        createdAt: "",
        caption: payload.caption?.trim() || undefined,
      }]
    : [];

  return (
    <View style={edgeToEdge ? styles.mediaBlockFlush : styles.mediaBlock}>
      <MediaFrame loading={file.phase === "loading"} failed={file.phase === "failed"} label={t("video")} onRetry={file.retry} fromMe={fromMe} width={mediaWidth} aspectRatio={thumbRatio}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={payload.caption?.trim() || t("mediaViewer.playVideo")}
          onPress={handleOpen}
          style={[edgeToEdge ? styles.videoFlush : styles.video, { width: mediaWidth, aspectRatio: thumbRatio }]}
        >
          {poster ? <Image source={{ uri: poster }} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
          <View style={styles.videoScrim} />
          <View style={styles.playBadgeGlass}>
            <BlurView intensity={34} tint="dark" style={StyleSheet.absoluteFill} />
            <Ionicons name="play" size={24} color="#FFFFFF" style={{ marginLeft: 2 }} />
          </View>
          <View style={styles.durationPill}>
            <Ionicons name="videocam" size={11} color="#FFFFFF" />
            <Text style={styles.durationText}>{formatVideoDuration(payload.duration)}</Text>
          </View>
        </Pressable>
      </MediaFrame>
      <Caption text={payload.caption} fromMe={fromMe} />
      {standaloneOpen ? (
        <MediaViewerModal
          visible
          items={standaloneItems}
          initialIndex={0}
          onClose={() => setStandaloneOpen(false)}
        />
      ) : null}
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

function localizedCallLogLabel(payload: CallChatPayload) {
  const video = payload.mode === "video";
  if (payload.outcome === "missed") return t(video ? "callLog.missedVideo" : "callLog.missedVoice");
  if (payload.outcome === "declined") return t(video ? "callLog.declinedVideo" : "callLog.declinedVoice");
  if (payload.outcome === "cancelled") return t(video ? "callLog.cancelledVideo" : "callLog.cancelledVoice");
  const total = Math.max(0, Math.round(payload.durationSeconds));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${t(video ? "callLog.video" : "callLog.voice")} · ${minutes}:${String(seconds).padStart(2, "0")}`;
}

function CallView({ payload, fromMe }: { payload: CallChatPayload; fromMe: boolean }) {
  const colors = useColors();
  return (
    <View style={[styles.voiceBtn, { backgroundColor: fromMe ? "rgba(255,255,255,0.16)" : colors.lilac }]}>
      <Ionicons name={payload.mode === "video" ? "videocam" : "call"} size={16} color={fromMe ? "#FFFFFF" : colors.purple} />
      <Text style={[styles.voiceLabel, { color: fromMe ? "#FFFFFF" : colors.ink }]}>{localizedCallLogLabel(payload)}</Text>
    </View>
  );
}

function ReplyPhotoThumb({ conversationId, photo }: { conversationId: string; photo: NonNullable<ReplyChatPayload["refs"][number]["photo"]> }) {
  const file = useDecryptedMedia({
    conversationId,
    mediaId: photo.id,
    bytes: photo.bytes,
    maxBytes: 6_500_000,
    key: photo.k,
    nonce: photo.n,
    mime: photo.mime,
    prefix: "photo",
  });
  if (!file.uri) return <View style={styles.replyThumbPlaceholder} />;
  return <Image source={{ uri: file.uri }} style={styles.replyThumb} contentFit="cover" />;
}

/** Full text of a quoted message whose original is not loaded in the chat, in a glass sheet. */
function QuotedMessageSheet({ quote, onClose }: { quote: { sender: string; text: string } | null; onClose: () => void }) {
  const colors = useColors();
  return (
    <Modal visible={quote !== null} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.quoteSheetBackdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel={t("cancel")}>
        <Pressable style={[styles.quoteSheet, { borderColor: colors.line }]} onPress={() => undefined}>
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.scheme === "dark" ? "rgba(18,16,28,0.62)" : "rgba(255,255,255,0.66)" }]} />
          <GlassOrbs />
          {quote ? (
            <>
              <View style={styles.quoteSheetHeader}>
                <View style={[styles.quoteSheetBar, { backgroundColor: colors.purple }]} />
                <Text style={[styles.quoteSheetSender, { color: colors.purple }, directionStyle(quote.sender, I18nManager.isRTL)]} numberOfLines={1}>{bidiText(quote.sender)}</Text>
                <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("cancel")} style={styles.quoteSheetClose}>
                  <Ionicons name="close" size={18} color={colors.muted} />
                </Pressable>
              </View>
              <ScrollView style={styles.quoteSheetScroll} contentContainerStyle={{ paddingBottom: 4 }}>
                <Text selectable style={[styles.quoteSheetText, { color: colors.ink }, directionStyle(quote.text, I18nManager.isRTL)]}>{bidiText(quote.text)}</Text>
              </ScrollView>
            </>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function ReplyView({ conversationId, payload, fromMe, maxWidth }: { conversationId: string; payload: ReplyChatPayload; fromMe: boolean; maxWidth?: number }) {
  const colors = useColors();
  const chatMedia = useChatMedia();
  const [sheet, setSheet] = useState<{ sender: string; text: string } | null>(null);
  const openQuote = (ref: ReplyChatPayload["refs"][number], sender: string) => {
    // Scroll to and highlight the original when it is loaded; otherwise show the quote in full.
    if (chatMedia?.showQuotedMessage?.(ref.id)) return;
    setSheet({ sender, text: ref.preview });
  };
  return (
    <View style={[styles.mediaBlock, maxWidth && maxWidth > 0 ? { maxWidth } : null]}>
      <View style={[styles.replyBox, { borderStartColor: fromMe ? "#E8DFF8" : colors.purple }]}>
        {payload.refs.map((ref) => {
          const sender = ref.sender?.trim() || (ref.fromMe ? t("app.you") : t("chatInfo.member"));
          return (
            <Pressable
              key={ref.id + (ref.photo?.id ?? "")}
              accessibilityRole="button"
              accessibilityLabel={sender + " · " + ref.preview}
              onPress={() => openQuote(ref, sender)}
              style={({ pressed }) => [styles.replyRefRow, pressed && { opacity: 0.7 }]}
            >
              {ref.photo ? <ReplyPhotoThumb conversationId={conversationId} photo={ref.photo} /> : null}
              {/* No flex:1 here: flexBasis 0 made the quote contribute no width, so the bubble
                  sized itself to the short reply and cut the quoted text off. */}
              <View style={styles.replyRefText}>
                <Text style={[styles.replySender, { color: fromMe ? "#E8DFF8" : colors.purple }, directionStyle(sender, I18nManager.isRTL)]} numberOfLines={1}>{bidiText(sender)}</Text>
                <Text style={[styles.replyRef, { color: fromMe ? "#DDD5EB" : colors.muted }, directionStyle(ref.preview, I18nManager.isRTL)]} numberOfLines={3}>
                  {bidiText(ref.preview)}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      {payload.body ? <CollapsibleText text={payload.body} style={[styles.body, { color: fromMe ? "#FFFFFF" : colors.ink }]} toggleColor={fromMe ? "#FFFFFF" : colors.purple}>
        <SmartText text={payload.body} style={[styles.body, { color: fromMe ? "#FFFFFF" : colors.ink }]} linkColor={fromMe ? "#FFFFFF" : colors.purple} />
      </CollapsibleText> : null}
      <QuotedMessageSheet quote={sheet} onClose={() => setSheet(null)} />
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
  edgeToEdge = false,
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
  edgeToEdge?: boolean;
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
  if (payload.type === "image") return <EncryptedPhotoView conversationId={conversationId} payload={payload} fromMe={fromMe} displayWidth={mediaWidth} messageId={messageId} edgeToEdge={edgeToEdge} />;
  if (payload.type === "album") return <EncryptedAlbumView conversationId={conversationId} payload={payload} fromMe={fromMe} mediaWidth={mediaWidth} messageId={messageId} edgeToEdge={edgeToEdge} />;
  if (payload.type === "video") return <EncryptedVideoView conversationId={conversationId} payload={payload} fromMe={fromMe} mediaWidth={mediaWidth} messageId={messageId} edgeToEdge={edgeToEdge} />;
  if (payload.type === "voice") return <EncryptedVoiceView conversationId={conversationId} payload={payload} fromMe={fromMe} mediaWidth={mediaWidth} />;
  if (payload.type === "music") return <MusicChatCard conversationId={conversationId} payload={payload} fromMe={fromMe} width={fitCardWidth(Math.max(mediaWidth + 40, 270), cardMaxWidth)} onReact={onReact} reactions={reactions} reactorName={reactorName} />;
  if (payload.type === "file") return <EncryptedFileView conversationId={conversationId} payload={payload} fromMe={fromMe} mediaWidth={mediaWidth} />;
  if (payload.type === "reply") return <ReplyView conversationId={conversationId} payload={payload} fromMe={fromMe} maxWidth={cardMaxWidth} />;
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
  mediaBlockFlush: { gap: 0 },
  frame: { minHeight: 132, borderRadius: 14, alignItems: "center", justifyContent: "center", gap: 8, padding: 12 },
  frameLabel: { fontSize: 13, fontWeight: "600", textAlign: "center" },
  retry: { minHeight: 44, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  retryText: { fontSize: 13, fontWeight: "700" },
  srOnly: { height: 0, width: 0, opacity: 0 },
  photo: { borderRadius: 14, backgroundColor: "#1A1F2C" },
  photoFlush: { backgroundColor: "#1A1F2C" },
  albumRow: { flexDirection: "row" },
  albumGridCompact: { flexDirection: "row", flexWrap: "wrap" },
  albumTile: { overflow: "hidden", backgroundColor: "#1A1F2C", borderRadius: 6 },
  albumOverflow: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(8,8,14,0.42)" },
  albumOverflowText: { color: "#FFFFFF", fontSize: 22, fontWeight: "800", letterSpacing: -0.4 },
  albumGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  video: { borderRadius: 14, backgroundColor: "#11141C", overflow: "hidden", alignItems: "center", justifyContent: "center" },
  videoFlush: { backgroundColor: "#11141C", overflow: "hidden", alignItems: "center", justifyContent: "center" },
  videoScrim: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(0,0,0,0.18)" },
  playBadgeGlass: { width: 54, height: 54, borderRadius: 27, overflow: "hidden", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.28)" },
  durationPill: { position: "absolute", left: 8, bottom: 8, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: "rgba(10,10,16,0.62)" },
  durationText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] },
  replyRefRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  replyThumb: { width: 34, height: 34, borderRadius: 6, backgroundColor: "#1A1F2C" },
  replyThumbPlaceholder: { width: 34, height: 34, borderRadius: 6, backgroundColor: "rgba(255,255,255,0.14)" },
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
  replyRefText: { flexShrink: 1, gap: 1 },
  replySender: { fontSize: 12, lineHeight: 16, fontWeight: "700" },
  quoteSheetBackdrop: { flex: 1, backgroundColor: "rgba(6,5,12,0.45)", alignItems: "center", justifyContent: "center", padding: 24 },
  quoteSheet: { width: "100%", maxWidth: 420, maxHeight: "70%", borderRadius: 22, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 10 },
  quoteSheetHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  quoteSheetBar: { width: 3, height: 18, borderRadius: 2 },
  quoteSheetSender: { flex: 1, fontSize: 14, fontWeight: "700" },
  quoteSheetClose: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  quoteSheetScroll: { flexGrow: 0 },
  quoteSheetText: { fontSize: 16, lineHeight: 23 },
  body: { fontSize: 16, lineHeight: 22 },
});
