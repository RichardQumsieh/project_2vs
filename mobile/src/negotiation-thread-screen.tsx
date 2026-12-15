import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  NEGOTIATION_LIMITS, currentTerms, describeTerms, diffTerms, humanMessage, isHumanIntervention,
  type NegotiationKind, type NegotiationTerms, type NegotiationThread, type ThreadEntry,
} from "../../frontend/lib/agents/negotiation";
import { nativeLivingKv } from "./living-kv";
import { DealComposer, humanMove, sendNegotiation, useNegotiationThread } from "./negotiation-bubble";
import { threadScenario } from "./negotiation-live";
import { SealedLine } from "./promise-ui";
import { LiveActions, LiveStatusPill, STATE_COLOR, useLiveStatus, usePeerName, usePersona } from "./negotiation-live-ui";
import { makeId, pendingAgentReply } from "./negotiation-store";
import { useColors } from "./theme";
import { t, dirIcon } from "./i18n";

const KIND: Record<NegotiationKind, string> = { proposal: "Proposed", counter: "Countered", accept: "Agreed in principle", decline: "Declined", escalate: "Handed to a person", commit: "Approved (binding)", note: t("negotiationThreadScreen.wrote") };
const AMBER = "#FBBF24";

/** The terms on the table just before this entry (to show what a move changed). */
function termsBefore(thread: NegotiationThread, index: number): NegotiationTerms | null {
  for (let i = index - 1; i >= 0; i--) {
    const kind = thread.entries[i].message.kind;
    if (kind === "proposal" || kind === "counter" || kind === "accept") return thread.entries[i].message.terms;
  }
  return null;
}

function Move({ thread, entry, index, peerName, myAgentName }: { thread: NegotiationThread; entry: ThreadEntry; index: number; peerName: string; myAgentName: string }) {
  const colors = useColors();
  const { message, fromMe } = entry;
  const agent = message.by === "agent";
  const stepIn = !fromMe && isHumanIntervention(message);
  const who = fromMe ? (agent ? (message.agentName ?? myAgentName) + " · your agent" : "You, personally") : (agent ? (message.agentName ?? "Agent") + " · " + peerName + "'s agent" : peerName + ", personally");
  const changes = message.kind === "counter" ? diffTerms(termsBefore(thread, index), message.terms) : [];
  const accent = stepIn ? AMBER : fromMe ? "#67E8F9" : colors.line;
  return <View style={[styles.move, { alignSelf: fromMe ? "flex-end" : "flex-start", borderColor: accent, backgroundColor: stepIn ? AMBER + "14" : "transparent" }]}>
    <View style={styles.moveHead}>
      <Ionicons name={agent ? "sparkles" : "person"} size={13} color={agent ? "#67E8F9" : AMBER} />
      <Text style={[styles.who, { color: colors.muted }]} numberOfLines={1}>{who}</Text>
      <Text style={[styles.when, { color: colors.faint }]}>{new Date(message.at).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}</Text>
    </View>
    {stepIn ? <Text style={[styles.stepIn, { color: AMBER }]}>{peerName}{" "}{t("negotiationThreadScreen.steppedInPersonally")}</Text> : null}
    <Text style={[styles.kind, { color: colors.ink }]}>{KIND[message.kind]}</Text>
    {message.kind === "note" ? <Text style={[styles.body, { color: colors.ink }]}>“{message.text}”</Text>
      : message.kind === "proposal" || message.kind === "accept" || message.kind === "commit" ? <Text style={[styles.body, { color: colors.ink }]}>{describeTerms(message.terms)}</Text> : null}
    {changes.length ? <View style={styles.diffs}>
      {changes.map((change) => <View key={change.field} style={[styles.diff, { borderColor: colors.line }]}>
        <Text style={[styles.diffField, { color: colors.muted }]}>{change.field}</Text>
        {change.from ? <Text style={[styles.diffFrom, { color: colors.muted }]}>{change.from}</Text> : null}
        <Ionicons name={dirIcon("arrow-forward")} size={11} color={colors.muted} />
        <Text style={[styles.diffTo, { color: colors.ink }]}>{change.to ?? "removed"}</Text>
      </View>)}
    </View> : message.kind === "counter" ? <Text style={[styles.body, { color: colors.ink }]}>{describeTerms(message.terms)}</Text> : null}
    {message.reason ? <Text style={[styles.reason, { color: colors.muted }]}>{agent ? t("negotiationThreadScreen.why") : ""}{message.reason}</Text> : null}
  </View>;
}

