import { Ionicons } from "@expo/vector-icons";
import * as Notifications from "expo-notifications";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { formatMoney } from "../../frontend/lib/agents/negotiation";
import { verifyReceipt, type PromisePayload, type PromiseTerms, type ReceiptCheck, type Signer } from "../../frontend/lib/agents/promises";
import { chatPreviewSealed, describeSealed, type SealedMessage } from "../../frontend/lib/agents/sealed-bid";
import { currentDeviceId, currentSigningMaterial, currentUserId } from "../../frontend/lib/session";
import { nativeLivingKv } from "./living-kv";
import { queueLivingShare } from "./living-store";
import { PressableScale } from "./motion";
import { getThread, loadPersona, makeId } from "./negotiation-store";
import { countersign, getReceipt, ingestPromise, listReceipts, markKept, markNudged, nudgeDraft, nudgePlaintext, proposeEdit, subscribePromises, type ReceiptView } from "./promise-store";
import { sendNegotiation } from "./negotiation-bubble";
import { afterSealed, ingestSealed, sealedFor, sealedLine, subscribeSealed } from "./sealed-store";
import { useColors } from "./theme";
import { threadHandle } from "./thread-bridge";
import { cardFitStyle } from "./bubble-fit";
import { t } from "./i18n";
import { CHIME_SOUND, reminderTrigger } from "./push-registration";

const NEON = "#67E8F9";
const GREEN = "#34D399";
const AMBER = "#FBBF24";
const RED = "#F87171";

/** Send any agent payload down the chat's normal E2EE path (or queue it until the chat opens). */
export async function sendAgentPayload(conversationId: string, plaintext: string) {
  const handle = threadHandle(conversationId);
  if (handle && !handle.isLocked()) return handle.send(plaintext);
  queueLivingShare(conversationId, plaintext);
  return "queued" as const;
}

export function currentSigner(): Signer | null {
  const signing = currentSigningMaterial();
  const userId = currentUserId();
  if (!signing || !userId) return null;
  return { userId, deviceId: currentDeviceId(), publicKey: signing.publicKey, privateJwk: signing.privateJwk };
}

function fmtDue(iso?: string) {
  if (!iso) return null;
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) + " " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function describeTerms(terms: PromiseTerms) {
  return [terms.amount ? formatMoney(terms.amount) : null, terms.due ? "due " + fmtDue(terms.due) : null, terms.place ?? null].filter(Boolean).join(" · ");
}

const STATE_LABEL = { "needs-signature": "Needs a signature", upcoming: "Upcoming", due: "Due", overdue: "Overdue", kept: "Kept", "broken-chain": "Tampered" } as const;
const STATE_COLOR = { "needs-signature": AMBER, upcoming: NEON, due: AMBER, overdue: RED, kept: GREEN, "broken-chain": RED } as const;

function Badge({ check }: { check: ReceiptCheck }) {
  const me = currentUserId();
  const text = !check.intact ? "Tampered: signatures don't match" : check.pendingFor.length ? (check.pendingFor.includes(me ?? "") ? "Waiting for your signature" : "Waiting for their signature") : check.verified ? "Verified by both signatures" : "Not yet signed by both";
  const color = !check.intact ? RED : check.verified && !check.pendingFor.length ? GREEN : AMBER;
  return <View style={[styles.badge, { borderColor: color }]}>
    <Ionicons name={!check.intact ? "warning" : check.verified && !check.pendingFor.length ? "shield-checkmark" : "time"} size={13} color={color} />
    <Text style={[styles.badgeText, { color }]}>{text}</Text>
  </View>;
}

/** Local reminder for the owner when a promise comes due (nothing is sent to anyone). */
async function scheduleDueReminder(view: ReceiptView) {
  const due = view.check.agreedTerms?.due ? Date.parse(view.check.agreedTerms.due) : NaN;
  if (!Number.isFinite(due) || due < Date.now() + 60_000 || view.receipt.remindedAt || view.state === "kept") return;
  try {
    await Notifications.scheduleNotificationAsync({
      content: { title: t("promiseUi.promiseDue"), sound: CHIME_SOUND, body: view.check.agreedTerms?.title ?? t("promiseUi.aPromiseIsDue"), data: { kind: "promise", receipt: view.receipt.id, conversationId: view.receipt.conversationId } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(due), channelId: (await reminderTrigger())?.channelId },
    });
    await markNudged(nativeLivingKv, view.receipt.id, "remindedAt");
  } catch { /* notifications are best effort */ }
}

