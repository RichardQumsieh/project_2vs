import { BlurView } from "expo-blur";
import { GlassOrbs, useChatHeaderInset } from "./chat-glass";
import { isPinned, notePinsFrame, type PinDuration } from "./chat-pins";
import { PinDurationSheet, PinnedMessagesBar, useChatPins } from "./pinned-messages";
import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { KeyboardStickyView, useKeyboardState } from "react-native-keyboard-controller";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import * as Haptics from "expo-haptics";
import type { LocalMessage } from "../../frontend/lib/crypto/types";
import { b64ToBytes } from "../../frontend/lib/crypto/bytes";
import { openGroupRecord, sealGroupRecord } from "../../frontend/lib/crypto/group-store";
import { listMembers } from "../../frontend/lib/crypto/group-mls";
import { memberColor, memberInitials, memberLabel, readByLabel, readersOfMessage, typingLabel } from "../../frontend/lib/group-presentation";
import { ackGroupDeliveries, mlsHistoryCursor, queueGroupMessage, queueMemberRemoval, queueSelfRemoval, syncGroup, type GroupWireBlob } from "../../frontend/lib/group-runtime";
import { attachTypingSocket, noteGroupTyping, subscribeGroupTyping } from "../../frontend/lib/group-typing-client";
import {
  applyRemoteMessageDeletion,
  archiveGroupMessages,
  acknowledgeArchiveRecoveryCode,
  bootstrapDevice,
  conversationPlaintext,
  currentDeviceId,
  currentSigningMaterial,
  currentUserId,
  currentVaultKey,
  encryptOutgoing,
  ingestWireMessages,
  invalidateConversationRouting,
  isUnlocked,
  lockDevice,
  storeSentMessage,
  syncConversationMessageDeletions,
  syncConversationRecoveryHistory,
} from "../../frontend/lib/session";
import {
  deleteLocalMessages,
  deletePendingDirectSend,
  listPendingDirectSends,
  loadSealedGroup,
  loadWireCursor,
  saveLocalMessage,
  savePendingDirectSend,
  saveSealedGroup,
  saveWireCursor,
  type PendingDirectSend,
} from "../../frontend/lib/idb";
import { api, openSignalingSocket, setApiCookie, type Conversation } from "./api";
import { registerCallLogSender, takeQueuedCallLogs } from "./call-log-bridge";
import { GroupCallBanner } from "./group-call-banner";
import { consumeQuickReply } from "../../frontend/lib/notifications/reply-store";
import { appLocale, t } from "./i18n";
import { canEdit, encodeEdit, encodeReaction, encodeVote, foldThread, isExtrasPlaintext, isPollPlaintext, messageKey, nextReaction, type PollTally, type ReactionSummary } from "../../frontend/lib/chat-extras";
import { assistantVisibleText } from "../../frontend/lib/chat-payload";
import { catchUpLines, catchUpMessages, catchUpMinimum } from "./chat-extras-model";
import { chatAssistApi, hasCloudConsent, isConsentRequired, noteCloudConsentGranted, translateCached } from "./chat-assist-api";
import { AssistConsentSheet, CatchUpPill, CatchUpSheet, EditMessageSheet, type CatchUpState } from "./chat-extras-sheets";
import { type TranslationState } from "./chat-extras-ui";
import { TranslationConfirmDialog } from "./translation-confirm";
import { DeleteMessageDialog, MessageFocusOverlay, type FocusAction, type MessageAnchor } from "./message-focus-overlay";
import { EmojiPickerSheet } from "./emoji-picker";
import { SmartTextMembers } from "./smart-text-view";
import { toggleStarred, useStarred } from "./chat-star-store";
import { AlbumGridSheet } from "./album-grid-sheet";
import { ChatMediaContext } from "./chat-media-context";
import { MediaViewerModal } from "./media-viewer-modal";
import { dataUrlToBytes, extractChatMediaItems, findGalleryIndex, type MediaGalleryItem } from "./media-viewer-model";
import { prepareNativeChatMediaPlaintext } from "./prepare-chat-media";
import { sweepDecryptedCache, wipeDecryptedCache } from "./media-cache";
import { ChatInfoScreen, type InfoTab } from "./chat-info";
import { GroupAvatar } from "./group-avatar";
import { systemTextFromPlaintext } from "./group-system-text";
import { onChatCommand, onChatInfoRequest } from "./chat-info-bridge";
import { ChatSearchBar } from "./chat-search-bar";
import { ChatBriefSheet, type BriefScope, type ChatBriefState } from "./chat-brief-sheet";
import { invalidateLocalSearchConversation, searchSingleConversation } from "./local-search";
import {
  createTranslationConfirmation,
  isAutoTranslateActiveForChat,
  isOnDeviceTranslateAvailable,
  languageDisplayName,
  translateMessageOnDevice,
  useAutoTranslateSettings,
  useModelDownloadState,
} from "./auto-translate";
import { chatLabel, parseReadChatRange } from "./sophia-client-tools";
import { HIGHLIGHT_MS, planJump } from "./chat-info-model";
import { MessageHighlight } from "./message-highlight";
import { encodeTogetherPayload, type TogetherChatPayload } from "../../frontend/lib/together-payload";
import { TogetherLiveBanner, TogetherSessionContext } from "./listen-together-card";
import { encodePlaylistPayload } from "../../frontend/lib/playlist-payload";
import {
  playlistsApi,
  playlistToTogetherQueue,
  type ChatPlaylist,
  type ChatPlaylistItemInput,
} from "./chat-playlists-client";
import { ChatPlaylistsContext } from "./playlist-chat-card";
import { ChatPlaylistsSheet } from "./chat-playlists-sheet";
import { AddToPlaylistSheet } from "./add-to-playlist-sheet";
import { sendTogetherFrame, togetherApi } from "./listen-together-client";
import { ListenTogetherModal } from "./listen-together-modal";
import { ListenTogetherPicker } from "./listen-together-picker";
import {
  computeClockSample,
  estimateServerClockOffsetMs,
  type ClockSample,
  type TogetherControlMode,
  type TogetherMedia,
  type TogetherQueueState,
  type TogetherReactionEvent,
  type TogetherSession,
} from "./listen-together-sync";
import { takeLivingShares } from "./living-store";
import { NativeMediaComposer } from "./media-composer";
import { screenColors } from "./theme-surface";
import { useBubbleStyle, useMobileTheme } from "./theme-provider";
import { ThemeWallpaper } from "./theme-wallpaper";
import { ChatWallpaperView } from "./chat-live-bg";
import type { ChatWallpaperChoice } from "./chat-live-bg-model";
import { getResolvedChatWallpaper, loadResolvedChatWallpaper, subscribeResolvedChatWallpaper } from "./chat-live-bg-store";
import { deleteScopes, type DeleteScope } from "./message-actions";
import { encodeImagePayload, encodeReplyPayload, encodeSystemPayload, encodeVideoPayload, encodeWaitingPayload, isSystemPlaintext, isWaitingPlaintext, messagePreviewText, parseChatPayload, type AlbumChatPayload } from "../../frontend/lib/chat-payload";
import { isStaleRoutingError } from "../../frontend/lib/conversation-routing";
import type { WireMessage } from "../../frontend/lib/crypto/types";
import {
  POLL_TICK_MS,
  cachedThread,
  createSerialQueue,
  isWireForDevice,
  optimisticMessage,
  reconnectDelay,
  rememberThread,
  sameMessageList,
  shouldPoll,
  type OptimisticSend,
} from "./thread-cache";
import { addReplyTarget, removeReplyTarget, toggleReplyTarget } from "./reply-selection";
import { SwipeableMessage } from "./swipeable-message";
import { registerThread, type ThreadSendStatus } from "./thread-bridge";
import { syncGroupCore } from "./group-sync";
import { ForwardSheet } from "./forward-sheet";
import { forwardKind } from "../../frontend/lib/forwarding";
import { arrivedIncoming, firstUnreadId, readThroughFor, tickFor } from "./receipts-model";
import { noteChatRead, requestInboxRefresh } from "./chat-events";
import { buildThreadRows, type ThreadRow } from "./thread-rows";
import { clearVisibleMessages, setVisibleMessages } from "./sketch-slots";
import { withAlpha } from "./color";
import { useColors, useThemedStyles, type Palette } from "./theme";
import { markQuest } from "./quest-store";
import { ActionButton, Input, Notice } from "./ui";

type Props = {
  conversation: Conversation;
  cookie: string;
  /** Inside the Avatar Studio mini window: the window itself avoids the keyboard. */
  embedded?: boolean;
};

type GroupStatus = {
  joined: boolean;
  error: string | null;
};

function friendlyError(error: unknown) {
  return error instanceof Error ? error.message : "Could not sync this conversation. Try again.";
}

function runtimeDiagnostic(error: unknown) {
  const detail = friendlyError(error);
  if (!detail.toLowerCase().includes("undefined is not a function")) return "";
  return error instanceof Error ? error.stack ?? `${error.name}: ${detail}` : detail;
}


/** Keep the previous object when a message's reactions or poll tally didn't change, so memoized rows stay put. */
function reuseEqual<T>(previous: Record<string, T>, next: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [key, value] of Object.entries(next)) {
    const old = previous[key];
    out[key] = old !== undefined && JSON.stringify(old) === JSON.stringify(value) ? old : value;
  }
  return out;
}

function mergeMessages(current: LocalMessage[], next: LocalMessage[]) {
  const merged = new Map(current.map((message) => [message.id, message]));
  for (const message of next) merged.set(message.id, message);
  return [...merged.values()].sort((left, right) =>
    left.createdAt === right.createdAt ? left.id.localeCompare(right.id) : left.createdAt.localeCompare(right.createdAt),
  );
}

export function NativeThread(props: Props) {
  const [groupMeta, setGroupMeta] = useState<{ id: string; title: string | null; description: string | null; photoUrl: string | null; members: Conversation["members"] } | null>(null);
  const refreshGroupMeta = useCallback(() => {
    if (props.conversation.type !== "GROUP") return;
    void api.conversations(props.cookie).then((result) => {
      const match = result.conversations.find((item) => item.id === props.conversation.id);
      if (match) setGroupMeta({ id: match.id, title: match.title ?? null, description: match.description ?? null, photoUrl: match.photoUrl ?? null, members: match.members });
    }).catch(() => undefined);
  }, [props.conversation.id, props.conversation.type, props.cookie]);
  useEffect(() => { refreshGroupMeta(); }, [refreshGroupMeta]);
  const conversation = groupMeta && groupMeta.id === props.conversation.id && props.conversation.type === "GROUP"
    ? { ...props.conversation, title: groupMeta.title, description: groupMeta.description, photoUrl: groupMeta.photoUrl, members: groupMeta.members ?? props.conversation.members }
    : props.conversation;
  return <NativeThreadBody conversation={conversation} cookie={props.cookie} embedded={props.embedded} onGroupMetaChanged={refreshGroupMeta} />;
}

