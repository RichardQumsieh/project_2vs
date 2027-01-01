import { BlockUserAction } from "./block-button";
import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useMemo, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChatLiveBgPicker } from "./chat-live-bg";
import type { ChatWallpaperChoice } from "./chat-live-bg-model";
import {
  getChatWallpaperOverride,
  getResolvedChatWallpaper,
  loadResolvedChatWallpaper,
  setChatWallpaperOverride,
  setGlobalChatWallpaper,
  subscribeResolvedChatWallpaper,
} from "./chat-live-bg-store";
import { memberColor, memberInitials, memberLabel } from "../../frontend/lib/group-presentation";
import type { LocalMessage } from "../../frontend/lib/crypto/types";
import { api, type Conversation } from "./api";
import {
  MEDIA_FILTERS, boardStats, confirmCopy, directMembers, indexAfterDelete, mediaCounts, mediaItems, memberPlan, neighbourMedia,
  type InfoMember, type MediaFilter, type MediaItem, type MemberAction,
} from "./chat-info-model";
import { t, dirIcon } from "./i18n";
import { setChatAutoTranslate, useAutoTranslateSettings, type ChatTranslateOverride } from "./auto-translate";
import { NativeMessageBody } from "./message-body";
import type { DeleteScope } from "./message-actions";
import { PressableScale } from "./motion";
import { PersonBadge } from "./person-badge";
import { PersonProfileSheet } from "./profile-screen";
import { GroupBlendCard } from "./taste-match-card";
import { StatusLine, StatusPill } from "./status-line";
import { useColors } from "./theme";
import { ChatFindPanel } from "./chat-find";
import { GroupActions, GroupProfileHeader, type GroupEvent } from "./group-info-panel";

const NEON = "#67E8F9";
export type InfoTab = "board" | "members" | "media" | "find";
const TABS: { id: InfoTab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: "board", label: t("chatInfo.board"), icon: "grid" },
  { id: "members", label: t("app.members"), icon: "people" },
  { id: "media", label: t("chatInfo.media"), icon: "images" },
  { id: "find", label: t("chatExtras.find"), icon: "search" },
];
const PAGE = 60;

/**
 * One info screen for 1:1 and group chats: a Board with the chat at a glance, the Members (with
 * admin controls in groups), and every photo, video, voice note and file in the chat.
 */
