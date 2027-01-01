import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import {
  CONSENT_COPY, DEFAULT_ROOM_LIMITS, ROOM_TEMPLATES, TIER_COPY, briefText, buildBrief, needsConsent, newRoomId, planResearchRound, roomStatus, roomTemplate, safeSourceUrl,
  type Confidence, type DealRoom, type Finding, type KnowledgeItem, type RoomMessage, type RoomTemplateId, type Signal, type SubjectKind, type Verdict,
} from "../../frontend/lib/agents/deal-room";
import { currentUserId } from "../../frontend/lib/session";
import { api } from "./api";
import { safeExternalUrl } from "./safe-url";
import { loadKnowledge } from "./knowledge-store";
import { nativeLivingKv } from "./living-kv";
import { queueLivingShare } from "./living-store";
import { PressableScale } from "./motion";
import { loadPersona } from "./negotiation-store";
import { roomMessage, runResearchRound, safeRoomPayload, shareKnowledgeItem, type AgentIdentity, type ShareDecision } from "./room-actions";
import { getRoom, ingestRoomMessage, listRooms, removeRoom, roomAgentId, subscribeRooms } from "./room-store";
import { playUi } from "./sounds";
import { useColors } from "./theme";
import { markQuest } from "./quest-store";
import { threadHandle } from "./thread-bridge";
import { cardFitStyle } from "./bubble-fit";
import { InScreenOverlay, useInlineConfirm } from "./inline-overlay";
import { t as tx } from "./i18n";

const NEON = "#67E8F9";
const CONF: Confidence[] = ["low", "medium", "high"];
const SIGNALS: { id: Signal; label: string }[] = [{ id: "supports", label: tx("roomUi.supports") }, { id: "neutral", label: tx("roomUi.neutral") }, { id: "concern", label: tx("roomUi.concern") }];

/** Send a room move down the chat's normal E2EE path, after checking it locally and for private text. */
export async function sendRoomMessage(conversationId: string, message: RoomMessage, knowledge: readonly KnowledgeItem[]) {
  const plaintext = safeRoomPayload(message, knowledge);
  const result = await ingestRoomMessage(nativeLivingKv, conversationId, message);
  if ("error" in result && result.error) throw new Error(result.error);
  const handle = threadHandle(conversationId);
  if (handle && !handle.isLocked()) return handle.send(plaintext);
  queueLivingShare(conversationId, plaintext);
  return "queued" as const;
}

export function useRoom(roomId: string | null) {
  const [room, setRoom] = useState<DealRoom | null>(null);
  useEffect(() => {
    if (!roomId) return;
    let alive = true;
    const load = () => void getRoom(nativeLivingKv, roomId).then((value) => { if (alive) setRoom(value); }).catch(() => undefined);
    load();
    const stop = subscribeRooms(load);
    return () => { alive = false; stop(); };
  }, [roomId]);
  return room;
}

async function myIdentity(room: DealRoom | null, fallbackRole?: string): Promise<AgentIdentity> {
  const [agentId, persona] = await Promise.all([roomAgentId(nativeLivingKv, currentUserId()), loadPersona(nativeLivingKv)]);
  const role = room?.participants.find((p) => p.agentId === agentId)?.role ?? fallbackRole ?? "Participant";
  return { agentId, agentName: persona.name, role };
}

function useAgentId() {
  const [agentId, setAgentId] = useState<string | null>(null);
  useEffect(() => { void roomAgentId(nativeLivingKv, currentUserId()).then(setAgentId).catch(() => undefined); }, []);
  return agentId;
}

