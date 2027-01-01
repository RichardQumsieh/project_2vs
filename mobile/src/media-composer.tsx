import { checkLibraryPickPermission } from "./gallery-permissions";
import { getDraft, saveDraft } from "./draft-store";
import { attachLinkPreview, firstLink } from "../../frontend/lib/link-preview";
import { nextDismissed, shouldPreview } from "./link-preview-gate";
import { ComposerLinkPreview, loadLinkPreview, type ComposerPreviewState } from "./link-preview-ui";
import { ScheduleSheet, ScheduledTray } from "./schedule-ui";
import { Ionicons } from "@expo/vector-icons";
import { requestRecordingPermissionsAsync } from "expo-audio";
import { BlurView } from "expo-blur";
import { ChatGlassBackdrop } from "./chat-glass";
import * as Contacts from "expo-contacts";
import * as DocumentPicker from "expo-document-picker";
import * as Haptics from "expo-haptics";
import { playUi } from "./sounds";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import { MiniAppPicker } from "./mini-app-card";
import { StudioAppPicker } from "./studio-card";
import { ActivityLauncher } from "./chat-activity-ui";
import { SketchComposer } from "./sketch-composer";
import { nativeMiniAppPlaintext } from "./mini-app-transfer-native";
import { NewDealSheet } from "./negotiation-bubble";
import { NewRoomSheet } from "./room-ui";
import { NewGroupPlanSheet } from "./group-plan-ui";
import * as VideoThumbnails from "expo-video-thumbnails";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  I18nManager,
} from "react-native";
import { directionStyle } from "./bidi";
import Animated, { ZoomIn, ZoomOut } from "react-native-reanimated";
import {
  encodeLocationPayload,
  maxAlbumPhotos,
  maxReplyRefs,
  messagePreviewText,
} from "../../frontend/lib/chat-payload";
import { maxPhotoBytes } from "../../frontend/lib/crypto/media";
import { maxFileAttachmentBytes, sanitizeAttachmentName } from "../../frontend/lib/crypto/file-attachment";
import { maxVideoDurationSeconds, maxEncryptedVideoBytes } from "../../frontend/lib/crypto/video";
import type { LocalMessage } from "../../frontend/lib/crypto/types";
import type { EncryptedFileAttachment } from "../../frontend/lib/crypto/file-attachment";
import { withExternalActivity } from "./app-lock";
import { t } from "./i18n";
import { readUriBytes } from "./media-io";
import { DocViewerModal } from "./doc-viewer";
import { PollComposerSheet } from "./chat-extras-sheets";
import { docText } from "../../frontend/lib/docs/strings";
import { appLocale } from "./i18n";
import { NativePhotoEditor } from "./photo-editor";
import {
  prepareNativeChatMediaPlaintext,
  prepareNativeFileAttachment,
  type NativeMediaAsset,
} from "./prepare-chat-media";
import { assertOutgoingLinksSafe } from "./url-safety";
import { memberLabel, type MentionMember } from "../../frontend/lib/group-presentation";
import { EmojiPickerPanel } from "./emoji-picker";
import { activeMention, deleteBeforeCaret, insertAtSelection, insertMention, mentionCandidates } from "./smart-text";
import { MentionSuggestions } from "./smart-text-view";
import { sendGroupTyping } from "../../frontend/lib/group-typing-client";
import { encodeMultiQuote } from "./reply-selection";
import { readGeneratedTheme } from "./generated-theme-store";
import { isDarkColor, withAlpha } from "./color";
import { useChromeTheme, useColors, useThemedStyles, type Palette } from "./theme";
import { NativeVoiceRecorder, VoiceRecordingBar, type RecordedVoiceNote, type VoicePreview, type VoiceRecorderHandle } from "./voice-recorder";
import { MESSAGE_CHAR_LIMIT, overLimitBy } from "./message-ui-layout";

type Props = {
  conversationId: string;
  joined: boolean;
  messages: readonly LocalMessage[];
  disabled: boolean;
  placeholder: string;
  replyIds: readonly string[];
  selectingReplies: boolean;
  onRemoveReply: (messageId: string) => void;
  onToggleReply: (messageId: string) => void;
  onSelectingChange: (selecting: boolean) => void;
  onSendPlaintext: (plaintext: string) => Promise<unknown>;
  seed?: string | null;
  members?: readonly (MentionMember & { userId: string })[];
  /** Left out of the @mention list. */
  selfUserId?: string | null;
  conversationType?: "DIRECT" | "GROUP";
};