export function ChatInfoScreen({
  conversation, messages, selfUserId, visible, initialTab = "board", onClose, onChanged, onLeave, onRemoveMember, onRenamed,
  onShowInChat, onDeleteMedia, deleteScopesFor, onGroupEvent,
}: {
  conversation: Conversation;
  messages: readonly LocalMessage[];
  selfUserId: string | null;
  visible: boolean;
  initialTab?: InfoTab;
  onClose: () => void;
  onChanged: () => void;
  onLeave?: (actor: string) => Promise<void>;
  onRemoveMember?: (userId: string, label: string) => Promise<void>;
  onRenamed?: (title: string) => Promise<void>;
  onShowInChat: (messageId: string) => void;
  onDeleteMedia: (message: LocalMessage, scope: DeleteScope) => Promise<void>;
  deleteScopesFor: (message: LocalMessage) => DeleteScope[];
  onGroupEvent?: (event: GroupEvent | "promoted" | "demoted", target?: { name: string; userId: string }) => Promise<void>;
}) {
  const colors = useColors();
  const autoTranslate = useAutoTranslateSettings();
  const chatTranslateMode: ChatTranslateOverride = autoTranslate.perChat[conversation.id] ?? "inherit";
  const insets = useSafeAreaInsets();
  const [liveBg, setLiveBg] = useState<ChatWallpaperChoice | null>(() => getResolvedChatWallpaper(conversation.id));
  const [hasChatOverride, setHasChatOverride] = useState<boolean>(() => getChatWallpaperOverride(conversation.id) !== null);
  const group = conversation.type === "GROUP";
  const accent = colors.scheme === "dark" ? NEON : colors.purple;
  const [tab, setTab] = useState<InfoTab>(initialTab);
  const [filter, setFilter] = useState<MediaFilter>("all");
  const [members, setMembers] = useState<InfoMember[]>(() => group ? (conversation.members ?? []) : directMembers(conversation, selfUserId));
  const [title, setTitle] = useState(conversation.title ?? "");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [profileOpen, setProfileOpen] = useState(false);

  useEffect(() => {
    setMembers(group ? (conversation.members ?? []) : directMembers(conversation, selfUserId));
    setTitle(conversation.title ?? "");
  }, [conversation, group, selfUserId]);
  useEffect(() => { if (visible) { setTab(initialTab); setError(""); } else { setViewerId(null); } }, [visible, initialTab]);
  useEffect(() => { setShown(PAGE); }, [filter]);
  useEffect(() => {
    let alive = true;
    void loadResolvedChatWallpaper(conversation.id).then((choice) => {
      if (alive) {
        setLiveBg(choice);
        setHasChatOverride(getChatWallpaperOverride(conversation.id) !== null);
      }
    });
    const unsub = subscribeResolvedChatWallpaper(conversation.id, (choice) => {
      if (alive) {
        setLiveBg(choice);
        setHasChatOverride(getChatWallpaperOverride(conversation.id) !== null);
      }
    });
    return () => { alive = false; unsub(); };
  }, [conversation.id]);

  const me = members.find((member) => member.userId === selfUserId);
  const admin = group && me?.role === "ADMIN";
  const stats = useMemo(() => boardStats(messages, selfUserId), [messages, selfUserId]);
  const counts = useMemo(() => mediaCounts(messages), [messages]);
  const items = useMemo(() => mediaItems(messages, filter), [messages, filter]);
  const allItems = useMemo(() => mediaItems(messages), [messages]);
  const heading = group ? conversation.title?.trim() || "Group" : conversation.peer?.displayName?.trim() || conversation.peer?.username || "Chat";
  const nameOf = (userId: string | undefined, fromMe: boolean) => {
    if (fromMe) return "You";
    const found = members.find((member) => member.userId === userId);
    return found ? memberLabel(found) : conversation.peer?.displayName || conversation.peer?.username || "Member";
  };

  async function rename() {
    const next = title.trim();
    if (!next || !admin) return;
    setError("");
    try {
      await api.renameGroup(conversation.id, next);
      await onRenamed?.(next);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("chatInfo.couldNotRenameThe"));
    }
  }

  async function add() {
    const needle = query.trim().replace(/^@/, "");
    if (needle.length < 2) return;
    setError("");
    try {
      const page = await api.searchPeople(needle);
      const person = page.users.find((user) => user.username === needle) ?? (page.users.length === 1 ? page.users[0] : null);
      if (!person) { setError(t("chatInfo.noPersonMatchesThat")); return; }
      await api.addGroupMember(conversation.id, person.id);
      setMembers((current) => current.some((member) => member.userId === person.id) ? current : [...current, {
        userId: person.id, username: person.username, displayName: person.displayName, avatarUrl: person.avatarUrl, role: "MEMBER" as const,
      }]);
      setQuery("");
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("chatInfo.couldNotAddThat"));
    }
  }

  function manage(member: InfoMember, action: MemberAction) {
    const label = memberLabel(member);
    const plan = memberPlan({ members, selfUserId, targetUserId: member.userId, group });
    const allowed = action === "promote" ? plan.canPromote : action === "demote" ? plan.canDemote : plan.canRemove;
    if (!allowed) { setError(plan.blocked ?? t("chatInfo.youCanTDo")); return; }
    const copy = confirmCopy(action, plan.isSelf && action === "demote" ? "yourself" : label);
    Alert.alert(copy.title, copy.message, [
      { text: t("app.cancel"), style: "cancel" },
      {
        text: copy.confirm,
        style: copy.destructive ? "destructive" : "default",
        onPress: () => {
          setError("");
          if (action === "remove") {
            void (onRemoveMember ? onRemoveMember(member.userId, label) : Promise.reject(new Error("Removing people isn't available here."))).then(() => {
              setMembers((current) => current.filter((item) => item.userId !== member.userId));
              onChanged();
            }).catch((cause) => setError(cause instanceof Error ? cause.message : t("chatInfo.couldNotRemoveThat")));
            return;
          }
          const role = action === "promote" ? "ADMIN" : "MEMBER";
          void api.setGroupMemberRole(conversation.id, member.userId, role).then(async () => {
            setMembers((current) => current.map((item) => item.userId === member.userId ? { ...item, role } : item));
            onChanged();
            await onGroupEvent?.(action === "promote" ? "promoted" : "demoted", { name: label, userId: member.userId }).catch(() => undefined);
          }).catch((cause) => setError(cause instanceof Error ? cause.message : t("chatInfo.couldNotChangeThat")));
        },
      },
    ]);
  }

  const viewerIndex = viewerId ? allItems.findIndex((item) => item.message.id === viewerId) : -1;
  const viewerItem = viewerIndex >= 0 ? allItems[viewerIndex] : null;

  function confirmDeleteMedia(item: MediaItem) {
    const scopes = deleteScopesFor(item.message);
    const noun = item.kind === "image" || item.kind === "album" ? t("chatInfo.nounPhoto") : item.kind === "voice" ? t("chatInfo.nounVoice") : item.kind === "video" ? t("chatInfo.nounVideo") : t("chatInfo.nounFile");
    const after = neighbourMedia(allItems, item.message.id, 1) ?? neighbourMedia(allItems, item.message.id, -1);
    const run = (scope: DeleteScope) => {
      setError("");
      void onDeleteMedia(item.message, scope).then(() => {
        setViewerId((current) => current === item.message.id ? (after && indexAfterDelete(allItems.length, viewerIndex) >= 0 ? after.message.id : null) : current);
      }).catch((cause) => setError(cause instanceof Error ? cause.message : t("chatInfo.deleteMediaFailed", { noun })));
    };
    Alert.alert(t("chatInfo.deleteTitle", { noun }), t("chatInfo.thisCanTBe"), [
      { text: t("app.cancel"), style: "cancel" },
      { text: t("deleteForMe"), style: "destructive", onPress: () => run("me") },
      ...(scopes.includes("everyone") ? [{ text: t("deleteForEveryone"), style: "destructive" as const, onPress: () => run("everyone") }] : []),
    ]);
  }

  function showInChat(item: MediaItem) {
    setViewerId(null);
    onShowInChat(item.message.id);
  }

  const card = { borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.04)" : colors.paper };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { backgroundColor: colors.bg }]}>
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 14) + 6 }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("cancel")} hitSlop={10} onPress={onClose} style={styles.back}>
            <Ionicons name={dirIcon("chevron-back")} size={22} color={colors.ink} />
          </Pressable>
          <Text style={[styles.title, { color: colors.ink }]} numberOfLines={1}>{group ? t("groupInfo") : heading}</Text>
        </View>
        <View style={styles.tabs} accessibilityRole="tablist">
          {TABS.map((item) => {
            const on = tab === item.id;
            return <PressableScale key={item.id} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={item.label} onPress={() => setTab(item.id)} style={[styles.tab, on ? { backgroundColor: accent } : { borderColor: colors.line, borderWidth: 1 }]}>
              <Ionicons name={item.icon} size={14} color={on ? "#04111A" : colors.ink} />
              <Text style={[styles.tabText, { color: on ? "#04111A" : colors.ink }]}>{item.label}</Text>
            </PressableScale>;
          })}
        </View>

        <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 16) + 24 }]} keyboardShouldPersistTaps="handled">
          {tab === "find" ? <ChatFindPanel conversationId={conversation.id} messages={messages} nameOf={(message) => nameOf(message.senderUserId, Boolean(message.fromMe))} onShowInChat={onShowInChat} /> : null}
          {tab === "board" ? <>
            {group ? <GroupProfileHeader conversation={conversation} admin={Boolean(admin)} memberCount={members.length} onChanged={onChanged} onEvent={onGroupEvent ? (event) => onGroupEvent(event) : undefined} onError={setError} /> : null}
            <View style={[styles.hero, group ? { display: "none" } : null]}>
              {group
                ? <View style={[styles.avatar, { backgroundColor: memberColor(conversation.id) }]}><Text style={styles.avatarText}>{memberInitials(heading)}</Text></View>
                : <Pressable accessibilityRole="button" accessibilityLabel={"View " + heading + "'s profile"} disabled={!conversation.peer} onPress={() => setProfileOpen(true)}>
                  <PersonBadge person={conversation.peer} title={heading} size={72} />
                </Pressable>}
              <Text style={[styles.name, { color: colors.ink }]}>{heading}</Text>
              <Text style={{ color: colors.muted }}>{group ? members.length + " members" : conversation.peer ? "@" + conversation.peer.username : t("chatInfo.directChat")}</Text>
              {!group && conversation.peer ? <>
                <StatusPill status={conversation.peer.status} style={{ marginTop: 4 }} />
                {conversation.peer.bio ? <Text numberOfLines={3} style={{ color: colors.ink, textAlign: "center", lineHeight: 20, paddingHorizontal: 12 }}>{conversation.peer.bio}</Text> : null}
                <Pressable accessibilityRole="button" onPress={() => setProfileOpen(true)} hitSlop={6}><Text style={{ color: colors.purple, fontWeight: "700", fontSize: 13 }}>{t("chatInfo.viewProfile")}</Text></Pressable>
              </> : null}
              <View style={styles.secure}><Ionicons name="shield-checkmark" size={13} color="#34D399" /><Text style={styles.secureText}>{t("callScreen.endToEndEncrypted")}</Text></View>
            </View>
            <View style={styles.statGrid}>
              {[
                { label: t("chatInfo.messages"), value: stats.messages, go: null as MediaFilter | null },
                { label: t("chatInfo.photos"), value: counts.photos, go: "photos" as MediaFilter },
                { label: t("chatInfo.videos"), value: counts.videos, go: "videos" as MediaFilter },
                { label: t("chatInfo.voice"), value: counts.audio, go: "audio" as MediaFilter },
                { label: t("chatInfo.files"), value: counts.files, go: "files" as MediaFilter },
              ].map((stat) => <PressableScale key={stat.label} accessibilityRole="button" accessibilityLabel={stat.value + " " + stat.label} disabled={!stat.go} onPress={() => { if (stat.go) { setFilter(stat.go); setTab("media"); } }} style={[styles.stat, card]}>
                <Text style={[styles.statValue, { color: colors.ink }]}>{stat.value}</Text>
                <Text style={[styles.statLabel, { color: colors.muted }]}>{stat.label}</Text>
              </PressableScale>)}
            </View>
            <GroupBlendCard conversationId={conversation.id} />
            <Text style={[styles.section, { color: colors.muted }]}>{t("chatInfo.wallpaper")}</Text>
            <View style={[styles.box, card]}>
              <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17 }}>{t("chatInfo.wallpaperDetail")}</Text>
              <ChatLiveBgPicker
                current={liveBg}
                active={visible && tab === "board"}
                onSelectChat={(choice) => {
                  setLiveBg(choice && choice.kind !== "none" ? choice : null);
                  setHasChatOverride(choice !== null);
                  void setChatWallpaperOverride(conversation.id, choice);
                }}
                onSelectAll={(choice) => {
                  setLiveBg(choice && choice.kind !== "none" ? choice : null);
                  setHasChatOverride(false);
                  void setChatWallpaperOverride(conversation.id, null);
                  void setGlobalChatWallpaper(choice);
                }}
              />
              {/* Per-chat on-device auto-translate override (100% local via ML Kit) */}
              <View style={{ marginTop: 14, gap: 6 }}>
                <Text style={{ fontSize: 13, fontWeight: "700", color: colors.ink }}>{t("autoTranslate.chatTitle")}</Text>
                <Text style={{ fontSize: 12, color: colors.muted }}>{t("autoTranslate.settingsDesc")}</Text>
                <View style={{ flexDirection: "row", gap: 8, marginTop: 2 }}>
                  {(["inherit", "on", "off"] as const).map((mode) => {
                    const active = chatTranslateMode === mode;
                    const label =
                      mode === "inherit"
                        ? t("autoTranslate.inherit", { state: autoTranslate.enabled ? t("autoTranslate.on") : t("autoTranslate.off") })
                        : mode === "on"
                          ? t("autoTranslate.on")
                          : t("autoTranslate.off");
                    return (
                      <Pressable
                        key={mode}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: active }}
                        onPress={() => { void setChatAutoTranslate(conversation.id, mode); }}
                        style={{
                          flex: 1,
                          alignItems: "center",
                          paddingVertical: 8,
                          paddingHorizontal: 6,
                          borderRadius: 12,
                          borderWidth: 1,
                          borderColor: active ? colors.purple : colors.line,
                          backgroundColor: active ? colors.lilac : colors.paper,
                        }}
                      >
                        <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: "700", color: active ? colors.purple : colors.muted }}>
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              {hasChatOverride ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setHasChatOverride(false);
                    void setChatWallpaperOverride(conversation.id, null);
                  }}
                  style={{ alignSelf: "flex-start", paddingVertical: 4 }}
                >
                  <Text style={{ color: accent, fontSize: 12, fontWeight: "600" }}>{t("chatInfo.useGlobalWallpaper")}</Text>
                </Pressable>
              ) : null}
            </View>
            {!group && conversation.peer ? <BlockUserAction userId={conversation.peer.id} label={conversation.peer.displayName || "@" + conversation.peer.username} onChanged={() => onChanged?.()} /> : null}
            {stats.firstAt ? <Text style={{ color: colors.muted }}>{t("chatInfo.talkingSince")}{" "}{new Date(stats.firstAt).toLocaleDateString()}{stats.lastAt ? " · last message " + new Date(stats.lastAt).toLocaleDateString() : ""}</Text> : null}
            {group ? <>
              <Text style={[styles.section, { color: colors.muted }]}>{t("chatInfo.admins")}</Text>
              <View style={[styles.box, card]}>
                {members.filter((member) => member.role === "ADMIN").map((member) => <View key={member.userId} style={styles.line}>
                  <PersonBadge person={member} title={memberLabel(member)} size={28} />
                  <Text style={{ color: colors.ink, fontWeight: "700", flex: 1 }}>{memberLabel(member)}{member.userId === selfUserId ? t("chatInfo.you") : ""}</Text>
                  <Ionicons name="star" size={14} color={accent} />
                </View>)}
              </View>
              {stats.bySender.length > 1 ? <>
                <Text style={[styles.section, { color: colors.muted }]}>{t("chatInfo.mostActive")}</Text>
                <View style={[styles.box, card]}>
                  {stats.bySender.slice(0, 3).map((row) => <View key={row.key} style={styles.line}>
                    <Text style={{ color: colors.ink, flex: 1 }}>{nameOf(row.key, row.key === selfUserId)}</Text>
                    <Text style={{ color: colors.muted }}>{row.count}</Text>
                  </View>)}
                </View>
              </> : null}
              {admin ? <>
                <Text style={[styles.section, { color: colors.muted }]}>{t("chatInfo.groupName")}</Text>
                <View style={styles.row}>
                  <TextInput value={title} onChangeText={setTitle} placeholder={t("saveName")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line }]} maxLength={80} />
                  <Pressable accessibilityRole="button" accessibilityLabel={t("saveName")} onPress={() => void rename()} style={styles.action}>
                    <Text style={[styles.actionText, { color: accent }]}>{t("saveName")}</Text>
                  </Pressable>
                </View>
              </> : null}
              <GroupActions conversation={conversation} onSearch={() => setTab("find")} onMedia={() => setTab("media")} onChanged={onChanged} onError={setError} />
              {onLeave ? <Pressable accessibilityRole="button" accessibilityLabel={t("leaveGroup")} onPress={() => void onLeave(me?.displayName?.trim() || me?.username || "A member")} style={styles.leave}>
                <Text style={styles.danger}>{t("leaveGroup")}</Text>
              </Pressable> : null}
            </> : <Text style={{ color: colors.muted, lineHeight: 20 }}>{t("chatInfo.messagesAndMediaIn")}</Text>}
          </> : null}

          {tab === "members" ? <>
            {focusedId ? <PersonBadge person={members.find((member) => member.userId === focusedId)} size={140} /> : null}
            {members.map((member) => {
              const label = memberLabel(member);
              const plan = memberPlan({ members, selfUserId, targetUserId: member.userId, group });
              return <View key={member.userId} style={[styles.box, card]}>
                <View style={styles.line}>
                  <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => setFocusedId((current) => current === member.userId ? null : member.userId)}>
                    <PersonBadge person={member} title={label} size={36} />
                  </Pressable>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.ink, fontWeight: "700" }}>{label}{member.userId === selfUserId ? t("chatInfo.you") : ""}</Text>
                    <Text style={{ color: colors.muted, fontSize: 12 }}>@{member.username}{group ? " · " + (member.role === "ADMIN" ? t("chatInfo.admin") : t("chatInfo.member")) : ""}</Text>
                    <StatusLine status={member.status} size={12} max={60} style={{ marginTop: 2 }} />
                  </View>
                </View>
                {group && (plan.canPromote || plan.canDemote || plan.canRemove || plan.blocked) ? <View style={styles.memberActions}>
                  {plan.canPromote ? <Pressable accessibilityRole="button" accessibilityLabel={"Make " + label + " admin"} onPress={() => manage(member, "promote")} style={styles.chipBtn}><Text style={[styles.actionText, { color: accent }]}>{t("chatInfo.makeAdmin")}</Text></Pressable> : null}
                  {plan.canDemote ? <Pressable accessibilityRole="button" accessibilityLabel={plan.isSelf ? t("chatInfo.stepDownAsAdmin") : "Remove " + label + " as admin"} onPress={() => manage(member, "demote")} style={styles.chipBtn}><Text style={[styles.actionText, { color: accent }]}>{plan.isSelf ? t("chatInfo.stepDown") : t("chatInfo.removeAdmin")}</Text></Pressable> : null}
                  {plan.canRemove ? <Pressable accessibilityRole="button" accessibilityLabel={t("removeMember")} onPress={() => manage(member, "remove")} style={styles.chipBtn}><Text style={styles.danger}>{t("removeMember")}</Text></Pressable> : null}
                  {plan.blocked ? <Text style={{ color: colors.muted, fontSize: 12, flex: 1 }}>{plan.blocked}</Text> : null}
                </View> : null}
              </View>;
            })}
            {!group ? <Text style={{ color: colors.muted }}>{t("chatInfo.directChatsHaveNo")}</Text> : null}
            {admin ? <View style={styles.row}>
              <TextInput value={query} onChangeText={setQuery} placeholder={t("chatInfo.username")} placeholderTextColor={colors.faint} autoCapitalize="none" style={[styles.input, { color: colors.ink, borderColor: colors.line }]} />
              <Pressable accessibilityRole="button" accessibilityLabel={t("addMember")} onPress={() => void add()} style={styles.action}>
                <Text style={[styles.actionText, { color: accent }]}>{t("addMember")}</Text>
              </Pressable>
            </View> : null}
          </> : null}

          {tab === "media" ? <MediaTab
            items={items} counts={counts} filter={filter} onFilter={setFilter} conversationId={conversation.id} shown={shown} onMore={() => setShown((n) => n + PAGE)}
            accent={accent} nameOf={nameOf} onOpen={(item) => setViewerId(item.message.id)}
          /> : null}

          {!!error && <Text style={styles.danger}>{error}</Text>}
        </KeyboardAwareScrollView>

        <MediaViewer
          item={viewerItem} index={viewerIndex} total={allItems.length} conversationId={conversation.id} accent={accent} sender={viewerItem ? nameOf(viewerItem.message.senderUserId, viewerItem.message.fromMe) : ""}
          onClose={() => setViewerId(null)}
          onStep={(step) => { if (viewerItem) { const next = neighbourMedia(allItems, viewerItem.message.id, step); if (next) setViewerId(next.message.id); } }}
          onShowInChat={showInChat}
          onDelete={confirmDeleteMedia}
        />
      </View>
      {profileOpen && conversation.peer ? <PersonProfileSheet person={conversation.peer} onClose={() => setProfileOpen(false)} /> : null}
    </Modal>
  );
}