/** The owner's tap before shareable knowledge leaves the phone. */
export function askShare(items: readonly KnowledgeItem[], where: string): Promise<ShareDecision> {
  return new Promise((resolve) => {
    Alert.alert(
      "Share with " + where + "?",
      "Your agent wants to use:\n" + items.map((item) => "• " + item.title).join("\n") + "\n\nPrivate items are never shared.",
      [
        { text: tx("roomUi.donTShare"), style: "cancel", onPress: () => resolve("none") },
        { text: tx("roomUi.shareOnce"), onPress: () => resolve("once") },
        { text: tx("roomUi.alwaysInThisRoom"), onPress: () => resolve("always") },
      ],
      { cancelable: true, onDismiss: () => resolve("none") },
    );
  });
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

// ---------------------------------------------------------------- chat bubble

const KIND_LINE: Record<RoomMessage["kind"], (m: RoomMessage) => string> = {
  open: () => "opened a deal room",
  join: (m) => m.kind === "join" && m.isSubject ? "joined as the subject" : "joined the room",
  consent: (m) => m.kind === "consent" && m.granted ? "consented to research" : "declined research",
  findings: (m) => m.kind === "findings" ? "added " + m.findings.length + " finding" + (m.findings.length === 1 ? "" : "s") : "added findings",
  review: (m) => m.kind === "review" ? (m.review.verdict === "confirm" ? "confirmed a finding" : m.review.verdict === "challenge" ? "challenged a finding" : "disputed a finding") : "reviewed",
  round: (m) => m.kind === "round" ? "ran research round " + m.round.round + (m.round.added ? " (" + m.round.added + " new)" : "") : "ran research",
  complete: () => "marked the room complete",
};

export function RoomBubble({ conversationId, message, fromMe, maxWidth }: { conversationId: string; message: RoomMessage; fromMe: boolean; maxWidth?: number }) {
  const colors = useColors();
  const room = useRoom(message.room);
  const [open, setOpen] = useState(false);
  useEffect(() => { void ingestRoomMessage(nativeLivingKv, conversationId, message).catch(() => undefined); }, [conversationId, message]);
  const ink = fromMe ? "#FFFFFF" : colors.ink;
  const muted = fromMe ? "rgba(255,255,255,0.75)" : colors.muted;
  const template = roomTemplate(room?.open.template ?? (message.kind === "open" ? message.open.template : "custom"));
  const status = room ? roomStatus(room, Date.now()) : null;
  if (message.kind !== "open") {
    return <Pressable accessibilityRole="button" accessibilityLabel={tx("roomUi.openDealRoom")} onPress={() => setOpen(true)} style={styles.line}>
      <Text style={{ fontSize: 15 }}>🔎</Text>
      <Text style={[styles.lineText, { color: ink }]} numberOfLines={2}>{message.agentName} ({message.role}) {KIND_LINE[message.kind](message)}</Text>
      <RoomScreen roomId={message.room} visible={open} onClose={() => setOpen(false)} />
    </Pressable>;
  }
  return <Animated.View entering={FadeIn.duration(180)} style={[styles.card, cardFitStyle(maxWidth), { borderColor: NEON + "77" }]}>
    <View style={styles.row}>
      <Text style={{ fontSize: 20 }}>{template.emoji}</Text>
      <Text style={[styles.kicker, { color: NEON }]}>{tx("roomUi.dealRoom")}{" "}{template.label.toUpperCase()}</Text>
    </View>
    <Text style={[styles.title, { color: ink }]}>{message.open.goal}</Text>
    {message.open.subject ? <Text style={[styles.meta, { color: muted }]}>{template.subjectLabel}: {message.open.subject.name}</Text> : null}
    {room ? <Text style={[styles.meta, { color: muted }]}>{room.participants.length}{" "}{tx("roomUi.inRoom")}{" "}{room.findings.length}{" "}{tx("roomUi.findings")}{" "}{status?.status === "open" ? "open" : status?.status === "complete" ? "complete" : tx("roomUi.limitReached")}{needsConsent(room.open) ? " · consent " + room.consent.status : ""}</Text> : null}
    <PressableScale accessibilityRole="button" onPress={() => setOpen(true)} style={styles.primary}>
      <Ionicons name="enter" size={15} color="#04111A" />
      <Text style={styles.primaryText}>{tx("roomUi.openRoom")}</Text>
    </PressableScale>
    <RoomScreen roomId={message.room} visible={open} onClose={() => setOpen(false)} />
  </Animated.View>;
}

/** Every deal room on this phone (You → Negotiations → Deal rooms). */
export function RoomsList() {
  const colors = useColors();
  const [rooms, setRooms] = useState<DealRoom[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => void listRooms(nativeLivingKv).then((list) => { if (alive) setRooms(list); }).catch(() => { if (alive) setRooms([]); });
    load();
    const stop = subscribeRooms(load);
    return () => { alive = false; stop(); };
  }, []);
  const now = Date.now();
  return <ScrollView contentContainerStyle={styles.content}>
    {rooms && rooms.length === 0 ? <View style={[styles.box, { borderColor: colors.line }]}>
      <Text style={[styles.body, { color: colors.ink }]}>{tx("roomUi.noDealRoomsYet")}</Text>
      <Text style={[styles.meta, { color: colors.muted }]}>{tx("roomUi.inAnyChatTap")}</Text>
    </View> : null}
    {rooms?.map((room) => {
      const t = roomTemplate(room.open.template);
      const status = roomStatus(room, now);
      return <PressableScale key={room.id} accessibilityRole="button" accessibilityLabel={room.open.goal} onPress={() => setOpenId(room.id)} onLongPress={() => Alert.alert(tx("agentScreens.removeFromThisPhone"), room.open.goal, [{ text: tx("app.cancel"), style: "cancel" }, { text: tx("agentScreens.remove"), style: "destructive", onPress: () => void removeRoom(nativeLivingKv, room.id) }])} style={[styles.box, { borderColor: status.status === "open" ? NEON + "88" : colors.line }]}>
        <Text style={[styles.body, { color: colors.ink }]} numberOfLines={1}>{t.emoji} {room.open.goal}</Text>
        <Text style={[styles.meta, { color: colors.muted }]}>{room.open.subject ? room.open.subject.name + " · " : ""}{room.participants.length}{" "}{tx("roomUi.inRoom")}{" "}{room.findings.length}{" "}{tx("roomUi.findings")}{" "}{status.status === "open" ? "open" : status.status === "complete" ? tx("roomUi.briefReady") : tx("roomUi.limitReachedBriefReady")}</Text>
      </PressableScale>;
    })}
    {openId ? <RoomScreen roomId={openId} visible onClose={() => setOpenId(null)} /> : null}
  </ScrollView>;
}

// ---------------------------------------------------------------- new room

