import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import {
  currentTerms, describeTerms, humanMessage, isHumanIntervention, newThreadId, validateTerms,
  type NegotiationKind, type NegotiationMessage, type NegotiationTerms, type NegotiationThread,
} from "../../frontend/lib/agents/negotiation";
import { nativeLivingKv } from "./living-kv";
import { queueLivingShare } from "./living-store";
import { PressableScale } from "./motion";
import { getThread, ingestNegotiation, loadPersona, makeId, negotiationPlaintext, setTakenOver, subscribeNegotiations, type IngestResult } from "./negotiation-store";
import { receiptForCommittedDeal } from "./promise-store";
import { currentSigner, sendAgentPayload, SealedLine } from "./promise-ui";
import { maybeOpenSealed, sealedAccept, sealedFor } from "./sealed-store";
import { playUi } from "./sounds";
import { DateField, TimeField } from "./date-time-picker";
import { LiveActions, LiveStatusPill, useLiveStatus } from "./negotiation-live-ui";
import { NegotiationThreadScreen } from "./negotiation-thread-screen";
import { useColors } from "./theme";
import { threadHandle } from "./thread-bridge";
import { cardFitStyle } from "./bubble-fit";
import { t } from "./i18n";

const NEON = "#67E8F9";
const KIND_LABEL: Record<NegotiationKind, string> = { proposal: "Proposal", counter: "Counter", accept: "Agreed in principle", decline: "Declined", escalate: "Needs a human", commit: "Committed", note: t("mediaComposer.message") };
const KIND_ICON: Record<NegotiationKind, keyof typeof Ionicons.glyphMap> = { proposal: "document-text", counter: "swap-horizontal", accept: "thumbs-up", decline: "close-circle", escalate: "hand-left", commit: "checkmark-done-circle", note: "chatbubble-ellipses" };

/**
 * After a move is folded in: a committed deal gets this phone's signature on its promise receipt
 * (the owner's Approve tap is the approval), and the agent's reply goes through the sealed-bid step
 * first when a price is in play.
 */
async function afterIngest(conversationId: string, message: NegotiationMessage, result: IngestResult) {
  const thread = result.thread;
  if (!thread) return;
  if (thread.status === "committed") {
    const made = await receiptForCommittedDeal(nativeLivingKv, currentSigner(), thread);
    if (made) await sendAgentPayload(conversationId, made.plaintext);
    return;
  }
  if (!result.reply) return;
  const persona = await loadPersona(nativeLivingKv);
  const now = new Date().toISOString();
  const settle = sealedAccept(thread, persona, await sealedFor(nativeLivingKv, thread.id), message, now, makeId);
  if (settle) return void (await sendNegotiation(conversationId, settle));
  const sealed = await maybeOpenSealed(nativeLivingKv, persona, thread, message, result.reply, now);
  if (sealed) return void (await sendAgentPayload(conversationId, sealed));
  await sendNegotiation(conversationId, result.reply);
}

/** Send a negotiation move down the chat's normal E2EE path (or queue it until the chat opens). */
export async function sendNegotiation(conversationId: string, message: NegotiationMessage) {
  const plaintext = negotiationPlaintext(message);
  await ingestNegotiation(nativeLivingKv, conversationId, message, true);
  const handle = threadHandle(conversationId);
  if (handle && !handle.isLocked()) return handle.send(plaintext);
  queueLivingShare(conversationId, plaintext);
  return "queued" as const;
}

export function useNegotiationThread(threadId: string | null) {
  const [thread, setThread] = useState<NegotiationThread | null>(null);
  useEffect(() => {
    if (!threadId) return;
    let alive = true;
    const load = () => void getThread(nativeLivingKv, threadId).then((value) => { if (alive) setThread(value); }).catch(() => undefined);
    load();
    const stop = subscribeNegotiations(load);
    return () => { alive = false; stop(); };
  }, [threadId]);
  return thread;
}