function MediaTab({ items, counts, filter, onFilter, conversationId, shown, onMore, accent, nameOf, onOpen }: {
  items: MediaItem[]; counts: Record<MediaFilter, number>; filter: MediaFilter; onFilter: (f: MediaFilter) => void; conversationId: string;
  shown: number; onMore: () => void; accent: string; nameOf: (userId: string | undefined, fromMe: boolean) => string; onOpen: (item: MediaItem) => void;
}) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const tile = Math.floor((width - 32 - 12) / 3);
  const visual = items.filter((item) => item.kind === "image" || item.kind === "album" || item.kind === "video").slice(0, shown);
  const other = items.filter((item) => item.kind === "voice" || item.kind === "file").slice(0, shown);
  return <>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
      {MEDIA_FILTERS.map((f) => {
        const on = filter === f.id;
        return <PressableScale key={f.id} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => onFilter(f.id)} style={[styles.filter, on ? { backgroundColor: accent } : { borderColor: colors.line, borderWidth: 1 }]}>
          <Text style={[styles.tabText, { color: on ? "#04111A" : colors.ink }]}>{f.label} {counts[f.id]}</Text>
        </PressableScale>;
      })}
    </ScrollView>
    {items.length === 0 ? <Text style={{ color: colors.muted }}>{t("noMedia")}</Text> : null}
    {visual.length ? <View style={styles.grid}>
      {visual.map((item) => <View key={item.message.id} style={[styles.tile, { width: tile, height: tile, backgroundColor: colors.lilac }]}>
        <NativeMessageBody conversationId={conversationId} plaintext={item.message.plaintext} fromMe={Boolean(item.message.fromMe)} mediaWidth={tile} />
        <Pressable accessibilityRole="button" accessibilityLabel={"Open from " + nameOf(item.message.senderUserId, item.message.fromMe)} onPress={() => onOpen(item)} style={StyleSheet.absoluteFill} />
        {item.kind === "video" ? <View pointerEvents="none" style={styles.tileBadge}><Ionicons name="play" size={12} color="#FFFFFF" /></View> : null}
      </View>)}
    </View> : null}
    {other.map((item) => <View key={item.message.id} style={[styles.box, { borderColor: colors.line }]}>
      <NativeMessageBody conversationId={conversationId} plaintext={item.message.plaintext} fromMe={Boolean(item.message.fromMe)} />
      <View style={styles.line}>
        <Text style={{ color: colors.muted, fontSize: 12, flex: 1 }}>{nameOf(item.message.senderUserId, item.message.fromMe)} · {new Date(item.at).toLocaleDateString()}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("chatInfo.open")} onPress={() => onOpen(item)} hitSlop={8}><Text style={[styles.actionText, { color: accent }]}>{t("chatInfo.options")}</Text></Pressable>
      </View>
    </View>)}
    {items.length > shown ? <Pressable accessibilityRole="button" onPress={onMore} style={styles.more}><Text style={[styles.actionText, { color: accent }]}>{t("chatInfo.showMore")}</Text></Pressable> : null}
  </>;
}