function NativeThreadBody({ conversation, cookie, embedded = false, onGroupMetaChanged }: Props & { onGroupMetaChanged?: () => void }) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const mobileTheme = useMobileTheme();
  const screen = screenColors(mobileTheme.theme, mobileTheme.scheme);
  const wallpaper = mobileTheme.wallpaperFor(conversation.id);
  const [liveBg, setLiveBg] = useState<ChatWallpaperChoice | null>(() => getResolvedChatWallpaper(conversation.id));
  const [replySeed, setReplySeed] = useState<string | null>(null);
  const initiallyOpen = isUnlocked();
  const hasSession = useRef(initiallyOpen);
  const [locked, setLocked] = useState(!initiallyOpen);
  const [vaultPassword, setVaultPassword] = useState("");
  const [historyRecoveryInput, setHistoryRecoveryInput] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockStep, setUnlockStep] = useState("");
  const [unlockError, setUnlockError] = useState("");
  const [unlockDiagnostic, setUnlockDiagnostic] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [historyBusy, setHistoryBusy] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState("");
  // Paint the last messages we showed for this chat right away; SQLCipher + the server sync follow.
  const [messages, setMessages] = useState<LocalMessage[]>(() => cachedThread(conversation.id, isUnlocked()));
  const [pendingSends, setPendingSends] = useState<PendingDirectSend[]>([]);
  // Messages on screen before they're even encrypted (optimistic send).
  const [outgoing, setOutgoing] = useState<OptimisticSend[]>([]);
  const sendQueue = useRef(createSerialQueue()).current;
  const inflightSends = useRef(new Set<string>());
  const pendingCount = useRef(0);
  pendingCount.current = pendingSends.length;
  const socketOpen = useRef(false);
  const lastSyncAt = useRef(0);
  const [sendError, setSendError] = useState("");
  const [sendQueued, setSendQueued] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [groupStatus, setGroupStatus] = useState<GroupStatus | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [hasEarlier, setHasEarlier] = useState(false);
  const [replyIds, setReplyIds] = useState<string[]>([]);
  const [selectingReplies, setSelectingReplies] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LocalMessage | null>(null);
  const [menuMessage, setMenuMessage] = useState<LocalMessage | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<MessageAnchor | null>(null);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const [unreadBelow, setUnreadBelow] = useState(0);
  const [forwardSource, setForwardSource] = useState<{ conversationId: string; plaintext: string } | null>(null);
  const [viewerTarget, setViewerTarget] = useState<{ messageId: string; mediaId: string } | null>(null);
  const [albumSheetTarget, setAlbumSheetTarget] = useState<{ messageId: string; payload: AlbumChatPayload; fromMe: boolean } | null>(null);
  // One-to-one receipts (ticks), the read cursor this phone last reported, and the "New messages" divider.
  const [receipts, setReceipts] = useState(conversation.receipts ?? null);
  const lastReadSent = useRef<string | null>(conversation.receipts?.myReadAt ?? null);
  const [newMarker, setNewMarker] = useState<string | null>(null);
  const markerFrozen = useRef(false);
  const markerScrolled = useRef(false);
  const openSnapshot = useRef({
    readAt: conversation.type === "DIRECT"
      ? conversation.receipts?.myReadAt ?? null
      : conversation.members?.find((member) => member.userId === currentUserId())?.readCursor?.createdAt ?? null,
    unread: conversation.unreadCount ?? 0,
  });
  const refreshReceipts = useCallback(async () => {
    if (conversation.type !== "DIRECT") return;
    try {
      const result = await api.receipts(conversation.id);
      setReceipts(result.receipts);
    } catch {
      // Keep the last known ticks.
    }
  }, [conversation.id, conversation.type]);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [undo, setUndo] = useState<{ message: LocalMessage; scope: DeleteScope; pending: boolean } | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    setLiveBg(getResolvedChatWallpaper(conversation.id));
    void loadResolvedChatWallpaper(conversation.id).then((choice) => { if (alive) setLiveBg(choice); });
    const unsub = subscribeResolvedChatWallpaper(conversation.id, (choice) => { if (alive) setLiveBg(choice); });
    return () => { alive = false; unsub(); };
  }, [conversation.id]);
  const [infoTab, setInfoTab] = useState<InfoTab>("board");
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [typingNames, setTypingNames] = useState<string[]>([]);
  const [leftNotice, setLeftNotice] = useState("");
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listRef = useRef<FlatList<ThreadRow>>(null);
  // Which messages are on screen: Sketch → 3D cards only run their live 3D preview while visible.
  const visibleListId = useRef("thread-" + Math.random().toString(36).slice(2)).current;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 20, minimumViewTime: 120 }).current;
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: { item: unknown }[] }) => {
    setVisibleMessages(visibleListId, viewableItems.flatMap((token) => {
      const row = token.item as ThreadRow;
      return row.kind === "message" && row.message ? [row.message.id] : [];
    }));
  }).current;
  useEffect(() => () => clearVisibleMessages(visibleListId), [visibleListId]);
  const awayRef = useRef(false);
  const seenNewest = useRef<string | null>(null);
  const autoScroll = useRef(true);
  const refreshInFlight = useRef(false);
  const groupHistorySynced = useRef(new Set<string>());

  useEffect(() => { setApiCookie(cookie); }, [cookie]);
  useEffect(() => {
    setReplyIds([]);
    setSelectingReplies(false);
    setDeleteTarget(null);
    setMenuMessage(null);
    setHiddenIds([]);
    setUndo(null);
    setInfoOpen(false);
    setTypingNames([]);
    setLeftNotice("");
    setMessages(cachedThread(conversation.id, isUnlocked()));
    setPendingSends([]);
    setOutgoing([]);
    setAwayFromLatest(false);
    setUnreadBelow(0);
    seenNewest.current = null;
    setLocked(!isUnlocked());
  }, [conversation.id]);

  const myUserId = currentUserId();
  const rawMessages = useMemo(() => {
    const hidden = new Set(hiddenIds);
    const pending = pendingSends.map((send): LocalMessage => ({
      id: send.id,
      logicalMessageId: send.id,
      conversationId: send.conversationId,
      senderDeviceId: send.payload.senderDeviceId,
      senderUserId: myUserId ?? undefined,
      fromMe: true,
      plaintext: send.plaintext,
      createdAt: send.createdAt,
    }));
    const known = new Set([...messages.map((message) => message.id), ...pending.map((message) => message.id)]);
    const optimistic = outgoing
      .filter((send) => send.conversationId === conversation.id && !known.has(send.id))
      .map((send) => optimisticMessage(send, myUserId ?? undefined));
    const visible = mergeMessages(messages, [...pending, ...optimistic]).filter((message) => !hidden.has(message.id));
    if (conversation.type !== "GROUP" || !conversation.createdAt) return visible;
    if (visible.some((message) => isSystemPlaintext(message.plaintext) && message.plaintext.includes("\"created\""))) return visible;
    const admin = conversation.members?.find((member) => member.role === "ADMIN");
    return [{
      id: `created:${conversation.id}`,
      conversationId: conversation.id,
      senderDeviceId: "system",
      fromMe: false,
      plaintext: encodeSystemPayload({
        event: "created",
        actor: admin?.displayName?.trim() || admin?.username || "Someone",
        title: conversation.title ?? undefined,
      }),
      createdAt: conversation.createdAt,
    }, ...visible];
  }, [conversation, hiddenIds, messages, myUserId, outgoing, pendingSends]);

  // Reactions, edits and votes are encrypted messages too; fold them onto the message they change.
  const foldCache = useRef<{ reactions: Record<string, ReactionSummary[]>; polls: Record<string, PollTally> }>({ reactions: {}, polls: {} });
  const folded = useMemo(() => {
    const next = foldThread(rawMessages);
    const reactions = reuseEqual(foldCache.current.reactions, next.reactions);
    const polls = reuseEqual(foldCache.current.polls, next.polls);
    foldCache.current = { reactions, polls };
    return { ...next, reactions, polls };
  }, [rawMessages]);
  const displayMessages = folded.visible;

  const pendingIds = useMemo(
    () => new Set([...pendingSends.map((send) => send.id), ...outgoing.map((send) => send.id)]),
    [outgoing, pendingSends],
  );

  const refreshLocal = useCallback(async () => {
    const [recent, pending] = await Promise.all([
      conversationPlaintext(conversation.id, 100),
      listPendingDirectSends(conversation.id),
    ]);
    // Keep pages the user already loaded above the newest 100, and skip the state update (and a
    // full list re-render) when nothing changed, which is most polls.
    setMessages((current) => {
      const oldest = recent[0];
      const earlier = recent.length >= 100 && oldest
        ? current.filter((message) => message.createdAt < oldest.createdAt || (message.createdAt === oldest.createdAt && message.id < oldest.id))
        : [];
      const next = earlier.length ? mergeMessages(earlier, recent) : recent;
      if (sameMessageList(current, next)) return current;
      rememberThread(conversation.id, next);
      return next;
    });
    setPendingSends((current) => current.length === pending.length && current.every((item, index) => item.id === pending[index]?.id) ? current : pending);
    setHasEarlier(recent.length >= 100);
  }, [conversation.id]);

  const syncGroupConversation = useCallback(async () => {
    const { result, blobs } = await syncGroupCore(conversation);

    const latestBlob = blobs[blobs.length - 1]?.id;
    const joined = Boolean(result.record.session) && !result.selfRemoved;
    setGroupStatus({ joined, error: result.error });
    if (joined && latestBlob) await api.markGroupRead(conversation.id, latestBlob).catch(() => undefined);
    if (joined && !groupHistorySynced.current.has(conversation.id)) {
      try {
        await syncConversationRecoveryHistory();
        groupHistorySynced.current.add(conversation.id);
        await refreshLocal();
      } catch (error) {
        setHistoryError(friendlyError(error));
      }
    }
    return result;
  }, [conversation, refreshLocal]);

  // One sync at a time; a request that arrives mid-sync (a pushed frame, a group send) queues
  // exactly one follow-up instead of being dropped, so it never waits for the next poll.
  const doRefreshRef = useRef<() => Promise<void>>(async () => undefined);
  const refreshRun = useRef<Promise<void> | null>(null);
  const refreshQueued = useRef<Promise<void> | null>(null);
  const refreshRef = useRef<() => Promise<void>>(async () => undefined);
  const refreshConversation = useCallback((): Promise<void> => {
    if (!isUnlocked()) return Promise.resolve();
    if (refreshQueued.current) return refreshQueued.current;
    if (refreshRun.current) {
      const queued = refreshRun.current.then(() => {
        refreshQueued.current = null;
        return refreshRef.current();
      });
      refreshQueued.current = queued;
      return queued;
    }
    const run = doRefreshRef.current().finally(() => {
      if (refreshRun.current === run) refreshRun.current = null;
    });
    refreshRun.current = run;
    return run;
  }, []);
  refreshRef.current = refreshConversation;

  doRefreshRef.current = async () => {
    if (refreshInFlight.current || !isUnlocked()) return;
    refreshInFlight.current = true;
    try {
      if (conversation.type === "GROUP") {
        await syncGroupConversation();
      } else {
        await syncConversationMessageDeletions(conversation.id);
        let after = await loadWireCursor(conversation.id);
        for (let page = 0; page < 20; page += 1) {
          const { messages: wireMessages } = await api.messages(
            conversation.id,
            currentDeviceId(),
            undefined,
            !after,
            after,
            100,
          );
          if (!wireMessages.length) break;
          await ingestWireMessages(wireMessages);
          after = wireMessages[wireMessages.length - 1]?.id;
          if (after) await saveWireCursor(conversation.id, after);
          if (wireMessages.length < 100) break;
        }
      }
      await refreshLocal();
      lastSyncAt.current = Date.now();
      setSyncError("");
    } catch (error) {
      setSyncError(friendlyError(error));
      const diagnostic = runtimeDiagnostic(error);
      if (diagnostic) setUnlockDiagnostic(diagnostic);
    } finally {
      refreshInFlight.current = false;
    }
  };

  // Live updates over the WebSocket the server already pushes to (it used to be opened for group
  // typing only, so direct chats waited for the 5 s poll). A pushed envelope for this device is
  // decrypted and shown at once; polling drops to a slow safety net while the socket is up.
  const wsSocketRef = useRef<WebSocket | null>(null);
  const [togetherSession, setTogetherSession] = useState<TogetherSession | null>(null);
  const [togetherPickerOpen, setTogetherPickerOpen] = useState(false);
  const [togetherModalOpen, setTogetherModalOpen] = useState(false);
  const [togetherReactions, setTogetherReactions] = useState<TogetherReactionEvent[]>([]);
  const [togetherClockOffset, setTogetherClockOffset] = useState(0);
  const togetherClockSamplesRef = useRef<ClockSample[]>([]);
  const [chatPlaylists, setChatPlaylists] = useState<ChatPlaylist[]>([]);
  const [playlistsSheetOpen, setPlaylistsSheetOpen] = useState(false);
  const [playlistsInitialId, setPlaylistsInitialId] = useState<string | null>(null);
  const [addToPlaylistTrack, setAddToPlaylistTrack] = useState<ChatPlaylistItemInput | null>(null);

  const upsertPlaylist = useCallback((next: ChatPlaylist) => {
    setChatPlaylists((prev) => {
      const idx = prev.findIndex((p) => p.id === next.id);
      if (idx === -1) return [next, ...prev];
      const copy = [...prev];
      copy[idx] = next;
      return copy;
    });
  }, []);

  const removePlaylistLocal = useCallback((playlistId: string) => {
    setChatPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
  }, []);

  const refreshPlaylists = useCallback(async () => {
    try {
      const res = await playlistsApi.list(conversation.id);
      setChatPlaylists(res.playlists);
    } catch {
      // Ignore transient load errors
    }
  }, [conversation.id]);

  useEffect(() => {
    if (locked) return;
    void refreshPlaylists();
  }, [conversation.id, locked, refreshPlaylists]);

  const sharePlaylistCardToChat = useCallback(
    (playlist: ChatPlaylist) => {
      const card = encodePlaylistPayload({
        playlistId: playlist.id,
        name: playlist.name,
        trackCount: playlist.trackCount,
        coverArtworks: playlist.coverArtworks,
        creatorName: playlist.createdByName,
      });
      void sendRef.current(card).catch(() => undefined);
    },
    [],
  );

  const calibrateTogetherClock = useCallback(() => {
    const ws = wsSocketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    sendTogetherFrame(ws, { type: "together:ping", clientSentAt: Date.now() });
  }, []);

  const refreshTogetherSession = useCallback(async () => {
    try {
      const res = await togetherApi.getActive(conversation.id);
      setTogetherSession(res.session);
    } catch {
      // Ignore transient load errors
    }
  }, [conversation.id]);

  useEffect(() => {
    if (locked) return;
    void refreshTogetherSession();
  }, [conversation.id, locked, refreshTogetherSession]);

  const startTogetherSession = useCallback(
    async (media: TogetherMedia, controlMode: TogetherControlMode, queue?: TogetherQueueState) => {
      const res = await togetherApi.start(conversation.id, {
        media,
        controlMode,
        playing: true,
        ...(queue ? { queue } : {}),
      });
      setTogetherSession(res.session);
      setTogetherModalOpen(true);
      sendTogetherFrame(wsSocketRef.current, { type: "together:join", sessionId: res.session.id });
      calibrateTogetherClock();
      const me = conversation.members?.find((m) => m.userId === currentUserId());
      const hostName = me ? memberLabel(me) : undefined;
      const card = encodeTogetherPayload({
        sessionId: res.session.id,
        kind: media.kind,
        videoId: media.kind === "youtube" ? media.videoId : undefined,
        trackId: media.kind === "generated" ? media.trackId : undefined,
        title: media.title,
        artist: media.artist,
        artworkUrl: media.artworkUrl,
        durationMs: media.durationMs,
        hostName,
      });
      void sendRef.current(card).catch(() => undefined);
    },
    [calibrateTogetherClock, conversation.id, conversation.members],
  );

  const joinTogetherSession = useCallback(
    async (sessionId: string) => {
      try {
        const res = await togetherApi.join(sessionId);
        setTogetherSession(res.session);
        setTogetherModalOpen(true);
        sendTogetherFrame(wsSocketRef.current, { type: "together:join", sessionId });
        calibrateTogetherClock();
      } catch {
        Alert.alert(t("together.title"), t("together.joinFailed"));
        void refreshTogetherSession();
      }
    },
    [calibrateTogetherClock, refreshTogetherSession],
  );

  const leaveTogetherSession = useCallback(async (sessionId: string) => {
    setTogetherModalOpen(false);
    sendTogetherFrame(wsSocketRef.current, { type: "together:leave", sessionId });
    try {
      const res = await togetherApi.leave(sessionId);
      setTogetherSession(res.ended ? null : res.session);
    } catch {
      setTogetherSession(null);
    }
  }, []);

  const endTogetherSession = useCallback(async (sessionId: string) => {
    setTogetherModalOpen(false);
    sendTogetherFrame(wsSocketRef.current, { type: "together:end", sessionId });
    try {
      await togetherApi.end(sessionId);
    } catch {
      // Ignore if already ended
    }
    setTogetherSession(null);
  }, []);

  const restartTogetherFromCard = useCallback(
    (card: TogetherChatPayload) => {
      const media: TogetherMedia | null =
        card.kind === "youtube" && card.videoId
          ? {
              kind: "youtube",
              videoId: card.videoId,
              title: card.title,
              artist: card.artist,
              artworkUrl: card.artworkUrl,
              durationMs: card.durationMs,
            }
          : card.kind === "generated" && card.trackId
            ? {
                kind: "generated",
                trackId: card.trackId,
                title: card.title,
                artist: card.artist,
                artworkUrl: card.artworkUrl,
                durationMs: card.durationMs,
              }
            : null;
      if (!media) {
        setTogetherPickerOpen(true);
        return;
      }
      void startTogetherSession(media, "host-only").catch(() => {
        Alert.alert(t("together.title"), t("together.startFailed"));
      });
    },
    [startTogetherSession],
  );

  const onFrameRef = useRef<(raw: string) => void>(() => undefined);
  onFrameRef.current = (raw) => {
    let payload: {
      type?: string;
      conversationId?: string;
      userId?: string;
      message?: WireMessage;
      logicalMessageId?: string;
      messageRecordIds?: string[];
    };
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }
    if (payload.type === "together:pong") {
      const rawPong = payload as unknown as { clientSentAt?: number; serverNow?: number };
      if (typeof rawPong.clientSentAt === "number" && typeof rawPong.serverNow === "number") {
        const sample = computeClockSample(rawPong.clientSentAt, Date.now(), rawPong.serverNow);
        togetherClockSamplesRef.current = [...togetherClockSamplesRef.current.slice(-7), sample];
        setTogetherClockOffset(estimateServerClockOffsetMs(togetherClockSamplesRef.current));
      }
      return;
    }
    if (payload.type === "together:state" && payload.conversationId === conversation.id) {
      const rawState = payload as unknown as { session?: TogetherSession };
      if (rawState.session) setTogetherSession(rawState.session);
      return;
    }
    if (payload.type === "together:ended" && payload.conversationId === conversation.id) {
      setTogetherSession(null);
      setTogetherModalOpen(false);
      return;
    }
    if (notePinsFrame(payload)) return;
    if (payload.type === "playlist:updated" && payload.conversationId === conversation.id) {
      const rawPl = payload as unknown as { playlist?: ChatPlaylist };
      if (rawPl.playlist) upsertPlaylist(rawPl.playlist);
      return;
    }
    if (payload.type === "playlist:deleted" && payload.conversationId === conversation.id) {
      const rawDel = payload as unknown as { playlistId?: string };
      if (rawDel.playlistId) removePlaylistLocal(rawDel.playlistId);
      return;
    }
    if (payload.type === "together:reaction" && payload.conversationId === conversation.id) {
      const rawReact = payload as unknown as TogetherReactionEvent;
      if (rawReact.id && rawReact.emoji) {
        setTogetherReactions((prev) => [...prev.slice(-14), rawReact]);
      }
      return;
    }
    if (payload.type === "group_typing") {
      if (payload.conversationId && payload.userId) noteGroupTyping({ conversationId: payload.conversationId, userId: payload.userId });
      return;
    }
    if (payload.conversationId !== conversation.id || !isUnlocked()) return;
    if (payload.type === "message" && conversation.type === "DIRECT" && payload.message) {
      let deviceId: string;
      try {
        deviceId = currentDeviceId();
      } catch {
        return;
      }
      if (!isWireForDevice(payload.message, deviceId)) return;
      void ingestWireMessages([payload.message])
        .then((decrypted) => (decrypted.length ? refreshLocal() : undefined))
        .catch(() => refreshConversation());
    } else if (payload.type === "message_deleted" && payload.logicalMessageId) {
      void applyRemoteMessageDeletion(payload.conversationId, payload.logicalMessageId, payload.messageRecordIds ?? [])
        .then(() => refreshLocal())
        .catch(() => undefined);
    } else if (payload.type === "receipt") {
      void refreshReceipts();
    } else if (payload.type === "group_mls") {
      void refreshConversation();
      onGroupMetaChanged?.();
    }
  };

  useEffect(() => {
    if (locked) return;
    let stopped = false;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let connectedBefore = false;
    const group = conversation.type === "GROUP";
    const connect = () => {
      if (stopped || !isUnlocked()) return;
      const ws = openSignalingSocket(cookie);
      socket = ws;
      wsSocketRef.current = ws;
      if (group) attachTypingSocket(ws);
      ws.onopen = () => {
        attempt = 0;
        socketOpen.current = true;
        calibrateTogetherClock();
        // Catch up on anything sent while the socket was down.
        if (connectedBefore) void refreshConversation();
        connectedBefore = true;
      };
      ws.onmessage = (event) => onFrameRef.current(String(event.data));
      ws.onerror = () => undefined;
      ws.onclose = () => {
        if (socket !== ws) return;
        socketOpen.current = false;
        if (!stopped) retry = setTimeout(connect, reconnectDelay(attempt++));
      };
    };
    connect();
    return () => {
      stopped = true;
      if (retry) clearTimeout(retry);
      socketOpen.current = false;
      if (group) attachTypingSocket(null);
      const open = socket;
      socket = null;
      if (wsSocketRef.current === open) wsSocketRef.current = null;
      open?.close();
    };
  }, [conversation.id, conversation.type, cookie, locked, refreshConversation]);

  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    return subscribeGroupTyping((event) => {
      if (event.conversationId !== conversation.id || event.userId === currentUserId()) return;
      const member = conversation.members?.find((item) => item.userId === event.userId);
      const name = memberLabel(member);
      setTypingNames((current) => current.includes(name) ? current : [...current, name]);
      const existing = timers.get(event.userId);
      if (existing) clearTimeout(existing);
      timers.set(event.userId, setTimeout(() => {
        timers.delete(event.userId);
        setTypingNames((current) => current.filter((item) => item !== name));
      }, 4_000));
    });
  }, [conversation.id, conversation.members]);

  const unlock = useCallback(async () => {
    const password = vaultPassword;
    if (!password) return;
    let activeStep = "checking your account";
    const updateStep = (step: string) => {
      activeStep = step;
      setUnlockStep(step);
    };
    setUnlocking(true);
    setUnlockError("");
    setUnlockDiagnostic("");
    setHistoryError("");
    try {
      const setup = await bootstrapDevice(
        password,
        historyRecoveryInput.trim() || undefined,
        undefined,
        updateStep,
      );
      if (setup.archiveRecoveryCode) setRecoveryCode(setup.archiveRecoveryCode);
      setVaultPassword("");
      setHistoryRecoveryInput("");
      hasSession.current = true;
      setLocked(false);
      updateStep("loading local messages");
      await refreshLocal();
      setHistoryBusy(true);
      try {
        updateStep("restoring previous encrypted messages");
        await syncConversationRecoveryHistory();
      } catch (error) {
        setHistoryError(`Could not finish ${activeStep}: ${friendlyError(error)}`);
        setUnlockDiagnostic(runtimeDiagnostic(error));
      } finally {
        setHistoryBusy(false);
      }
      updateStep("syncing this conversation");
      await refreshConversation();
    } catch (error) {
      const detail = friendlyError(error);
      console.warn("[sophia-mobile] vault unlock failed", {
        stage: activeStep,
        name: error instanceof Error ? error.name : "UnknownError",
        message: detail,
        stack: error instanceof Error ? error.stack : undefined,
      });
      setUnlockError(`Could not finish ${activeStep}: ${detail}`);
      setUnlockDiagnostic(runtimeDiagnostic(error));
    } finally {
      setUnlockStep("");
      setUnlocking(false);
    }
  }, [historyRecoveryInput, refreshConversation, refreshLocal, vaultPassword]);

  const sendPending = useCallback(async (send: PendingDirectSend) => {
    // The 5 s retry loop and a fresh send can reach the same queued message; post it once.
    if (inflightSends.current.has(send.id)) return true;
    inflightSends.current.add(send.id);
    try {
      let result: { logicalMessageId: string; createdAt: string };
      try {
        result = await api.sendMessage(send.conversationId, send.payload, { quiet: isExtrasPlaintext(send.plaintext) });
      } catch (error) {
        if (!isStaleRoutingError(error)) throw error;
        // A device or archive key changed since the routing was cached: re-encrypt for the
        // current list (same message id) and post once more.
        invalidateConversationRouting(send.conversationId);
        const payload = await encryptOutgoing(send.conversationId, send.plaintext, {
          logicalMessageId: send.id,
          freshRouting: true,
        });
        const refreshed: PendingDirectSend = { ...send, payload };
        await savePendingDirectSend(refreshed);
        result = await api.sendMessage(send.conversationId, payload, { quiet: isExtrasPlaintext(send.plaintext) });
      }
      await storeSentMessage({
        id: result.logicalMessageId,
        conversationId: send.conversationId,
        plaintext: send.plaintext,
        createdAt: result.createdAt,
      });
      await deletePendingDirectSend(send.id);
      setPendingSends((current) => current.filter((item) => item.id !== send.id));
      setSendError("");
      setSendQueued(false);
      return true;
    } catch (error) {
      setSendError(friendlyError(error));
      setSendQueued(true);
      return false;
    } finally {
      inflightSends.current.delete(send.id);
    }
  }, []);

  const flushPending = useCallback(async () => {
    if (conversation.type !== "DIRECT" || !isUnlocked()) return;
    const pending = await listPendingDirectSends(conversation.id);
    setPendingSends(pending);
    for (const item of pending) {
      if (!await sendPending(item)) break;
    }
  }, [conversation.id, conversation.type, sendPending]);

  useEffect(() => {
    if (locked || !isUnlocked()) return;
    let active = true;
    const run = async () => {
      if (!active) return;
      await flushPending();
      await refreshConversation();
    };
    void refreshLocal();
    void run();
    const timer = setInterval(() => {
      if (AppState.currentState !== "active") return;
      if (shouldPoll(socketOpen.current, lastSyncAt.current, Date.now())) {
        void run();
      } else if (pendingCount.current > 0) {
        void flushPending();
      }
    }, POLL_TICK_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [flushPending, locked, refreshConversation, refreshLocal]);

  useEffect(() => {
    let alive = true;
    const run = async () => {
      if (!alive || locked || !isUnlocked()) return;
      await flushPending();
      await refreshConversation();
    };
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void sweepDecryptedCache();
        void run();
      }
    });
    return () => {
      alive = false;
      appState.remove();
    };
  }, [flushPending, locked, refreshConversation]);

  /**
   * Optimistic send: the bubble appears on the next frame with a pending "…", the composer stays
   * usable, and encryption + delivery run in order on a serial queue behind it. Resolves with the
   * delivery status (the Studio bridge awaits it); the composer doesn't wait for it.
   */
  function sendPlaintext(plaintext: string, options: { quiet?: boolean } = {}): Promise<ThreadSendStatus | undefined> {
    const text = plaintext.trim();
    if (!text || locked || !isUnlocked()) return Promise.resolve(undefined);
    const item: OptimisticSend = {
      id: crypto.randomUUID(),
      conversationId: conversation.id,
      plaintext: text,
      createdAt: new Date().toISOString(),
    };
    setOutgoing((current) => [...current, item]);
    setSendError("");
    setSendQueued(false);
    if (!options.quiet) {
      setReplyIds([]);
      setSelectingReplies(false);
      autoScroll.current = true;
      listRef.current?.scrollToOffset({ offset: 0, animated: true });
    }
    return sendQueue.run(() => deliver(item));
  }

  async function deliver(item: OptimisticSend): Promise<ThreadSendStatus> {
    let status: ThreadSendStatus = "sent";
    try {
      if (conversation.type === "DIRECT") {
        const payload = await encryptOutgoing(conversation.id, item.plaintext, { logicalMessageId: item.id });
        const queued: PendingDirectSend = {
          id: payload.logicalMessageId,
          conversationId: conversation.id,
          plaintext: item.plaintext,
          createdAt: item.createdAt,
          payload,
        };
        await savePendingDirectSend(queued);
        // Same id, so the optimistic bubble hands over to the queued one without a remount.
        setPendingSends((current) => [...current.filter((pending) => pending.id !== queued.id), queued]);
        setOutgoing((current) => current.filter((pending) => pending.id !== item.id));
        if (!await sendPending(queued)) status = "queued";
        await refreshLocal();
      } else {
        const userId = currentUserId();
        const vaultKey = currentVaultKey();
        if (!userId || !vaultKey) throw new Error("Unlock this device to send group messages.");
        const sealed = await loadSealedGroup(userId, conversation.id);
        if (!sealed) throw new Error("This device is waiting for an existing group member to add it.");
        const record = await openGroupRecord(vaultKey, userId, conversation.id, sealed);
        if (!record.session) throw new Error("This device is waiting for an existing group member to add it.");
        const queued = await queueGroupMessage(record, item.plaintext);
        await saveSealedGroup(userId, conversation.id, await sealGroupRecord(vaultKey, userId, conversation.id, queued));
        await refreshConversation();
        setOutgoing((current) => current.filter((pending) => pending.id !== item.id));
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      markQuest("message");
      return status;
    } catch (error) {
      setOutgoing((current) => current.filter((pending) => pending.id !== item.id));
      setSendError(friendlyError(error));
      setSendQueued(false);
      // Give typed text back so nothing is lost (attachments keep their own retry in the composer).
      if (parseChatPayload(item.plaintext).type === "text" && !isExtrasPlaintext(item.plaintext)) setReplySeed(item.plaintext);
      throw error;
    }
  }

  // Sophia (in the Avatar Studio) sends through this same path via the bridge.
  const sendRef = useRef(sendPlaintext);
  sendRef.current = sendPlaintext;
  useEffect(() => registerThread({
    conversationId: conversation.id,
    isLocked: () => !isUnlocked(),
    send: async (plaintext) => {
      const status = await sendRef.current(plaintext);
      if (!status) throw new Error(t("nativeThread.unlockBeforeSending"));
      return status;
    },
    setDraft: (text) => setReplySeed(text),
  }), [conversation.id]);

  async function openWritableGroup() {
    const userId = currentUserId();
    const vaultKey = currentVaultKey();
    if (!userId || !vaultKey) throw new Error("Unlock this device to use group chat.");
    const sealed = await loadSealedGroup(userId, conversation.id);
    if (!sealed) throw new Error("This device is waiting for an existing group member to add it.");
    const record = await openGroupRecord(vaultKey, userId, conversation.id, sealed);
    return { userId, vaultKey, record };
  }

  async function removeGroupMember(memberUserId: string, label: string) {
    const { userId, vaultKey, record: opened } = await openWritableGroup();
    let record = opened;
    const devices = await api.groupDevices(conversation.id);
    const roster = record.session ? new Set(listMembers(record.session).map((leaf) => leaf.deviceId)) : new Set<string>();
    const actor = conversation.members?.find((member) => member.userId === userId);
    for (const device of devices.devices) {
      if (device.userId !== memberUserId || !roster.has(device.deviceId)) continue;
      record = await queueMemberRemoval(record, device.deviceId, {
        actor: actor?.displayName?.trim() || actor?.username || "Admin",
        target: label,
        targetId: memberUserId,
      });
      roster.delete(device.deviceId);
    }
    await saveSealedGroup(userId, conversation.id, await sealGroupRecord(vaultKey, userId, conversation.id, record));
    await syncGroupConversation();
    await api.removeGroupMember(conversation.id, memberUserId);
    await refreshLocal();
  }

  async function leaveGroup(actor: string) {
    const userId = currentUserId();
    if (!userId) return;
    try {
      const others = (conversation.members ?? []).filter((member) => member.userId !== userId);
      const admins = (conversation.members ?? []).filter((member) => member.role === "ADMIN");
      if (admins.length === 1 && admins[0]?.userId === userId && others.length > 0) {
        setSendError("Choose another admin before leaving this group.");
        return;
      }
      if (others.length === 0) {
        await api.removeGroupMember(conversation.id, userId);
        setLeftNotice("You left this group.");
        setInfoOpen(false);
        return;
      }
      const { vaultKey, record } = await openWritableGroup();
      const queued = await queueSelfRemoval(record, { actor });
      await saveSealedGroup(userId, conversation.id, await sealGroupRecord(vaultKey, userId, conversation.id, queued));
      const result = await syncGroupConversation();
      if (!result.selfRemoved) {
        setSendError("Leave is waiting for the group to confirm. Keep this chat open until it finishes.");
        setInfoOpen(false);
        return;
      }
      await api.removeGroupMember(conversation.id, userId);
      setLeftNotice("You left this group.");
      setInfoOpen(false);
    } catch (error) {
      setSendError(friendlyError(error));
    }
  }

  async function announceRename(title: string) {
    const userId = currentUserId();
    const actor = conversation.members?.find((member) => member.userId === userId);
    await sendPlaintext(encodeSystemPayload({
      event: "renamed",
      actor: actor?.displayName?.trim() || actor?.username || "Someone",
      actorId: userId ?? undefined,
      title,
    }));
  }

  async function announceGroupEvent(event: "photo_changed" | "photo_removed" | "description_changed" | "promoted" | "demoted", target?: { name: string; userId: string }) {
    const userId = currentUserId();
    const actor = conversation.members?.find((member) => member.userId === userId);
    await sendPlaintext(encodeSystemPayload({
      event,
      actor: actor?.displayName?.trim() || actor?.username || "Someone",
      actorId: userId ?? undefined,
      ...(target ? { target: target.name, targetId: target.userId } : {}),
    }));
  }

  useEffect(() => {
    if (locked || !isUnlocked()) return;
    const text = consumeQuickReply(conversation.id);
    if (text) setReplySeed(text);
  }, [locked, conversation.id]);

  useEffect(() => {
    if (locked || !isUnlocked()) return;
    const unregister = registerCallLogSender(async (conversationId, plaintext) => {
      if (conversationId !== conversation.id) return;
      await sendPlaintext(plaintext);
    });
    const queued = takeQueuedCallLogs(conversation.id);
    for (const item of queued) void sendPlaintext(item.plaintext).catch(() => undefined);
    // Mini-apps shared from the Living canvas go down this chat's normal E2EE send path.
    const shares = takeLivingShares(conversation.id);
    void (async () => { for (const plaintext of shares) { await sendPlaintext(plaintext).catch(() => undefined); } })();
    return unregister;
  }, [conversation.id, locked]);

  async function finalizeDelete(message: LocalMessage, scope: DeleteScope, pending: boolean) {
    const logicalId = message.logicalMessageId ?? message.id;
    if (pending) {
      await deletePendingDirectSend(message.id);
      setPendingSends((current) => current.filter((item) => item.id !== message.id));
      return;
    }
    if (scope === "everyone") await api.deleteMessage(conversation.id, logicalId);
    await deleteLocalMessages(conversation.id, logicalId, [message.id]);
    setMessages((current) => current.filter((item) => item.id !== message.id && (item.logicalMessageId ?? item.id) !== logicalId));
  }

  function confirmDelete(scope: DeleteScope) {
    const message = deleteTarget;
    if (!message) return;
    const pending = pendingSends.some((send) => send.id === message.id);
    setDeleteTarget(null);
    setHiddenIds((current) => current.includes(message.id) ? current : [...current, message.id]);
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndo({ message, scope, pending });
    undoTimer.current = setTimeout(() => {
      setUndo(null);
      void finalizeDelete(message, scope, pending)
        .catch((error) => setSendError(friendlyError(error)))
        .finally(() => setHiddenIds((current) => current.filter((id) => id !== message.id)));
    }, 5000);
  }

  function undoDelete() {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    if (undo) setHiddenIds((current) => current.filter((id) => id !== undo.message.id));
    setUndo(null);
  }

  async function loadEarlier() {
    const oldest = messages[0];
    if (!oldest || loadingEarlier) return;
    setLoadingEarlier(true);
    autoScroll.current = false;
    try {
      let older = await conversationPlaintext(conversation.id, 50, oldest);
      if (older.length < 50 && conversation.type === "DIRECT") {
        const { messages: wire } = await api.messages(conversation.id, currentDeviceId(), oldest, false, undefined, 50);
        await ingestWireMessages(wire);
        older = await conversationPlaintext(conversation.id, 50, oldest);
        setHasEarlier(wire.length >= 50 || older.length >= 50);
      } else {
        setHasEarlier(older.length >= 50);
      }
      setMessages((current) => mergeMessages(older, current));
      if (!older.length) setHasEarlier(false);
    } catch (error) {
      setSyncError(friendlyError(error));
    } finally {
      setLoadingEarlier(false);
    }
  }

  // Stable handlers so memoized bubbles skip re-rendering when unrelated state changes.
  const onReplyTo = useCallback((message: LocalMessage) => setReplyIds((current) => addReplyTarget(current, message.id)), []);
  const onToggleReply = useCallback((message: LocalMessage) => setReplyIds((current) => toggleReplyTarget(current, message.id)), []);
  const retrySync = useCallback(() => { void refreshConversation(); }, [refreshConversation]);
  const sendRefForComposer = useRef(sendPlaintext);
  sendRefForComposer.current = sendPlaintext;
  // The composer clears as soon as the bubble is on screen; delivery errors surface in the thread.
  const sendFromComposer = useCallback(async (plaintext: string) => {
    void sendRefForComposer.current(plaintext).catch(() => undefined);
  }, []);

  // ---- Reactions, edits, polls, stars, translate and catch-up ----
  const starred = useStarred(conversation.id);
  // ---- Pinned messages (shared with everyone in the chat) ----
  const chatPins = useChatPins(conversation.id, cookie, !locked);
  const [pinTarget, setPinTarget] = useState<LocalMessage | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const pinPreviewFor = (key: string) => {
    const found = displayMessages.find((message) => messageKey(message) === key);
    return found ? { id: found.id, text: messagePreviewText(found.plaintext) } : null;
  };
  const jumpToPinned = (key: string, preview: { id: string; text: string } | null) => {
    // Highlight compares local ids, so jump by the loaded message's own id when we have it.
    showInChat(preview?.id ?? key);
  };
  const runPinChange = async (change: () => Promise<unknown>) => {
    setPinBusy(true);
    setPinError(null);
    try {
      await change();
      setPinTarget(null);
    } catch {
      setPinError(t("pins.failed"));
    } finally {
      setPinBusy(false);
    }
  };
  const [editTarget, setEditTarget] = useState<LocalMessage | null>(null);
  const [translations, setTranslations] = useState<Record<string, TranslationState>>({});
  const [translationConfirmation] = useState(() => createTranslationConfirmation<{ message: LocalMessage; conversationId: string; polishing?: boolean }>());
  const [translationConfirmOpen, setTranslationConfirmOpen] = useState(false);
  const translationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const translationConversation = useRef({ id: conversation.id, locked });
  translationConversation.current = { id: conversation.id, locked };
  const [pendingConsent, setPendingConsent] = useState<null | (() => void)>(null);
  const [catchUp, setCatchUp] = useState<CatchUpState | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [searchHits, setSearchHits] = useState<Array<{ messageId: string; createdAt: string; snippet: string }>>([]);
  const [searchIndex, setSearchIndex] = useState(0);
  const [briefState, setBriefState] = useState<ChatBriefState | null>(null);
  const [allowCellularModel, setAllowCellularModel] = useState(false);
  const autoTranslateSettings = useAutoTranslateSettings();
  const modelDownload = useModelDownloadState();
  const autoTranslateOn = isAutoTranslateActiveForChat(conversation.id, autoTranslateSettings);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const [catchUpDismissed, setCatchUpDismissed] = useState(false);
  useEffect(() => {
    setCatchUpDismissed(false);
    setCatchUp(null);
    setSearchOpen(false);
    setSearchQuery("");
    setDebouncedSearch("");
    setSearchHits([]);
    setSearchIndex(0);
    setBriefState(null);
    setTranslations({});
    setEditTarget(null);
  }, [conversation.id]);
  const extrasRef = useRef({ folded, send: sendPlaintext });
  extrasRef.current = { folded, send: sendPlaintext };
  const quietSend = useCallback((plaintext: string) => {
    void extrasRef.current.send(plaintext, { quiet: true }).catch(() => undefined);
  }, []);
  const reactTo = useCallback((message: LocalMessage, emoji: string) => {
    const key = messageKey(message);
    quietSend(encodeReaction({ target: key, emoji: nextReaction(extrasRef.current.folded.myReaction[key], emoji) }));
  }, [quietSend]);
  const [reactPickerFor, setReactPickerFor] = useState<LocalMessage | null>(null);
  const memberUsernames = useMemo(() => {
    const names = (conversation.members ?? []).map((member) => member.username).filter((name): name is string => Boolean(name));
    return names.length ? names : undefined;
  }, [conversation.members]);
  const voteOn = useCallback((message: LocalMessage, choices: number[]) => {
    quietSend(encodeVote({ poll: messageKey(message), choices }));
  }, [quietSend]);
  const nameOfMessage = useCallback((message: { fromMe: boolean; senderUserId?: string }) => {
    if (message.fromMe) return "Me";
    if (conversation.type === "DIRECT") return conversation.peer?.displayName || conversation.peer?.username || "Them";
    return memberLabel(conversation.members?.find((member) => member.userId === message.senderUserId));
  }, [conversation]);

  async function runTranslate(message: LocalMessage, options?: { polishing?: boolean }) {
    const key = messageKey(message);
    const text = assistantVisibleText(message.plaintext).trim();
    if (!text) return;
    try {
      if (!await hasCloudConsent(cookie)) {
        setPendingConsent(() => () => { void runTranslate(message); });
        return;
      }
    } catch (error) {
      setSendError(friendlyError(error));
      return;
    }
    setTranslations((current) => ({ ...current, [key]: { status: "loading", showing: true, polishing: options?.polishing, engine: "sophia" } }));
    try {
      const answer = await translateCached(key, appLocale(), text);
      setTranslations((current) => ({ ...current, [key]: { status: "ready", text: answer.text, showing: true, engine: "sophia" } }));
    } catch (error) {
      if (isConsentRequired(error)) {
        setTranslations((current) => { const next = { ...current }; delete next[key]; return next; });
        setPendingConsent(() => () => { void runTranslate(message); });
        return;
      }
      setTranslations((current) => ({ ...current, [key]: { status: "error", showing: true, error: friendlyError(error) } }));
    }
  }
  const translateRef = useRef(runTranslate);
  translateRef.current = runTranslate;
  const toggleTranslation = useCallback((message: LocalMessage) => {
    const key = messageKey(message);
    setTranslations((current) => current[key] ? { ...current, [key]: { ...current[key]!, showing: !current[key]!.showing } } : current);
  }, []);
  const requestCloudTranslation = useCallback((message: LocalMessage, polishing?: boolean) => {
    const current = translationConversation.current;
    if (current.locked || !assistantVisibleText(message.plaintext).trim()) return;
    if (translationConfirmation.request({ message, conversationId: current.id, polishing })) setTranslationConfirmOpen(true);
  }, [translationConfirmation]);
  const retryTranslation = useCallback((message: LocalMessage) => { requestCloudTranslation(message); }, [requestCloudTranslation]);
  const betterTranslation = useCallback((message: LocalMessage) => { requestCloudTranslation(message, true); }, [requestCloudTranslation]);

  function cancelTranslationConfirmation() {
    translationConfirmation.cancel();
    setTranslationConfirmOpen(false);
  }

  function confirmTranslation() {
    const pending = translationConfirmation.confirm();
    setTranslationConfirmOpen(false);
    if (!pending) return;
    const start = () => {
      const current = translationConversation.current;
      if (current.id !== pending.conversationId || current.locked) return;
      void translateRef.current(pending.message, { polishing: pending.polishing });
    };
    // iOS cannot present the cloud opt-in modal while this dialog is still closing.
    if (Platform.OS === "ios") {
      if (translationTimer.current) clearTimeout(translationTimer.current);
      translationTimer.current = setTimeout(() => {
        translationTimer.current = null;
        start();
      }, 360);
    } else {
      start();
    }
  }

  useEffect(() => {
    translationConfirmation.cancel();
    setTranslationConfirmOpen(false);
    return () => {
      translationConfirmation.cancel();
      if (translationTimer.current) clearTimeout(translationTimer.current);
      translationTimer.current = null;
    };
  }, [conversation.id, locked, translationConfirmation]);

  async function allowCloud() {
    const next = pendingConsent;
    try {
      await chatAssistApi.allowCloud(cookie);
      noteCloudConsentGranted();
      setPendingConsent(null);
      next?.();
    } catch (error) {
      setPendingConsent(null);
      setSendError(friendlyError(error));
    }
  }

  const catchUpList = useMemo(() => catchUpMessages(displayMessages, conversation.unreadCount ?? 0), [displayMessages, conversation.unreadCount]);
  const showCatchUp = !locked && !catchUpDismissed && !catchUp && catchUpList.length >= catchUpMinimum;

  async function runCatchUp(skipConsentCheck = false) {
    const lines = catchUpLines(catchUpList, nameOfMessage);
    if (!lines.length) return;
    try {
      if (!skipConsentCheck && !await hasCloudConsent(cookie)) {
        setCatchUp({ status: "consent", count: lines.length });
        return;
      }
      setCatchUp({ status: "loading", count: lines.length });
      const chat = conversation.type === "GROUP" ? conversation.title?.trim() || "a group chat" : "a chat with " + (conversation.peer?.displayName || conversation.peer?.username || "a friend");
      const answer = await chatAssistApi.catchUp({ language: appLocale(), chat, lines });
      setCatchUp({ status: "ready", count: lines.length, answer: { summary: answer.summary, replies: answer.replies, urgent: answer.urgent } });
    } catch (error) {
      if (isConsentRequired(error)) setCatchUp({ status: "consent", count: lines.length });
      else setCatchUp({ status: "error", count: lines.length, error: friendlyError(error) });
    }
  }

  function saveEdit(body: string) {
    const target = editTarget;
    setEditTarget(null);
    if (!target) return;
    if (!canEdit(target, new Date(), pendingIds.has(target.id))) {
      setSendError(t("chatExtras.editExpired"));
      return;
    }
    quietSend(encodeEdit({ target: messageKey(target), body }));
  }

  // Receipts: on open, on a "receipt" ping and every 20 s as a fallback.
  useEffect(() => {
    if (conversation.type !== "DIRECT" || locked) return;
    void refreshReceipts();
    const timer = setInterval(() => { if (AppState.currentState === "active") void refreshReceipts(); }, 20_000);
    return () => clearInterval(timer);
  }, [conversation.type, locked, refreshReceipts]);

  // Opening the chat clears its Inbox badge; leaving it asks the Inbox to reload.
  useEffect(() => {
    noteChatRead(conversation.id);
    return () => requestInboxRefresh();
  }, [conversation.id]);

  // Report what's on screen as read, only while at the newest messages with the app in front.
  useEffect(() => {
    if (conversation.type !== "DIRECT" || locked || awayFromLatest || AppState.currentState !== "active") return;
    const through = readThroughFor(displayMessages, lastReadSent.current);
    if (!through) return;
    lastReadSent.current = through;
    api.directRead(conversation.id, through).then((result) => {
      setReceipts(result.receipts);
      noteChatRead(conversation.id);
    }, () => { lastReadSent.current = null; });
  }, [conversation.id, conversation.type, displayMessages, locked, awayFromLatest]);

  // The divider stays where it first lands until the chat is closed.
  useEffect(() => {
    if (markerFrozen.current) return;
    const { readAt, unread } = openSnapshot.current;
    if (unread <= 0) { markerFrozen.current = true; return; }
    const id = firstUnreadId(displayMessages, readAt, unread);
    if (id) {
      markerFrozen.current = true;
      setNewMarker(id);
    }
  }, [displayMessages]);

  const rows = useMemo(
    () => [...buildThreadRows(displayMessages, new Date(), appLocale(), newMarker)].reverse(),
    [displayMessages, newMarker],
  );

  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  // With many unread messages, open at the divider instead of the bottom.
  useEffect(() => {
    if (!newMarker || markerScrolled.current) return;
    markerScrolled.current = true;
    const index = rowsRef.current.findIndex((row) => row.kind === "new");
    if (index < 8) return;
    const timer = setTimeout(() => {
      try { listRef.current?.scrollToIndex({ index, viewPosition: 0.9, animated: false }); } catch { /* list not ready */ }
    }, 350);
    return () => clearTimeout(timer);
  }, [newMarker]);

  /** Close the info screen, scroll the chat to a message and make it glow. */
  function showInChat(messageId: string) {
    setInfoOpen(false);
    setTimeout(() => { void jumpToMessage(messageId); }, 320);
  }

  useEffect(() => () => { if (highlightTimer.current) clearTimeout(highlightTimer.current); }, []);

  /** Reply-quote tap: jump to the quoted message if it is loaded. */
  function showQuotedMessage(messageId: string): boolean {
    const plan = planJump(rowsRef.current, messageId);
    if (plan.action === "not-loaded") return false;
    const row = rowsRef.current[plan.index];
    const targetId = row && row.kind === "message" ? row.message.id : messageId;
    listRef.current?.scrollToIndex({ index: plan.index, viewPosition: 0.5, animated: true });
    setHighlightId(targetId);
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightId(null), HIGHLIGHT_MS + 200);
    return true;
  }

  /** Scrolls to a message, automatically loading older local pages from SQLCipher if needed. */
  const jumpToMessage = useCallback(async (messageId: string) => {
    const scrollIfPresent = () => {
      const plan = planJump(rowsRef.current, messageId);
      if (plan.action === "not-loaded") return false;
      try {
        listRef.current?.scrollToIndex({ index: plan.index, viewPosition: 0.5, animated: true });
      } catch {
        // onScrollToIndexFailed handles unmeasured rows.
      }
      setHighlightId(messageId);
      if (highlightTimer.current) clearTimeout(highlightTimer.current);
      highlightTimer.current = setTimeout(() => setHighlightId(null), HIGHLIGHT_MS + 200);
      return true;
    };

    if (scrollIfPresent()) return;

    // Load older decrypted pages from SQLCipher until the target message is in the list (up to 10 pages).
    let cursor = messagesRef.current[0];
    for (let page = 0; page < 10 && cursor; page += 1) {
      const older = await conversationPlaintext(conversation.id, 100, cursor).catch(() => [] as LocalMessage[]);
      if (!older.length) break;
      setMessages((current) => mergeMessages(older, current));
      cursor = older[0];
      const foundInBatch = older.some((m) => m.id === messageId || m.logicalMessageId === messageId);
      await new Promise((resolve) => setTimeout(resolve, 90));
      if (scrollIfPresent()) return;
      if (foundInBatch) {
        await new Promise((resolve) => setTimeout(resolve, 160));
        if (scrollIfPresent()) return;
      }
    }
  }, [conversation.id]);

  // Debounce in-chat search query
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setDebouncedSearch("");
      setSearchHits([]);
      setSearchIndex(0);
      return;
    }
    const timer = setTimeout(() => setDebouncedSearch(trimmed), 150);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Run full-conversation on-device search when debounced query or messages change
  useEffect(() => {
    if (!searchOpen || !debouncedSearch) return;
    let alive = true;
    void searchSingleConversation(conversation.id, debouncedSearch, messages).then((hits) => {
      if (!alive) return;
      setSearchHits(hits);
      setSearchIndex(0);
      if (hits[0]) void jumpToMessage(hits[0].messageId);
    });
    return () => { alive = false; };
  }, [conversation.id, debouncedSearch, jumpToMessage, messages, searchOpen]);

  // Invalidate global local search index for this conversation when messages update
  useEffect(() => {
    if (messages.length > 0) invalidateLocalSearchConversation(conversation.id);
  }, [conversation.id, messages.length]);

  const stepSearch = useCallback((delta: number) => {
    if (searchHits.length === 0) return;
    const next = (searchIndex + delta + searchHits.length) % searchHits.length;
    setSearchIndex(next);
    const hit = searchHits[next];
    if (hit) void jumpToMessage(hit.messageId);
  }, [jumpToMessage, searchHits, searchIndex]);

  // On-device automatic translation via Google ML Kit (100% local; nothing leaves the phone)
  const autoTranslatedKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    autoTranslatedKeysRef.current.clear();
  }, [conversation.id]);

  useEffect(() => {
    if (locked || !autoTranslateOn || !isOnDeviceTranslateAvailable()) return;
    const targetLang = appLocale();
    const candidates = folded.visible
      .filter((m) => !m.fromMe && !isExtrasPlaintext(m.plaintext) && !m.plaintext.startsWith("PM1"))
      .slice(-30);
    let alive = true;
    void (async () => {
      for (const msg of candidates) {
        if (!alive) return;
        const key = messageKey(msg);
        if (autoTranslatedKeysRef.current.has(key)) continue;
        const text = assistantVisibleText(msg.plaintext).trim();
        if (!text) continue;
        autoTranslatedKeysRef.current.add(key);
        const res = await translateMessageOnDevice(key, text, targetLang, { allowCellular: allowCellularModel });
        if (!alive) return;
        if (res) {
          setTranslations((current) => {
            if (current[key]?.engine === "sophia") return current;
            return { ...current, [key]: { status: "ready", text: res.text, showing: true, engine: "mlkit" } };
          });
        }
      }
    })();
    return () => { alive = false; };
  }, [allowCellularModel, autoTranslateOn, folded.visible, locked]);

  // "Brief this chat" runner
  const runBrief = useCallback(async (scope: BriefScope, skipConsentCheck = false) => {
    const raw = await conversationPlaintext(conversation.id, 150).catch(() => messagesRef.current);
    const foldedAll = foldThread(raw);
    const now = new Date();
    const sinceKey = scope === "today" ? "today" : scope === "week" ? "this_week" : undefined;
    const { sinceMs } = parseReadChatRange(sinceKey, undefined, now);
    const limit = scope === "last100" ? 100 : scope === "last50" ? 50 : 150;
    const filtered = foldedAll.visible
      .filter((m) => !isExtrasPlaintext(m.plaintext))
      .filter((m) => {
        if (sinceMs === null) return true;
        const ts = Date.parse(m.createdAt);
        return !Number.isFinite(ts) || ts >= sinceMs;
      })
      .slice(-limit);
    const lines = filtered
      .map((m) => ({
        from: m.fromMe ? "me" : nameOfMessage(m),
        text: messagePreviewText(m.plaintext).trim(),
        at: m.createdAt.slice(0, 16).replace("T", " "),
      }))
      .filter((l) => l.text.length > 0);
    if (lines.length === 0) {
      setBriefState({ status: "empty", scope });
      return;
    }
    if (!skipConsentCheck) {
      try {
        if (!await hasCloudConsent(cookie)) {
          setBriefState({ status: "consent", scope, count: lines.length });
          return;
        }
      } catch (error) {
        setBriefState({ status: "error", scope, error: friendlyError(error) });
        return;
      }
    }
    const rangeLabel =
      scope === "today"
        ? t("chatBrief.scopeToday")
        : scope === "week"
          ? t("chatBrief.scopeWeek")
          : scope === "last100"
            ? t("chatBrief.scope100")
            : t("chatBrief.scope50");
    setBriefState({ status: "loading", scope, count: lines.length });
    try {
      const answer = await chatAssistApi.brief({
        language: appLocale(),
        chat: chatLabel(conversation),
        rangeLabel,
        lines,
      });
      setBriefState({ status: "ready", scope, count: lines.length, answer });
    } catch (error) {
      if (isConsentRequired(error)) setBriefState({ status: "consent", scope, count: lines.length });
      else setBriefState({ status: "error", scope, error: friendlyError(error) });
    }
  }, [conversation, cookie, nameOfMessage]);

  useEffect(() => onChatInfoRequest(conversation.id, (tab) => {
    if (locked) return;
    setInfoTab(tab);
    setInfoOpen(true);
  }), [conversation.id, locked]);

  useEffect(() => onChatCommand(conversation.id, (cmd) => {
    if (locked) return;
    if (cmd.kind === "info") {
      setInfoTab(cmd.tab);
      setInfoOpen(true);
    } else if (cmd.kind === "search") {
      setSearchOpen((open) => {
        if (open) {
          setSearchQuery("");
          setDebouncedSearch("");
          setSearchHits([]);
          setSearchIndex(0);
        }
        return !open;
      });
    } else if (cmd.kind === "brief") {
      void runBrief("last50");
    } else if (cmd.kind === "jump") {
      setTimeout(() => { void jumpToMessage(cmd.messageId); }, 180);
    }
  }), [conversation.id, jumpToMessage, locked, runBrief]);

  const keyboardPad = useKeyboardState((state) => state.height);
  // Glass chrome floats over the thread: the header above, the composer below.
  const headerInset = useChatHeaderInset();
  const [topChromeHeight, setTopChromeHeight] = useState(0);
  const [composerHeight, setComposerHeight] = useState(0);
  useEffect(() => {
    if (keyboardPad > 0 && !awayRef.current) listRef.current?.scrollToOffset({ offset: 0, animated: true });
  }, [keyboardPad]);

  useEffect(() => {
    const newest = displayMessages[displayMessages.length - 1];
    if (!newest) return;
    if (seenNewest.current && seenNewest.current !== newest.id && awayRef.current) {
      const arrived = arrivedIncoming(displayMessages, seenNewest.current);
      if (arrived > 0) setUnreadBelow((count) => count + arrived);
    }
    seenNewest.current = newest.id;
  }, [displayMessages]);

  function onScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const atLatest = event.nativeEvent.contentOffset.y < 80;
    autoScroll.current = atLatest;
    awayRef.current = !atLatest;
    setAwayFromLatest(!atLatest);
    if (atLatest) setUnreadBelow(0);
  }

  async function copyMessage(message: LocalMessage) {
    const text = messagePreviewText(message.plaintext);
    if (!text.trim()) return;
    const clipboard = await import("expo-clipboard");
    await clipboard.setStringAsync(text);
    void Haptics.selectionAsync().catch(() => undefined);
  }

  const unlockView = (
    <View style={[styles.unlockRoot, { backgroundColor: colors.bg }]}>
      <View style={styles.unlockIcon}><Ionicons name="lock-closed" size={23} color={colors.green} /></View>
      <Text style={[styles.unlockTitle, { color: colors.ink }]}>{t("nativeThread.finishSettingUpSecure")}</Text>
      <Text style={[styles.unlockCopy, { color: colors.muted }]}>{t("nativeThread.oneTimeSetupFor")}</Text>
      <Input
        label={t("nativeThread.messagingVaultPassword")}
        value={vaultPassword}
        onChangeText={setVaultPassword}
        placeholder={t("nativeThread.enterYourVaultPassword")}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="go"
        onSubmitEditing={() => void unlock()}
        editable={!unlocking}
      />
      <Input
        label={t("nativeThread.historyRecoveryCodeOptional")}
        value={historyRecoveryInput}
        onChangeText={setHistoryRecoveryInput}
        placeholder={t("nativeThread.neededAfterAPassword")}
        autoCapitalize="characters"
        autoCorrect={false}
        editable={!unlocking}
      />
      {!!unlockError && <Notice text={unlockError} />}
      {!!unlockDiagnostic && <Text selectable style={styles.unlockDiagnostic}>{unlockDiagnostic}</Text>}
      {unlocking && !!unlockStep && <Text accessibilityLiveRegion="polite" style={styles.unlockFoot}>{unlockStep}…</Text>}
      <ActionButton title={t("nativeThread.unlockSecureMessages")} icon="lock-open-outline" onPress={() => void unlock()} busy={unlocking} disabled={!vaultPassword} />
      <Text style={styles.unlockFoot}>{t("nativeThread.messageKeysAndChat")}</Text>
    </View>
  );