/** Human moves on a thread. Anything binding asks for an explicit confirm tap first. */
export async function humanMove(thread: NegotiationThread, kind: NegotiationKind, terms?: NegotiationTerms, reason?: string) {
  const onTable = terms ?? thread.agreed ?? currentTerms(thread);
  if (!onTable) return;
  const message = humanMessage(thread, kind, onTable, { now: new Date().toISOString(), newId: makeId, reason });
  await sendNegotiation(thread.conversationId, message);
  playUi(kind === "commit" ? "send" : "tap");
}

export function confirmCommit(thread: NegotiationThread) {
  const terms = thread.agreed;
  if (!terms) return;
  Alert.alert(t("negotiationBubble.commitToThis"), describeTerms(terms) + "\n\nThis is binding: it tells the other side you are in.", [
    { text: t("groupPlanUi.notYet"), style: "cancel" },
    { text: t("negotiationBubble.approveCommit"), onPress: () => void humanMove(thread, "commit", terms).catch((error) => Alert.alert(t("negotiationBubble.couldNotSend"), error instanceof Error ? error.message : t("groupPlanUi.tryAgain"))) },
  ]);
}

export function confirmDecline(thread: NegotiationThread) {
  Alert.alert(t("negotiationBubble.declineThisDeal"), thread.title, [
    { text: t("negotiationBubble.keepTalking"), style: "cancel" },
    { text: t("callScreen.decline"), style: "destructive", onPress: () => void humanMove(thread, "decline", undefined, "declined by hand").catch(() => undefined) },
  ]);
}

/** Which actions the owner can take on a thread right now. */
export function threadActions(thread: NegotiationThread) {
  const lastOffer = [...thread.entries].reverse().find((entry) => entry.message.kind === "proposal" || entry.message.kind === "counter");
  const theirOffer = Boolean(lastOffer && !lastOffer.fromMe);
  const open = thread.status === "open" || thread.status === "escalated";
  return {
    accept: open && theirOffer,
    counter: open,
    decline: thread.status !== "declined" && thread.status !== "committed",
    commit: thread.status === "agreed" && !thread.committedByMe,
  };
}

export function ThreadActionBar({ thread, onCounter }: { thread: NegotiationThread; onCounter: () => void }) {
  const actions = threadActions(thread);
  const colors = useColors();
  const button = (label: string, icon: keyof typeof Ionicons.glyphMap, onPress: () => void, primary = false) =>
    <PressableScale key={label} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[styles.action, primary ? { backgroundColor: NEON } : { borderColor: colors.line, borderWidth: 1 }]}>
      <Ionicons name={icon} size={14} color={primary ? "#04111A" : colors.ink} />
      <Text style={[styles.actionText, { color: primary ? "#04111A" : colors.ink }]}>{label}</Text>
    </PressableScale>;
  return <View style={styles.actions}>
    {actions.commit ? button("Approve & commit", "checkmark-done", () => confirmCommit(thread), true) : null}
    {actions.accept ? button("Accept", "thumbs-up", () => void humanMove(thread, "accept").catch(() => undefined), !actions.commit) : null}
    {actions.counter ? button("Counter", "swap-horizontal", onCounter) : null}
    {actions.decline ? button("Decline", "close", () => confirmDecline(thread)) : null}
    {thread.status !== "committed" && thread.status !== "declined"
      ? button(thread.takenOver ? "Let agent handle" : "Take over", thread.takenOver ? "sparkles" : "hand-left", () => void setTakenOver(nativeLivingKv, thread.id, !thread.takenOver))
      : null}
  </View>;
}