export function NewRoomSheet({ open, conversationId, onClose }: { open: boolean; conversationId: string; onClose: () => void }) {
  const colors = useColors();
  const [templateId, setTemplateId] = useState<RoomTemplateId>("hiring");
  const template = roomTemplate(templateId);
  const [goal, setGoal] = useState(template.goal);
  const [subject, setSubject] = useState("");
  const [subjectKind, setSubjectKind] = useState<SubjectKind>(template.subjectKind);
  const [criteria, setCriteria] = useState(template.criteria.join("\n"));
  const [role, setRole] = useState(template.roles[0]);
  const [rounds, setRounds] = useState<number>(DEFAULT_ROOM_LIMITS.maxRounds);
  const [hours, setHours] = useState<number>(DEFAULT_ROOM_LIMITS.hours);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const t = roomTemplate(templateId);
    setGoal(t.goal); setSubjectKind(t.subjectKind); setCriteria(t.criteria.join("\n")); setRole(t.roles[0]);
  }, [templateId]);
  useEffect(() => { if (open) { setError(""); setSubject(""); } }, [open]);
  const chip = (label: string, on: boolean, onPress: () => void, key?: string) =>
    <PressableScale key={key ?? label} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={[styles.chip, on ? { backgroundColor: NEON } : { borderWidth: 1, borderColor: colors.line }]}>
      <Text style={[styles.chipText, { color: on ? "#04111A" : colors.ink }]}>{label}</Text>
    </PressableScale>;
  const input = (value: string, onChange: (v: string) => void, placeholder: string, label: string, multiline = false) =>
    <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={colors.faint} accessibilityLabel={label} multiline={multiline} style={[styles.input, multiline && { minHeight: 96, textAlignVertical: "top" }, { color: colors.ink, borderColor: colors.line }]} />;

  async function create() {
    setError("");
    const list = criteria.split("\n").map((c) => c.trim()).filter(Boolean);
    if (!goal.trim() || !list.length) { setError(tx("roomUi.addAGoalAnd")); return; }
    setBusy(true);
    try {
      const me = await myIdentity(null, role);
      const roomId = newRoomId();
      const message = roomMessage(me, roomId, { kind: "open", open: {
        template: templateId, goal: goal.trim(), subject: subject.trim() ? { name: subject.trim(), kind: subjectKind } : null, criteria: list,
        limits: { maxRounds: rounds, maxSearches: rounds * 3, deadline: new Date(Date.now() + hours * 3_600_000).toISOString() },
      } });
      await sendRoomMessage(conversationId, message, await loadKnowledge(nativeLivingKv));
      playUi("send");
      onClose();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
    <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={onClose} accessibilityLabel={tx("app.close")} />
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.sheetWrap}>
      <View style={[styles.sheet, { backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 10 }}>
          <Text style={[styles.h1, { color: colors.ink }]}>{tx("roomUi.openADealRoom")}</Text>
          <Text style={[styles.meta, { color: colors.muted }]}>{tx("roomUi.agentsInThisChat")}</Text>
          <View style={styles.chips}>{ROOM_TEMPLATES.map((t) => chip(t.emoji + " " + t.label, templateId === t.id, () => setTemplateId(t.id), t.id))}</View>
          <Text style={[styles.label, { color: colors.muted }]}>{tx("negotiationBubble.goal")}</Text>
          {input(goal, setGoal, "Assess a candidate for a role", "Goal")}
          <Text style={[styles.label, { color: colors.muted }]}>{template.subjectLabel}{" "}{tx("roomUi.optional")}</Text>
          {input(subject, setSubject, template.subjectLabel + " name", "Subject")}
          <View style={styles.chips}>{(["person", "thing", "organisation"] as SubjectKind[]).map((k) => chip(k === "person" ? "A person" : k === "organisation" ? "A company" : "A thing", subjectKind === k, () => setSubjectKind(k), k))}</View>
          {subjectKind === "person" && subject.trim() ? <Text style={[styles.consent, { color: colors.muted, borderColor: NEON + "55" }]}>{CONSENT_COPY}</Text> : null}
          <Text style={[styles.label, { color: colors.muted }]}>{tx("roomUi.whatToCheckOne")}</Text>
          {input(criteria, setCriteria, "Relevant experience", "Criteria", true)}
          <Text style={[styles.label, { color: colors.muted }]}>{tx("roomUi.yourRole")}</Text>
          <View style={styles.chips}>{template.roles.filter((r) => r !== template.subjectLabel).map((r) => chip(r, role === r, () => setRole(r)))}</View>
          <Text style={[styles.label, { color: colors.muted }]}>{tx("roomUi.researchLimits")}</Text>
          <View style={styles.chips}>
            {[1, 2, 3, 4, 6].map((n) => chip(n + (n === 1 ? " round" : " rounds"), rounds === n, () => setRounds(n), "r" + n))}
          </View>
          <View style={styles.chips}>
            {[24, 48, 72, 168].map((h) => chip(h < 168 ? h + " h" : "1 week", hours === h, () => setHours(h), "h" + h))}
          </View>
          <Text style={[styles.meta, { color: colors.muted }]}>{tx("roomUi.upTo")}{" "}{rounds * 3}{" "}{tx("roomUi.webSearchesInTotal")}</Text>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <PressableScale accessibilityRole="button" disabled={busy} onPress={() => void create()} style={[styles.primary, busy && { opacity: 0.6 }]}>
            <Ionicons name="paper-plane" size={15} color="#04111A" />
            <Text style={styles.primaryText}>{busy ? tx("roomUi.opening") : tx("roomUi.openRoomInThis")}</Text>
          </PressableScale>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

// ---------------------------------------------------------------- the room

export function RoomScreen({ roomId, visible, onClose }: { roomId: string; visible: boolean; onClose: () => void }) {
  const colors = useColors();
  const room = useRoom(visible ? roomId : null);
  useEffect(() => { if (visible) markQuest("dealroom"); }, [visible]);
  const agentId = useAgentId();
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [caps, setCaps] = useState<{ search: boolean; model: boolean } | null>(null);
  const [findingOpen, setFindingOpen] = useState(false);
  const [review, setReview] = useState<Finding | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const confirm = useInlineConfirm();
  const askShareRef = useRef<(items: readonly KnowledgeItem[]) => Promise<ShareDecision>>(async () => "none");
  const [tab, setTab] = useState<"room" | "brief">("room");
  const autoRan = useRef(false);
  const now = Date.now();
  const me = room && agentId ? room.participants.find((p) => p.agentId === agentId) ?? null : null;
  const status = room ? roomStatus(room, now) : null;
  const template = roomTemplate(room?.open.template ?? "custom");

  useEffect(() => {
    if (!visible) { autoRan.current = false; return; }
    void api.dealRoomCapabilities().then(setCaps).catch(() => setCaps(null));
  }, [visible]);

  const send = useCallback(async (message: RoomMessage, knowledge?: readonly KnowledgeItem[]) => {
    if (!room) return;
    await sendRoomMessage(room.conversationId, message, knowledge ?? await loadKnowledge(nativeLivingKv));
  }, [room]);

  const research = useCallback(async (auto: boolean) => {
    if (!room) return;
    setBusy("research");
    try {
      const identity = await myIdentity(room);
      const result = await runResearchRound({
        room, me: identity, kv: nativeLivingKv, now: Date.now(), auto,
        askShare: (items) => askShareRef.current(items),
        research: (request) => api.dealRoomResearch(request),
        send: (message, knowledge) => send(message, knowledge),
      });
      if (!auto || result.ran || result.notice) setNotice(result.ran ? (result.added ? "Added " + result.added + " finding" + (result.added === 1 ? "" : "s") + "." : tx("roomUi.noNewFindingsThis")) + (result.notice ? " " + result.notice : "") : result.notice);
    } catch (cause) {
      if (!auto) setNotice(errorText(cause));
    } finally {
      setBusy(null);
    }
  }, [room, send]);

  // A round runs when a person opens the room (agents don't run in the background).
  useEffect(() => {
    if (!visible || !room || !agentId || !caps?.search || autoRan.current) return;
    autoRan.current = true;
    if (planResearchRound(room, agentId, Date.now()).ok) void research(true);
  }, [visible, room, agentId, caps, research]);

  async function act(label: string, task: () => Promise<unknown>) {
    setBusy(label);
    setNotice(null);
    try { await task(); } catch (cause) { setNotice(errorText(cause)); } finally { setBusy(null); }
  }

  function join(isSubject: boolean, role: string) {
    if (!room) return;
    void act("join", async () => send(roomMessage({ ...(await myIdentity(room, role)), role }, room.id, { kind: "join", isSubject })));
  }

  function consent(granted: boolean) {
    if (!room) return;
    void confirm.ask({
      title: granted ? tx("roomUi.consentToResearch") : tx("roomUi.declineResearch"),
      message: granted ? "Agents in this room may search the web about you for: " + room.open.goal + ". You can add your own evidence and dispute findings." : tx("roomUi.agentsWonTSearch"),
      actions: [{ id: "go", label: granted ? tx("roomUi.iConsent") : tx("callScreen.decline"), tone: "primary" }, { id: "cancel", label: tx("app.cancel"), tone: "cancel" }],
    }).then((choice) => { if (choice === "go") void act("consent", async () => send(roomMessage(await myIdentity(room), room.id, { kind: "consent", granted, approval: { by: "human", at: new Date().toISOString() } }))); });
  }

  function complete() {
    if (!room) return;
    void confirm.ask({
      title: tx("roomUi.markComplete"),
      message: tx("roomUi.whenEveryAgentHas"),
      actions: [{ id: "complete", label: tx("roomUi.markComplete2"), tone: "primary" }, { id: "cancel", label: tx("groupPlanUi.notYet"), tone: "cancel" }],
    }).then((choice) => { if (choice === "complete") void act("complete", async () => send(roomMessage(await myIdentity(room), room.id, { kind: "complete" }))); });
  }

  /** The share question, drawn inside the room so it is never hidden behind it. */
  const askShareHere = (items: readonly KnowledgeItem[]): Promise<ShareDecision> => confirm.ask({
    title: "Share with this room?",
    message: "Your agent wants to use:\n" + items.map((item) => "• " + item.title).join("\n") + "\n\nPrivate items are never shared.",
    actions: [{ id: "once", label: tx("roomUi.shareOnce"), tone: "primary" }, { id: "always", label: tx("roomUi.alwaysInThisRoom") }, { id: "none", label: tx("roomUi.donTShare"), tone: "cancel" }],
  }).then((choice) => (choice === "once" || choice === "always" ? choice : "none"));

  askShareRef.current = askShareHere;
  const brief = useMemo(() => room ? buildBrief(room, now) : null, [room, now]);
  const plan = room && agentId ? planResearchRound(room, agentId, now) : null;

  return <Modal visible={visible} animationType="slide" onRequestClose={() => { if (confirm.open) confirm.dismiss(); else if (review) setReview(null); else if (findingOpen) setFindingOpen(false); else if (shareOpen) setShareOpen(false); else onClose(); }}>
    <View style={[styles.page, { backgroundColor: colors.scheme === "dark" ? "#070914" : colors.bg }]}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel={tx("roomUi.closeRoom")} onPress={onClose} hitSlop={12}><Ionicons name="chevron-down" size={24} color={colors.ink} /></Pressable>
        <Text style={[styles.h1, { color: colors.ink, flex: 1 }]} numberOfLines={1}>{template.emoji} {room?.open.goal ?? tx("mediaComposer.dealRoom")}</Text>
      </View>
      <View style={styles.tabs}>
        {(["room", "brief"] as const).map((t) => <PressableScale key={t} accessibilityRole="tab" accessibilityState={{ selected: tab === t }} onPress={() => setTab(t)} style={[styles.chip, tab === t ? { backgroundColor: NEON } : { borderWidth: 1, borderColor: colors.line }]}>
          <Text style={[styles.chipText, { color: tab === t ? "#04111A" : colors.ink }]}>{t === "room" ? tx("roomUi.room") : status?.status === "open" ? tx("roomUi.briefDraft") : tx("roomUi.meetingBrief")}</Text>
        </PressableScale>)}
      </View>
      {!room ? <ActivityIndicator color={NEON} style={{ marginTop: 40 }} /> : tab === "brief" && brief ? <BriefView brief={brief} /> : <ScrollView contentContainerStyle={styles.content}>
        {room.open.subject ? <Text style={[styles.meta, { color: colors.muted }]}>{template.subjectLabel}: {room.open.subject.name}</Text> : null}
        <Text style={[styles.meta, { color: colors.muted }]}>
          {status?.status === "open" ? tx("chatInfo.open") : status?.status === "complete" ? tx("roomUi.complete") : "Limit reached: " + status?.reason}{" "}{tx("roomUi.round")}{" "}{room.rounds.length}/{room.open.limits.maxRounds}{" "}{tx("roomUi.ends")}{" "}{new Date(room.open.limits.deadline).toLocaleString()}
        </Text>
        <View style={styles.chips}>
          {room.participants.map((p) => <View key={p.agentId} style={[styles.person, { borderColor: p.completed ? "#34D399" : colors.line }]}>
            <Text style={[styles.chipText, { color: colors.ink }]}>{p.agentName} · {p.role}{p.isSubject ? tx("roomUi.subject") : ""}{p.agentId === agentId ? tx("roomUi.you") : ""}</Text>
            {p.completed ? <Ionicons name="checkmark-circle" size={14} color="#34D399" /> : null}
          </View>)}
        </View>

        {needsConsent(room.open) ? <View style={[styles.box, { borderColor: room.consent.status === "granted" ? "#34D399" : NEON + "88" }]}>
          <Text style={[styles.label, { color: NEON }]}>{tx("roomUi.consent")}{" "}{room.consent.status.toUpperCase()}</Text>
          <Text style={[styles.meta, { color: colors.muted }]}>{CONSENT_COPY}</Text>
          {me?.isSubject && room.consent.status === "pending" ? <View style={styles.chips}>
            <PressableScale accessibilityRole="button" onPress={() => consent(true)} style={styles.primary}><Text style={styles.primaryText}>{tx("roomUi.iConsent")}</Text></PressableScale>
            <PressableScale accessibilityRole="button" onPress={() => consent(false)} style={[styles.secondary, { borderColor: colors.line }]}><Text style={[styles.chipText, { color: colors.ink }]}>{tx("callScreen.decline")}</Text></PressableScale>
          </View> : null}
          {me?.isSubject && room.consent.status === "granted" ? <PressableScale accessibilityRole="button" onPress={() => consent(false)} style={[styles.secondary, { borderColor: colors.line }]}><Text style={[styles.chipText, { color: colors.ink }]}>{tx("roomUi.withdrawConsent")}</Text></PressableScale> : null}
        </View> : null}

        {!me && agentId ? <View style={[styles.box, { borderColor: NEON }]}>
          <Text style={[styles.body, { color: colors.ink }]}>{tx("roomUi.joinThisRoom")}</Text>
          <View style={styles.chips}>
            {template.roles.filter((r) => r !== template.subjectLabel).map((r) => <PressableScale key={r} accessibilityRole="button" onPress={() => join(false, r)} style={[styles.chip, { borderWidth: 1, borderColor: NEON }]}><Text style={[styles.chipText, { color: colors.ink }]}>{tx("roomUi.as")}{" "}{r}</Text></PressableScale>)}
            {needsConsent(room.open) && !room.participants.some((p) => p.isSubject) ? <PressableScale accessibilityRole="button" onPress={() => join(true, template.subjectLabel)} style={[styles.chip, { backgroundColor: NEON }]}><Text style={[styles.chipText, { color: "#04111A" }]}>{tx("roomUi.itSAboutMe")}</Text></PressableScale> : null}
          </View>
        </View> : null}

        {me ? <View style={styles.chips}>
          {!me.isSubject ? <PressableScale accessibilityRole="button" disabled={Boolean(busy) || !plan?.ok} onPress={() => void research(false)} style={[styles.primary, (!plan?.ok || busy) && { opacity: 0.5 }]}>
            {busy === "research" ? <ActivityIndicator color="#04111A" size="small" /> : <Ionicons name="search" size={15} color="#04111A" />}
            <Text style={styles.primaryText}>{tx("roomUi.continueResearch")}</Text>
          </PressableScale> : null}
          <PressableScale accessibilityRole="button" onPress={() => setFindingOpen(true)} style={[styles.secondary, { borderColor: colors.line }]}><Ionicons name="add" size={15} color={colors.ink} /><Text style={[styles.chipText, { color: colors.ink }]}>{me.isSubject ? tx("roomUi.addMyEvidence") : tx("roomUi.addFinding")}</Text></PressableScale>
          <PressableScale accessibilityRole="button" onPress={() => setShareOpen(true)} style={[styles.secondary, { borderColor: colors.line }]}><Ionicons name="library" size={15} color={colors.ink} /><Text style={[styles.chipText, { color: colors.ink }]}>{tx("roomUi.shareKnowledge")}</Text></PressableScale>
          {!me.isSubject && !me.completed ? <PressableScale accessibilityRole="button" onPress={complete} style={[styles.secondary, { borderColor: colors.line }]}><Ionicons name="checkmark-done" size={15} color={colors.ink} /><Text style={[styles.chipText, { color: colors.ink }]}>{tx("roomUi.markComplete2")}</Text></PressableScale> : null}
        </View> : null}
        {me && !me.isSubject && plan && !plan.ok ? <Text style={[styles.meta, { color: colors.muted }]}>{plan.reason}</Text> : null}
        {caps && !caps.search ? <Text style={[styles.meta, { color: "#FBBF24" }]}>{tx("roomUi.webSearchIsnT")}</Text> : null}
        {notice ? <Text style={[styles.meta, { color: NEON }]}>{notice}</Text> : null}

        <Text style={[styles.label, { color: colors.muted, marginTop: 6 }]}>{tx("roomUi.findings2")}{room.findings.length})</Text>
        {room.findings.length === 0 ? <Text style={[styles.meta, { color: colors.muted }]}>{tx("roomUi.nothingYet")}</Text> : null}
        {[...room.findings].reverse().map((f) => {
          const rs = room.reviews.filter((r) => r.findingId === f.id);
          return <View key={f.id} style={[styles.box, { borderColor: f.signal === "concern" ? "#FB7185" : colors.line }]}>
            <Text style={[styles.body, { color: colors.ink }]}>{f.claim}</Text>
            <Text style={[styles.meta, { color: colors.muted }]}>{f.agentName} ({f.role}) · {f.confidence}{" "}{tx("roomUi.confidence")}{" "}{f.signal}{f.criterion ? " · " + f.criterion : ""}{f.origin === "subject" ? tx("roomUi.fromTheSubject") : ""}</Text>
            {f.sourceUrl ? <Pressable accessibilityRole="link" onPress={() => { const safe = safeExternalUrl(f.sourceUrl); if (safe) void Linking.openURL(safe).catch(() => undefined); }}><Text style={[styles.link, { color: NEON }]} numberOfLines={1}>{f.sourceTitle ? f.sourceTitle + " · " : ""}{f.sourceUrl}</Text></Pressable> : f.sourceTitle ? <Text style={[styles.meta, { color: colors.muted }]}>{f.sourceTitle}</Text> : null}
            {rs.map((r) => <Text key={r.id} style={[styles.meta, { color: r.verdict === "confirm" ? "#34D399" : "#FBBF24" }]}>{r.agentName} {r.verdict === "confirm" ? "confirmed" : r.verdict === "challenge" ? "challenged" : "disputed"}{r.note ? ": " + r.note : ""}</Text>)}
            {me && f.agentId !== me.agentId && !rs.some((r) => r.agentId === me.agentId) ? <Pressable accessibilityRole="button" onPress={() => setReview(f)}><Text style={[styles.chipText, { color: NEON }]}>{me.isSubject ? tx("roomUi.confirmOrDispute") : tx("roomUi.confirmOrChallenge")}</Text></Pressable> : null}
          </View>;
        })}
      </ScrollView>}
    </View>
    {room && me ? <FindingSheet open={findingOpen} room={room} subject={me.isSubject} onClose={() => setFindingOpen(false)} onSend={async (finding) => send(roomMessage(await myIdentity(room), room.id, { kind: "findings", findings: [finding] }))} /> : null}
    {room && me ? <ReviewSheet finding={review} subject={me.isSubject} onClose={() => setReview(null)} onSend={async (verdict, note, url) => {
      if (!review) return;
      await send(roomMessage(await myIdentity(room), room.id, { kind: "review", review: { findingId: review.id, verdict, ...(note ? { note } : {}), ...(url ? { sourceUrl: url } : {}) } }));
    }} /> : null}
    {room && me ? <ShareKnowledgeSheet open={shareOpen} onClose={() => setShareOpen(false)} onShare={async (item) => {
      const decision: ShareDecision = item.tier === "public" ? "once" : await askShareHere([item]);
      const sent = await shareKnowledgeItem({ room, me: await myIdentity(room), kv: nativeLivingKv, item, decision, now: Date.now(), send: (m, k) => send(m, k) });
      if (sent) setShareOpen(false);
    }} /> : null}
  {confirm.node}
  </Modal>;
}

function FindingSheet({ open, room, subject, onClose, onSend }: { open: boolean; room: DealRoom; subject: boolean; onClose: () => void; onSend: (finding: { id: string; claim: string; sourceUrl: string | null; confidence: Confidence; signal: Signal; criterion?: string; origin: "manual" | "subject" }) => Promise<void> }) {
  const colors = useColors();
  const [claim, setClaim] = useState("");
  const [url, setUrl] = useState("");
  const [confidence, setConfidence] = useState<Confidence>("medium");
  const [signal, setSignal] = useState<Signal>("neutral");
  const [criterion, setCriterion] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { if (open) { setClaim(""); setUrl(""); setError(""); setCriterion(null); } }, [open]);
  const submit = async () => {
    const source = url.trim() ? safeSourceUrl(url.trim()) : null;
    if (!claim.trim()) { setError(tx("roomUi.writeTheClaim")); return; }
    if (url.trim() && !source) { setError(tx("roomUi.sourcesMustBeHttps")); return; }
    try {
      await onSend({ id: newRoomId(Math.random, "f_"), claim: claim.trim(), sourceUrl: source, confidence, signal, ...(criterion ? { criterion } : {}), origin: subject ? "subject" : "manual" });
      onClose();
    } catch (cause) { setError(errorText(cause)); }
  };
  return <InScreenOverlay visible={open} onRequestClose={onClose}>
    <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={onClose} accessibilityLabel={tx("app.close")} />
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.sheetWrap}>
      <View style={[styles.sheet, { backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 10 }}>
          <Text style={[styles.h1, { color: colors.ink }]}>{subject ? tx("roomUi.addYourEvidence") : tx("roomUi.addAFinding")}</Text>
          <TextInput value={claim} onChangeText={setClaim} placeholder={tx("roomUi.whatDidYouFind")} placeholderTextColor={colors.faint} multiline style={[styles.input, { minHeight: 80, color: colors.ink, borderColor: colors.line, textAlignVertical: "top" }]} accessibilityLabel={tx("roomUi.claim")} />
          <TextInput value={url} onChangeText={setUrl} placeholder={tx("roomUi.sourceLinkHttps")} placeholderTextColor={colors.faint} autoCapitalize="none" keyboardType="url" style={[styles.input, { color: colors.ink, borderColor: colors.line }]} accessibilityLabel={tx("roomUi.sourceLink")} />
          <View style={styles.chips}>{CONF.map((c) => <PressableScale key={c} onPress={() => setConfidence(c)} style={[styles.chip, confidence === c ? { backgroundColor: NEON } : { borderWidth: 1, borderColor: colors.line }]}><Text style={[styles.chipText, { color: confidence === c ? "#04111A" : colors.ink }]}>{c}</Text></PressableScale>)}</View>
          <View style={styles.chips}>{SIGNALS.map((s) => <PressableScale key={s.id} onPress={() => setSignal(s.id)} style={[styles.chip, signal === s.id ? { backgroundColor: NEON } : { borderWidth: 1, borderColor: colors.line }]}><Text style={[styles.chipText, { color: signal === s.id ? "#04111A" : colors.ink }]}>{s.label}</Text></PressableScale>)}</View>
          <View style={styles.chips}>{room.open.criteria.map((c) => <PressableScale key={c} onPress={() => setCriterion(criterion === c ? null : c)} style={[styles.chip, criterion === c ? { backgroundColor: NEON } : { borderWidth: 1, borderColor: colors.line }]}><Text style={[styles.chipText, { color: criterion === c ? "#04111A" : colors.ink }]} numberOfLines={1}>{c}</Text></PressableScale>)}</View>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <PressableScale accessibilityRole="button" onPress={() => void submit()} style={styles.primary}><Text style={styles.primaryText}>{tx("roomUi.addToRoom")}</Text></PressableScale>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </InScreenOverlay>;
}