async function act(conversationId: string, run: () => Promise<string>) {
  try {
    await sendAgentPayload(conversationId, await run());
  } catch (error) {
    Alert.alert(t("promiseUi.couldNotSign"), error instanceof Error ? error.message : t("promiseUi.unlockThisDeviceAnd"));
  }
}

function confirmNudge(view: ReceiptView) {
  const text = nudgeDraft(view.receipt);
  Alert.alert(t("promiseUi.sendThisReminder"), "Sophia will send exactly this to the other person:\n\n" + text, [
    { text: t("app.cancel"), style: "cancel" },
    { text: t("miniAppCard.send"), onPress: () => void sendAgentPayload(view.receipt.conversationId, nudgePlaintext(view.receipt.id, text)).then(() => markNudged(nativeLivingKv, view.receipt.id, "nudgedAt")).catch(() => Alert.alert(t("negotiationBubble.couldNotSend"), t("groupPlanUi.tryAgain"))) },
  ]);
}

function confirmKept(view: ReceiptView) {
  const signer = currentSigner();
  if (!signer) { Alert.alert(t("promiseUi.unlockFirst"), t("promiseUi.unlockSecureMessagesTo")); return; }
  Alert.alert(t("promiseUi.markAsKept"), t("promiseUi.thisIsSignedWith"), [
    { text: t("app.cancel"), style: "cancel" },
    { text: t("promiseUi.markKept"), onPress: () => void act(view.receipt.conversationId, () => markKept(nativeLivingKv, signer, view.receipt.id)) },
  ]);
}

function confirmSign(view: ReceiptView) {
  const signer = currentSigner();
  if (!signer) { Alert.alert(t("promiseUi.unlockFirst"), t("promiseUi.unlockSecureMessagesTo")); return; }
  Alert.alert(t("promiseUi.signThisVersion"), describeTerms(view.check.terms) || view.check.terms.title, [
    { text: t("app.cancel"), style: "cancel" },
    { text: t("promiseUi.sign"), onPress: () => void act(view.receipt.conversationId, () => countersign(nativeLivingKv, signer, view.receipt.id)) },
  ]);
}