/** A deal in the Negotiations list: title, what's on the table, and its live state. */
export function NegotiationListRow({ thread, onPress, onLongPress }: { thread: NegotiationThread; onPress: () => void; onLongPress?: () => void }) {
  const colors = useColors();
  const status = useLiveStatus(thread);
  const color = status ? STATE_COLOR[status.state] : colors.line;
  return <Pressable accessibilityRole="button" accessibilityLabel={thread.title + (status ? ", " + status.label : "")} onPress={onPress} onLongPress={onLongPress}
    style={({ pressed }) => [styles.row, { borderColor: status && (status.turn === "me" || status.state === "stuck") ? color : colors.line }, pressed && { opacity: 0.8 }]}>
    <Text style={[styles.body, { color: colors.ink }]} numberOfLines={1}>{thread.title}</Text>
    <Text style={[styles.meta, { color: colors.muted }]} numberOfLines={1}>{describeTerms(currentTerms(thread) ?? { title: thread.title })}</Text>
    {status ? <LiveStatusPill status={status} compact /> : null}
  </Pressable>;
}

/** Every move of a deal, the scenario on top, its live state, and a way to step in personally. */
export function NegotiationThreadScreen({ threadId, visible, onClose, onOpenChat }: { threadId: string | null; visible: boolean; onClose: () => void; onOpenChat?: (conversationId: string) => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const thread = useNegotiationThread(visible ? threadId : null);
  const status = useLiveStatus(thread);
  const persona = usePersona();
  const peerName = usePeerName(thread?.conversationId);
  const [counterOpen, setCounterOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  // Opening the deal lets my agent answer a fresh move it missed while the chat was closed.
  const lastId = thread?.entries[thread.entries.length - 1]?.message.id;
  useEffect(() => {
    if (!visible || !threadId || !lastId) return;
    void pendingAgentReply(nativeLivingKv, threadId).then((reply) => {
      if (reply && thread) return sendNegotiation(thread.conversationId, reply).then(() => undefined);
    }).catch(() => undefined);
  }, [visible, threadId, lastId]); // eslint-disable-line react-hooks/exhaustive-deps

  const scenario = thread ? threadScenario(thread) : null;
  const closed = !thread || thread.status === "declined" || thread.status === "committed" || thread.entries.length >= NEGOTIATION_LIMITS.messages;

  async function sendNote() {
    const text = draft.trim();
    if (!thread || !text || sending) return;
    const terms = currentTerms(thread) ?? { title: thread.title };
    setSending(true);
    try {
      const message = humanMessage(thread, "note", terms, { now: new Date().toISOString(), newId: makeId, text });
      await sendNegotiation(thread.conversationId, message);
      setDraft("");
    } catch (error) {
      Alert.alert(t("negotiationThreadScreen.couldnTSend"), error instanceof Error ? error.message : t("groupPlanUi.tryAgain"));
    } finally {
      setSending(false);
    }
  }

  return <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={[styles.page, { backgroundColor: colors.scheme === "dark" ? "#070914" : colors.paper, paddingTop: insets.top + 8 }]}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("app.close")} onPress={onClose} style={styles.icon}><Ionicons name="chevron-down" size={24} color={colors.ink} /></Pressable>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.h1, { color: colors.ink }]} numberOfLines={1}>{thread?.title ?? t("negotiationThreadScreen.deal")}</Text>
          <Text style={[styles.sub, { color: colors.muted }]} numberOfLines={1}>{t("negotiationThreadScreen.with")}{" "}{peerName} · {thread?.entries.length ?? 0} moves</Text>
        </View>
        {thread && onOpenChat ? <Pressable accessibilityRole="button" accessibilityLabel={t("negotiationLiveUi.openChat")} onPress={() => { onClose(); onOpenChat(thread.conversationId); }} style={styles.icon}><Ionicons name="chatbubble-ellipses" size={22} color="#67E8F9" /></Pressable> : null}
      </View>
      <ScrollView ref={scrollRef} contentContainerStyle={styles.content} onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })} keyboardShouldPersistTaps="handled">
        {thread ? <SealedLine threadId={thread.id} /> : null}
        {scenario ? <View style={[styles.scenario, { borderColor: colors.line }]}>
          <Text style={[styles.label, { color: colors.muted }]}>{t("negotiationThreadScreen.theScenario")}</Text>
          <Text style={[styles.body, { color: colors.ink }]}>{scenario.startedByMe ? "You asked " + peerName : peerName + " asked you"}: {scenario.title}</Text>
          {scenario.goal ? <Text style={[styles.meta, { color: colors.ink }]}>{t("negotiationThreadScreen.goal")}{" "}{scenario.goal}</Text> : null}
          {scenario.opening ? <Text style={[styles.meta, { color: colors.muted }]}>{t("negotiationThreadScreen.openingOffer")}{" "}{describeTerms(scenario.opening)}</Text> : null}
          {scenario.onTable ? <Text style={[styles.meta, { color: colors.ink }]}>{t("negotiationThreadScreen.onTheTableNow")}{" "}{describeTerms(scenario.onTable)}</Text> : null}
          {scenario.opening?.note ? <Text style={[styles.meta, { color: colors.muted }]}>“{scenario.opening.note}”</Text> : null}
        </View> : null}
        {status && thread ? <View>
          <LiveStatusPill status={status} />
          <LiveActions status={status} thread={thread} onCounter={() => setCounterOpen(true)} onMessage={() => inputRef.current?.focus()} onOpenChat={onOpenChat ? () => { onClose(); onOpenChat(thread.conversationId); } : undefined} />
        </View> : null}
        <Text style={[styles.label, { color: colors.muted, marginTop: 8 }]}>{t("negotiationThreadScreen.everyMove")}</Text>
        {thread?.entries.map((entry, index) => <Move key={entry.message.id} thread={thread} entry={entry} index={index} peerName={peerName} myAgentName={persona?.name ?? t("negotiationThreadScreen.yourAgent")} />)}
      </ScrollView>
      {thread && !closed ? <View style={[styles.composer, { borderTopColor: colors.line, paddingBottom: insets.bottom + 8 }]}>
        <Text style={[styles.hint, { color: colors.muted }]}>{t("negotiationThreadScreen.steppingInPausesYour")}{" "}{peerName}{t("negotiationThreadScreen.sAgentSeesIt")}</Text>
        <View style={styles.composerRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("negotiationThreadScreen.sendYourOwnCounter")} onPress={() => setCounterOpen(true)} style={[styles.counterButton, { borderColor: STATE_COLOR["your-turn"] }]}>
            <Ionicons name="swap-horizontal" size={16} color={STATE_COLOR["your-turn"]} />
            <Text style={[styles.counterText, { color: STATE_COLOR["your-turn"] }]}>{t("negotiationLiveUi.counter")}</Text>
          </Pressable>
          <TextInput ref={inputRef} value={draft} onChangeText={setDraft} maxLength={NEGOTIATION_LIMITS.text} placeholder={"Message " + peerName + " yourself…"} placeholderTextColor={colors.faint} multiline
            style={[styles.input, { color: colors.ink, borderColor: colors.line }]} accessibilityLabel={"Message " + peerName + " yourself"} />
          <Pressable accessibilityRole="button" accessibilityLabel={t("mediaComposer.sendMessage")} disabled={!draft.trim() || sending} onPress={() => void sendNote()} style={[styles.send, { opacity: draft.trim() && !sending ? 1 : 0.4 }]}>
            <Ionicons name="paper-plane" size={18} color="#04111A" />
          </Pressable>
        </View>
      </View> : null}
      {thread ? <DealComposer open={counterOpen} title={t("negotiationThreadScreen.yourOwnCounter")} initial={currentTerms(thread)} onClose={() => setCounterOpen(false)} onSubmit={async (terms) => { setCounterOpen(false); await humanMove(thread, "counter", terms); }} /> : null}
    </KeyboardAvoidingView>
  </Modal>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  row: { borderWidth: 1, borderRadius: 20, padding: 14, gap: 6 },
  header: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingBottom: 8 },
  icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  h1: { fontSize: 18, fontWeight: "900" },
  sub: { fontSize: 12, fontWeight: "600" },
  content: { padding: 16, gap: 10, paddingBottom: 24 },
  scenario: { borderWidth: 1, borderRadius: 18, padding: 12, gap: 4 },
  label: { fontSize: 11, fontWeight: "800", letterSpacing: 0.6, textTransform: "uppercase" },
  body: { fontSize: 15, fontWeight: "700" },
  meta: { fontSize: 13, lineHeight: 18 },
  move: { maxWidth: "88%", borderWidth: 1, borderRadius: 16, padding: 10, gap: 4 },
  moveHead: { flexDirection: "row", alignItems: "center", gap: 5 },
  who: { flexShrink: 1, fontSize: 12, fontWeight: "800" },
  when: { fontSize: 11 },
  stepIn: { fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.4 },
  kind: { fontSize: 13, fontWeight: "900" },
  reason: { fontSize: 12, fontStyle: "italic" },
  diffs: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  diff: { flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4 },
  diffField: { fontSize: 10, fontWeight: "900", textTransform: "uppercase" },
  diffFrom: { fontSize: 12, textDecorationLine: "line-through" },
  diffTo: { fontSize: 12, fontWeight: "800" },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingTop: 8, gap: 6 },
  hint: { fontSize: 11 },
  composerRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  counterButton: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderRadius: 22, paddingHorizontal: 12 },
  counterText: { fontSize: 13, fontWeight: "800" },
  input: { flex: 1, minHeight: 44, maxHeight: 110, borderWidth: 1, borderRadius: 22, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15 },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#67E8F9", alignItems: "center", justifyContent: "center" },
});