if (locked && !hasSession.current) return unlockView;

  const deleteEveryone = deleteTarget
    ? deleteScopes({ fromMe: Boolean(deleteTarget.fromMe), pending: pendingSends.some((send) => send.id === deleteTarget.id) }).includes("everyone")
    : false;

  function focusActions(message: LocalMessage): FocusAction[] {
    const later = Platform.OS === "ios" ? 360 : 180;
    const actions: FocusAction[] = [
      {
        key: "reply",
        label: t("reply"),
        icon: "arrow-undo-outline",
        onPress: () => {
          setReplyIds((current) => addReplyTarget(current, message.id));
          setMenuMessage(null);
        },
      },
      {
        key: "copy",
        label: t("copy"),
        icon: "copy-outline",
        onPress: () => {
          setMenuMessage(null);
          void copyMessage(message);
        },
      },
    ];
    const parsed = parseChatPayload(message.plaintext);
    if (parsed.type === "music") {
      const itemInput: ChatPlaylistItemInput =
        parsed.kind === "youtube"
          ? { kind: "youtube", videoId: parsed.videoId, title: parsed.title, artist: parsed.artist, artworkUrl: parsed.artworkUrl, durationMs: parsed.durationMs }
          : { kind: "generated", trackId: parsed.trackId, title: parsed.title, artist: parsed.artist, artworkUrl: parsed.artworkUrl, durationMs: parsed.durationMs };
      actions.push({
        key: "playlist",
        label: t("playlist.addToPlaylist"),
        icon: "musical-notes-outline",
        accent: true,
        onPress: () => {
          setMenuMessage(null);
          setTimeout(() => setAddToPlaylistTrack(itemInput), later);
        },
      });
    }
    if (forwardKind(message.plaintext) && !pendingIds.has(message.id)) {
      actions.push({
        key: "forward",
        label: t("forward.action"),
        icon: "arrow-redo-outline",
        onPress: () => {
          setMenuMessage(null);
          setTimeout(() => setForwardSource({ conversationId: conversation.id, plaintext: message.plaintext }), later);
        },
      });
    }
    if (canEdit(message, new Date(), pendingIds.has(message.id)) && !isPollPlaintext(message.plaintext)) {
      actions.push({
        key: "edit",
        label: t("chatExtras.edit"),
        icon: "create-outline",
        onPress: () => {
          setMenuMessage(null);
          setEditTarget(message);
        },
      });
    }
    if (!message.fromMe && assistantVisibleText(message.plaintext).trim() && !isPollPlaintext(message.plaintext)) {
      actions.push({
        key: "translate",
        label: t("chatExtras.translate"),
        icon: "language-outline",
        onPress: () => {
          setMenuMessage(null);
          const conversationId = conversation.id;
          setTimeout(() => {
            if (translationConversation.current.id === conversationId) requestCloudTranslation(message);
          }, later);
        },
      });
    }
    const isStarred = starred.includes(messageKey(message));
    actions.push({
      key: "star",
      label: isStarred ? t("chatExtras.unstar") : t("chatExtras.star"),
      icon: isStarred ? "star" : "star-outline",
      onPress: () => {
        setMenuMessage(null);
        void toggleStarred(conversation.id, messageKey(message));
        void Haptics.selectionAsync().catch(() => undefined);
      },
    });
    if (!pendingIds.has(message.id)) {
      const pinKey = messageKey(message);
      const pinnedNow = isPinned(chatPins.pins, pinKey, chatPins.now);
      actions.push({
        key: "pin",
        label: pinnedNow ? t("pins.changeDuration") : t("pins.pin"),
        icon: pinnedNow ? "pin" : "pin-outline",
        onPress: () => {
          setMenuMessage(null);
          setPinError(null);
          setTimeout(() => setPinTarget(message), later);
        },
      });
    }
    actions.push({
      key: "select",
      label: t("select"),
      icon: "checkmark-circle-outline",
      onPress: () => {
        setSelectingReplies(true);
        setReplyIds((current) => addReplyTarget(current, message.id));
        setMenuMessage(null);
      },
    });
    actions.push({
      key: "delete",
      label: t("delete"),
      icon: "trash-outline",
      danger: true,
      onPress: () => {
        setMenuMessage(null);
        setTimeout(() => setDeleteTarget(message), later);
      },
    });
    return actions;
  }
  return <View style={[styles.root, { backgroundColor: screen?.backgroundColor ?? colors.bg }]}>
    {liveBg ? <ChatWallpaperView choice={liveBg} dark={colors.scheme === "dark"} active={!infoOpen} /> : wallpaper ? <ThemeWallpaper wallpaper={wallpaper} scrim={screen?.backgroundColor ?? colors.bg} /> : null}
    <View
      pointerEvents="box-none"
      onLayout={(event) => {
        const next = Math.round(event.nativeEvent.layout.height);
        setTopChromeHeight((current) => (current === next ? current : next));
      }}
      style={[styles.topChrome, { top: headerInset }]}
    >
    {searchOpen ? (
      <ChatSearchBar
        query={searchQuery}
        onChangeQuery={setSearchQuery}
        matchIndex={searchIndex}
        matchCount={searchHits.length}
        onPrev={() => stepSearch(1)}
        onNext={() => stepSearch(-1)}
        onClose={() => {
          setSearchOpen(false);
          setSearchQuery("");
          setDebouncedSearch("");
          setSearchHits([]);
          setSearchIndex(0);
        }}
      />
    ) : null}
    {autoTranslateOn && modelDownload.status === "downloading" && modelDownload.lang ? (
      <View style={styles.syncBanner}>
        <ActivityIndicator color={colors.purple} size="small" />
        <Text style={styles.syncBannerText}>
          {t("autoTranslate.downloadingModel", { lang: languageDisplayName(modelDownload.lang, appLocale()) })}
        </Text>
      </View>
    ) : null}
    {autoTranslateOn && modelDownload.status === "error" && modelDownload.wifiBlocked && modelDownload.lang ? (
      <View style={[styles.syncBanner, { justifyContent: "space-between" }]}>
        <Text style={[styles.syncBannerText, { flex: 1 }]}>
          {t("autoTranslate.downloadWifiFailed", { lang: languageDisplayName(modelDownload.lang, appLocale()) })}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            autoTranslatedKeysRef.current.clear();
            setAllowCellularModel(true);
          }}
        >
          <Text style={{ color: colors.purple, fontSize: 12, fontWeight: "700" }}>
            {t("autoTranslate.downloadOnCellular")}
          </Text>
        </Pressable>
      </View>
    ) : null}
    {!!recoveryCode && <View style={styles.recoveryCard}>
      <View style={styles.recoveryTitleRow}><Ionicons name="key-outline" size={17} color={colors.amber} /><Text style={styles.recoveryTitle}>{t("nativeThread.saveYourHistoryRecovery")}</Text></View>
      <Text style={styles.recoveryCopy}>{t("nativeThread.keepThisCodeSomewhere")}</Text>
      <Text selectable style={styles.recoveryCode}>{recoveryCode}</Text>
      <ActionButton title={t("nativeThread.iVeSavedIt")} icon="checkmark" onPress={() => {
        void acknowledgeArchiveRecoveryCode().then(() => setRecoveryCode("")).catch((error) => setHistoryError(friendlyError(error)));
      }} secondary />
    </View>}
    {historyBusy && <View style={styles.syncBanner}><ActivityIndicator color={colors.purple} size="small" /><Text style={styles.syncBannerText}>{t("nativeThread.restoringEncryptedHistoryFor")}</Text></View>}
    {!!historyError && <View style={styles.inlineNotice}><Notice text={`Some history could not be restored: ${historyError}`} tone="info" />{!!unlockDiagnostic && <Text selectable style={styles.unlockDiagnostic}>{unlockDiagnostic}</Text>}</View>}
    {!!syncError && <View style={styles.inlineNotice}><Notice text={syncError} tone="info" />{!!unlockDiagnostic && <Text selectable style={styles.unlockDiagnostic}>{unlockDiagnostic}</Text>}</View>}
    {conversation.type === "GROUP" && groupStatus && !groupStatus.joined && <View style={styles.inlineNotice}><Notice text={t("nativeThread.thisDeviceIsWaiting")} tone="info" /></View>}
    {conversation.type === "GROUP" && groupStatus?.error && <View style={styles.inlineNotice}><Notice text={groupStatus.error} tone="info" /></View>}
    {!!leftNotice && <View style={styles.inlineNotice}><Notice text={leftNotice} tone="info" /></View>}
    {conversation.type === "GROUP" ? <GroupCallBanner conversation={conversation} enabled={!locked} /> : null}
    {conversation.type === "GROUP" ? (
      <View style={{ flexDirection: "row", alignItems: "center", paddingRight: 12 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("groupInfo")} onPress={() => { setInfoTab("board"); setInfoOpen(true); }} style={[styles.groupHeader, { flex: 1 }]}>
          <GroupAvatar conversationId={conversation.id} title={conversation.title?.trim() || t("nativeThread.group")} photoUrl={conversation.photoUrl} size={36} />
          <View style={styles.groupHeaderText}>
            <Text numberOfLines={1} style={[styles.groupTitle, { color: colors.ink }]}>{conversation.title?.trim() || t("nativeThread.group")}</Text>
            <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>{typingLabel(typingNames) ?? `${conversation.members?.length ?? 0} members`}</Text>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("playlist.title")}
          onPress={() => {
            setPlaylistsInitialId(null);
            setPlaylistsSheetOpen(true);
          }}
          style={[styles.callButton, { borderColor: colors.line, backgroundColor: colors.paper }]}
        >
          <Ionicons name="musical-notes-outline" size={14} color={colors.purple} />
          <Text style={[styles.callText, { color: colors.ink }]}>
            {chatPlaylists.length > 0 ? `${t("playlist.short")} (${chatPlaylists.length})` : t("playlist.short")}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("together.title")}
          onPress={() => (togetherSession ? void joinTogetherSession(togetherSession.id) : setTogetherPickerOpen(true))}
          style={[styles.callButton, { borderColor: colors.line, backgroundColor: colors.paper }]}
        >
          <Ionicons name="headset-outline" size={14} color={colors.purple} />
          <Text style={[styles.callText, { color: colors.ink }]}>{t("together.short")}</Text>
        </Pressable>
      </View>
    ) : (
      <View style={styles.callBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("playlist.title")}
          onPress={() => {
            setPlaylistsInitialId(null);
            setPlaylistsSheetOpen(true);
          }}
          style={[styles.callButton, { borderColor: colors.line, backgroundColor: colors.paper }]}
        >
          <Ionicons name="musical-notes-outline" size={14} color={colors.purple} />
          <Text style={[styles.callText, { color: colors.ink }]}>
            {chatPlaylists.length > 0 ? `${t("playlist.short")} (${chatPlaylists.length})` : t("playlist.short")}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("together.title")}
          onPress={() => (togetherSession ? void joinTogetherSession(togetherSession.id) : setTogetherPickerOpen(true))}
          style={[styles.callButton, { borderColor: colors.line, backgroundColor: colors.paper }]}
        >
          <Ionicons name="headset-outline" size={14} color={colors.purple} />
          <Text style={[styles.callText, { color: colors.ink }]}>{t("together.short")}</Text>
        </Pressable>
      </View>
    )}
    {togetherSession ? (
      <TogetherLiveBanner
        session={togetherSession}
        selfUserId={myUserId ?? ""}
        onJoin={() => void joinTogetherSession(togetherSession.id)}
        onLeave={() => void leaveTogetherSession(togetherSession.id)}
        onEnd={() => void endTogetherSession(togetherSession.id)}
      />
    ) : null}
    {!!sendError && <View style={styles.inlineNotice}><Notice text={sendQueued ? `Message safely queued. Sophia will retry when the connection returns. ${sendError}` : sendError} tone="info" /></View>}
    <PinnedMessagesBar
      pins={chatPins.pins}
      now={chatPins.now}
      previewFor={pinPreviewFor}
      onJump={jumpToPinned}
      onUnpin={(key) => { void chatPins.unpin(key).catch(() => undefined); }}
    />
    </View>
    <ChatMediaContext.Provider value={{
      openViewer: (messageId, mediaId) => setViewerTarget({ messageId, mediaId }),
      openAlbum: (messageId, payload, fromMe) => setAlbumSheetTarget({ messageId, payload, fromMe }),
      replyToMedia: async (item, text) => {
        const preview = item.albumTotal
          ? t("mediaViewer.photoOf", { index: (item.albumIndex ?? 0) + 1, total: item.albumTotal })
          : item.kind === "video"
            ? t("video")
            : t("photo");
        const encoded = encodeReplyPayload({
          refs: [{
            id: item.logicalMessageId ?? item.messageId,
            preview,
            fromMe: item.fromMe,
            sender: item.senderName,
            ...(item.kind === "image" ? {
              photo: {
                id: item.payload.id,
                k: item.payload.k,
                n: item.payload.n,
                mime: item.payload.mime,
                w: item.payload.w,
                h: item.payload.h,
                bytes: item.payload.bytes,
              },
            } : {}),
          }],
          body: text,
        });
        await sendFromComposer(encoded);
      },
      forwardMedia: (item) => {
        const singlePlaintext = item.kind === "image"
          ? encodeImagePayload(item.payload)
          : encodeVideoPayload(item.payload);
        setTimeout(() => setForwardSource({ conversationId: conversation.id, plaintext: singlePlaintext }), Platform.OS === "ios" ? 320 : 60);
      },
      isStarred: (messageId) => {
        const target = displayMessages.find((m) => m.id === messageId);
        return target ? starred.includes(messageKey(target)) : false;
      },
      toggleStar: (messageId) => {
        const target = displayMessages.find((m) => m.id === messageId);
        if (target) void toggleStarred(conversation.id, messageKey(target));
      },
      deleteMessage: (messageId) => {
        const target = displayMessages.find((m) => m.id === messageId);
        if (target) setDeleteTarget(target);
      },
      showQuotedMessage,
      sendGeneratedPhoto: async (dataUrl, caption) => {
        const decoded = dataUrlToBytes(dataUrl);
        if (!decoded) throw new Error("Invalid generated image");
        const plaintext = await prepareNativeChatMediaPlaintext(conversation.id, {
          kind: "photo",
          caption: caption ?? "",
          asset: {
            uri: dataUrl,
            bytes: decoded.bytes,
            mime: decoded.mime,
          },
        });
        await sendFromComposer(plaintext);
      },
    }}>
    <ChatPlaylistsContext.Provider value={{
      playlists: chatPlaylists,
      onOpenPlaylist: (playlistId) => {
        setPlaylistsInitialId(playlistId);
        setPlaylistsSheetOpen(true);
      },
      onStartPlaylistTogether: (playlistId) => {
        const pl = chatPlaylists.find((p) => p.id === playlistId);
        if (!pl) {
          setPlaylistsInitialId(playlistId);
          setPlaylistsSheetOpen(true);
          return;
        }
        const queue = playlistToTogetherQueue(pl);
        if (!queue) {
          setPlaylistsInitialId(playlistId);
          setPlaylistsSheetOpen(true);
          return;
        }
        void startTogetherSession(queue.items[0], "host-only", queue).catch(() => {
          Alert.alert(t("together.title"), t("together.startFailed"));
        });
      },
    }}>
    <TogetherSessionContext.Provider value={{
      activeSession: togetherSession,
      selfUserId: myUserId ?? "",
      onJoinSession: (id) => { void joinTogetherSession(id); },
      onLeaveSession: (id) => { void leaveTogetherSession(id); },
      onEndSession: (id) => { void endTogetherSession(id); },
      onRestartFromCard: restartTogetherFromCard,
    }}>
    <SmartTextMembers.Provider value={memberUsernames}>
    <View style={styles.listWrap}>
      <FlatList
        ref={listRef}
        inverted
        style={styles.list}
        contentContainerStyle={[
          styles.listContent,
          // Inverted list: paddingTop is the visual bottom (composer + keyboard), paddingBottom the visual top.
          { paddingTop: 8 + composerHeight + (keyboardPad && !embedded ? keyboardPad : 0) },
          { paddingBottom: 12 + headerInset + topChromeHeight },
        ]}
        data={rows}
        extraData={highlightId}
        keyExtractor={(item) => item.id}
        onScrollToIndexFailed={(info) => {
          listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
          setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.5, animated: true }), 220);
        }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        onScroll={onScroll}
        scrollEventThrottle={16}
        removeClippedSubviews={false}
        initialNumToRender={12}
        maxToRenderPerBatch={6}
        updateCellsBatchingPeriod={50}
        windowSize={7}
        viewabilityConfig={viewabilityConfig}
        onViewableItemsChanged={onViewableItemsChanged}
        onEndReachedThreshold={0.2}
        onEndReached={() => {
          if (hasEarlier && !loadingEarlier) void loadEarlier();
        }}
        maintainVisibleContentPosition={{ minIndexForVisible: 1, autoscrollToTopThreshold: 48 }}
        ListFooterComponent={hasEarlier ? <Pressable style={styles.earlierButton} onPress={() => void loadEarlier()} disabled={loadingEarlier}>
          {loadingEarlier ? <ActivityIndicator size="small" color={colors.purple} /> : <Ionicons name="chevron-up" size={15} color={colors.purple} />}
          <Text style={[styles.earlierText, { color: colors.purple }]}>{loadingEarlier ? t("loadingEarlier") : t("loadEarlier")}</Text>
        </Pressable> : undefined}
        ListEmptyComponent={<View style={styles.emptyMessages}><View style={[styles.emptyIcon, { backgroundColor: colors.lilac }]}><Ionicons name="chatbubble-ellipses-outline" size={21} color={colors.purple} /></View><Text style={[styles.emptyTitle, { color: colors.ink }]}>{t("emptyTitle")}</Text><Text style={[styles.emptyCopy, { color: colors.muted }]}>{t("emptyCopy")}</Text></View>}
        renderItem={({ item }) => item.kind === "new" ? (
          <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 18, paddingVertical: 10 }}>
            <View style={{ flex: 1, height: StyleSheet.hairlineWidth * 2, backgroundColor: colors.purple, opacity: 0.5 }} />
            <Text style={{ color: colors.purple, fontSize: 12, fontWeight: "800" }}>{t("chat.newDivider")}</Text>
            <View style={{ flex: 1, height: StyleSheet.hairlineWidth * 2, backgroundColor: colors.purple, opacity: 0.5 }} />
          </View>
        ) : item.kind === "date" ? (
          <View style={styles.dateRow} accessibilityRole="header">
            <View style={styles.datePill}><BlurView pointerEvents="none" intensity={24} tint={colors.scheme === "dark" ? "dark" : "light"} style={StyleSheet.absoluteFill} /><Text style={styles.dateText}>{item.label}</Text></View>
          </View>
        ) : isSystemPlaintext(item.message.plaintext) ? (
          <View style={styles.dateRow} accessibilityRole="text">
            <View style={styles.datePill}><BlurView pointerEvents="none" intensity={24} tint={colors.scheme === "dark" ? "dark" : "light"} style={StyleSheet.absoluteFill} /><Text style={styles.dateText}>{systemTextFromPlaintext(item.message.plaintext, appLocale()) ?? messagePreviewText(item.message.plaintext)}</Text></View>
          </View>
        ) : (
          <MessageHighlight active={highlightId === item.message.id}>
          <SwipeableMessage
            message={item.message}
            conversation={conversation}
            pending={pendingIds.has(item.message.id)}
            selecting={selectingReplies}
            selected={replyIds.includes(item.message.id)}
            cluster={item.cluster}
            showSender={item.showSender}
            readLabel={conversation.type === "GROUP" && item.message.fromMe ? readByLabel(readersOfMessage(item.message, conversation.members ?? [], myUserId)) : null}
            receipt={conversation.type === "DIRECT" ? tickFor(item.message, receipts, pendingIds.has(item.message.id)) : null}
            onReply={onReplyTo}
            onToggleSelect={onToggleReply}
            onOpenMenu={(message, anchor) => { setMenuAnchor(anchor ?? null); setMenuMessage(message); }}
            onDelete={setDeleteTarget}
            onRetry={isWaitingPlaintext(item.message.plaintext) ? retrySync : undefined}
            reactions={folded.reactions[messageKey(item.message)]}
            edited={Boolean(folded.edited[messageKey(item.message)])}
            poll={folded.polls[messageKey(item.message)]}
            translation={translations[messageKey(item.message)]}
            onReact={reactTo}
            onVote={voteOn}
            onToggleTranslation={toggleTranslation}
            onBetterTranslation={betterTranslation}
            searchQuery={searchOpen ? debouncedSearch : undefined}
            onRetryTranslation={retryTranslation}
          />
          </MessageHighlight>
        )}
      />
      {showCatchUp ? (
        <CatchUpPill count={catchUpList.length} onPress={() => { void runCatchUp(); }} onDismiss={() => setCatchUpDismissed(true)} />
      ) : null}
      {awayFromLatest ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t("scrollToLatest")} onPress={() => {
          setUnreadBelow(0);
          setAwayFromLatest(false);
          awayRef.current = false;
          listRef.current?.scrollToOffset({ offset: 0, animated: true });
        }} hitSlop={8} style={({ pressed }) => [styles.jump, { bottom: composerHeight + (keyboardPad && !embedded ? keyboardPad : 0) + 14 }, pressed && styles.jumpPressed]}>
          <View style={styles.jumpGlass}>
            <GlassOrbs variant={1} />
            <BlurView pointerEvents="none" intensity={36} tint={colors.scheme === "dark" ? "dark" : "light"} style={StyleSheet.absoluteFill} />
            <Ionicons name="chevron-down" size={18} color={colors.ink} />
          </View>
          {unreadBelow > 0 ? <View style={styles.jumpBadge}><Text style={styles.jumpBadgeText}>{unreadBelow > 99 ? "99+" : unreadBelow}</Text></View> : null}
        </Pressable>
      ) : null}
    </View>
    </SmartTextMembers.Provider>
    </TogetherSessionContext.Provider>
    </ChatPlaylistsContext.Provider>
    </ChatMediaContext.Provider>
    {undo ? (
      <View style={[styles.undoBar, styles.undoFloating, { bottom: composerHeight + (keyboardPad && !embedded ? keyboardPad : 0) + 8 }]}>
        <Text style={styles.undoText}>{undo.scope === "everyone" ? t("deletingForEveryone") : t("deletedForYou")}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("undo")} onPress={undoDelete} style={styles.undoButton}>
          <Text style={styles.undoAction}>{t("undo")}</Text>
        </Pressable>
      </View>
    ) : null}
    {conversation.type === "GROUP" && groupStatus && !groupStatus.joined ? null : (
      <KeyboardStickyView enabled={!embedded} offset={{ closed: 0, opened: 8 }} style={styles.composerDock}>
      <View onLayout={(event) => {
        const next = Math.round(event.nativeEvent.layout.height);
        setComposerHeight((current) => (current === next ? current : next));
      }}>
      <NativeMediaComposer
        key={conversation.id}
        conversationId={conversation.id}
        joined={conversation.type !== "GROUP" || Boolean(groupStatus?.joined)}
        messages={displayMessages}
        disabled={locked}
        placeholder={conversation.type === "GROUP" ? t("nativeThread.messageYourGroup") : t("nativeThread.writeAMessage")}
        replyIds={replyIds}
        selectingReplies={selectingReplies}
        onRemoveReply={(messageId) => setReplyIds((current) => removeReplyTarget(current, messageId))}
        onToggleReply={(messageId) => setReplyIds((current) => toggleReplyTarget(current, messageId))}
        onSelectingChange={setSelectingReplies}
        onSendPlaintext={sendFromComposer}
        seed={replySeed}
        members={conversation.members}
        selfUserId={myUserId ?? ""}
        conversationType={conversation.type}
      />
      </View>
      </KeyboardStickyView>
    )}
    <EmojiPickerSheet
      open={Boolean(reactPickerFor)}
      title={t("emoji.moreReactions")}
      onClose={() => setReactPickerFor(null)}
      onPick={(emoji) => { const target = reactPickerFor; if (target) reactTo(target, emoji); }}
    />
    <EditMessageSheet open={Boolean(editTarget)} initial={editTarget ? assistantVisibleText(editTarget.plaintext) : ""} onSave={saveEdit} onClose={() => setEditTarget(null)} />
    <TranslationConfirmDialog visible={translationConfirmOpen && !locked} onCancel={cancelTranslationConfirmation} onConfirm={confirmTranslation} />
    <AssistConsentSheet open={Boolean(pendingConsent)} onAllow={() => { void allowCloud(); }} onClose={() => setPendingConsent(null)} />
    <ChatBriefSheet
      state={briefState}
      chatName={chatLabel(conversation)}
      onSelectScope={(scope) => { void runBrief(scope); }}
      onClose={() => setBriefState(null)}
      onAllowCloud={() => {
        const scope = briefState?.scope ?? "last50";
        void chatAssistApi.allowCloud(cookie)
          .then(() => { noteCloudConsentGranted(); return runBrief(scope, true); })
          .catch((error) => setBriefState({ status: "error", scope, error: friendlyError(error) }));
      }}
      onRetry={() => { void runBrief(briefState?.scope ?? "last50"); }}
    />
    <CatchUpSheet
      state={catchUp}
      onClose={() => { setCatchUp(null); setCatchUpDismissed(true); }}
      onAllow={() => {
        void chatAssistApi.allowCloud(cookie).then(() => { noteCloudConsentGranted(); return runCatchUp(true); })
          .catch((error) => setCatchUp((current) => ({ status: "error", count: current?.count ?? 0, error: friendlyError(error) })));
      }}
      onRetry={() => { void runCatchUp(); }}
      onUseReply={(text) => { setCatchUp(null); setCatchUpDismissed(true); setReplySeed(text); }}
    />
    <ChatInfoScreen
      conversation={conversation}
      messages={displayMessages}
      selfUserId={myUserId ?? ""}
      visible={infoOpen}
      initialTab={infoTab}
      onClose={() => setInfoOpen(false)}
      onChanged={() => { void refreshConversation(); onGroupMetaChanged?.(); }}
      onLeave={conversation.type === "GROUP" ? (actor) => leaveGroup(actor) : undefined}
      onRemoveMember={conversation.type === "GROUP" ? (userId, label) => removeGroupMember(userId, label) : undefined}
      onRenamed={conversation.type === "GROUP" ? (title) => announceRename(title) : undefined}
      onGroupEvent={conversation.type === "GROUP" ? (event, target) => announceGroupEvent(event, target) : undefined}
      onShowInChat={showInChat}
      onDeleteMedia={(message, scope) => finalizeDelete(message, scope, pendingSends.some((send) => send.id === message.id))}
      deleteScopesFor={(message) => deleteScopes({ fromMe: Boolean(message.fromMe), pending: pendingSends.some((send) => send.id === message.id) })}
    />
    {locked ? <View style={[styles.lockOverlay, { backgroundColor: colors.bg }]}>{unlockView}</View> : null}
    <DeleteMessageDialog
      visible={Boolean(deleteTarget)}
      canDeleteEveryone={Boolean(deleteEveryone)}
      onDeleteMe={() => confirmDelete("me")}
      onDeleteEveryone={() => confirmDelete("everyone")}
      onClose={() => setDeleteTarget(null)}
    />
    <ForwardSheet visible={Boolean(forwardSource)} cookie={cookie} source={forwardSource} onClose={() => setForwardSource(null)} />
    {(() => {
      if (!viewerTarget && !albumSheetTarget) return null;
      const senderFor = (msg: Pick<LocalMessage, "fromMe" | "senderUserId">) => {
        if (msg.fromMe) return t("app.you");
        if (conversation.type === "DIRECT") return conversation.peer?.displayName?.trim() || conversation.peer?.username || t("chatInfo.member");
        const member = conversation.members?.find((m) => m.userId === msg.senderUserId);
        return member?.displayName?.trim() || member?.username || t("chatInfo.member");
      };
      const galleryItems = extractChatMediaItems(displayMessages, conversation.id, senderFor);
      const initialIndex = viewerTarget ? findGalleryIndex(galleryItems, viewerTarget.messageId, viewerTarget.mediaId) : 0;
      const albumMsg = albumSheetTarget ? displayMessages.find((m) => m.id === albumSheetTarget.messageId) : null;
      return (
        <>
          <MediaViewerModal
            visible={Boolean(viewerTarget)}
            items={galleryItems}
            initialIndex={initialIndex}
            onClose={() => setViewerTarget(null)}
            onReply={async (item, text) => {
              const preview = item.albumTotal
                ? t("mediaViewer.photoOf", { index: (item.albumIndex ?? 0) + 1, total: item.albumTotal })
                : item.kind === "video"
                  ? t("video")
                  : t("photo");
              const encoded = encodeReplyPayload({
                refs: [{
                  id: item.logicalMessageId ?? item.messageId,
                  preview,
                  fromMe: item.fromMe,
                  sender: item.senderName,
                  ...(item.kind === "image" ? {
                    photo: {
                      id: item.payload.id,
                      k: item.payload.k,
                      n: item.payload.n,
                      mime: item.payload.mime,
                      w: item.payload.w,
                      h: item.payload.h,
                      bytes: item.payload.bytes,
                    },
                  } : {}),
                }],
                body: text,
              });
              await sendFromComposer(encoded);
            }}
            onForward={(item) => {
              const singlePlaintext = item.kind === "image"
                ? encodeImagePayload(item.payload)
                : encodeVideoPayload(item.payload);
              setTimeout(() => setForwardSource({ conversationId: conversation.id, plaintext: singlePlaintext }), Platform.OS === "ios" ? 320 : 60);
            }}
            isStarred={(messageId) => {
              const target = displayMessages.find((m) => m.id === messageId);
              return target ? starred.includes(messageKey(target)) : false;
            }}
            onToggleStar={(messageId) => {
              const target = displayMessages.find((m) => m.id === messageId);
              if (target) void toggleStarred(conversation.id, messageKey(target));
            }}
            onDelete={(messageId) => {
              const target = displayMessages.find((m) => m.id === messageId);
              if (target) setDeleteTarget(target);
            }}
            onSendGeneratedPhoto={async (dataUrl, caption) => {
              const decoded = dataUrlToBytes(dataUrl);
              if (!decoded) throw new Error("Invalid generated image");
              const plaintext = await prepareNativeChatMediaPlaintext(conversation.id, {
                kind: "photo",
                caption: caption ?? "",
                asset: {
                  uri: dataUrl,
                  bytes: decoded.bytes,
                  mime: decoded.mime,
                      },
              });
              await sendFromComposer(plaintext);
            }}
          />
          <AlbumGridSheet
            visible={Boolean(albumSheetTarget)}
            conversationId={conversation.id}
            messageId={albumSheetTarget?.messageId ?? ""}
            payload={albumSheetTarget?.payload ?? null}
            fromMe={Boolean(albumSheetTarget?.fromMe)}
            senderName={albumMsg ? senderFor(albumMsg) : t("chatInfo.member")}
            starred={albumMsg ? starred.includes(messageKey(albumMsg)) : false}
            onClose={() => setAlbumSheetTarget(null)}
            onSelectPhoto={(mediaId) => {
              if (albumSheetTarget) setViewerTarget({ messageId: albumSheetTarget.messageId, mediaId });
            }}
            onToggleStar={() => {
              if (albumMsg) void toggleStarred(conversation.id, messageKey(albumMsg));
            }}
            onDelete={() => {
              if (albumMsg) setDeleteTarget(albumMsg);
            }}
          />
        </>
      );
    })()}
    <ListenTogetherPicker
      visible={togetherPickerOpen}
      conversationId={conversation.id}
      onClose={() => setTogetherPickerOpen(false)}
      onStart={startTogetherSession}
    />
    <ListenTogetherModal
      visible={togetherModalOpen}
      session={togetherSession}
      selfUserId={myUserId ?? ""}
      socketRef={wsSocketRef}
      clockOffsetMs={togetherClockOffset}
      reactions={togetherReactions}
      onMinimize={() => setTogetherModalOpen(false)}
      onReopen={() => setTogetherModalOpen(true)}
      onLeave={() => { if (togetherSession) void leaveTogetherSession(togetherSession.id); }}
      onEnd={() => { if (togetherSession) void endTogetherSession(togetherSession.id); }}
    />
    <ChatPlaylistsSheet
      visible={playlistsSheetOpen}
      conversationId={conversation.id}
      playlists={chatPlaylists}
      initialPlaylistId={playlistsInitialId}
      onClose={() => setPlaylistsSheetOpen(false)}
      onRefresh={() => { void refreshPlaylists(); }}
      onPlaylistUpdated={upsertPlaylist}
      onPlaylistDeleted={removePlaylistLocal}
      onSharePlaylistCard={sharePlaylistCardToChat}
      onStartListenTogetherQueue={startTogetherSession}
    />
    <AddToPlaylistSheet
      visible={Boolean(addToPlaylistTrack)}
      conversationId={conversation.id}
      playlists={chatPlaylists}
      track={addToPlaylistTrack}
      onClose={() => setAddToPlaylistTrack(null)}
      onPlaylistUpdated={upsertPlaylist}
      onShareNewPlaylistCard={sharePlaylistCardToChat}
    />
    <PinDurationSheet
      visible={Boolean(pinTarget)}
      preview={pinTarget ? messagePreviewText(pinTarget.plaintext) : null}
      alreadyPinned={pinTarget ? isPinned(chatPins.pins, messageKey(pinTarget), chatPins.now) : false}
      busy={pinBusy}
      error={pinError}
      onChoose={(duration: PinDuration) => {
        const target = pinTarget;
        if (target) void runPinChange(() => chatPins.pin(messageKey(target), duration));
      }}
      onUnpin={() => {
        const target = pinTarget;
        if (target) void runPinChange(() => chatPins.unpin(messageKey(target)));
      }}
      onClose={() => { setPinTarget(null); setPinError(null); }}
    />
    <MessageFocusOverlay
      visible={Boolean(menuMessage)}
      anchor={menuAnchor}
      mine={Boolean(menuMessage?.fromMe)}
      currentReaction={menuMessage ? folded.myReaction[messageKey(menuMessage)] : undefined}
      preview={menuMessage ? <FocusPreview message={menuMessage} conversation={conversation} /> : null}
      onClose={() => setMenuMessage(null)}
      onReact={(emoji) => { const target = menuMessage; setMenuMessage(null); if (target) reactTo(target, emoji); }}
      onMoreReactions={() => {
        const target = menuMessage;
        setMenuMessage(null);
        // iOS cannot present a second modal while the first is still closing.
        setTimeout(() => setReactPickerFor(target), Platform.OS === "ios" ? 360 : 180);
      }}
      actions={menuMessage ? focusActions(menuMessage) : []}
    />
  </View>;
}

