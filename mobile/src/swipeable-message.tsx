import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { I18nManager, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { memberColor } from "../../frontend/lib/group-presentation";
import { PersonBadge } from "./person-badge";
import type { LocalMessage } from "../../frontend/lib/crypto/types";
import type { Conversation } from "./api";
import { t } from "./i18n";
import { clusterSpacing, type MessageCluster } from "./thread-rows";
import { NativeMessageBody } from "./message-body";
import { HighlightedText } from "./chat-search-bar";
import { matchesSearchQuery } from "./search-text";
import { assistantVisibleText } from "../../frontend/lib/chat-payload";
import { isMediaOnlyMessage } from "./media-viewer-model";
import { InlineMetaText } from "./inline-meta-text";
import { mightCollapse } from "./collapsible-text-model";
import { parseChatPayload } from "../../frontend/lib/chat-payload";
import type { MessageAnchor } from "./message-focus-overlay";
import { isForwardedPlaintext } from "../../frontend/lib/forwarding";
import { isPollPlaintext, type PollTally, type ReactionSummary } from "../../frontend/lib/chat-extras";
import { isActivityPlaintext } from "../../frontend/lib/chat-activity";
import { ChatActivityCard } from "./chat-activity-ui";
import { PollCard, ReactionChips, TranslationBlock, type TranslationState } from "./chat-extras-ui";
import { bubbleContentWidth, estimatedRowWidth } from "./bubble-fit";
import { useBubbleStyle } from "./theme-provider";
import { swipeIntent } from "./message-actions";
import { useColors } from "./theme";
import { useStarred } from "./chat-star-store";
import { messageKey } from "../../frontend/lib/chat-extras";

const ACTION = 84;
const THRESHOLD = 72;

const closers = new Set<() => void>();

function closeOtherRows(current: () => void) {
  closers.forEach((close) => {
    if (close !== current) close();
  });
}

type Props = {
  message: LocalMessage;
  conversation: Conversation;
  pending: boolean;
  selecting: boolean;
  selected: boolean;
  cluster: MessageCluster;
  showSender: boolean;
  onReply: (message: LocalMessage) => void;
  onToggleSelect: (message: LocalMessage) => void;
  onOpenMenu: (message: LocalMessage, anchor?: MessageAnchor | null) => void;
  onDelete: (message: LocalMessage) => void;
  readLabel?: string | null;
  /** One-to-one chats: sent / delivered / read ticks on my messages. */
  receipt?: "sent" | "delivered" | "read" | null;
  onRetry?: () => void;
  reactions?: ReactionSummary[];
  edited?: boolean;
  poll?: PollTally;
  translation?: TranslationState;
  onReact?: (message: LocalMessage, emoji: string) => void;
  onVote?: (message: LocalMessage, choices: number[]) => void;
  onToggleTranslation?: (message: LocalMessage) => void;
  onRetryTranslation?: (message: LocalMessage) => void;
  onBetterTranslation?: (message: LocalMessage) => void;
  searchQuery?: string;
};

function senderName(message: LocalMessage, conversation: Conversation) {
  if (message.fromMe) return "You";
  if (conversation.type === "DIRECT") {
    return conversation.peer?.displayName || conversation.peer?.username || "Member";
  }
  return conversation.members?.find((member) => member.userId === message.senderUserId)?.displayName
    || conversation.members?.find((member) => member.userId === message.senderUserId)?.username
    || "Member";
}

function SwipeableMessageRow({
  message,
  conversation,
  pending,
  selecting,
  selected,
  cluster,
  showSender,
  onReply,
  onToggleSelect,
  onOpenMenu,
  onDelete,
  readLabel,
  receipt,
  onRetry,
  reactions,
  edited,
  poll,
  translation,
  onReact,
  onVote,
  onToggleTranslation,
  onRetryTranslation,
  onBetterTranslation,
  searchQuery,
}: Props) {
  const colors = useColors();
  const bubble = useBubbleStyle(message.fromMe);
  const forwarded = useMemo(() => isForwardedPlaintext(message.plaintext), [message.plaintext]);
  const { width: screenWidth } = useWindowDimensions();
  const tx = useSharedValue(0);
  const tripped = useRef(false);
  const rtl = I18nManager.isRTL;
  const handlers = useRef({ onReply, onDelete, onOpenMenu, onToggleSelect });
  handlers.current = { onReply, onDelete, onOpenMenu, onToggleSelect };

  const close = useMemo(() => () => {
    tx.value = withTiming(0, { duration: 160 });
  }, [tx]);

  useEffect(() => {
    closers.add(close);
    return () => {
      closers.delete(close);
    };
  }, [close]);

  const gesture = useMemo(() => Gesture.Pan()
    .runOnJS(true)
    .enabled(!selecting)
    .activeOffsetX([-18, 18])
    .failOffsetY([-14, 14])
    .onBegin(() => {
      tripped.current = false;
      closeOtherRows(close);
    })
    .onUpdate((event) => {
      const signed = rtl ? -event.translationX : event.translationX;
      const next = Math.max(-ACTION, Math.min(ACTION, signed));
      tx.value = next;
      if (!tripped.current && Math.abs(next) >= THRESHOLD) {
        tripped.current = true;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
      }
    })
    .onFinalize((event) => {
      const signed = rtl ? -event.translationX : event.translationX;
      const action = swipeIntent(signed, THRESHOLD);
      tx.value = withTiming(0, { duration: 180 });
      if (action === "delete") handlers.current.onDelete(message);
      else if (action === "reply") handlers.current.onReply(message);
    }), [close, message, rtl, selecting, tx]);

  const leadingStyle = useAnimatedStyle(() => ({
    width: Math.max(0, tx.value),
    opacity: tx.value > 1 ? 1 : 0,
  }));
  const trailingStyle = useAnimatedStyle(() => ({
    width: Math.max(0, -tx.value),
    opacity: tx.value < -1 ? 1 : 0,
  }));
  const travelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: rtl ? -tx.value : tx.value }],
  }));

  // The row's real width (narrower than the screen inside the floating mini chat), so cards in the
  // bubble can be capped to the space the bubble actually has.
  const [rowWidth, setRowWidth] = useState(0);
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(message.createdAt));
  const tail = cluster === "single" || cluster === "last";
  const mine = Boolean(message.fromMe);
  // Stars live on this device (chat-star-store); subscribing here keeps the badge live and
  // re-renders this memoized row when a star is toggled anywhere.
  const starredIds = useStarred(conversation.id);
  const isStarred = starredIds.includes(messageKey(message));
  const starBadge = (color: string) => isStarred ? (
    <Ionicons name="star" size={11} color={color === "#FFFFFF" ? "#FFFFFF" : "#F5C451"} accessibilityLabel={t("chatExtras.starred")} />
  ) : null;
  const name = senderName(message, conversation);
  const mediaWidth = Math.max(
    96,
    Math.min(
      232,
      screenWidth * 0.78 - 24 - (mine ? 0 : 36) - (selecting ? 30 : 0),
    ),
  );
  const color = memberColor(message.senderUserId || message.senderDeviceId || message.id);
  const group = conversation.type === "GROUP";
  const hasPeerAvatar = !mine && (group || conversation.type === "DIRECT");
  const bubbleRef = useRef<React.ComponentRef<typeof View>>(null);
  // Plain text (and text replies) carry the timestamp inline, WhatsApp style. Media bubbles keep
  // their own meta row.
  const inlineText = useMemo(() => {
    if (translation || isPollPlaintext(message.plaintext) || isActivityPlaintext(message.plaintext)) return null;
    const payload = parseChatPayload(message.plaintext);
    if (payload.type === "text" && !payload.preview && payload.text.trim() && !mightCollapse(payload.text)) return { text: payload.text, style: styles.bodyText };
    if (payload.type === "reply" && payload.body.trim() && !mightCollapse(payload.body)) return { text: payload.body, style: styles.bodyText };
    return null;
  }, [message.plaintext, translation]);
  const cardMaxWidth = bubbleContentWidth({ rowWidth: rowWidth || estimatedRowWidth(screenWidth), fromMe: mine, hasPeerAvatar, selecting, bubbleBorder: selecting ? 2 : 1 });
  const mediaOnly = isMediaOnlyMessage(message.plaintext) && !forwarded && !(showSender && group) && !translation;

  return (
    <View
      collapsable={false}
      style={[styles.clip, { marginBottom: clusterSpacing(cluster) }]}
      onLayout={(event) => {
        const next = event.nativeEvent.layout.width;
        setRowWidth((current) => (Math.abs(current - next) > 0.5 ? next : current));
      }}
    >
      <Animated.View
        pointerEvents="none"
        style={[styles.reveal, rtl ? styles.revealEnd : styles.revealStart, { backgroundColor: "#B42318" }, leadingStyle]}
      >
<View style={styles.action}>
          <Ionicons name="trash" size={18} color="#FFFFFF" />
          <Text style={styles.actionText}>{t("delete")}</Text>
        </View>
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        style={[styles.reveal, rtl ? styles.revealStart : styles.revealEnd, { backgroundColor: colors.purpleDark }, trailingStyle]}
      >
        <View style={styles.action}>
          <Ionicons name="return-up-back" size={18} color="#FFFFFF" />
          <Text style={styles.actionText}>{t("reply")}</Text>
        </View>
      </Animated.View>
      <GestureDetector gesture={gesture}>
        <Animated.View style={[styles.foreground, travelStyle]}>
          <Pressable
            accessibilityRole={selecting ? "checkbox" : "button"}
            accessibilityState={selecting ? { checked: selected } : undefined}
            accessibilityHint={t("swipeableMessage.swipeToReplyOr")}
            delayLongPress={320}
            onLongPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              const node = bubbleRef.current;
              if (!node) {
                handlers.current.onOpenMenu(message, null);
                return;
              }
              node.measureInWindow((x, y, width, height) => {
                handlers.current.onOpenMenu(message, width > 0 && height > 0 ? { x, y, width, height } : null);
              });
            }}
            onPress={() => {
              if (selecting) handlers.current.onToggleSelect(message);
            }}
            style={[styles.line, mine ? styles.lineMine : styles.linePeer]}
          >
            {selecting ? <View style={[styles.checkbox, { borderColor: colors.line, backgroundColor: colors.paper }, selected && { backgroundColor: colors.purple, borderColor: colors.purple }]} /> : null}
            {!mine && (group || conversation.type === "DIRECT") ? (
              showSender ? (
                <PersonBadge
                  person={conversation.type === "DIRECT"
                    ? conversation.peer
                    : conversation.members?.find((member) => member.userId === message.senderUserId)}
                  title={name}
                  size={28}
                />
              ) : <View style={styles.avatarSpacer} />
            ) : null}
            <View
              ref={bubbleRef}
              collapsable={false}
              style={[
                styles.bubble,
                mediaOnly && styles.bubbleMediaOnly,
                mine ? { backgroundColor: bubble?.backgroundColor ?? colors.mine } : { backgroundColor: bubble?.backgroundColor ?? colors.paper, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
                bubble ? { borderRadius: bubble.borderRadius } : null,
                tail && mine && styles.tailMine,
                tail && !mine && styles.tailPeer,
                selected && { borderWidth: 2, borderColor: colors.lilac2 },
              ]}
            >
              {showSender && group ? <Text style={[styles.sender, { color }]}>{name}</Text> : null}
              {forwarded ? <View style={styles.forwarded}><Ionicons name="arrow-redo-outline" size={11} color={bubble?.color ?? (mine ? colors.mineInk : colors.faint)} /><Text style={[styles.forwardedText, { color: bubble?.color ?? (mine ? colors.mineInk : colors.faint) }]}>{t("forward.label")}</Text></View> : null}
              {inlineText ? (
                <InlineMetaText text={inlineText.text} textStyle={inlineText.style} maxContentWidth={cardMaxWidth} meta={<View style={styles.metaInline}>
                {starBadge(bubble?.color ?? (mine ? colors.mineInk : colors.faint))}
                {edited ? <Text style={[styles.time, { color: bubble?.color ?? (mine ? colors.mineInk : colors.faint), fontStyle: "italic" }]}>{t("chatExtras.edited")}</Text> : null}
                <Text style={[styles.time, { color: bubble?.color ?? (mine ? colors.mineInk : colors.faint) }]}>{pending ? "…" : time}</Text>
                {mine && !pending && !group ? <Ionicons
                  name={receipt === "sent" ? "checkmark" : "checkmark-done"}
                  size={receipt === "read" ? 14 : 13}
                  color={receipt === "read" ? READ_TICK : bubble?.color ?? colors.mineInk}
                  accessibilityLabel={t(receipt === "read" ? "receipts.read" : receipt === "sent" ? "receipts.sent" : "receipts.delivered")}
                /> : null}
                {mine && !pending && group ? <Ionicons name="checkmark" size={13} color={bubble?.color ?? colors.mineInk} accessibilityLabel={t("sent")} /> : null}
                {readLabel ? <Text style={[styles.time, { color: bubble?.color ?? (mine ? colors.mineInk : colors.faint) }]}>{readLabel}</Text> : null}
</View>}>
                  {isPollPlaintext(message.plaintext)
                ? <PollCard plaintext={message.plaintext} tally={poll} fromMe={mine} ink={bubble?.color} onVote={(choices) => onVote?.(message, choices)} />
                : isActivityPlaintext(message.plaintext)
                  ? <ChatActivityCard conversationId={conversation.id} plaintext={message.plaintext} />
                  : translation?.status === "ready" && translation.showing && translation.text && !isPollPlaintext(message.plaintext)
                ? (searchQuery?.trim() && matchesSearchQuery(translation.text, searchQuery)
                  ? <HighlightedText text={translation.text} query={searchQuery} selectable style={{ fontSize: 15.5, lineHeight: 21, color: bubble?.color ?? (mine ? colors.mineInk : colors.ink) }} />
                  : <Text selectable style={{ fontSize: 15.5, lineHeight: 21, color: bubble?.color ?? (mine ? colors.mineInk : colors.ink) }}>{translation.text}</Text>)
                : searchQuery?.trim() && matchesSearchQuery(assistantVisibleText(message.plaintext), searchQuery) && !message.plaintext.startsWith("PM1")
                  ? <HighlightedText text={assistantVisibleText(message.plaintext)} query={searchQuery} selectable style={{ fontSize: 15.5, lineHeight: 21, color: bubble?.color ?? (mine ? colors.mineInk : colors.ink) }} />
                  : <NativeMessageBody conversationId={conversation.id} plaintext={message.plaintext} fromMe={mine} onRetry={onRetry} color={bubble?.color} mediaWidth={mediaOnly ? Math.min(cardMaxWidth + 24, mediaWidth + 24) : mediaWidth} cardMaxWidth={cardMaxWidth} messageId={message.id} edgeToEdge={mediaOnly} onReact={onReact ? (emoji) => onReact(message, emoji) : undefined} reactions={group ? reactions : undefined} reactorName={group ? (actor) => {
                if (actor === "me") return t("musicShare.you");
                if (actor.startsWith("u:")) {
                  const member = conversation.members?.find((item) => item.userId === actor.slice(2));
                  return member?.displayName?.trim() || member?.username || t("musicShare.member");
                }
                return t("musicShare.member");
              } : undefined} />}
                </InlineMetaText>
              ) : (
                <>
                  {isPollPlaintext(message.plaintext)
                ? <PollCard plaintext={message.plaintext} tally={poll} fromMe={mine} ink={bubble?.color} onVote={(choices) => onVote?.(message, choices)} />
                : isActivityPlaintext(message.plaintext)
                  ? <ChatActivityCard conversationId={conversation.id} plaintext={message.plaintext} />
                  : translation?.status === "ready" && translation.showing && translation.text && !isPollPlaintext(message.plaintext)
                ? (searchQuery?.trim() && matchesSearchQuery(translation.text, searchQuery)
                  ? <HighlightedText text={translation.text} query={searchQuery} selectable style={{ fontSize: 15.5, lineHeight: 21, color: bubble?.color ?? (mine ? colors.mineInk : colors.ink) }} />
                  : <Text selectable style={{ fontSize: 15.5, lineHeight: 21, color: bubble?.color ?? (mine ? colors.mineInk : colors.ink) }}>{translation.text}</Text>)
                : searchQuery?.trim() && matchesSearchQuery(assistantVisibleText(message.plaintext), searchQuery) && !message.plaintext.startsWith("PM1")
                  ? <HighlightedText text={assistantVisibleText(message.plaintext)} query={searchQuery} selectable style={{ fontSize: 15.5, lineHeight: 21, color: bubble?.color ?? (mine ? colors.mineInk : colors.ink) }} />
                  : <NativeMessageBody conversationId={conversation.id} plaintext={message.plaintext} fromMe={mine} onRetry={onRetry} color={bubble?.color} mediaWidth={mediaOnly ? Math.min(cardMaxWidth + 24, mediaWidth + 24) : mediaWidth} cardMaxWidth={cardMaxWidth} messageId={message.id} edgeToEdge={mediaOnly} onReact={onReact ? (emoji) => onReact(message, emoji) : undefined} reactions={group ? reactions : undefined} reactorName={group ? (actor) => {
                if (actor === "me") return t("musicShare.you");
                if (actor.startsWith("u:")) {
                  const member = conversation.members?.find((item) => item.userId === actor.slice(2));
                  return member?.displayName?.trim() || member?.username || t("musicShare.member");
                }
                return t("musicShare.member");
              } : undefined} />}
                </>
              )}
              {inlineText ? null : <View style={mediaOnly ? styles.metaOverlay : styles.meta}>
                {starBadge(mediaOnly ? "#FFFFFF" : (bubble?.color ?? (mine ? colors.mineInk : colors.faint)))}
                {edited ? <Text style={[styles.time, { color: mediaOnly ? "#FFFFFF" : (bubble?.color ?? (mine ? colors.mineInk : colors.faint)), fontStyle: "italic" }]}>{t("chatExtras.edited")}</Text> : null}
                <Text style={[styles.time, { color: mediaOnly ? "#FFFFFF" : (bubble?.color ?? (mine ? colors.mineInk : colors.faint)) }]}>{pending ? "…" : time}</Text>
                {mine && !pending && !group ? <Ionicons
                  name={receipt === "sent" ? "checkmark" : "checkmark-done"}
                  size={receipt === "read" ? 14 : 13}
                  color={receipt === "read" ? READ_TICK : (mediaOnly ? "#FFFFFF" : (bubble?.color ?? colors.mineInk))}
                  accessibilityLabel={t(receipt === "read" ? "receipts.read" : receipt === "sent" ? "receipts.sent" : "receipts.delivered")}
                /> : null}
                {mine && !pending && group ? <Ionicons name="checkmark" size={13} color={mediaOnly ? "#FFFFFF" : (bubble?.color ?? colors.mineInk)} accessibilityLabel={t("sent")} /> : null}
                {readLabel ? <Text style={[styles.time, { color: mediaOnly ? "#FFFFFF" : (bubble?.color ?? (mine ? colors.mineInk : colors.faint)) }]}>{readLabel}</Text> : null}
              </View>}
              {translation ? (
                <TranslationBlock
                  state={translation}
                  ink={bubble?.color ?? (mine ? colors.mineInk : colors.ink)}
                  inlinePrimary={Boolean(translation.status === "ready" && translation.showing && translation.text && !isPollPlaintext(message.plaintext))}
                  onToggle={() => onToggleTranslation?.(message)}
                  onRetry={() => onRetryTranslation?.(message)}
                  onBetterTranslation={onBetterTranslation ? () => onBetterTranslation(message) : undefined}
                />
              ) : null}
            </View>
          </Pressable>
        </Animated.View>
      </GestureDetector>
      {reactions?.length ? <ReactionChips reactions={reactions} mine={mine} onToggle={(emoji) => onReact?.(message, emoji)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { width: "100%", overflow: "hidden" },
  // Rows are transparent so the chat wallpaper and theme show through; the swipe
  // actions are inset pills revealed only while the row travels.
  reveal: { position: "absolute", top: 2, bottom: 2, width: 0, opacity: 0, overflow: "hidden", justifyContent: "center", borderRadius: 16 },
  revealStart: { left: 0 },
  revealEnd: { right: 0 },
  action: { width: ACTION, flex: 1, alignItems: "center", justifyContent: "center", gap: 4 },
  actionText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
  foreground: { width: "100%" },
  line: { width: "100%", flexDirection: "row", alignItems: "flex-end", gap: 8 },
  lineMine: { justifyContent: "flex-end" },
  linePeer: { justifyContent: "flex-start" },
  checkbox: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, marginBottom: 8 },
  bubble: { maxWidth: "78%", minWidth: 72, borderRadius: 18, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6 },
  bubbleMediaOnly: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, overflow: "hidden" },
  tailMine: { borderBottomEndRadius: 6 },
  tailPeer: { borderBottomStartRadius: 6 },
  sender: { fontSize: 12, fontWeight: "700", marginBottom: 2 },
  avatar: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", marginBottom: 2 },
  avatarSpacer: { width: 28 },
  avatarText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
  meta: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 4, marginTop: 3 },
  metaOverlay: { position: "absolute", right: 8, bottom: 8, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 10, backgroundColor: "rgba(10,10,16,0.58)" },
  metaInline: { flexDirection: "row", alignItems: "center", gap: 3 },
  bodyText: { fontSize: 16, lineHeight: 22 },
  time: { fontSize: 11 },
  forwarded: { flexDirection: "row", alignItems: "center", gap: 4, marginBottom: 3, opacity: 0.8 },
  forwardedText: { fontSize: 11, fontStyle: "italic" },
});

/** Read ticks: a bright blue that reads on both light and dark bubbles. */
const READ_TICK = "#38BDF8";

// Memoized: a new message or a typing ping no longer re-renders every visible bubble.
export const SwipeableMessage = React.memo(SwipeableMessageRow);