function MediaViewer({ item, index, total, conversationId, accent, sender, onClose, onStep, onShowInChat, onDelete }: {
  item: MediaItem | null; index: number; total: number; conversationId: string; accent: string; sender: string;
  onClose: () => void; onStep: (step: 1 | -1) => void; onShowInChat: (item: MediaItem) => void; onDelete: (item: MediaItem) => void;
}) {
  const { width } = useWindowDimensions();
  // The list is newest first, so "next" (older) is the higher index.
  const button = (label: string, icon: keyof typeof Ionicons.glyphMap, onPress: () => void, color = "#FFFFFF", disabled = false) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} hitSlop={8} style={[styles.vbtn, disabled && { opacity: 0.35 }]}>
      <Ionicons name={icon} size={22} color={color} />
      <Text style={[styles.vlabel, { color }]}>{label}</Text>
    </Pressable>;
  return <Modal visible={Boolean(item)} animationType="fade" onRequestClose={onClose}>
    <View style={styles.viewer}>
      <View style={styles.vtop}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("chatInfo.closeViewer")} onPress={onClose} hitSlop={12}><Ionicons name="close" size={26} color="#FFFFFF" /></Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.vtitle} numberOfLines={1}>{sender}</Text>
          {item ? <Text style={styles.vsub}>{new Date(item.at).toLocaleString()} · {index + 1} of {total}</Text> : null}
        </View>
      </View>
      <View style={styles.vbody}>
        {item ? <NativeMessageBody key={item.message.id} conversationId={conversationId} plaintext={item.message.plaintext} fromMe={Boolean(item.message.fromMe)} mediaWidth={width - 32} /> : null}
      </View>
      <View style={styles.vbar}>
        {button("Newer", "chevron-back", () => onStep(-1), "#FFFFFF", index <= 0)}
        {button("Show in chat", "chatbubble-ellipses", () => item && onShowInChat(item), accent)}
        {button("Delete", "trash", () => item && onDelete(item), "#FB7185")}
        {button("Older", "chevron-forward", () => onStep(1), "#FFFFFF", index >= total - 1)}
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingTop: 18 },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingBottom: 8 },
  back: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 18, fontWeight: "700", flex: 1 },
  tabs: { flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingBottom: 6 },
  tab: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
  tabText: { fontSize: 13, fontWeight: "800" },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  hero: { alignItems: "center", gap: 6, marginBottom: 4 },
  avatar: { width: 72, height: 72, borderRadius: 36, alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#FFFFFF", fontWeight: "700", fontSize: 20 },
  name: { fontSize: 20, fontWeight: "700" },
  secure: { flexDirection: "row", alignItems: "center", gap: 4 },
  secureText: { color: "#34D399", fontSize: 12, fontWeight: "700" },
  statGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  stat: { minWidth: 96, flexGrow: 1, borderWidth: 1, borderRadius: 16, padding: 12, alignItems: "center" },
  statValue: { fontSize: 22, fontWeight: "900" },
  statLabel: { fontSize: 12, fontWeight: "700" },
  section: { fontSize: 12, fontWeight: "700", letterSpacing: 0.4, textTransform: "uppercase", marginTop: 8 },
  box: { borderWidth: 1, borderRadius: 16, padding: 10, gap: 8 },
  line: { flexDirection: "row", alignItems: "center", gap: 10 },
  memberActions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 14, paddingLeft: 46 },
  chipBtn: { minHeight: 36, justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: { flex: 1, minHeight: 44, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12 },
  action: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  actionText: { fontWeight: "700" },
  danger: { color: "#B42318", fontWeight: "700" },
  leave: { marginTop: 12, minHeight: 44, justifyContent: "center" },
  filters: { gap: 8, paddingBottom: 4 },
  filter: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tile: { borderRadius: 10, overflow: "hidden" },
  tileBadge: { position: "absolute", right: 6, bottom: 6, backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 10, padding: 4 },
  more: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  viewer: { flex: 1, backgroundColor: "#04060F", paddingTop: 48 },
  vtop: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingBottom: 10 },
  vtitle: { color: "#FFFFFF", fontWeight: "800", fontSize: 16 },
  vsub: { color: "rgba(255,255,255,0.65)", fontSize: 12 },
  vbody: { flex: 1, alignItems: "center", justifyContent: "center", padding: 16 },
  vbar: { flexDirection: "row", justifyContent: "space-around", paddingVertical: 14, paddingBottom: 30 },
  vbtn: { alignItems: "center", gap: 2, minWidth: 64 },
  vlabel: { fontSize: 11, fontWeight: "700" },
});
