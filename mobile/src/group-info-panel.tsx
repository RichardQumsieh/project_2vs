import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, type Conversation, type GroupReportReason } from "./api";
import { GroupAvatar } from "./group-avatar";
import { GROUP_DESCRIPTION_MAX } from "./group-create-model";
import { pickGroupPhoto } from "./group-photo";
import { isRTL, t } from "./i18n";
import { useColors } from "./theme";

export type GroupEvent = "photo_changed" | "photo_removed" | "description_changed";

const REASONS: GroupReportReason[] = ["csae", "harassment", "hate", "violence", "self_harm", "sexual", "spam", "other"];
const REASON_KEY = {
  csae: "groups.reason.csae", harassment: "groups.reason.harassment", hate: "groups.reason.hate", violence: "groups.reason.violence",
  self_harm: "groups.reason.self_harm", sexual: "groups.reason.sexual", spam: "groups.reason.spam", other: "groups.reason.other",
} as const;

function message(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

type Details = { description: string | null; photoUrl: string | null; muted: boolean; blockedByMe: boolean };

/** Group photo and description at the top of Group info, editable by admins. */
export function GroupProfileHeader({ conversation, admin, memberCount, onChanged, onEvent, onError }: {
  conversation: Conversation;
  admin: boolean;
  memberCount: number;
  onChanged: () => void;
  onEvent?: (event: GroupEvent) => Promise<void>;
  onError: (text: string) => void;
}) {
  const colors = useColors();
  const [details, setDetails] = useState<Details>({ description: conversation.description ?? null, photoUrl: conversation.photoUrl ?? null, muted: false, blockedByMe: false });
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(conversation.description ?? "");

  useEffect(() => {
    let alive = true;
    api.groupDetails(conversation.id).then((result) => {
      if (!alive) return;
      setDetails({ description: result.description, photoUrl: result.photoUrl, muted: result.muted, blockedByMe: result.blockedByMe });
      setDraft(result.description ?? "");
    }).catch((cause) => { if (alive) onError(message(cause, t("groups.couldNotSaveDescription"))); });
    return () => { alive = false; };
  }, [conversation.id]);

  async function changePhoto() {
    if (!admin || busy) return;
    onError("");
    try {
      const picked = await pickGroupPhoto();
      if (!picked) return;
      setBusy(true);
      const result = await api.uploadGroupPhoto(conversation.id, picked.base64);
      setDetails((current) => ({ ...current, photoUrl: result.photoUrl }));
      onChanged();
      await onEvent?.("photo_changed").catch(() => undefined);
    } catch (cause) {
      onError(message(cause, t("groups.couldNotUpdatePhoto")));
    } finally {
      setBusy(false);
    }
  }

  function photoMenu() {
    if (!admin) return;
    if (!details.photoUrl) { void changePhoto(); return; }
    Alert.alert(t("groups.photo"), undefined, [
      { text: t("groups.cancel"), style: "cancel" },
      { text: t("groups.changePhoto"), onPress: () => void changePhoto() },
      { text: t("groups.removePhoto"), style: "destructive", onPress: () => {
        setBusy(true); onError("");
        api.removeGroupPhoto(conversation.id).then(async () => {
          setDetails((current) => ({ ...current, photoUrl: null }));
          onChanged();
          await onEvent?.("photo_removed").catch(() => undefined);
        }).catch((cause) => onError(message(cause, t("groups.couldNotUpdatePhoto")))).finally(() => setBusy(false));
      } },
    ]);
  }

  async function saveDescription() {
    setBusy(true); onError("");
    try {
      const next = draft.trim();
      const result = await api.updateGroupDetails(conversation.id, { description: next || null });
      setDetails((current) => ({ ...current, description: result.description }));
      setEditing(false);
      onChanged();
      if ((result.description ?? "") !== (details.description ?? "")) await onEvent?.("description_changed").catch(() => undefined);
    } catch (cause) {
      onError(message(cause, t("groups.couldNotSaveDescription")));
    } finally {
      setBusy(false);
    }
  }

  const title = conversation.title?.trim() || t("nativeThread.group");
  const align = { textAlign: isRTL() ? "right" : "left" } as const;
  return (
    <View style={styles.hero}>
      <Pressable accessibilityRole={admin ? "button" : "image"} accessibilityLabel={admin ? t("groups.changePhoto") : t("groups.photo")} onPress={photoMenu} disabled={!admin}>
        <GroupAvatar conversationId={conversation.id} title={title} photoUrl={details.photoUrl} size={96} />
        {admin ? <View style={[styles.camera, { backgroundColor: colors.purple, borderColor: colors.bg }]}>{busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Ionicons name="camera" size={15} color="#FFFFFF" />}</View> : null}
      </Pressable>
      <Text style={[styles.name, { color: colors.ink }]}>{title}</Text>
      <Text style={{ color: colors.muted }}>{t("groups.membersCount", { count: memberCount })}{details.muted ? " · " + t("groups.muted") : ""}{details.blockedByMe ? " · " + t("groups.blocked") : ""}</Text>
      {editing ? <View style={{ alignSelf: "stretch", gap: 8 }}>
        <TextInput value={draft} onChangeText={setDraft} multiline maxLength={GROUP_DESCRIPTION_MAX} placeholder={t("groups.descriptionPlaceholder")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }, align]} />
        <View style={styles.editRow}>
          <Pressable accessibilityRole="button" onPress={() => { setEditing(false); setDraft(details.description ?? ""); }}><Text style={{ color: colors.muted, fontWeight: "700" }}>{t("groups.cancel")}</Text></Pressable>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void saveDescription()}><Text style={{ color: colors.purple, fontWeight: "700" }}>{t("groups.saveDescription")}</Text></Pressable>
        </View>
      </View> : details.description ? <Pressable disabled={!admin} accessibilityRole={admin ? "button" : "text"} onPress={() => setEditing(true)}>
        <Text style={{ color: colors.ink, textAlign: "center", lineHeight: 20, paddingHorizontal: 12 }}>{details.description}</Text>
      </Pressable> : admin ? <Pressable accessibilityRole="button" onPress={() => setEditing(true)}><Text style={{ color: colors.purple, fontWeight: "700" }}>{t("groups.addDescription")}</Text></Pressable> : null}
    </View>
  );
}