function ReviewSheet({ finding, subject, onClose, onSend }: { finding: Finding | null; subject: boolean; onClose: () => void; onSend: (verdict: Verdict, note: string, url: string | null) => Promise<void> }) {
  const colors = useColors();
  const [note, setNote] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setNote(""); setUrl(""); setError(""); }, [finding]);
  const go = async (verdict: Verdict) => {
    const source = url.trim() ? safeSourceUrl(url.trim()) : null;
    if (url.trim() && !source) { setError(tx("roomUi.sourcesMustBeHttps")); return; }
    try { await onSend(verdict, note.trim(), source); onClose(); } catch (cause) { setError(errorText(cause)); }
  };
  return <InScreenOverlay visible={Boolean(finding)} onRequestClose={onClose}>
    <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={onClose} accessibilityLabel={tx("app.close")} />
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.sheetWrap}>
      <View style={[styles.sheet, { backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper, gap: 10 }]}>
        <Text style={[styles.h1, { color: colors.ink }]}>{tx("roomUi.reviewThisFinding")}</Text>
        <Text style={[styles.meta, { color: colors.muted }]}>{finding?.claim}</Text>
        <TextInput value={note} onChangeText={setNote} placeholder={tx("roomUi.whyOptional")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line }]} />
        <TextInput value={url} onChangeText={setUrl} placeholder={tx("roomUi.counterSourceHttpsOptional")} placeholderTextColor={colors.faint} autoCapitalize="none" style={[styles.input, { color: colors.ink, borderColor: colors.line }]} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <View style={styles.chips}>
          <PressableScale accessibilityRole="button" onPress={() => void go("confirm")} style={styles.primary}><Text style={styles.primaryText}>{tx("roomUi.confirm")}</Text></PressableScale>
          <PressableScale accessibilityRole="button" onPress={() => void go(subject ? "dispute" : "challenge")} style={[styles.secondary, { borderColor: "#FBBF24" }]}><Text style={[styles.chipText, { color: colors.ink }]}>{subject ? tx("roomUi.dispute") : tx("roomUi.challenge")}</Text></PressableScale>
        </View>
      </View>
    </KeyboardAvoidingView>
  </InScreenOverlay>;
}