function makeStyles(C: Palette) {
  return StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  unlockRoot: { flex: 1, justifyContent: "center", paddingHorizontal: 24, paddingBottom: 28, gap: 15 },
  unlockIcon: { width: 52, height: 52, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: C.greenWash },
  unlockTitle: { fontFamily: "Georgia", color: C.ink, fontSize: 26, lineHeight: 32, marginTop: 4 },
  unlockCopy: { color: C.muted, fontSize: 14, lineHeight: 21, marginBottom: 3 },
  unlockFoot: { color: C.faint, fontSize: 11, lineHeight: 17, textAlign: "center", marginTop: 1 },
  unlockDiagnostic: { color: C.muted, fontFamily: "monospace", fontSize: 9, lineHeight: 13, maxHeight: 100, marginTop: 5 },
  syncBanner: { minHeight: 38, paddingHorizontal: 18, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, backgroundColor: C.paper },
  syncBannerText: { color: C.muted, fontSize: 12 },
  inlineNotice: { paddingHorizontal: 12, paddingTop: 8 },
  recoveryCard: { marginHorizontal: 12, marginTop: 10, padding: 13, gap: 9, borderRadius: 16, backgroundColor: C.amberWash, borderWidth: 1, borderColor: withAlpha(C.amber, 0.3) },
  recoveryTitleRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  recoveryTitle: { color: C.amber, fontSize: 12, fontWeight: "700" },
  recoveryCopy: { color: C.ink, fontSize: 10, lineHeight: 15 },
  recoveryCode: { padding: 10, borderRadius: 10, backgroundColor: C.paper, color: C.ink, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", fontSize: 12, textAlign: "center" },
  callBar: { flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingHorizontal: 12, paddingTop: 8 },
  callButton: { minHeight: 34, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: C.line, backgroundColor: C.paper, flexDirection: "row", alignItems: "center", gap: 6 },
  callText: { color: C.ink, fontSize: 12, fontWeight: "700" },
  deleteCard: { marginHorizontal: 12, marginTop: 8, padding: 12, borderRadius: 16, backgroundColor: C.paper, borderWidth: 1, borderColor: C.line, gap: 8 },
  deleteTitle: { color: C.ink, fontSize: 14, fontWeight: "700" },
  deleteActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  deleteChoice: { minHeight: 34, paddingHorizontal: 10, borderRadius: 999, backgroundColor: C.bg, justifyContent: "center" },
  deleteChoiceText: { color: "#B42318", fontSize: 12, fontWeight: "700" },
  deleteCancel: { color: C.muted, fontSize: 12, fontWeight: "700" },
  undoBar: { marginHorizontal: 12, marginTop: 8, minHeight: 40, borderRadius: 14, backgroundColor: C.scheme === "dark" ? C.lilac2 : "#241C33", paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  undoText: { color: "#FFFFFF", fontSize: 12 },
  undoAction: { color: C.scheme === "dark" ? C.purple : "#E4D7FF", fontSize: 12, fontWeight: "800" },
  listWrap: { ...StyleSheet.absoluteFill },
  topChrome: { position: "absolute", left: 0, right: 0, zIndex: 2 },
  composerDock: { position: "absolute", left: 0, right: 0, bottom: 0 },
  undoFloating: { position: "absolute", left: 0, right: 0, zIndex: 3 },
  list: { flex: 1 },
  listContent: { flexGrow: 1, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 12 },
  groupHeader: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 8 },
  groupAvatar: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  groupAvatarText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  groupHeaderText: { flex: 1 },
  groupTitle: { fontSize: 16, fontWeight: "700" },
  dateRow: { alignItems: "center", marginVertical: 10 },
  datePill: {
    overflow: "hidden",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
    backgroundColor: withAlpha(C.scheme === "dark" ? "#FFFFFF" : C.paper, C.scheme === "dark" ? 0.1 : 0.55),
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: withAlpha(C.scheme === "dark" ? "#FFFFFF" : C.ink, C.scheme === "dark" ? 0.16 : 0.08),
  },
  dateText: { color: C.muted, fontSize: 11, lineHeight: 16, fontWeight: "600", letterSpacing: 0.3 },
  // Small glass FAB tucked into the corner above the composer: blurred and translucent,
  // so any text under it stays readable, with a soft shadow instead of a hard disc.
  jump: {
    position: "absolute",
    end: 12,
    bottom: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    // No elevation or shadow: on Android a shadow under a see-through view shows up as a
    // dark polygon (the "octagon") inside the circle.
  },
  jumpPressed: { transform: [{ scale: 0.94 }], opacity: 0.85 },
  jumpGlass: {
    flex: 1,
    borderRadius: 20,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    // Pure glass: blur plus a thin rim, no solid fill.
    backgroundColor: withAlpha(C.scheme === "dark" ? "#FFFFFF" : "#FFFFFF", C.scheme === "dark" ? 0.06 : 0.18),
    borderWidth: 1,
    borderColor: withAlpha(C.scheme === "dark" ? "#FFFFFF" : C.ink, C.scheme === "dark" ? 0.22 : 0.14),
  },
  jumpBadge: { position: "absolute", top: -6, end: -4, minWidth: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center", paddingHorizontal: 4, backgroundColor: C.mine },
  jumpBadgeText: { color: C.mineInk, fontSize: 10, fontWeight: "700" },
  lockOverlay: { ...StyleSheet.absoluteFill },
  scrim: { flex: 1 },
  sheet: { borderTopStartRadius: 22, borderTopEndRadius: 22, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24 },
  sheetHandle: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 12 },
  sheetTitle: { fontSize: 16, fontWeight: "700", textAlign: "center", marginBottom: 8 },
  sheetButton: { minHeight: 48, alignItems: "center", justifyContent: "center" },
  sheetLabel: { fontSize: 16, fontWeight: "600" },
  sheetDanger: { color: "#B42318", fontSize: 16, fontWeight: "700" },
  sheetCancel: { fontSize: 16, fontWeight: "600" },
  undoButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  earlierButton: { alignSelf: "center", minHeight: 36, paddingHorizontal: 12, marginBottom: 12, flexDirection: "row", alignItems: "center", gap: 6 },
  earlierText: { color: C.purple, fontSize: 12, fontWeight: "600" },
  emptyMessages: { alignItems: "center", justifyContent: "center", paddingHorizontal: 36, paddingVertical: 54, flexGrow: 1 },
  emptyIcon: { width: 49, height: 49, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: C.lilac, marginBottom: 14 },
  emptyTitle: { color: C.ink, fontFamily: "Georgia", fontSize: 22, marginBottom: 7 },
  emptyCopy: { color: C.muted, fontSize: 13, lineHeight: 19, textAlign: "center" },
  messageRow: { width: "100%", marginBottom: 9, flexDirection: "row" },
  messageRowMine: { justifyContent: "flex-end" },
  messageRowPeer: { justifyContent: "flex-start" },
  messageBubble: { maxWidth: "84%", minWidth: 84, borderRadius: 19, paddingHorizontal: 13, paddingTop: 10, paddingBottom: 7 },
  messageBubbleMine: { backgroundColor: C.mine, borderBottomEndRadius: 6 },
  messageBubblePeer: { backgroundColor: C.paper, borderWidth: 1, borderColor: C.line, borderBottomStartRadius: 6 },
  senderName: { color: C.purple, fontSize: 11, fontWeight: "700", marginBottom: 4 },
  messageText: { color: C.ink, fontSize: 15, lineHeight: 21 },
  messageTextMine: { color: C.mineInk },
  messageMeta: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 4, marginTop: 4 },
  messageTime: { color: C.faint, fontSize: 10 },
  messageTimeMine: { color: withAlpha(C.mineInk, 0.78) },
});
}