function Row({ icon, label, onPress, danger, right }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress?: () => void; danger?: boolean; right?: React.ReactNode }) {
  const colors = useColors();
  return <Pressable accessibilityRole={onPress ? "button" : undefined} accessibilityLabel={label} onPress={onPress} disabled={!onPress && !right} style={styles.row}>
    <Ionicons name={icon} size={19} color={danger ? colors.red : colors.purple} />
    <Text style={{ flex: 1, color: danger ? colors.red : colors.ink, fontWeight: "600", textAlign: isRTL() ? "right" : "left" }}>{label}</Text>
    {right}
  </Pressable>;
}

/** Mute, search, shared media, report and block for a group. */
export function GroupActions({ conversation, onSearch, onMedia, onChanged, onError }: {
  conversation: Conversation;
  onSearch: () => void;
  onMedia: () => void;
  onChanged: () => void;
  onError: (text: string) => void;
}) {
  const colors = useColors();
  const [muted, setMuted] = useState<boolean | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    api.groupDetails(conversation.id).then((result) => { if (alive) { setMuted(result.muted); setBlocked(result.blockedByMe); } })
      .catch((cause) => { if (alive) onError(message(cause, t("groups.couldNotMute"))); });
    return () => { alive = false; };
  }, [conversation.id]);

  async function toggleMute(next: boolean) {
    const before = muted;
    setMuted(next); onError("");
    try {
      await api.setConversationMute(conversation.id, next);
    } catch (cause) {
      setMuted(before);
      onError(message(cause, t("groups.couldNotMute")));
    }
  }

  function toggleBlock() {
    const next = !blocked;
    Alert.alert(next ? t("groups.blockTitle") : t("groups.unblockTitle"), next ? t("groups.blockMessage") : t("groups.unblockMessage"), [
      { text: t("groups.cancel"), style: "cancel" },
      { text: next ? t("groups.blockGroup") : t("groups.unblockGroup"), style: next ? "destructive" : "default", onPress: () => {
        onError("");
        api.setGroupBlocked(conversation.id, next).then((result) => {
          setBlocked(result.blockedByMe); setMuted(result.muted); onChanged();
        }).catch((cause) => onError(message(cause, t("groups.couldNotBlock"))));
      } },
    ]);
  }

  const card = { backgroundColor: colors.paper, borderColor: colors.line };
  return <>
    <View style={[styles.card, card]}>
      <Row icon="search-outline" label={t("groups.searchInGroup")} onPress={onSearch} />
      <Row icon="images-outline" label={t("groups.sharedMedia")} onPress={onMedia} />
      <Row icon={muted ? "notifications-off-outline" : "notifications-outline"} label={muted ? t("groups.unmute") : t("groups.mute")} right={<Switch accessibilityLabel={t("groups.mute")} value={Boolean(muted)} disabled={muted === null || blocked} onValueChange={(value) => void toggleMute(value)} />} />
    </View>
    <View style={[styles.card, card]}>
      <Row icon="flag-outline" label={t("groups.reportGroup")} danger onPress={() => setReportOpen(true)} />
      <Row icon="ban-outline" label={blocked ? t("groups.unblockGroup") : t("groups.blockGroup")} danger={!blocked} onPress={toggleBlock} />
    </View>
    <GroupReportModal visible={reportOpen} conversationId={conversation.id} onClose={() => setReportOpen(false)} onBlocked={() => { setBlocked(true); setMuted(true); onChanged(); }} />
  </>;
}