function EditSheet({ view, onClose }: { view: ReceiptView | null; onClose: () => void }) {
  const colors = useColors();
  const terms = view?.check.terms;
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [due, setDue] = useState("");
  useEffect(() => {
    setTitle(terms?.title ?? "");
    setAmount(terms?.amount ? String(terms.amount.amount) : "");
    setDue(terms?.due ? terms.due.slice(0, 16).replace("T", " ") : "");
  }, [terms]);
  if (!view || !terms) return null;
  const submit = () => {
    const signer = currentSigner();
    if (!signer) { Alert.alert(t("promiseUi.unlockFirst"), t("promiseUi.unlockSecureMessagesTo")); return; }
    const next: PromiseTerms = { ...terms, title: title.trim() || terms.title };
    if (amount.trim()) {
      const n = Number(amount.replace(",", "."));
      if (!Number.isFinite(n) || n < 0) { Alert.alert(t("promiseUi.checkTheAmount")); return; }
      next.amount = { amount: n, currency: terms.amount?.currency ?? "USD" };
    } else delete next.amount;
    if (due.trim()) {
      const ms = Date.parse(due.trim().replace(" ", "T") + (due.includes("Z") ? "" : ":00Z"));
      if (!Number.isFinite(ms)) { Alert.alert(t("promiseUi.checkTheDate"), t("promiseUi.useYyyyMmDd")); return; }
      next.due = new Date(ms).toISOString();
    } else delete next.due;
    void act(view.receipt.conversationId, () => proposeEdit(nativeLivingKv, signer, view.receipt.id, next)).then(onClose);
  };
  const field = (value: string, set: (v: string) => void, label: string) => <View style={{ gap: 4 }}>
    <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
    <TextInput value={value} onChangeText={set} accessibilityLabel={label} style={[styles.input, { color: colors.ink, borderColor: colors.line }]} placeholderTextColor={colors.faint} />
  </View>;
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <Pressable style={styles.scrim} onPress={onClose} />
    <View style={[styles.sheet, { backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>
      <Text style={[styles.title, { color: colors.ink }]}>{t("promiseUi.changeThePromise")}</Text>
      <Text style={[styles.meta, { color: colors.muted }]}>{t("promiseUi.aChangeMakesA")}</Text>
      {field(title, setTitle, "What was promised")}
      {field(amount, setAmount, "Amount" + (terms.amount ? " (" + terms.amount.currency + ")" : ""))}
      {field(due, setDue, "Due (YYYY-MM-DD HH:MM, UTC)")}
      <PressableScale accessibilityRole="button" onPress={submit} style={styles.primary}><Text style={styles.primaryText}>{t("promiseUi.signSendChange")}</Text></PressableScale>
    </View>
  </Modal>;
}

/** One receipt: terms, badge, history and the owner's actions. */
export function ReceiptCard({ view, expanded = true, onEdit, maxWidth }: { view: ReceiptView; expanded?: boolean; onEdit?: (view: ReceiptView) => void; maxWidth?: number }) {
  const colors = useColors();
  const me = currentUserId() ?? "";
  const { check, state } = view;
  const shown = check.agreedTerms ?? check.terms;
  const canNudge = state === "due" || state === "overdue";
  return <View style={[styles.card, cardFitStyle(maxWidth), { borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>
    <View style={styles.rowBetween}>
      <Text style={[styles.eyebrow, { color: colors.muted }]}>{t("promiseUi.promiseReceipt")}</Text>
      <Text style={[styles.state, { color: STATE_COLOR[state] }]}>{STATE_LABEL[state]}</Text>
    </View>
    <Text style={[styles.title, { color: colors.ink }]}>{shown.title}</Text>
    {describeTerms(shown) ? <Text style={[styles.meta, { color: colors.muted }]}>{describeTerms(shown)}</Text> : null}
    <Badge check={check} />
    {check.pendingFor.length && check.agreedTerms && check.terms !== check.agreedTerms ? <Text style={[styles.meta, { color: AMBER }]}>{t("promiseUi.proposedChange")}{" "}{check.terms.title}{describeTerms(check.terms) ? " · " + describeTerms(check.terms) : ""}</Text> : null}
    {expanded ? <View style={{ gap: 2 }}>
      {check.versions.map((v) => <Text key={v.version} style={[styles.history, { color: colors.faint }]}>
        v{v.version} · {v.kind === "create" ? "created" : v.kind === "amend" ? "changed" : t("promiseUi.markedKept")} · {v.signers.length} signature{v.signers.length === 1 ? "" : "s"}{v.complete ? " ✓" : ""}{v.linked ? "" : t("promiseUi.brokenLink")}
      </Text>)}
    </View> : null}
    {expanded && check.intact ? <View style={styles.actions}>
      {check.pendingFor.includes(me) ? <PressableScale accessibilityRole="button" onPress={() => confirmSign(view)} style={styles.primarySmall}><Text style={styles.primaryText}>{t("promiseUi.sign")}</Text></PressableScale> : null}
      {check.verified && state !== "kept" ? <PressableScale accessibilityRole="button" onPress={() => confirmKept(view)} style={[styles.secondary, { borderColor: colors.line }]}><Text style={[styles.secondaryText, { color: colors.ink }]}>{t("promiseUi.markKept")}</Text></PressableScale> : null}
      {check.verified && state !== "kept" && onEdit ? <PressableScale accessibilityRole="button" onPress={() => onEdit(view)} style={[styles.secondary, { borderColor: colors.line }]}><Text style={[styles.secondaryText, { color: colors.ink }]}>{t("promiseUi.change")}</Text></PressableScale> : null}
      {canNudge ? <PressableScale accessibilityRole="button" onPress={() => confirmNudge(view)} style={[styles.secondary, { borderColor: colors.line }]}><Text style={[styles.secondaryText, { color: colors.ink }]}>{t("promiseUi.remindThem")}</Text></PressableScale> : null}
    </View> : null}
  </View>;
}

function useReceipt(id: string | null) {
  const [view, setView] = useState<ReceiptView | null>(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (!id) return;
      const receipt = await getReceipt(nativeLivingKv, id);
      if (!receipt || !alive) return;
      const list = await listReceipts(nativeLivingKv);
      const found = list.find((v) => v.receipt.id === id) ?? { receipt, check: await verifyReceipt(receipt), state: "needs-signature" as const };
      if (alive) setView(found);
    };
    void load();
    const stop = subscribePromises(() => void load());
    return () => { alive = false; stop(); };
  }, [id]);
  return view;
}

/** A PM1PRM message in the chat: folds the signed version in and shows the live receipt. */
export function PromiseBubble({ payload, fromMe, maxWidth }: { payload: PromisePayload; fromMe: boolean; maxWidth?: number }) {
  const colors = useColors();
  const [error, setError] = useState<string | null>(null);
  const receiptId = payload.kind === "entry" ? payload.entry.receipt : payload.receipt;
  useEffect(() => {
    if (payload.kind !== "entry") return;
    void ingestPromise(nativeLivingKv, payload).then((r) => setError(r.error ?? null));
  }, [payload]);
  const view = useReceipt(receiptId);
  useEffect(() => { if (view) void scheduleDueReminder(view); }, [view]);
  if (payload.kind === "nudge") {
    return <View style={[styles.card, cardFitStyle(maxWidth), { borderColor: colors.line }]}>
      <Text style={[styles.eyebrow, { color: colors.muted }]}>{t("promiseUi.friendlyReminder")}{fromMe ? t("promiseUi.youSent") : ""}</Text>
      <Text style={[styles.meta, { color: colors.ink }]}>{payload.text}</Text>
      {view ? <ReceiptCard view={view} expanded={false} maxWidth={maxWidth} /> : null}
    </View>;
  }
  if (error && !view) return <View style={[styles.card, cardFitStyle(maxWidth), { borderColor: RED }]}><Text style={[styles.meta, { color: RED }]}>{t("promiseUi.promiseReceiptRejected")}{" "}{error}</Text></View>;
  return view ? <ReceiptCard view={view} maxWidth={maxWidth} /> : <Text style={[styles.meta, { color: colors.muted }]}>{t("promiseUi.checkingSignatures")}</Text>;
}

/** A PM1SBD message in the chat: runs the sealed-bid step and shows only the public outcome. */
export function SealedBubble({ conversationId, message, fromMe, maxWidth }: { conversationId: string; message: SealedMessage; fromMe: boolean; maxWidth?: number }) {
  const colors = useColors();
  const [line, setLine] = useState(chatPreviewSealed(message));
  useEffect(() => {
    let alive = true;
    if (fromMe) {
      if (message.kind === "finish") void sealedFor(nativeLivingKv, message.thread).then((r) => { if (alive && r?.outcome) setLine("🔒 " + describeSealed(r.outcome)); });
      return () => { alive = false; };
    }
    void (async () => {
      const persona = await loadPersona(nativeLivingKv);
      const step = await ingestSealed(nativeLivingKv, conversationId, message, persona);
      if (step.send) await sendAgentPayload(conversationId, step.send);
      const record = step.record;
      if (alive && record?.outcome) setLine("🔒 " + describeSealed(record.outcome));
      if (alive && record?.stage === "skipped") setLine("🔒 " + describeSealed(null, "skip"));
      // The initiator's agent acts on the result (it never commits).
      if (record && record.initiator && (step.outcome || message.kind === "skip")) {
        const thread = await getThread(nativeLivingKv, message.thread);
        const move = thread ? afterSealed(thread, persona, record, new Date().toISOString(), makeId) : null;
        if (move) await sendNegotiation(conversationId, move);
      }
    })().catch(() => undefined);
    return () => { alive = false; };
  }, [conversationId, message, fromMe]);
  return <View style={[styles.sealed, cardFitStyle(maxWidth), { borderColor: colors.line }]}>
    <Ionicons name="lock-closed" size={14} color={NEON} />
    <Text style={[styles.meta, { color: colors.ink, flexShrink: 1 }]}>{line.replace(/^🔒 /, "")}</Text>
  </View>;
}

/** The Promises tab: due, kept and overdue, with the owner's actions. */
export function PromisesList({ onOpenChat }: { onOpenChat: (conversationId: string) => void }) {
  const colors = useColors();
  const [views, setViews] = useState<ReceiptView[] | null>(null);
  const [editing, setEditing] = useState<ReceiptView | null>(null);
  const load = useCallback(() => void listReceipts(nativeLivingKv).then((list) => {
    setViews(list);
    for (const v of list) void scheduleDueReminder(v);
  }).catch(() => setViews([])), []);
  useEffect(() => {
    load();
    return subscribePromises(load);
  }, [load]);
  const due = views?.filter((v) => v.state === "due" || v.state === "overdue") ?? [];
  return <ScrollView contentContainerStyle={styles.content}>
    {due.length ? <View style={[styles.card, { borderColor: AMBER }]}>
      <Text style={[styles.title, { color: colors.ink }]}>{due.length} promise{due.length === 1 ? "" : "s"} due</Text>
      <Text style={[styles.meta, { color: colors.muted }]}>{t("promiseUi.sophiaOnlyRemindsYou")}</Text>
    </View> : null}
    {views && views.length === 0 ? <View style={[styles.card, { borderColor: colors.line }]}>
      <Text style={[styles.title, { color: colors.ink }]}>{t("promiseUi.noPromisesYet")}</Text>
      <Text style={[styles.meta, { color: colors.muted }]}>{t("promiseUi.whenYouAndSomeone")}</Text>
    </View> : null}
    {views?.map((view) => <Pressable key={view.receipt.id} onLongPress={() => onOpenChat(view.receipt.conversationId)} accessibilityHint={t("promiseUi.longPressToOpen")}>
      <ReceiptCard view={view} onEdit={setEditing} />
    </Pressable>)}
    <EditSheet view={editing} onClose={() => setEditing(null)} />
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 120 },
  card: { borderWidth: 1, borderRadius: 18, padding: 12, gap: 6, minWidth: 240 },
  sealed: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 8, maxWidth: 300 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  eyebrow: { fontSize: 10, fontWeight: "900", letterSpacing: 0.8 },
  state: { fontSize: 11, fontWeight: "900", textTransform: "uppercase" },
  title: { fontSize: 16, fontWeight: "900" },
  meta: { fontSize: 13, lineHeight: 18 },
  history: { fontSize: 11 },
  label: { fontSize: 11, fontWeight: "800", textTransform: "uppercase" },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  badge: { flexDirection: "row", alignSelf: "flex-start", alignItems: "center", gap: 5, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 11, fontWeight: "800" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  primary: { alignItems: "center", backgroundColor: NEON, paddingVertical: 13, borderRadius: 999, marginTop: 6 },
  primarySmall: { backgroundColor: NEON, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999 },
  primaryText: { color: "#04111A", fontWeight: "900", fontSize: 14 },
  secondary: { borderWidth: 1, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999 },
  secondaryText: { fontWeight: "800", fontSize: 14 },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)" },
  sheet: { padding: 18, gap: 10, borderTopStartRadius: 24, borderTopEndRadius: 24, paddingBottom: 36 },
});

/** The sealed-bid line in the live negotiation view (only the public outcome, never a number anyone set). */
export function SealedLine({ threadId }: { threadId: string }) {
  const colors = useColors();
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => void sealedFor(nativeLivingKv, threadId).then((r) => { if (alive) setLine(sealedLine(r)); }).catch(() => undefined);
    load();
    const stop = subscribeSealed(load);
    return () => { alive = false; stop(); };
  }, [threadId]);
  if (!line) return null;
  return <View style={[styles.sealed, { borderColor: colors.line, alignSelf: "flex-start" }]}>
    <Ionicons name="lock-closed" size={13} color={NEON} />
    <Text style={[styles.history, { color: colors.ink, flexShrink: 1, fontWeight: "700" }]}>{line}</Text>
  </View>;
}