export function NativeMediaComposer({
  conversationId,
  joined,
  messages,
  disabled,
  placeholder,
  replyIds,
  selectingReplies,
  onRemoveReply,
  onToggleReply,
  onSelectingChange,
  onSendPlaintext,
  seed,
  members = [],
  selfUserId,
  conversationType = "DIRECT",
}: Props) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const sendInk = isDarkColor(colors.purple) ? "#FFFFFF" : "#071018";
  const [draft, setDraft] = useState("");
  // Where the cursor is, so emoji and @mentions go in at the cursor; forcedSelection moves it after an insert.
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [forcedSelection, setForcedSelection] = useState<{ start: number; end: number } | null>(null);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const draftRef = useRef("");
  const selectionRef = useRef({ start: 0, end: 0 });
  draftRef.current = draft;
  selectionRef.current = selection;
  useEffect(() => {
    if (seed) setDraft(seed);
  }, [seed]);
  // Drafts: the unsent text is kept on this phone when you leave the chat and comes back when
  // you return. Sending clears the field, which clears the saved draft too.
  const draftLoaded = useRef(false);
  useEffect(() => {
    let live = true;
    draftLoaded.current = false;
    void getDraft(conversationId).then((text) => {
      if (live && text && !draftRef.current) { draftRef.current = text; setDraft(text); }
    }).finally(() => { if (live) draftLoaded.current = true; });
    return () => { live = false; void saveDraft(conversationId, draftRef.current); };
  }, [conversationId]);
  // Scheduled messages (one-to-one chats): long-press Send.
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleEditing, setScheduleEditing] = useState<React.ComponentProps<typeof ScheduleSheet>["editing"]>(null);
  const [scheduleText, setScheduleText] = useState("");
  const [scheduledRefresh, setScheduledRefresh] = useState(0);
  // Link previews: fetched only by the sender, shortly after a link is typed.
  const [linkPreview, setLinkPreview] = useState<ComposerPreviewState | null>(null);
  // The URL whose preview was closed with x; cleared as soon as the detected link changes.
  const dismissedLink = useRef<string | null>(null);
  const typedLink = useMemo(() => firstLink(draft), [draft]);
  useEffect(() => {
    dismissedLink.current = nextDismissed(dismissedLink.current, typedLink);
    if (!typedLink || !shouldPreview(typedLink, dismissedLink.current)) { setLinkPreview(null); return; }
    let live = true;
    const timer = setTimeout(() => {
      setLinkPreview({ url: typedLink, status: "loading", preview: null });
      loadLinkPreview(typedLink)
        .then((preview) => { if (live) setLinkPreview({ url: typedLink, status: "ready", preview }); })
        .catch(() => { if (live) setLinkPreview({ url: typedLink, status: "ready", preview: null }); });
    }, 700);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typedLink]);
  useEffect(() => {
    if (!draftLoaded.current) return;
    const timer = setTimeout(() => { void saveDraft(conversationId, draft); }, 400);
    return () => clearTimeout(timer);
  }, [conversationId, draft]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [appPickerOpen, setAppPickerOpen] = useState(false);
  const [studioPickerOpen, setStudioPickerOpen] = useState(false);
  const [sketchOpen, setSketchOpen] = useState(false);
  const [dealOpen, setDealOpen] = useState(false);
  const [roomOpen, setRoomOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [photos, setPhotos] = useState<NativeMediaAsset[]>([]);
  const [video, setVideo] = useState<NativeMediaAsset | null>(null);
  const [voice, setVoice] = useState<{ asset: NativeMediaAsset; duration: number; wave: number[] } | null>(null);
  const [videoPoster, setVideoPoster] = useState<string | null>(null);
  const [recordingPreview, setRecordingPreview] = useState<VoicePreview | null>(null);
  const [recordingLocked, setRecordingLocked] = useState(false);
  const voiceRef = useRef<VoiceRecorderHandle>(null);
  const [file, setFile] = useState<EncryptedFileAttachment | null>(null);
  // Plaintext of the staged document, kept in memory only so the sender can preview it before sending.
  const [filePlain, setFilePlain] = useState<{ name: string; mime: string; bytes: Uint8Array } | null>(null);
  const [filePreviewOpen, setFilePreviewOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [preparingFile, setPreparingFile] = useState(false);
  const selectedReplyIds = replyIds;

  const busy = disabled || sending || recording || preparingFile || !joined;
  const hasAttachment = photos.length > 0 || Boolean(video || voice || file);
  const canSend = hasAttachment || draft.trim().length > 0 || selectedReplyIds.length > 0;
  const overLimit = overLimitBy(draft.length);
  // While there is text, the attach and emoji buttons shrink so the text field gets most of the width.
  const compact = draft.length > 0;

  const replyPreview = useMemo(
    () =>
      selectedReplyIds
        .map((id) => messages.find((message) => message.id === id))
        .filter((message): message is LocalMessage => Boolean(message)),
    [messages, selectedReplyIds],
  );

  function clearAttachments() {
    setPhotos([]);
    setVideo(null);
    setVideoPoster(null);
    setVoice(null);
    setFile(null);
    setFilePlain(null);
    setFilePreviewOpen(false);
    setEditorOpen(false);
  }

  function applyEdit(next: { text: string; caret: number }) {
    draftRef.current = next.text;
    selectionRef.current = { start: next.caret, end: next.caret };
    setDraft(next.text);
    setSelection({ start: next.caret, end: next.caret });
    setForcedSelection({ start: next.caret, end: next.caret });
  }

  function insertEmoji(emoji: string) {
    applyEdit(insertAtSelection(draftRef.current, selectionRef.current, emoji));
  }

  function deleteBackward() {
    applyEdit(deleteBeforeCaret(draftRef.current, selectionRef.current));
  }

  const mention = activeMention(draft, selection.start);
  const mentionMatches = mention && !emojiOpen ? mentionCandidates(members, mention.query, { selfUserId }) : [];

  async function pickPhotos() {
    setMenuOpen(false);
    setError("");
    const result = await withExternalActivity(async () => {
      const permission = await checkLibraryPickPermission(() => ImagePicker.requestMediaLibraryPermissionsAsync());
      if (!permission.granted) return null;
      return ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: true,
        selectionLimit: maxAlbumPhotos,
        quality: 0.92,
      });
    });
    if (!result) {
      setError(t("mediaComposer.photoLibraryPermissionIs"));
      return;
    }
    if (result.canceled || !result.assets.length) return;
    try {
      const assets: NativeMediaAsset[] = [];
      for (const item of result.assets.slice(0, maxAlbumPhotos)) {
        const bytes = await readUriBytes(item.uri);
        if (bytes.byteLength > maxPhotoBytes) {
          throw new Error("Each photo must be 6 MB or smaller.");
        }
        assets.push({
          uri: item.uri,
          bytes,
          mime: item.mimeType || "image/jpeg",
          fileName: item.fileName || "photo.jpg",
          width: item.width,
          height: item.height,
        });
      }
      clearAttachments();
      setPhotos(assets);
      setEditorOpen(assets.length === 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("mediaComposer.couldNotLoadThe"));
    }
  }

  async function pickVideo() {
    setMenuOpen(false);
    setError("");
    const result = await withExternalActivity(async () => {
      const permission = await checkLibraryPickPermission(() => ImagePicker.requestMediaLibraryPermissionsAsync());
      if (!permission.granted) return null;
      return ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["videos"],
        allowsMultipleSelection: false,
        videoMaxDuration: maxVideoDurationSeconds,
        quality: 1,
      });
    });
    if (!result) {
      setError(t("mediaComposer.mediaLibraryPermissionIs"));
      return;
    }
    if (result.canceled || !result.assets[0]) return;
    try {
      const item = result.assets[0];
      const bytes = await readUriBytes(item.uri);
      const duration = (item.duration ?? 0) > 1000 ? (item.duration ?? 0) / 1000 : (item.duration ?? 0);
      if (!duration || duration > maxVideoDurationSeconds) {
        throw new Error(`Videos must be ${maxVideoDurationSeconds} seconds or shorter.`);
      }
      if (bytes.byteLength + 16 > maxEncryptedVideoBytes) {
        throw new Error("This video is too large to send encrypted. Try a shorter clip.");
      }
      clearAttachments();
      setVideo({
        uri: item.uri,
        bytes,
        mime: item.mimeType || "video/mp4",
        fileName: item.fileName || "video.mp4",
        duration,
      });
      try {
        const thumb = await VideoThumbnails.getThumbnailAsync(item.uri, { time: 0, quality: 0.6 });
        setVideoPoster(thumb.uri);
      } catch {
        setVideoPoster(null);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("mediaComposer.couldNotLoadThe2"));
    }
  }

  async function capturePhoto() {
    setMenuOpen(false);
    setError("");
    const result = await withExternalActivity(async () => {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) return null;
      return ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.92 });
    });
    if (!result) {
      setError(t("mediaComposer.cameraPermissionIsRequired"));
      return;
    }
    if (result.canceled || !result.assets[0]) return;
    const item = result.assets[0];
    try {
      const bytes = await readUriBytes(item.uri);
      if (bytes.byteLength > maxPhotoBytes) throw new Error("Each photo must be 6 MB or smaller.");
      clearAttachments();
      setPhotos([{
        uri: item.uri,
        bytes,
        mime: item.mimeType || "image/jpeg",
        fileName: item.fileName || "photo.jpg",
        width: item.width,
        height: item.height,
      }]);
      setEditorOpen(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("mediaComposer.couldNotUseThat"));
    }
  }

  async function recordVideo() {
    setMenuOpen(false);
    setError("");
    const result = await withExternalActivity(async () => {
      const camera = await ImagePicker.requestCameraPermissionsAsync();
      const microphone = await requestRecordingPermissionsAsync();
      if (!camera.granted || !microphone.granted) return null;
      return ImagePicker.launchCameraAsync({
        mediaTypes: ["videos"],
        videoMaxDuration: maxVideoDurationSeconds,
        quality: 1,
      });
    });
    if (!result) {
      setError(t("mediaComposer.cameraAndMicrophonePermission"));
      return;
    }
    if (result.canceled || !result.assets[0]) return;
    const item = result.assets[0];
    try {
      const bytes = await readUriBytes(item.uri);
      const duration = (item.duration ?? 0) > 1000 ? (item.duration ?? 0) / 1000 : (item.duration ?? 0);
      if (!duration || duration > maxVideoDurationSeconds) {
        throw new Error(`Videos must be ${maxVideoDurationSeconds} seconds or shorter.`);
      }
      if (bytes.byteLength + 16 > maxEncryptedVideoBytes) {
        throw new Error("This video is too large to send encrypted. Try a shorter clip.");
      }
      clearAttachments();
      setVideo({
        uri: item.uri,
        bytes,
        mime: item.mimeType || "video/mp4",
        fileName: item.fileName || "video.mp4",
        duration,
      });
      try {
        const thumb = await VideoThumbnails.getThumbnailAsync(item.uri, { time: 0, quality: 0.6 });
        setVideoPoster(thumb.uri);
      } catch {
        setVideoPoster(null);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("mediaComposer.couldNotUseThat2"));
    }
  }

  async function pickDocument() {
    setMenuOpen(false);
    setError("");
    try {
      const result = await withExternalActivity(() => DocumentPicker.getDocumentAsync({
        multiple: false,
        copyToCacheDirectory: true,
        // Any type: the extension and the file contents are checked right after (sanitizeAttachmentName, prepareNativeFileAttachment).
        type: "*/*",
      }));
      if (result.canceled || !result.assets[0]) return;
      const item = result.assets[0];
      if (!item.size || item.size > maxFileAttachmentBytes) {
        throw new Error("Files must be non-empty and 450 MB or smaller.");
      }
      sanitizeAttachmentName(item.name);
      setPreparingFile(true);
      clearAttachments();
      const bytes = await readUriBytes(item.uri);
      const encrypted = await prepareNativeFileAttachment(bytes, item.name);
      setFile(encrypted);
      setFilePlain({ name: item.name, mime: item.mimeType || "application/octet-stream", bytes });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("mediaComposer.theSelectedFileCould"));
    } finally {
      setPreparingFile(false);
    }
  }

  async function submit() {
    if (busy || !canSend || overLimitBy(draftRef.current.length) > 0) return;
    setSending(true);
    setError("");
    try {
      let plaintext: string;
      const caption = draft.trim();
      if (selectedReplyIds.length > 0 && hasAttachment) {
        throw new Error("Send the reply or the attachment separately.");
      }
      if (photos.length > 1) {
        plaintext = await prepareNativeChatMediaPlaintext(conversationId, {
          kind: "album",
          assets: photos,
          caption,
        });
      } else if (photos.length === 1 && photos[0]) {
        plaintext = await prepareNativeChatMediaPlaintext(conversationId, {
          kind: "photo",
          asset: photos[0],
          caption,
        });
      } else if (video) {
        plaintext = await prepareNativeChatMediaPlaintext(conversationId, {
          kind: "video",
          asset: video,
          caption,
        });
      } else if (voice) {
        plaintext = await prepareNativeChatMediaPlaintext(conversationId, {
          kind: "voice",
          asset: voice.asset,
          duration: voice.duration,
          wave: voice.wave,
          caption,
        });
      } else if (file) {
        plaintext = await prepareNativeChatMediaPlaintext(conversationId, {
          kind: "file",
          attachment: file,
          caption,
        });
      } else if (selectedReplyIds.length > 0) {
        if (hasAttachment) throw new Error("Send the reply or the attachment separately.");
        await assertOutgoingLinksSafe(caption);
        plaintext = encodeMultiQuote(messages, selectedReplyIds, caption, (message) => {
          if (message.fromMe) return undefined;
          return memberLabel(members.find((member) => member.userId === message.senderUserId), "Member");
        });
      } else {
        if (!caption) return;
        await assertOutgoingLinksSafe(caption);
        const ready = linkPreview?.status === "ready" && linkPreview.preview && linkPreview.url === firstLink(caption) ? linkPreview.preview : null;
        plaintext = ready ? attachLinkPreview(caption, ready) : caption;
      }
      await onSendPlaintext(plaintext);
      setDraft("");
      clearAttachments();
      onSelectingChange(false);
      selectedReplyIds.forEach((id) => onRemoveReply(id));
      setMenuOpen(false);
      setEmojiOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("mediaComposer.couldNotSendThe"));
    } finally {
      setSending(false);
    }
  }

  async function sendRecordedVoice(note: RecordedVoiceNote) {
    setSending(true);
    setError("");
    try {
      const plaintext = await prepareNativeChatMediaPlaintext(conversationId, {
        kind: "voice",
        asset: note.asset,
        duration: note.duration,
        wave: note.wave,
        caption: draft.trim(),
      });
      await onSendPlaintext(plaintext);
      setDraft("");
      clearAttachments();
      onSelectingChange(false);
      selectedReplyIds.forEach((id) => onRemoveReply(id));
    } catch (cause) {
      setVoice(note);
      setError(cause instanceof Error ? cause.message : t("mediaComposer.couldNotSendThe2"));
    } finally {
      setSending(false);
    }
  }

  // The composer bar is always glass now; the input pill keeps its floating-theme glass look.
  const chrome = useChromeTheme();
  const glass = chrome === "floating" && !readGeneratedTheme();

  async function shareLocation() {
    setMenuOpen(false);
    setError("");
    try {
      const services = await Location.hasServicesEnabledAsync();
      if (!services) throw new Error("Turn on location services, then try again.");
      const existing = await Location.getForegroundPermissionsAsync();
      const permission = existing.granted ? existing : await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        throw new Error(
          permission.canAskAgain === false
            ? "Location is blocked for Sophia. Enable it in system settings, then try again."
            : "Allow location access when prompted so you can share where you are.",
        );
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      const lat = Number(position.coords.latitude.toFixed(6));
      const lon = Number(position.coords.longitude.toFixed(6));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        throw new Error("The device returned an invalid location.");
      }
      const accuracy = position.coords.accuracy;
      const altitude = position.coords.altitude;
      const plaintext = encodeLocationPayload({
        lat,
        lon,
        ...(typeof accuracy === "number" && Number.isFinite(accuracy) && accuracy > 0
          ? { accuracy: Math.min(accuracy, 100_000) }
          : {}),
        ...(typeof altitude === "number" && Number.isFinite(altitude)
          ? { altitude }
          : {}),
        name: "Shared location",
        sharedAt: new Date(position.timestamp || Date.now()).toISOString(),
      });
      setSending(true);
      await onSendPlaintext(plaintext);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("mediaComposer.couldNotShareYour"));
    } finally {
      setSending(false);
    }
  }

  async function shareContact() {
    setMenuOpen(false);
    setError("");
    try {
      const permission = await Contacts.requestPermissionsAsync();
      if (!permission.granted) throw new Error("Contacts permission is required to share a contact.");
      const contact = await Contacts.Contact.presentPicker();
      if (!contact) return;
      const details = await contact.getDetails([
        Contacts.ContactField.FULL_NAME,
        Contacts.ContactField.GIVEN_NAME,
        Contacts.ContactField.FAMILY_NAME,
        Contacts.ContactField.PHONES,
        Contacts.ContactField.EMAILS,
      ]);
      const name = details.fullName?.trim() || [details.givenName, details.familyName].filter(Boolean).join(" ") || "Contact";
      const phone = details.phones?.find((item) => item.number)?.number;
      const email = details.emails?.find((item) => item.address)?.address;
      const lines = ["Contact", name, phone, email].filter((line): line is string => Boolean(line && line.trim()));
      setSending(true);
      await onSendPlaintext(lines.join("\n"));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("mediaComposer.couldNotShareThat"));
    } finally {
      setSending(false);
    }
  }

  return (
    <View style={[styles.wrap, styles.glassWrap]}>
      <ChatGlassBackdrop edge="top" variant={1} />
      {selectingReplies ? (
        <View style={styles.replyBanner}>
          <Text style={styles.replyBannerText}>{t("mediaComposer.longPressMessagesTo")}{" "}{maxReplyRefs}{t("mediaComposer.swipeLeftToAdd")}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t("mediaComposer.finishSelectingReplies")} onPress={() => onSelectingChange(false)}>
            <Text style={styles.clear}>{t("dateTimePicker.done")}</Text>
          </Pressable>
        </View>
      ) : null}

      {replyPreview.length > 0 ? (
        <View style={styles.quoteStack} accessibilityLabel={t("mediaComposer.quotedMessages")}>
          {replyPreview.map((message) => (
            <View key={message.id} style={styles.quoteCard}>
              <View style={styles.quoteMark} />
              <Text style={styles.quoteText} numberOfLines={2}>
                {message.fromMe ? t("app.you") : t("chatInfo.member")} · {messagePreviewText(message.plaintext)}
              </Text>
              <Pressable accessibilityRole="button" accessibilityLabel={t("mediaComposer.removeQuotedMessage")} onPress={() => onRemoveReply(message.id)} style={styles.removeBtn}>
                <Ionicons name="close" size={16} color={colors.muted} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      {hasAttachment ? (
        <View style={styles.attachmentCard}>
          {photos.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photoRow}>
              {photos.map((photo) => (
                <Image key={photo.uri} source={{ uri: photo.uri }} style={styles.thumb} />
              ))}
            </ScrollView>
          ) : video ? (
            <View style={styles.videoPreview}>
              {videoPoster ? <Image source={{ uri: videoPoster }} style={styles.thumb} /> : null}
              <Text style={styles.attachmentLabel} numberOfLines={1}>{video.fileName || t("mediaComposer.video")} · {Math.round(video.duration || 0)}s</Text>
            </View>
          ) : voice ? (
            <Text style={styles.attachmentLabel}>{t("mediaComposer.voiceNote")}{" "}{Math.floor(voice.duration)}s</Text>
          ) : file ? (
            <Text style={styles.attachmentLabel} numberOfLines={1}>{file.name}</Text>
          ) : null}
          {file && filePlain ? (
            <Pressable accessibilityRole="button" accessibilityLabel={docText(appLocale(), "previewFile")} disabled={busy} onPress={() => setFilePreviewOpen(true)} style={styles.editBtn}>
              <Text style={styles.editText}>{docText(appLocale(), "preview")}</Text>
            </Pressable>
          ) : null}
          {photos.length === 1 ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("mediaComposer.editPhoto")} disabled={busy} onPress={() => setEditorOpen(true)} style={styles.editBtn}>
              <Text style={styles.editText}>{t("mediaComposer.edit")}</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel={t("mediaComposer.removeAttachment")} disabled={busy} onPress={clearAttachments} style={styles.removeBtn}>
            <Ionicons name="close" size={16} color={colors.muted} />
          </Pressable>
        </View>
      ) : null}

      {filePreviewOpen && filePlain ? (
        <DocViewerModal
          visible
          name={filePlain.name}
          mime={filePlain.mime}
          size={filePlain.bytes.length}
          load={async () => filePlain.bytes}
          onClose={() => setFilePreviewOpen(false)}
        />
      ) : null}

      <EmojiPickerPanel open={emojiOpen} onPick={insertEmoji} onBackspace={deleteBackward} />

      <AttachmentSheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        actions={[
          { icon: "camera", label: t("callSession.camera"), color: "#4C1D95", onPress: () => void capturePhoto() },
          { icon: "images", label: t("mediaComposer.gallery"), color: "#155E75", onPress: () => void pickPhotos() },
          { icon: "videocam", label: t("mediaComposer.video"), color: "#9D174D", onPress: () => void recordVideo() },
          { icon: "document-text", label: t("mediaComposer.file"), color: "#92400E", onPress: () => void pickDocument() },
          { icon: "location", label: t("mediaComposer.location"), color: "#065F46", onPress: () => void shareLocation() },
          { icon: "person", label: t("mediaComposer.contact"), color: "#5B21B6", onPress: () => void shareContact() },
          { icon: "brush", label: t("mediaComposer.sketch3d"), color: "#7C3AED", onPress: () => { setMenuOpen(false); setSketchOpen(true); } },
          { icon: "construct", label: t("mediaComposer.studioApp"), color: "#0891B2", onPress: () => { setMenuOpen(false); setStudioPickerOpen(true); } },
          { icon: "cube", label: t("livingStudio.miniApp"), color: "#0E7490", onPress: () => { setMenuOpen(false); setAppPickerOpen(true); } },
          { icon: "git-compare", label: t("mediaComposer.agentDeal"), color: "#155E75", onPress: () => { setMenuOpen(false); setDealOpen(true); } },
          { icon: "search", label: t("mediaComposer.dealRoom"), color: "#0F766E", onPress: () => { setMenuOpen(false); setRoomOpen(true); } },
          { icon: "people", label: t("mediaComposer.groupPlan"), color: "#6D28D9", onPress: () => { setMenuOpen(false); setPlanOpen(true); } },
          { icon: "stats-chart", label: t("chatExtras.poll"), color: "#B45309", onPress: () => { setMenuOpen(false); setPollOpen(true); } },
          { icon: "flash", label: t("activity.launch"), color: "#0F766E", onPress: () => { setMenuOpen(false); setActivityOpen(true); } },
        ]}
      />
      <ActivityLauncher open={activityOpen} conversationId={conversationId} onClose={() => setActivityOpen(false)} onSend={onSendPlaintext} />

      <PollComposerSheet open={pollOpen} onClose={() => setPollOpen(false)} onSend={onSendPlaintext} />
      <NewRoomSheet open={roomOpen} conversationId={conversationId} onClose={() => setRoomOpen(false)} />
      <NewGroupPlanSheet open={planOpen} conversationId={conversationId} onClose={() => setPlanOpen(false)} />
      <NewDealSheet open={dealOpen} conversationId={conversationId} onClose={() => setDealOpen(false)} />
      <StudioAppPicker open={studioPickerOpen} conversationId={conversationId} onClose={() => setStudioPickerOpen(false)} onSend={(plaintext) => { void onSendPlaintext(plaintext); }} />
      <SketchComposer open={sketchOpen} conversationId={conversationId} onClose={() => setSketchOpen(false)} onSend={onSendPlaintext} />
      <MiniAppPicker open={appPickerOpen} onClose={() => setAppPickerOpen(false)} onPick={(app) => { void nativeMiniAppPlaintext(conversationId, app).then(onSendPlaintext).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : t("mediaComposer.couldNotSendThe3"))); }} />

      <MentionSuggestions members={mentionMatches} onPick={(member) => {
        if (mention) applyEdit(insertMention(draftRef.current, mention, selectionRef.current.start, member.username));
      }} />
      {conversationType !== "GROUP" ? <ScheduledTray conversationId={conversationId} refreshKey={scheduledRefresh} onEdit={(row) => { setScheduleEditing(row); setScheduleText(row.plaintext ?? ""); setScheduleOpen(true); }} /> : null}
      <ScheduleSheet open={scheduleOpen} conversationId={conversationId} initialText={scheduleText} editing={scheduleEditing} onClose={() => setScheduleOpen(false)} onDone={() => {
        setScheduleOpen(false);
        if (!scheduleEditing) { setDraft(""); draftRef.current = ""; setLinkPreview(null); }
        setScheduleEditing(null);
        setScheduledRefresh((n) => n + 1);
      }} />
      {!hasAttachment && !selectedReplyIds.length ? <ComposerLinkPreview state={linkPreview} onRemove={() => { if (linkPreview) dismissedLink.current = linkPreview.url; setLinkPreview(null); }} /> : null}
      <View style={[styles.composer, glass && styles.composerGlass, overLimit > 0 && styles.composerOver]}>
        {recording && recordingLocked ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("voiceRecorder.discardTheLockedRecording")}
            onPress={() => voiceRef.current?.cancel()}
            hitSlop={6}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.6 }]}
          >
            <Ionicons name="trash-outline" size={21} color={colors.red} />
          </Pressable>
        ) : recording ? null : (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("mediaComposer.attachPhotoVideoOr")}
              disabled={busy || hasAttachment}
              onPress={() => {
                setEmojiOpen(false);
                setMenuOpen((open) => !open);
                void Haptics.selectionAsync().catch(() => undefined);
              }}
              hitSlop={compact ? 4 : 0}
              style={[styles.iconBtn, compact && styles.iconBtnCompact, (busy || hasAttachment) && styles.disabled]}
            >
              <Ionicons name={compact ? "add" : "attach"} size={22} color={colors.muted} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={emojiOpen ? t("mediaComposer.closeEmojiPicker") : t("mediaComposer.openEmojiPicker")}
              disabled={!joined || sending}
              onPress={() => {
                setMenuOpen(false);
                if (emojiOpen) {
                  setEmojiOpen(false);
                  inputRef.current?.focus();
                } else {
                  setEmojiOpen(true);
                }
              }}
              hitSlop={compact ? 4 : 0}
              style={[styles.iconBtn, compact && styles.iconBtnCompact, (!joined || sending) && styles.disabled]}
            >
              <Ionicons name={emojiOpen ? "keypad-outline" : "happy-outline"} size={compact ? 21 : 22} color={emojiOpen ? colors.purple : colors.muted} />
            </Pressable>
          </>
        )}
        {recording && recordingPreview ? (
          <VoiceRecordingBar preview={recordingPreview} />
        ) : (
          <TextInput
            ref={inputRef}
            value={draft}
            selection={forcedSelection ?? undefined}
            onFocus={() => setEmojiOpen(false)}
            onSelectionChange={(event) => {
              const next = event.nativeEvent.selection;
              selectionRef.current = next;
              setSelection(next);
              if (forcedSelection) setForcedSelection(null);
            }}
            onChangeText={(value) => {
              draftRef.current = value;
              setDraft(value);
              if (forcedSelection) setForcedSelection(null);
              if (conversationType === "GROUP" && value.trim()) sendGroupTyping(conversationId);
            }}
            placeholder={
              hasAttachment
                ? t("mediaComposer.addACaption")
                : selectedReplyIds.length
                  ? `Reply to ${selectedReplyIds.length}…`
                  : placeholder
            }
            placeholderTextColor={glass ? "#C5D0EA" : colors.muted}
            multiline
            editable={!sending && joined && !recording}
            textAlignVertical="center"
            style={[styles.input, compact && styles.inputCompact, glass && { color: "#F4F7FF" }, directionStyle(draft || placeholder || "", I18nManager.isRTL)]}
            accessibilityLabel={t("mediaComposer.message")}
          />
        )}
        {recording && recordingLocked ? (
          <Animated.View entering={ZoomIn.duration(160)}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("voiceRecorder.sendTheLockedVoice")}
              onPress={() => voiceRef.current?.send()}
              style={({ pressed }) => [styles.sendButton, styles.roundButton, pressed && { opacity: 0.85 }]}
            >
              <Ionicons name="arrow-up" size={20} color={sendInk} />
            </Pressable>
          </Animated.View>
        ) : canSend && !recording ? (
          <Animated.View entering={ZoomIn.duration(160)} exiting={ZoomOut.duration(120)}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={selectedReplyIds.length ? t("mediaComposer.sendReply") : t("mediaComposer.sendMessage")}
              disabled={busy || overLimit > 0}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                playUi("send");
                void submit();
              }}
              delayLongPress={350}
              onLongPress={conversationType !== "GROUP" && !hasAttachment && !selectedReplyIds.length && draft.trim() && overLimit === 0 ? () => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
                const caption = draft.trim();
                const ready = linkPreview?.status === "ready" && linkPreview.preview && linkPreview.url === firstLink(caption) ? linkPreview.preview : null;
                setScheduleText(ready ? attachLinkPreview(caption, ready) : caption);
                setScheduleEditing(null);
                setScheduleOpen(true);
              } : undefined}
              style={[styles.sendButton, styles.roundButton, (busy || overLimit > 0) && styles.sendDisabled]}
            >
              {sending ? <ActivityIndicator color={sendInk} size="small" /> : <Ionicons name="arrow-up" size={20} color={sendInk} />}
            </Pressable>
          </Animated.View>
        ) : null}
        {/* The mic stays mounted through the whole hold so the slide gesture is never cut off. */}
        <View style={canSend || (recording && recordingLocked) ? styles.hiddenSlot : null} pointerEvents={canSend || (recording && recordingLocked) ? "none" : "auto"}>
          <NativeVoiceRecorder
            ref={voiceRef}
            disabled={disabled || sending || preparingFile || !joined || hasAttachment || selectedReplyIds.length > 0}
            onRecorded={(note) => { void sendRecordedVoice(note); }}
            onError={setError}
            onRecordingChange={setRecording}
            onPreview={setRecordingPreview}
            onLockedChange={setRecordingLocked}
          />
        </View>
      </View>

      {selectingReplies ? (
        <ScrollView style={styles.replyList} nestedScrollEnabled>
          {messages.map((message) => {
            const selected = selectedReplyIds.includes(message.id);
            return (
              <Pressable
                key={message.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={t("mediaComposer.includeInReply")}
                disabled={!selected && selectedReplyIds.length >= maxReplyRefs}
                onPress={() => onToggleReply(message.id)}
                style={styles.replyRow}
              >
                <View style={[styles.checkbox, selected && styles.checkboxOn]} />
                <Text style={styles.replyRowText} numberOfLines={2}>
                  {message.fromMe ? t("app.you") : t("chatInfo.member")} · {messagePreviewText(message.plaintext)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {overLimit > 0 ? (
        <View style={styles.limitWarning} accessibilityLiveRegion="polite">
          <Ionicons name="alert-circle-outline" size={13} color={colors.red} />
          <Text style={[styles.limitWarningText, { color: colors.red }]}>{t("mediaComposer.overLimit", { count: overLimit, limit: MESSAGE_CHAR_LIMIT })}</Text>
        </View>
      ) : null}
      {sending ? <Text style={styles.status}>{t("mediaComposer.encryptingAndSending")}</Text> : null}
      {!!error && <Text style={styles.error}>{error}</Text>}

      {editorOpen && photos[0] ? (
        <NativePhotoEditor
          asset={photos[0]}
          onCancel={() => {
            setEditorOpen(false);
            setPhotos([]);
          }}
          onSave={(asset, overlayCaption) => {
            setPhotos([asset]);
            setEditorOpen(false);
            if (overlayCaption && !draft.trim()) setDraft(overlayCaption);
          }}
        />
      ) : null}
    </View>
  );
}

function makeStyles(C: Palette) {
  return StyleSheet.create({
  wrap: {
    paddingTop: 9,
    paddingHorizontal: 12,
    paddingBottom: 9,
    // Same surface as the app header, so the bar and header read as one chrome.
    backgroundColor: C.bg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
    gap: 8,
  },
  glassWrap: {
    overflow: "hidden",
    // The glass backdrop draws the blur, tint and hairline.
    backgroundColor: "transparent",
    borderTopWidth: 0,
  },
  toolbar: { flexDirection: "row", alignItems: "center", gap: 10 },
  chip: {
    minHeight: 30,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.line,
    justifyContent: "center",
    backgroundColor: C.bg,
  },
  chipActive: { backgroundColor: C.purple, borderColor: C.purple },
  chipText: { color: C.ink, fontSize: 12, fontWeight: "600" },
  chipTextActive: { color: C.mineInk },
  quoteStack: { gap: 6 },
  quoteCard: {
    minHeight: 40,
    borderRadius: 12,
    backgroundColor: C.lilac,
    paddingStart: 8,
    paddingEnd: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  quoteMark: { width: 3, alignSelf: "stretch", borderRadius: 2, backgroundColor: C.purple },
  quoteText: { flex: 1, color: C.ink, fontSize: 12, lineHeight: 16 },
  videoPreview: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  replyCount: { color: C.purple, fontSize: 12, fontWeight: "600" },
  replyBanner: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: withAlpha(C.purple, 0.3),
    backgroundColor: C.lilac,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  replyBannerText: { flex: 1, color: C.ink, fontSize: 12, lineHeight: 16 },
  clear: { color: C.purple, fontSize: 12, fontWeight: "700" },
  attachmentCard: {
    minHeight: 64,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.bg,
    padding: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  photoRow: { gap: 6, alignItems: "center" },
  thumb: { width: 52, height: 52, borderRadius: 10 },
  attachmentLabel: { flex: 1, color: C.muted, fontSize: 12 },
  editBtn: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, backgroundColor: C.paper, borderWidth: 1, borderColor: C.line },
  editText: { color: C.ink, fontSize: 12, fontWeight: "600" },
  removeBtn: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  menu: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.bg,
    overflow: "hidden",
  },
  menuItem: { paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  menuText: { color: C.ink, fontSize: 14 },
  composer: {
    minHeight: 50,
    maxHeight: 132,
    borderRadius: 25,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.line,
    paddingLeft: 4,
    paddingRight: 4,
    paddingVertical: 2,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 1,
  },
  iconBtn: { width: 40, height: 44, alignItems: "center", justifyContent: "center" },
  iconBtnCompact: { width: 30 },
  hiddenSlot: { display: "none" },
  roundButton: { borderRadius: 22 },
  composerGlass: { backgroundColor: "rgba(255, 255, 255, 0.08)", borderColor: "rgba(186, 230, 253, 0.28)" },
  composerOver: { borderColor: C.red },
  limitWarning: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingTop: 2 },
  limitWarningText: { fontSize: 12, fontWeight: "500" },
  disabled: { opacity: 0.42 },
  input: { flex: 1, minHeight: 44, maxHeight: 124, paddingTop: 12, paddingBottom: 11, paddingHorizontal: 6, color: C.ink, fontSize: 16, lineHeight: 21 },
  inputCompact: { paddingHorizontal: 4 },
  sendButton: {
    width: 44,
    height: 44,
    borderRadius: 15,
    backgroundColor: C.purple,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: withAlpha("#FFFFFF", 0.35),
    shadowColor: C.purple,
    shadowOpacity: 0.55,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
    elevation: 6,
  },
  sendDisabled: { opacity: 0.42 },
  replyList: { maxHeight: 160, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg },
  replyRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  checkbox: { width: 16, height: 16, borderRadius: 4, borderWidth: 1, borderColor: C.line, backgroundColor: C.paper },
  checkboxOn: { backgroundColor: C.purple, borderColor: C.purple },
  replyRowText: { flex: 1, color: C.muted, fontSize: 12, lineHeight: 16 },
  include: { color: C.faint, fontSize: 11 },
  footer: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 5 },
  footerText: { color: C.muted, fontSize: 10 },
  charCount: { color: C.faint, fontSize: 10, marginStart: "auto" },
  status: { color: C.muted, fontSize: 11, textAlign: "center" },
  error: { color: C.red, fontSize: 12, textAlign: "center" },
});
}

type SheetAction = {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  color: string;
  onPress: () => void;
};

function AttachmentSheet({ open, onClose, actions }: { open: boolean; onClose: () => void; actions: SheetAction[] }) {
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={sheetStyles.scrim} onPress={onClose} accessibilityLabel={t("mediaComposer.closeAttachments")} />
      <View style={sheetStyles.sheet}>
        <BlurView pointerEvents="none" intensity={48} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={sheetStyles.handle} />
        <Text style={sheetStyles.title}>{t("mediaComposer.attach")}</Text>
        <View style={sheetStyles.grid}>
          {actions.map((action) => (
            <Pressable key={action.label} accessibilityRole="button" accessibilityLabel={action.label} onPress={action.onPress} style={sheetStyles.cell}>
              <View style={[sheetStyles.icon, { backgroundColor: action.color, shadowColor: action.color }]}>
                <Ionicons name={action.icon} size={22} color="#F8FAFC" />
              </View>
              <Text style={sheetStyles.label}>{action.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </Modal>
  );
}

const sheetStyles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: "rgba(4, 6, 16, 0.46)" },
  sheet: {
    overflow: "hidden",
    borderTopStartRadius: 28,
    borderTopEndRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 28,
    backgroundColor: "rgba(10, 14, 28, 0.92)",
    borderTopWidth: 1,
    borderColor: "rgba(186, 230, 253, 0.28)",
  },
  handle: { alignSelf: "center", width: 42, height: 4, borderRadius: 99, backgroundColor: "rgba(244,247,255,0.35)", marginBottom: 14 },
  title: { color: "#F4F7FF", fontSize: 16, fontWeight: "700", marginBottom: 16 },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  cell: { width: "33.33%", alignItems: "center", gap: 8, paddingVertical: 10 },
  icon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    shadowOpacity: 0.45,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
  },
  label: { color: "#F4F7FF", fontSize: 12, fontWeight: "600" },
});