/** A negotiation move drawn inside a chat bubble; runs the agent for fresh incoming moves. */
export function NegotiationBubble({ conversationId, message, fromMe, maxWidth }: { conversationId: string; message: NegotiationMessage; fromMe: boolean; maxWidth?: number }) {
  const colors = useColors();
  const thread = useNegotiationThread(message.thread);
  const [counterOpen, setCounterOpen] = useState(false);
  const [screenOpen, setScreenOpen] = useState(false);
  const live = useLiveStatus(thread);

  useEffect(() => {
    let alive = true;
    void ingestNegotiation(nativeLivingKv, conversationId, message, fromMe).then((result) => {
      if (alive) void afterIngest(conversationId, message, result).catch(() => undefined);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [conversationId, message, fromMe]);

  const isLatest = thread?.entries[thread.entries.length - 1]?.message.id === message.id;
  const ink = fromMe ? "#FFFFFF" : colors.ink;
  const muted = fromMe ? "rgba(255,255,255,0.75)" : colors.muted;
  const who = message.by === "agent" ? (message.agentName ?? "Agent") + " (agent)" : fromMe ? "You, personally" : "They, personally";
  const stepIn = !fromMe && isHumanIntervention(message);
  return <Animated.View entering={FadeIn.duration(180)} style={[styles.card, cardFitStyle(maxWidth), { borderColor: message.kind === "commit" ? "#34D399" : stepIn ? "#FBBF24" : NEON + "66" }]}>
    <Pressable accessibilityRole="button" accessibilityLabel={"Open the deal: " + message.terms.title} onPress={() => setScreenOpen(true)} style={{ gap: 4 }}>
    <View style={styles.head}>
      <Ionicons name={KIND_ICON[message.kind]} size={16} color={message.kind === "commit" ? "#34D399" : NEON} />
      <Text style={[styles.kind, { color: ink }]}>{KIND_LABEL[message.kind]}</Text>
      <Text style={[styles.who, { color: muted }]} numberOfLines={1}>{who}</Text>
    </View>
    <Text style={[styles.title, { color: ink }]}>{message.terms.title}</Text>
    <Text style={[styles.detail, { color: muted }]}>{describeTerms(message.terms).split(" · ").slice(1).join(" · ") || t("negotiationBubble.noTimeOrPrice")}</Text>
    {message.terms.note ? <Text style={[styles.detail, { color: muted }]}>{message.terms.note}</Text> : null}
    {message.kind === "note" && message.text ? <Text style={[styles.detail, { color: ink }]}>“{message.text}”</Text> : null}
    {message.reason ? <Text style={[styles.reason, { color: muted }]}>{t("negotiationBubble.why")}{" "}{message.reason}</Text> : null}
    {stepIn ? <Text style={[styles.status, { color: "#FBBF24" }]}>{t("negotiationBubble.steppedInPersonally")}</Text> : null}
    </Pressable>
    {thread && isLatest && live ? <>
      <LiveStatusPill status={live} />
      <SealedLine threadId={message.thread} />
      <LiveActions status={live} thread={thread} onCounter={() => setCounterOpen(true)} onMessage={() => setScreenOpen(true)} />
      <Pressable accessibilityRole="button" onPress={() => setScreenOpen(true)} style={styles.openDeal}>
        <Text style={[styles.status, { color: NEON }]}>{t("negotiationBubble.seeEveryMove")}</Text>
      </Pressable>
    </> : null}
    <NegotiationThreadScreen threadId={message.thread} visible={screenOpen} onClose={() => setScreenOpen(false)} />
    {thread ? <DealComposer open={counterOpen} title={t("negotiationBubble.counterOffer")} initial={currentTerms(thread) ?? message.terms} onClose={() => setCounterOpen(false)} onSubmit={async (terms) => {
      setCounterOpen(false);
      await humanMove(thread, "counter", terms);
    }} /> : null}
  </Animated.View>;
}

export function statusLine(thread: NegotiationThread) {
  if (thread.status === "committed") return "Both sides committed";
  if (thread.status === "declined") return "Closed";
  if (thread.status === "agreed") return thread.committedByMe ? "You committed; waiting for them" : thread.committedByThem ? "They committed; your tap makes it binding" : "Agreed in principle; nothing is binding until you approve";
  if (thread.status === "escalated") return "Your agent handed this to you";
  return thread.takenOver ? "You are negotiating by hand" : "Agents are negotiating";
}

// ---------- deal form ----------

const pad = (n: number) => String(n).padStart(2, "0");

function formFromTerms(terms?: NegotiationTerms | null) {
  const start = terms?.slot ? new Date(terms.slot.start) : null;
  const hours = terms?.slot ? (Date.parse(terms.slot.end) - Date.parse(terms.slot.start)) / 3_600_000 : 1;
  return {
    title: terms?.title ?? "",
    date: start ? start.getFullYear() + "-" + pad(start.getMonth() + 1) + "-" + pad(start.getDate()) : "",
    time: start ? pad(start.getHours()) + ":" + pad(start.getMinutes()) : "",
    hours: String(Math.round(hours * 100) / 100),
    amount: terms?.price ? String(terms.price.amount) : "",
    currency: terms?.price?.currency ?? "USD",
    place: terms?.place ?? "",
    note: terms?.note ?? "",
  };
}

export function formToTerms(form: ReturnType<typeof formFromTerms>): { ok: true; terms: NegotiationTerms } | { ok: false; error: string } {
  const raw: Record<string, unknown> = { title: form.title, place: form.place, note: form.note };
  if (form.date.trim() || form.time.trim()) {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(form.date.trim());
    const t = /^(\d{1,2}):(\d{2})$/.exec(form.time.trim());
    const hours = Number(form.hours);
    if (!d || !t) return { ok: false, error: "Pick both a date and a start time, or clear both." };
    if (!Number.isFinite(hours) || hours <= 0 || hours > 168) return { ok: false, error: "Length must be between a few minutes and 7 days." };
    const start = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
    raw.slot = { start: start.toISOString(), end: new Date(start.getTime() + hours * 3_600_000).toISOString() };
  }
  if (form.amount.trim()) raw.price = { amount: Number(form.amount.replace(",", ".")), currency: form.currency.trim().toUpperCase() };
  const checked = validateTerms(raw);
  return checked.ok ? checked : { ok: false, error: checked.error === "terms need a title" ? "Give the deal a title." : "Check the " + checked.error.replace("bad ", "") + "." };
}

export function DealComposer({ open, title, initial, withGoal = false, onClose, onSubmit }: { open: boolean; title: string; initial?: NegotiationTerms | null; withGoal?: boolean; onClose: () => void; onSubmit: (terms: NegotiationTerms, extras?: { goal?: string }) => Promise<void> }) {
  const colors = useColors();
  const [form, setForm] = useState(() => formFromTerms(initial));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [goal, setGoal] = useState("");
  useEffect(() => { if (open) { setForm(formFromTerms(initial)); setError(null); setGoal(""); } }, [open, initial]);
  const field = (key: keyof typeof form, label: string, placeholder: string, extra?: Partial<React.ComponentProps<typeof TextInput>>) =>
    <View style={styles.field} key={key}>
      <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
      <TextInput value={form[key]} onChangeText={(value) => setForm((prev) => ({ ...prev, [key]: value }))} placeholder={placeholder} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line }]} accessibilityLabel={label} {...extra} />
    </View>;
  return <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
    <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={onClose} accessibilityLabel={t("app.close")} />
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.sheetWrap}>
      <View style={[styles.sheet, { backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>
        <ScrollView keyboardShouldPersistTaps="handled">
          <Text style={[styles.sheetTitle, { color: colors.ink }]}>{title}</Text>
          <Text style={[styles.hint, { color: colors.muted }]}>{t("negotiationBubble.yourAgentNegotiatesInside")}</Text>
          {field("title", "What", "Dinner on Friday")}
          {withGoal ? <View style={styles.field}>
            <Text style={[styles.label, { color: colors.muted }]}>{t("negotiationBubble.goalOptional")}</Text>
            <TextInput value={goal} onChangeText={setGoal} maxLength={200} placeholder={t("negotiationBubble.whatYouWantOut")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line }]} accessibilityLabel={t("negotiationBubble.goal")} />
          </View> : null}
          <View style={styles.rowFields}>
            <View style={styles.field}>
              <Text style={[styles.label, { color: colors.muted }]}>{t("negotiationBubble.date")}</Text>
              <DateField value={form.date} onChange={(date) => setForm((prev) => ({ ...prev, date }))} label={t("negotiationBubble.date")} placeholder={t("negotiationBubble.anyDay")} />
            </View>
          </View>
          <View style={styles.rowFields}>
            <View style={styles.field}>
              <Text style={[styles.label, { color: colors.muted }]}>{t("negotiationBubble.start")}</Text>
              <TimeField value={form.time} onChange={(time) => setForm((prev) => ({ ...prev, time }))} label={t("negotiationBubble.start")} placeholder={t("negotiationBubble.anyTime")} />
            </View>
            {field("hours", "Hours", "2", { keyboardType: "decimal-pad" })}
          </View>
          <View style={styles.rowFields}>
            {field("amount", "Price (optional)", "40", { keyboardType: "decimal-pad" })}
            {field("currency", "Currency", "USD", { autoCapitalize: "characters", maxLength: 3 })}
          </View>
          {field("place", "Where (optional)", "Rainbow St")}
          {field("note", "Note (optional)", "Anything the other side should know", { multiline: true })}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <PressableScale accessibilityRole="button" disabled={busy} onPress={() => {
            const checked = formToTerms(form);
            if (!checked.ok) { setError(checked.error); return; }
            setBusy(true);
            void onSubmit(checked.terms, goal.trim() ? { goal: goal.trim() } : undefined).catch((reason) => setError(reason instanceof Error ? reason.message : t("negotiationBubble.couldNotSend2"))).finally(() => setBusy(false));
          }} style={[styles.send, { opacity: busy ? 0.6 : 1 }]}>
            <Ionicons name="paper-plane" size={16} color="#04111A" />
            <Text style={styles.sendText}>{busy ? t("negotiationBubble.sending") : t("miniAppCard.send")}</Text>
          </PressableScale>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

/** Start a new negotiation in a chat (from the composer's attach menu). */
export function NewDealSheet({ open, conversationId, onClose }: { open: boolean; conversationId: string; onClose: () => void }) {
  return <DealComposer open={open} title={t("negotiationBubble.startADeal")} withGoal onClose={onClose} onSubmit={async (terms, extras) => {
    const message = humanMessage(null, "proposal", terms, { now: new Date().toISOString(), newId: makeId, threadId: newThreadId(), goal: extras?.goal });
    await sendNegotiation(conversationId, message);
    playUi("send");
    onClose();
  }} />;
}

const styles = StyleSheet.create({
  openDeal: { minHeight: 36, justifyContent: "center" },
  card: { minWidth: 240, maxWidth: 320, borderWidth: 1, borderRadius: 18, padding: 12, gap: 4, backgroundColor: "rgba(8,14,32,0.35)" },
  head: { flexDirection: "row", alignItems: "center", gap: 6 },
  kind: { fontWeight: "800", fontSize: 13 },
  who: { marginLeft: "auto", fontSize: 11, maxWidth: 120 },
  title: { fontSize: 16, fontWeight: "800", marginTop: 2 },
  detail: { fontSize: 13 },
  reason: { fontSize: 12, fontStyle: "italic" },
  status: { fontSize: 12, fontWeight: "700", marginTop: 6 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 },
  action: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999 },
  actionText: { fontSize: 12, fontWeight: "800" },
  sheetWrap: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopStartRadius: 24, borderTopEndRadius: 24, padding: 18, maxHeight: "88%" },
  sheetTitle: { fontSize: 20, fontWeight: "900" },
  hint: { fontSize: 13, marginTop: 4, marginBottom: 10 },
  field: { flex: 1, marginBottom: 10 },
  rowFields: { flexDirection: "row", gap: 8 },
  label: { fontSize: 11, fontWeight: "800", letterSpacing: 0.6, marginBottom: 4, textTransform: "uppercase" },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  error: { color: "#FB7185", fontWeight: "700", marginBottom: 8 },
  send: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: NEON, borderRadius: 999, paddingVertical: 13, marginTop: 4 },
  sendText: { color: "#04111A", fontWeight: "900", fontSize: 15 },
});