function ShareKnowledgeSheet({ open, onClose, onShare }: { open: boolean; onClose: () => void; onShare: (item: KnowledgeItem) => Promise<void> }) {
  const colors = useColors();
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { if (open) { setError(""); void loadKnowledge(nativeLivingKv).then(setItems); } }, [open]);
  const usable = items.filter((item) => item.tier !== "private");
  const hidden = items.length - usable.length;
  return <InScreenOverlay visible={open} onRequestClose={onClose}>
    <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={onClose} accessibilityLabel={tx("app.close")} />
    <View style={styles.sheetWrap}>
      <View style={[styles.sheet, { backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>
        <ScrollView contentContainerStyle={{ gap: 8 }}>
          <Text style={[styles.h1, { color: colors.ink }]}>{tx("roomUi.shareKnowledge")}</Text>
          {hidden ? <Text style={[styles.meta, { color: colors.muted }]}>{hidden === 1 ? tx("roomUi.privateHiddenOne") : tx("roomUi.privateHiddenMany", { count: hidden })}</Text> : null}
          {usable.length === 0 ? <Text style={[styles.meta, { color: colors.muted }]}>{tx("roomUi.addShareableOrPublic")}</Text> : null}
          {usable.map((item) => <PressableScale key={item.id} accessibilityRole="button" onPress={() => void onShare(item).catch((cause) => setError(errorText(cause)))} style={[styles.box, { borderColor: colors.line }]}>
            <Text style={[styles.body, { color: colors.ink }]}>{item.title}</Text>
            <Text style={[styles.meta, { color: colors.muted }]} numberOfLines={2}>{TIER_COPY[item.tier].label} · {item.body}</Text>
          </PressableScale>)}
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </ScrollView>
      </View>
    </View>
  </InScreenOverlay>;
}

export function BriefView({ brief }: { brief: ReturnType<typeof buildBrief> }) {
  const colors = useColors();
  const section = (title: string) => <Text style={[styles.label, { color: NEON, marginTop: 10 }]}>{title}</Text>;
  const STATUS: Record<string, string> = { supported: "Evidence supports", mixed: "Mixed evidence", concern: "Concern", "no-evidence": "No evidence yet" };
  return <ScrollView contentContainerStyle={styles.content}>
    <Text style={[styles.meta, { color: colors.muted }]}>{brief.endedBecause === "in-progress" ? tx("roomUi.draftTheRoomIs") : brief.endedBecause === "complete" ? tx("roomUi.everyAgentMarkedThe") : "Ended: " + brief.reason + "."}</Text>
    <View style={[styles.box, { borderColor: NEON }]}><Text style={[styles.body, { color: colors.ink }]}>{brief.notice}</Text></View>
    {section("REQUIREMENTS AND EVIDENCE")}
    {brief.requirements.map((r) => <View key={r.criterion} style={[styles.box, { borderColor: colors.line }]}>
      <Text style={[styles.body, { color: colors.ink }]}>{r.criterion}</Text>
      <Text style={[styles.meta, { color: r.status === "concern" ? "#FB7185" : r.status === "supported" ? "#34D399" : colors.muted }]}>{STATUS[r.status]}</Text>
      {r.findings.map((f) => <Text key={f.id} style={[styles.meta, { color: colors.ink }]}>• {f.claim} <Text style={{ color: colors.muted }}>({f.confidence}, {f.by}{f.confirms ? ", " + f.confirms + " confirmed" : ""}{f.challenges ? ", " + f.challenges + " challenged" : ""}{f.disputed ? tx("roomUi.disputedBySubject") : ""})</Text></Text>)}
    </View>)}
    {brief.other.length ? <>{section("OTHER FINDINGS")}{brief.other.map((f) => <Text key={f.id} style={[styles.meta, { color: colors.ink }]}>• {f.claim}</Text>)}</> : null}
    {section("RED FLAGS")}
    {brief.redFlags.length ? brief.redFlags.map((f) => <Text key={f.findingId} style={[styles.meta, { color: "#FB7185" }]}>• {f.claim} — {f.why}</Text>) : <Text style={[styles.meta, { color: colors.muted }]}>{tx("roomUi.noneRaised")}</Text>}
    {section("WHERE THE AGENTS DISAGREED")}
    {brief.disagreements.length ? brief.disagreements.map((d) => <View key={d.findingId} style={[styles.box, { borderColor: "#FBBF24" }]}>
      <Text style={[styles.body, { color: colors.ink }]}>{d.claim}</Text>
      {d.sides.map((s, i) => <Text key={i} style={[styles.meta, { color: colors.muted }]}>{s.agentName}: {s.position}{s.note ? " — " + s.note : ""}</Text>)}
    </View>) : <Text style={[styles.meta, { color: colors.muted }]}>{tx("roomUi.noDisagreements")}</Text>}
    {section("OPEN QUESTIONS")}
    {brief.openQuestions.map((q, i) => <Text key={i} style={[styles.meta, { color: colors.ink }]}>• {q}</Text>)}
    {section("SOURCES")}
    {brief.sources.length ? brief.sources.map((s) => <Pressable key={s.url} accessibilityRole="link" onPress={() => { const safe = safeExternalUrl(s.url); if (safe) void Linking.openURL(safe).catch(() => undefined); }}><Text style={[styles.link, { color: NEON }]} numberOfLines={1}>{s.title ? s.title + " — " : ""}{s.url}</Text></Pressable>) : <Text style={[styles.meta, { color: colors.muted }]}>{tx("roomUi.noWebSources")}</Text>}
    <PressableScale accessibilityRole="button" onPress={() => void Clipboard.setStringAsync(briefText(brief)).then(() => playUi("tap"))} style={[styles.primary, { marginTop: 14 }]}>
      <Ionicons name="copy" size={15} color="#04111A" />
      <Text style={styles.primaryText}>{tx("roomUi.copyBrief")}</Text>
    </PressableScale>
  </ScrollView>;
}

const styles = StyleSheet.create({
  card: { minWidth: 250, maxWidth: 320, borderWidth: 1, borderRadius: 18, padding: 12, gap: 5, backgroundColor: "rgba(8,14,32,0.35)" },
  line: { flexDirection: "row", alignItems: "center", gap: 8, maxWidth: 300, paddingVertical: 2 },
  lineText: { fontSize: 13, fontWeight: "600", flexShrink: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  kicker: { fontSize: 11, fontWeight: "900", letterSpacing: 0.6 },
  title: { fontSize: 16, fontWeight: "800" },
  meta: { fontSize: 13, lineHeight: 18 },
  body: { fontSize: 15, fontWeight: "700" },
  link: { fontSize: 12, fontWeight: "600" },
  label: { fontSize: 11, fontWeight: "800", letterSpacing: 0.6 },
  h1: { fontSize: 19, fontWeight: "900" },
  page: { flex: 1, paddingTop: 48 },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingBottom: 8 },
  tabs: { flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingBottom: 4 },
  content: { padding: 16, gap: 10, paddingBottom: 80 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, maxWidth: "100%" },
  chipText: { fontSize: 13, fontWeight: "800" },
  person: { flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  box: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 5 },
  consent: { fontSize: 12, lineHeight: 17, borderWidth: 1, borderRadius: 12, padding: 10 },
  primary: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: NEON, borderRadius: 999, paddingVertical: 10, paddingHorizontal: 14 },
  primaryText: { color: "#04111A", fontWeight: "900", fontSize: 14 },
  secondary: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderWidth: 1, borderRadius: 999, paddingVertical: 10, paddingHorizontal: 14 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  sheetWrap: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopStartRadius: 24, borderTopEndRadius: 24, padding: 18, maxHeight: "90%" },
  error: { color: "#FB7185", fontWeight: "700" },
});