function FocusPreview({ message, conversation }: { message: LocalMessage; conversation: Conversation }) {
  const colors = useColors();
  const bubble = useBubbleStyle(Boolean(message.fromMe));
  const mine = Boolean(message.fromMe);
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(message.createdAt));
  const sender = !mine && conversation.type === "GROUP"
    ? conversation.members?.find((member) => member.userId === message.senderUserId)?.displayName
      || conversation.members?.find((member) => member.userId === message.senderUserId)?.username
      || null
    : null;
  return (
    <View
      style={[
        focusStyles.previewBubble,
        mine
          ? { backgroundColor: bubble?.backgroundColor ?? colors.mine }
          : { backgroundColor: bubble?.backgroundColor ?? colors.paper, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
        bubble ? { borderRadius: bubble.borderRadius } : null,
      ]}
    >
      {sender ? <Text style={[focusStyles.previewSender, { color: colors.purple }]} numberOfLines={1}>{sender}</Text> : null}
      <Text style={[focusStyles.previewText, { color: bubble?.color ?? (mine ? colors.mineInk : colors.ink) }]} numberOfLines={7}>
        {messagePreviewText(message.plaintext)}
      </Text>
      <Text style={[focusStyles.previewTime, { color: withAlpha(bubble?.color ?? (mine ? colors.mineInk : colors.ink), 0.7) }]}>{time}</Text>
    </View>
  );
}

const focusStyles = StyleSheet.create({
  previewBubble: { borderRadius: 18, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, minWidth: 72 },
  previewSender: { fontSize: 12, fontWeight: "700", marginBottom: 2 },
  previewText: { fontSize: 16, lineHeight: 22 },
  previewTime: { fontSize: 11, alignSelf: "flex-end", marginTop: 2 },
});