function GroupReportModal({ visible, conversationId, onClose, onBlocked }: { visible: boolean; conversationId: string; onClose: () => void; onBlocked: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [reason, setReason] = useState<GroupReportReason>("spam");
  const [details, setDetails] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const align = { textAlign: isRTL() ? "right" : "left" } as const;

  async function submit() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await api.reportGroup(conversationId, { reason, ...(details.trim() ? { details: details.trim() } : {}) });
      if (alsoBlock) {
        await api.setGroupBlocked(conversationId, true);
        onBlocked();
      }
      onClose();
      Alert.alert(t("groups.reportGroup"), t("groups.reportSent"));
    } catch (cause) {
      setError(message(cause, t("groups.couldNotReport")));
    } finally {
      setBusy(false);
    }
  }

  return <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
    <View style={styles.scrim}>
      <View style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Text style={[styles.sheetTitle, { color: colors.ink }, align]}>{t("groups.reportTitle")}</Text>
        <Text style={[{ color: colors.muted, lineHeight: 19 }, align]}>{t("groups.reportHint")}</Text>
        <ScrollView style={{ maxHeight: 300 }}>
          {REASONS.map((item) => <Pressable key={item} accessibilityRole="radio" accessibilityState={{ selected: reason === item }} onPress={() => setReason(item)} style={styles.reason}>
            <Ionicons name={reason === item ? "radio-button-on" : "radio-button-off"} size={20} color={reason === item ? colors.purple : colors.muted} />
            <Text style={{ color: colors.ink, flex: 1 }}>{t(REASON_KEY[item])}</Text>
          </Pressable>)}
        </ScrollView>
        <TextInput value={details} onChangeText={setDetails} multiline maxLength={1000} placeholder={t("groups.reportDetails")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }, align]} />
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: alsoBlock }} onPress={() => setAlsoBlock((value) => !value)} style={styles.reason}>
          <Ionicons name={alsoBlock ? "checkbox" : "square-outline"} size={20} color={alsoBlock ? colors.purple : colors.muted} />
          <Text style={{ color: colors.ink }}>{t("groups.alsoBlock")}</Text>
        </Pressable>
        {!!error && <Text style={{ color: colors.red }}>{error}</Text>}
        <View style={styles.editRow}>
          <Pressable accessibilityRole="button" onPress={onClose}><Text style={{ color: colors.muted, fontWeight: "700" }}>{t("groups.cancel")}</Text></Pressable>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void submit()} style={[styles.send, { backgroundColor: colors.purple }]}>{busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={{ color: "#FFFFFF", fontWeight: "700" }}>{t("groups.reportSend")}</Text>}</Pressable>
        </View>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  hero: { alignItems: "center", gap: 6, paddingVertical: 8 },
  camera: { position: "absolute", right: 0, bottom: 0, width: 30, height: 30, borderRadius: 15, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  name: { fontFamily: "Georgia", fontSize: 24, marginTop: 4 },
  input: { minHeight: 70, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, textAlignVertical: "top" },
  editRow: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 20 },
  card: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.35)" },
  sheet: { borderTopStartRadius: 24, borderTopEndRadius: 24, padding: 20, gap: 12 },
  sheetTitle: { fontFamily: "Georgia", fontSize: 22 },
  reason: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 42 },
  send: { minHeight: 42, paddingHorizontal: 18, borderRadius: 12, alignItems: "center", justifyContent: "center" },
});
