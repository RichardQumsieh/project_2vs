import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useMemo, useState } from "react";
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import {
  GROUP_LIMITS, GROUP_TIMEOUTS, aggregate, buildSlots, currentProposal, describeProposal, formatSlot, groupLive, newPlanId, nextWakeAt, randomId, validateMoney,
  type DeclinePart, type GroupLive, type GroupMember, type GroupMessage, type GroupPlan, type GroupPrefs, type MemberState, type PartOfDay, type VenueOption,
} from "../../frontend/lib/agents/consensus";
import { request, type Conversation } from "./api";
import { createDeviceEvent } from "./device-calendar";
import { DateField, TimeField } from "./date-time-picker";
import { effectivePrefs, groupMove, myUserId, runGroupAgent, sendGroup } from "./group-plan-agent";
import { getGroupPlan, ingestGroupMessage, loadGroupPrefs, saveGroupPrefs, subscribeGroupPlans } from "./group-plan-store";
import { nativeLivingKv } from "./living-kv";
import { PressableScale } from "./motion";
import { useNow } from "./negotiation-live-ui";
import { playUi } from "./sounds";
import { useColors } from "./theme";
import { cardFitStyle } from "./bubble-fit";

const ACCENT = "#A78BFA";
const GOOD = "#34D399";
const WARN = "#FBBF24";
const BAD = "#FB7185";
const PHASE_COLOR: Record<GroupLive["phase"], string> = { collecting: "#67E8F9", replanning: WARN, voting: ACCENT, agreed: GOOD, failed: "#94A3B8", cancelled: "#94A3B8", expired: "#94A3B8" };
const MEMBER_ICON: Record<MemberState, { icon: keyof typeof Ionicons.glyphMap; color: string; label: string }> = {
  "organiser-waiting": { icon: "hourglass-outline", color: "#94A3B8", label: "waiting" },
  scoring: { icon: "sync", color: "#67E8F9", label: "agent thinking" },
  scored: { icon: "checkmark-circle-outline", color: "#67E8F9", label: "scored" },
  pending: { icon: "time-outline", color: WARN, label: "pending (offline)" },
  approved: { icon: "checkmark-circle", color: GOOD, label: "approved" },
  declined: { icon: "close-circle", color: BAD, label: "declined" },
  "to-vote": { icon: "ellipse-outline", color: "#94A3B8", label: "hasn't voted" },
};

const fail = (error: unknown) => Alert.alert("Couldn't do that", error instanceof Error ? error.message : "Try again.");
const offsetNow = () => -new Date().getTimezoneOffset();

export function useGroupPlan(planId: string | null) {
  const [plan, setPlan] = useState<GroupPlan | null>(null);
  useEffect(() => {
    if (!planId) return;
    let alive = true;
    const load = () => void getGroupPlan(nativeLivingKv, planId).then((value) => { if (alive) setPlan(value); }).catch(() => undefined);
    load();
    const stop = subscribeGroupPlans(load);
    return () => { alive = false; stop(); };
  }, [planId]);
  return plan;
}

// ---------- chat bubble ----------

/** Every PM1GRP move: folded into the plan; the opening move and proposals draw the live card. */
export function GroupPlanBubble({ conversationId, message, fromMe, maxWidth }: { conversationId: string; message: GroupMessage; fromMe: boolean; maxWidth?: number }) {
  const colors = useColors();
  const plan = useGroupPlan(message.plan);
  useEffect(() => {
    let alive = true;
    void ingestGroupMessage(nativeLivingKv, conversationId, message).then(() => {
      if (alive) void runGroupAgent(conversationId, message.plan).catch(() => undefined);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [conversationId, message]);
  const big = message.kind === "open" || (message.kind === "proposal" && plan && currentProposal(plan)?.round === message.proposal.round);
  if (big) return plan ? <GroupPlanCard plan={plan} maxWidth={maxWidth} /> : <View style={[styles.card, cardFitStyle(maxWidth), { borderColor: ACCENT + "66" }]}><Text style={[styles.title, { color: fromMe ? "#FFFFFF" : colors.ink }]}>🗓️ Group plan</Text></View>;
  const entry = plan?.log.find((item) => item.id === message.id);
  return <View style={styles.line}>
    <Ionicons name={message.kind === "vote" ? (message.vote.approve ? "checkmark-circle" : "close-circle") : message.by === "agent" ? "sparkles" : "calendar"} size={14} color={message.kind === "vote" ? (message.vote.approve ? GOOD : BAD) : ACCENT} />
    <Text style={[styles.lineText, { color: fromMe ? "rgba(255,255,255,0.85)" : colors.muted }]} numberOfLines={2}>{entry?.text ?? "Group plan update"}</Text>
  </View>;
}

function useAgentTimer(plan: GroupPlan | null) {
  const me = myUserId();
  useEffect(() => {
    if (!plan || !me) return;
    const wake = nextWakeAt(plan, me);
    if (wake === null) return;
    const delay = Math.max(1_000, Math.min(wake - Date.now() + 1_000, GROUP_TIMEOUTS.ballotMs + GROUP_TIMEOUTS.takeoverMs));
    const timer = setTimeout(() => void runGroupAgent(plan.conversationId, plan.id).catch(() => undefined), delay);
    return () => clearTimeout(timer);
  }, [plan, me]);
}

function formatLeft(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

export function GroupPlanCard({ plan, maxWidth }: { plan: GroupPlan; maxWidth?: number }) {
  const colors = useColors();
  const now = useNow(1_000);
  const me = myUserId();
  const live = groupLive(plan, now, offsetNow());
  const proposal = currentProposal(plan);
  const [liveOpen, setLiveOpen] = useState(false);
  const [declineOpen, setDeclineOpen] = useState(false);
  const [placeOpen, setPlaceOpen] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  useAgentTimer(plan);
  const color = PHASE_COLOR[live.phase];
  const isMemberMe = Boolean(me && plan.spec.members.some((m) => m.userId === me));
  const myVote = me ? plan.votes[me] : undefined;
  const canVote = isMemberMe && plan.status === "proposed" && !myVote && live.phase !== "expired";
  const slot = proposal ? plan.spec.slots.find((s) => s.id === proposal.slotId) : null;
  const venue = proposal?.venueId ? plan.venues.find((v) => v.id === proposal.venueId) : null;
  return <Animated.View entering={FadeIn.duration(180)} style={[styles.card, cardFitStyle(maxWidth), { borderColor: color + "88" }]}>
    <Pressable accessibilityRole="button" accessibilityLabel={"Open the live plan: " + plan.spec.title} onPress={() => setLiveOpen(true)} style={{ gap: 4 }}>
      <View style={styles.head}>
        <Ionicons name="calendar" size={16} color={color} />
        <Text style={[styles.kicker, { color }]}>GROUP PLAN{plan.round > 1 ? " · ROUND " + plan.round : ""}</Text>
        {live.msLeft !== null && live.msLeft > 0 ? <Text style={[styles.timer, { color: colors.muted }]}>{formatLeft(live.msLeft)}</Text> : null}
      </View>
      <Text style={[styles.title, { color: colors.ink }]}>{plan.spec.title}</Text>
      {plan.spec.goal ? <Text style={[styles.detail, { color: colors.muted }]}>{plan.spec.goal}</Text> : null}
      <View style={[styles.pill, { borderColor: color + "88", backgroundColor: color + "1F" }]}>
        <Text style={[styles.pillLabel, { color }]}>{live.headline}</Text>
        <Text style={[styles.pillReason, { color: colors.ink }]}>{live.detail}</Text>
      </View>
      {proposal && slot ? <View style={styles.proposal}>
        <Row icon="time-outline" text={formatSlot(slot, offsetNow())} />
        {venue ? <Row icon="restaurant-outline" text={venue.name + (venue.area ? " · " + venue.area : "")} /> : plan.spec.area ? <Row icon="location-outline" text={plan.spec.area} /> : null}
        {proposal.budget ? <Row icon="wallet-outline" text={"~" + proposal.budget.amount + " " + proposal.budget.currency + " per person"} /> : null}
        {proposal.conflicts.length ? <Text style={[styles.warn]}>Nothing fit everyone: {proposal.conflicts.map((id) => plan.spec.members.find((m) => m.userId === id)?.name ?? "someone").join(", ")} had a clash.</Text> : null}
        {proposal.pending.length ? <Text style={[styles.detail, { color: colors.muted }]}>Planned without {proposal.pending.length} silent agent{proposal.pending.length === 1 ? "" : "s"}; they can still vote.</Text> : null}
      </View> : null}
      <View style={styles.chips}>
        {live.members.map((m) => <View key={m.userId} style={[styles.member, { borderColor: MEMBER_ICON[m.state].color + "66" }]}>
          <Ionicons name={MEMBER_ICON[m.state].icon} size={12} color={MEMBER_ICON[m.state].color} />
          <Text style={[styles.memberText, { color: colors.ink }]} numberOfLines={1}>{m.userId === me ? "You" : m.name}</Text>
        </View>)}
      </View>
    </Pressable>
    <View style={styles.actions}>
      {canVote ? <>
        <Action label="Approve" icon="checkmark" primary onPress={() => confirmApprove(plan)} />
        <Action label="Decline" icon="close" onPress={() => setDeclineOpen(true)} />
      </> : null}
      {myVote ? <Text style={[styles.detail, { color: myVote.approve ? GOOD : BAD }]}>{myVote.approve ? "You're in" : "You declined"}</Text> : null}
      {plan.status === "agreed" && slot ? <Action label="Add to calendar" icon="calendar-outline" onPress={() => void addToCalendar(plan).catch(fail)} /> : null}
      {plan.status === "collecting" && isMemberMe ? <Action label="Suggest a place" icon="add-circle-outline" onPress={() => setPlaceOpen(true)} /> : null}
      {plan.status === "collecting" && isMemberMe ? <Action label="My preferences" icon="options-outline" onPress={() => setPrefsOpen(true)} /> : null}
      <Action label="Live view" icon="pulse" onPress={() => setLiveOpen(true)} />
    </View>
    <GroupLiveScreen plan={plan} visible={liveOpen} onClose={() => setLiveOpen(false)} />
    <DeclineSheet open={declineOpen} onClose={() => setDeclineOpen(false)} onSubmit={async (part, reason) => {
      if (!me) throw new Error("Sign in again to vote.");
      await sendGroup(plan.conversationId, groupMove(plan, me, { kind: "vote", by: "human", vote: { round: plan.round, approve: false, part, ...(reason ? { reason } : {}) }, approval: { by: "human", at: new Date().toISOString() } }));
      setDeclineOpen(false);
      playUi("tap");
      void runGroupAgent(plan.conversationId, plan.id).catch(() => undefined);
    }} />
    <SuggestPlaceSheet open={placeOpen} onClose={() => setPlaceOpen(false)} onSubmit={async (venue) => {
      if (!me) throw new Error("Sign in again.");
      await sendGroup(plan.conversationId, groupMove(plan, me, { kind: "venues", by: "human", venues: [venue] }));
      setPlaceOpen(false);
      void runGroupAgent(plan.conversationId, plan.id).catch(() => undefined);
    }} />
    <GroupPrefsSheet open={prefsOpen} onClose={() => setPrefsOpen(false)} />
  </Animated.View>;
}

function Row({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) {
  const colors = useColors();
  return <View style={styles.row}><Ionicons name={icon} size={15} color={ACCENT} /><Text style={[styles.rowText, { color: colors.ink }]}>{text}</Text></View>;
}

function Action({ label, icon, onPress, primary = false }: { label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void; primary?: boolean }) {
  const colors = useColors();
  return <PressableScale accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[styles.action, primary ? { backgroundColor: ACCENT } : { borderColor: colors.line, borderWidth: 1 }]}>
    <Ionicons name={icon} size={14} color={primary ? "#0B0618" : colors.ink} />
    <Text style={[styles.actionText, { color: primary ? "#0B0618" : colors.ink }]}>{label}</Text>
  </PressableScale>;
}

function confirmApprove(plan: GroupPlan) {
  const me = myUserId();
  const proposal = currentProposal(plan);
  if (!me || !proposal) return;
  Alert.alert("Approve this plan?", describeProposal(plan, proposal, offsetNow()) + "\n\nThis tells the group you're in. Your agent never approves for you.", [
    { text: "Not yet", style: "cancel" },
    { text: "Approve", onPress: () => void sendGroup(plan.conversationId, groupMove(plan, me, { kind: "vote", by: "human", vote: { round: plan.round, approve: true }, approval: { by: "human", at: new Date().toISOString() } })).then(() => playUi("send")).catch(fail) },
  ]);
}

async function addToCalendar(plan: GroupPlan) {
  const proposal = currentProposal(plan);
  const slot = proposal ? plan.spec.slots.find((s) => s.id === proposal.slotId) : null;
  if (!proposal || !slot) return;
  const venue = proposal.venueId ? plan.venues.find((v) => v.id === proposal.venueId) : null;
  const event = await createDeviceEvent({ title: plan.spec.title, start: slot.start, end: slot.end, location: venue ? venue.name + (venue.area ? ", " + venue.area : "") : plan.spec.area, description: "Agreed in a Sophia group plan." });
  Alert.alert(event ? "Added" : "Calendar is off", event ? "It's in your phone's calendar." : "Turn on the phone calendar in You → Connected apps first.");
}

// ---------- live view ----------

export function GroupLiveScreen({ plan, visible, onClose }: { plan: GroupPlan; visible: boolean; onClose: () => void }) {
  const colors = useColors();
  const now = useNow(1_000);
  const me = myUserId();
  const live = groupLive(plan, now, offsetNow());
  const board = useMemo(() => aggregate(plan), [plan]);
  const color = PHASE_COLOR[live.phase];
  const label = (slotId: string, venueId: string | null) => {
    const slot = plan.spec.slots.find((s) => s.id === slotId);
    const venue = venueId ? plan.venues.find((v) => v.id === venueId) : null;
    return (slot ? formatSlot(slot, offsetNow()) : "?") + (venue ? " · " + venue.name : "");
  };
  return <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
    <View style={[styles.screen, { backgroundColor: colors.scheme === "dark" ? "#070B18" : colors.paper }]}>
      <View style={styles.screenHead}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.close}><Ionicons name="chevron-down" size={24} color={colors.ink} /></Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.kicker, { color }]}>LIVE · GROUP PLAN</Text>
          <Text style={[styles.title, { color: colors.ink }]} numberOfLines={1}>{plan.spec.title}</Text>
        </View>
        {plan.status === "collecting" || plan.status === "proposed" ? (me === plan.organizer ? <Pressable accessibilityRole="button" onPress={() => Alert.alert("Cancel this plan?", plan.spec.title, [{ text: "Keep it", style: "cancel" }, { text: "Cancel plan", style: "destructive", onPress: () => void sendGroup(plan.conversationId, groupMove(plan, me, { kind: "cancel", by: "human" })).catch(fail) }])}><Text style={{ color: BAD, fontWeight: "800" }}>Cancel</Text></Pressable> : null) : null}
      </View>
      <ScrollView contentContainerStyle={styles.screenBody}>
        <View style={[styles.pill, { borderColor: color + "88", backgroundColor: color + "1F" }]}>
          <Text style={[styles.pillLabel, { color }]}>{live.headline}{live.msLeft !== null && live.msLeft > 0 ? " · " + formatLeft(live.msLeft) : ""}</Text>
          <Text style={[styles.pillReason, { color: colors.ink }]}>{live.detail}</Text>
        </View>
        <Text style={[styles.section, { color: colors.muted }]}>MEMBERS</Text>
        {live.members.map((m) => <View key={m.userId} style={[styles.memberRow, { borderColor: colors.line }]}>
          <Ionicons name={MEMBER_ICON[m.state].icon} size={18} color={MEMBER_ICON[m.state].color} />
          <Text style={[styles.rowText, { color: colors.ink, flex: 1 }]}>{m.userId === me ? "You" : m.name}{m.userId === plan.organizer ? " · organiser" : ""}</Text>
          <Text style={[styles.detail, { color: colors.muted }]} numberOfLines={1}>{m.note ?? MEMBER_ICON[m.state].label}</Text>
        </View>)}
        <Text style={[styles.section, { color: colors.muted }]}>HOW THE OPTIONS STAND</Text>
        <Text style={[styles.detail, { color: colors.muted }]}>Each agent scores options on its own phone and shares only scores. The pick maximises the least-happy person's score, never the budget breaker or a declined option.</Text>
        {board.combos.slice(0, 6).map((c, index) => <View key={c.slotId + (c.venueId ?? "")} style={[styles.boardRow, { borderColor: index === 0 && c.feasible ? GOOD + "88" : colors.line }]}>
          <Text style={[styles.rowText, { color: colors.ink }]} numberOfLines={1}>{index === 0 && board.best ? "★ " : ""}{label(c.slotId, c.venueId)}</Text>
          <View style={styles.barTrack}><View style={[styles.bar, { width: Math.round(c.min * 100) + "%", backgroundColor: c.feasible ? GOOD : BAD }]} /></View>
          <Text style={[styles.detail, { color: colors.muted }]}>{c.feasible ? "worst-off " + Math.round(c.min * 100) + "% · avg " + Math.round(c.mean * 100) + "%" : c.blockedBy === "budget" ? "over the plan budget" : c.blockedBy === "declined" ? "declined earlier" : c.vetoes.length + " can't make it"}</Text>
        </View>)}
        {plan.declines.length ? <>
          <Text style={[styles.section, { color: colors.muted }]}>RE-PLAN</Text>
          {plan.declines.map((d, i) => <Text key={i} style={[styles.detail, { color: colors.ink }]}>{plan.spec.members.find((m) => m.userId === d.userId)?.name ?? "Someone"} declined round {d.round} ({d.part}){d.reason ? ": " + d.reason : ""}</Text>)}
        </> : null}
        <Text style={[styles.section, { color: colors.muted }]}>ACTIVITY</Text>
        {[...plan.log].reverse().map((entry) => <View key={entry.id} style={styles.logRow}>
          <Ionicons name={entry.by === "agent" ? "sparkles" : "person"} size={13} color={entry.by === "agent" ? "#67E8F9" : ACCENT} />
          <Text style={[styles.detail, { color: colors.ink, flex: 1 }]}>{entry.text}</Text>
          <Text style={[styles.detail, { color: colors.faint }]}>{new Date(entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</Text>
        </View>)}
      </ScrollView>
    </View>
  </Modal>;
}

// ---------- sheets ----------

function Sheet({ open, title, hint, onClose, children }: { open: boolean; title: string; hint?: string; onClose: () => void; children: React.ReactNode }) {
  const colors = useColors();
  return <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
    <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={onClose} accessibilityLabel="Close" />
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.sheetWrap}>
      <View style={[styles.sheet, { backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>
        <ScrollView keyboardShouldPersistTaps="handled">
          <Text style={[styles.sheetTitle, { color: colors.ink }]}>{title}</Text>
          {hint ? <Text style={[styles.hint, { color: colors.muted }]}>{hint}</Text> : null}
          {children}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

function Field({ label, value, onChange, placeholder, extra }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; extra?: Partial<React.ComponentProps<typeof TextInput>> }) {
  const colors = useColors();
  return <View style={styles.field}>
    <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
    <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={colors.faint} accessibilityLabel={label} style={[styles.input, { color: colors.ink, borderColor: colors.line }]} {...extra} />
  </View>;
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const colors = useColors();
  return <PressableScale accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={onPress} style={[styles.chip, on ? { backgroundColor: ACCENT } : { borderColor: colors.line, borderWidth: 1 }]}>
    <Text style={[styles.chipText, { color: on ? "#0B0618" : colors.ink }]}>{label}</Text>
  </PressableScale>;
}

function Submit({ label, busy, onPress }: { label: string; busy: boolean; onPress: () => void }) {
  return <PressableScale accessibilityRole="button" disabled={busy} onPress={onPress} style={[styles.send, { opacity: busy ? 0.6 : 1 }]}>
    <Ionicons name="paper-plane" size={16} color="#0B0618" />
    <Text style={styles.sendText}>{busy ? "Working…" : label}</Text>
  </PressableScale>;
}

const PARTS: Array<{ id: DeclinePart; label: string }> = [{ id: "time", label: "The time" }, { id: "place", label: "The place" }, { id: "budget", label: "Too pricey" }, { id: "other", label: "Something else" }];

function DeclineSheet({ open, onClose, onSubmit }: { open: boolean; onClose: () => void; onSubmit: (part: DeclinePart, reason: string) => Promise<void> }) {
  const [part, setPart] = useState<DeclinePart>("time");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setPart("time"); setReason(""); } }, [open]);
  return <Sheet open={open} title="What doesn't work?" hint="Your decline lets the agents re-plan once, avoiding what you pick here." onClose={onClose}>
    <View style={styles.chips}>{PARTS.map((p) => <Chip key={p.id} label={p.label} on={part === p.id} onPress={() => setPart(p.id)} />)}</View>
    <Field label="Why (optional, the group sees it)" value={reason} onChange={setReason} placeholder="I land at 7pm" extra={{ maxLength: GROUP_LIMITS.reason }} />
    <Submit label="Decline" busy={busy} onPress={() => { setBusy(true); void onSubmit(part, reason.trim()).catch(fail).finally(() => setBusy(false)); }} />
  </Sheet>;
}

function SuggestPlaceSheet({ open, onClose, onSubmit }: { open: boolean; onClose: () => void; onSubmit: (venue: VenueOption) => Promise<void> }) {
  const [form, setForm] = useState({ name: "", area: "", price: "", currency: "JOD", tags: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setForm((f) => ({ ...f, name: "", area: "", price: "", tags: "" })); }, [open]);
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  return <Sheet open={open} title="Suggest a place" hint="Every agent scores it for its owner before the plan is picked." onClose={onClose}>
    <Field label="Name" value={form.name} onChange={set("name")} placeholder="Hashem Restaurant" />
    <Field label="Area (optional)" value={form.area} onChange={set("area")} placeholder="Downtown" />
    <View style={styles.rowFields}>
      <Field label="Per person (optional)" value={form.price} onChange={set("price")} placeholder="8" extra={{ keyboardType: "decimal-pad" }} />
      <Field label="Currency" value={form.currency} onChange={set("currency")} extra={{ autoCapitalize: "characters", maxLength: 3 }} />
    </View>
    <Field label="Tags (optional)" value={form.tags} onChange={set("tags")} placeholder="falafel, vegetarian-friendly, cheap" />
    <Submit label="Add place" busy={busy} onPress={() => {
      if (!form.name.trim()) return Alert.alert("Give the place a name.");
      const perPerson = form.price.trim() ? validateMoney({ amount: Number(form.price.replace(",", ".")), currency: form.currency }) : null;
      const venue: VenueOption = { id: randomId("v_"), name: form.name.trim(), origin: "member", ...(form.area.trim() ? { area: form.area.trim() } : {}), ...(perPerson ? { perPerson } : {}), ...(form.tags.trim() ? { tags: form.tags.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean) } : {}) };
      setBusy(true);
      void onSubmit(venue).catch(fail).finally(() => setBusy(false));
    }} />
  </Sheet>;
}

const TIMES: PartOfDay[] = ["morning", "afternoon", "evening", "late"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const list = (value: string) => value.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean);

/** What this person's agent uses in group plans. Stays on this phone; only scores are ever sent. */
export function GroupPrefsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const colors = useColors();
  const [form, setForm] = useState({ cap: "", currency: "JOD", diet: "", likes: "", dislikes: "", area: "", times: [] as PartOfDay[], offDays: [] as number[] });
  const [learned, setLearned] = useState<{ prefs: GroupPrefs; learnedFrom: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    void loadGroupPrefs(nativeLivingKv).then((p) => setForm({ cap: p.budgetCap ? String(p.budgetCap.amount) : "", currency: p.budgetCap?.currency ?? "JOD", diet: p.diet.join(", "), likes: p.likes.join(", "), dislikes: p.dislikes.join(", "), area: p.area, times: p.times, offDays: p.offDays }));
    void effectivePrefs().then(setLearned).catch(() => undefined);
  }, [open]);
  const set = (key: "cap" | "currency" | "diet" | "likes" | "dislikes" | "area") => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  return <Sheet open={open} title="My group-plan preferences" hint="Your agent uses these, your calendar, your notes and interview facts marked “Use in deals” to score options. Only scores leave your phone." onClose={onClose}>
    <View style={styles.rowFields}>
      <Field label="Max per person" value={form.cap} onChange={set("cap")} placeholder="No limit" extra={{ keyboardType: "decimal-pad" }} />
      <Field label="Currency" value={form.currency} onChange={set("currency")} extra={{ autoCapitalize: "characters", maxLength: 3 }} />
    </View>
    <Field label="Food rules" value={form.diet} onChange={set("diet")} placeholder="vegetarian, halal, no-alcohol, no-peanut" />
    <Field label="Likes" value={form.likes} onChange={set("likes")} placeholder="italian, sushi, quiet, rooftop" />
    <Field label="Dislikes" value={form.dislikes} onChange={set("dislikes")} placeholder="seafood, loud" />
    <Field label="Home area" value={form.area} onChange={set("area")} placeholder="Abdoun" />
    <Text style={[styles.label, { color: colors.muted }]}>Best times</Text>
    <View style={styles.chips}>{TIMES.map((t) => <Chip key={t} label={t} on={form.times.includes(t)} onPress={() => setForm((f) => ({ ...f, times: f.times.includes(t) ? f.times.filter((x) => x !== t) : [...f.times, t] }))} />)}</View>
    <Text style={[styles.label, { color: colors.muted }]}>Days I don't go out</Text>
    <View style={styles.chips}>{DAYS.map((d, i) => <Chip key={d} label={d} on={form.offDays.includes(i)} onPress={() => setForm((f) => ({ ...f, offDays: f.offDays.includes(i) ? f.offDays.filter((x) => x !== i) : [...f.offDays, i] }))} />)}</View>
    {learned && learned.learnedFrom ? <Text style={[styles.hint, { color: colors.muted }]}>
      Also learned from {learned.learnedFrom} note{learned.learnedFrom === 1 ? "" : "s"}: {[learned.prefs.diet.join(", "), learned.prefs.likes.length ? "likes " + learned.prefs.likes.join(", ") : "", learned.prefs.dislikes.length ? "avoids " + learned.prefs.dislikes.join(", ") : "", learned.prefs.budgetCap ? "up to " + learned.prefs.budgetCap.amount + " " + learned.prefs.budgetCap.currency : ""].filter(Boolean).join(" · ") || "nothing plan-related yet"}
    </Text> : null}
    <Submit label="Save" busy={busy} onPress={() => {
      setBusy(true);
      const budgetCap = form.cap.trim() ? validateMoney({ amount: Number(form.cap.replace(",", ".")), currency: form.currency }) : null;
      void saveGroupPrefs(nativeLivingKv, { v: 1, budgetCap, diet: list(form.diet), likes: list(form.likes), dislikes: list(form.dislikes), area: form.area.trim(), times: form.times, offDays: form.offDays })
        .then(() => { playUi("tap"); onClose(); }).catch(fail).finally(() => setBusy(false));
    }} />
  </Sheet>;
}

// ---------- starting a plan ----------

async function chatMembers(conversationId: string, me: string): Promise<GroupMember[]> {
  const result = await request<{ conversations: Conversation[] }>("/conversations");
  const conversation = result.conversations.find((c) => c.id === conversationId);
  if (!conversation) return [];
  const label = (m: { displayName: string | null; username: string }) => (m.displayName?.trim() || m.username).slice(0, GROUP_LIMITS.name);
  if (conversation.members?.length) return conversation.members.map((m) => ({ userId: m.userId, name: label(m) }));
  const out: GroupMember[] = [{ userId: me, name: "Me" }];
  if (conversation.peer) out.push({ userId: conversation.peer.id, name: label({ displayName: conversation.peer.displayName ?? null, username: conversation.peer.username }) });
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());

function datesBetween(from: string, to: string) {
  const start = new Date(from + "T00:00:00");
  const end = new Date((to || from) + "T00:00:00");
  const out: string[] = [];
  for (let d = start; d <= end && out.length < 7; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) out.push(ymd(d));
  return out;
}

/** Start a group plan in this chat (from the composer's attach menu). */
export function NewGroupPlanSheet({ open, conversationId, onClose }: { open: boolean; conversationId: string; onClose: () => void }) {
  const colors = useColors();
  const me = myUserId();
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [form, setForm] = useState({ title: "", goal: "", from: "", to: "", start: "18:00", end: "23:00", hours: "2", budget: "", currency: "JOD", area: "", places: "" });
  const [ideas, setIdeas] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => {
    if (!open || !me) return;
    setStatus(null);
    const friday = new Date();
    friday.setDate(friday.getDate() + ((5 - friday.getDay() + 7) % 7 || 7));
    setForm((f) => ({ ...f, title: "", goal: "", from: ymd(friday), to: "", places: "" }));
    void chatMembers(conversationId, me).then((list) => { setMembers(list); setPicked(list.map((m) => m.userId)); }).catch(() => setStatus("Couldn't load the chat's members. Check your connection."));
  }, [open, conversationId, me]);
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const submit = async () => {
    if (!me) throw new Error("Sign in again to start a plan.");
    if (!form.title.trim()) throw new Error("Give the plan a title, like “Dinner Friday”.");
    if (!form.from) throw new Error("Pick a day.");
    const chosen = members.filter((m) => picked.includes(m.userId) || m.userId === me);
    if (chosen.length < 2) throw new Error("Pick at least one other person.");
    const hours = Number(form.hours.replace(",", "."));
    const slots = buildSlots({ dates: datesBetween(form.from, form.to), from: form.start || "18:00", to: form.end || "23:00", durationMinutes: Number.isFinite(hours) && hours > 0 ? hours * 60 : 120, offsetMinutes: offsetNow(), now: Date.now() });
    if (!slots.length) throw new Error("Those times are already in the past. Pick a later day or window.");
    const budget = form.budget.trim() ? validateMoney({ amount: Number(form.budget.replace(",", ".")), currency: form.currency }) : null;
    const venues: VenueOption[] = form.places.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, GROUP_LIMITS.venues).map((name) => ({ id: randomId("v_"), name: name.slice(0, GROUP_LIMITS.place), origin: "member" as const, addedBy: me }));
    if (ideas && venues.length < GROUP_LIMITS.venues) {
      setStatus("Asking Sophia for place ideas…");
      try {
        const result = await request<{ venues: VenueOption[]; notice: string | null }>("/group-plans/venues", { method: "POST", body: JSON.stringify({ title: form.title.trim(), ...(form.goal.trim() ? { goal: form.goal.trim() } : {}), ...(form.area.trim() ? { area: form.area.trim() } : {}), budget, exclude: venues.map((v) => v.name) }) });
        venues.push(...result.venues.slice(0, GROUP_LIMITS.venues - venues.length));
        if (result.notice && !result.venues.length) setStatus(result.notice);
      } catch {
        setStatus("No place ideas right now; members can add places.");
      }
    }
    const planId = newPlanId();
    const spec = { title: form.title.trim(), ...(form.goal.trim() ? { goal: form.goal.trim() } : {}), ...(budget ? { budget } : {}), ...(form.area.trim() ? { area: form.area.trim() } : {}), members: chosen, slots, venues, ballotDeadline: new Date(Date.now() + GROUP_TIMEOUTS.ballotMs).toISOString() };
    const message = groupMove({ id: planId, spec }, me, { kind: "open", by: "human", spec });
    await sendGroup(conversationId, message);
    playUi("send");
    onClose();
    void runGroupAgent(conversationId, planId).catch(() => undefined);
  };

  return <Sheet open={open} title="Plan something together" hint="Everyone's agent scores the options for its owner, in private. You get ONE plan to approve; nobody is in until they tap Approve." onClose={onClose}>
    <Field label="What" value={form.title} onChange={set("title")} placeholder="Dinner Friday" extra={{ maxLength: GROUP_LIMITS.title }} />
    <Field label="Vibe or goal (optional)" value={form.goal} onChange={set("goal")} placeholder="budget-friendly, somewhere quiet" extra={{ maxLength: GROUP_LIMITS.goal }} />
    <Text style={[styles.label, { color: colors.muted }]}>Who</Text>
    <View style={styles.chips}>{members.map((m) => <Chip key={m.userId} label={m.userId === me ? "You" : m.name} on={picked.includes(m.userId) || m.userId === me} onPress={() => { if (m.userId !== me) setPicked((p) => p.includes(m.userId) ? p.filter((x) => x !== m.userId) : [...p, m.userId]); }} />)}</View>
    <View style={styles.rowFields}>
      <View style={styles.field}><Text style={[styles.label, { color: colors.muted }]}>Day</Text><DateField value={form.from} onChange={set("from")} label="Day" clearable={false} /></View>
      <View style={styles.field}><Text style={[styles.label, { color: colors.muted }]}>Until (optional)</Text><DateField value={form.to} onChange={set("to")} label="Until" placeholder="Same day" /></View>
    </View>
    <View style={styles.rowFields}>
      <View style={styles.field}><Text style={[styles.label, { color: colors.muted }]}>From</Text><TimeField value={form.start} onChange={set("start")} label="From" clearable={false} /></View>
      <View style={styles.field}><Text style={[styles.label, { color: colors.muted }]}>To</Text><TimeField value={form.end} onChange={set("end")} label="To" clearable={false} /></View>
      <Field label="Hours" value={form.hours} onChange={set("hours")} extra={{ keyboardType: "decimal-pad" }} />
    </View>
    <View style={styles.rowFields}>
      <Field label="Budget per person (optional)" value={form.budget} onChange={set("budget")} placeholder="15" extra={{ keyboardType: "decimal-pad" }} />
      <Field label="Currency" value={form.currency} onChange={set("currency")} extra={{ autoCapitalize: "characters", maxLength: 3 }} />
    </View>
    <Field label="Area (optional)" value={form.area} onChange={set("area")} placeholder="Jabal Amman" />
    <Field label="Places you already have in mind (one per line)" value={form.places} onChange={set("places")} placeholder={"Hashem\nSufra"} extra={{ multiline: true }} />
    <View style={styles.switchRow}>
      <Text style={[styles.rowText, { color: colors.ink, flex: 1 }]}>Ask Sophia for place ideas</Text>
      <Switch value={ideas} onValueChange={setIdeas} accessibilityLabel="Ask Sophia for place ideas" />
    </View>
    {status ? <Text style={[styles.hint, { color: colors.muted }]}>{status}</Text> : null}
    <Submit label="Start the plan" busy={busy} onPress={() => { setBusy(true); void submit().catch(fail).finally(() => setBusy(false)); }} />
  </Sheet>;
}

const styles = StyleSheet.create({
  card: { minWidth: 250, maxWidth: 330, borderWidth: 1, borderRadius: 18, padding: 12, gap: 6, backgroundColor: "rgba(20,12,40,0.35)" },
  head: { flexDirection: "row", alignItems: "center", gap: 6 },
  kicker: { fontSize: 11, fontWeight: "900", letterSpacing: 0.8 },
  timer: { marginLeft: "auto", fontSize: 12, fontWeight: "800", fontVariant: ["tabular-nums"] },
  title: { fontSize: 17, fontWeight: "900" },
  detail: { fontSize: 12.5, lineHeight: 17 },
  warn: { fontSize: 12.5, color: WARN, fontWeight: "700" },
  pill: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 8, gap: 3, marginTop: 4 },
  pillLabel: { fontSize: 13, fontWeight: "900" },
  pillReason: { fontSize: 13, lineHeight: 18 },
  proposal: { gap: 4, marginTop: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  rowText: { fontSize: 14, fontWeight: "700" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginVertical: 4 },
  member: { flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4, maxWidth: 140 },
  memberText: { fontSize: 12, fontWeight: "700" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4, alignItems: "center" },
  action: { minHeight: 38, flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, borderRadius: 999 },
  actionText: { fontSize: 13, fontWeight: "800" },
  line: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: 300, paddingVertical: 2 },
  lineText: { fontSize: 12.5, fontStyle: "italic", flexShrink: 1 },
  screen: { flex: 1, paddingTop: Platform.OS === "ios" ? 54 : 34 },
  screenHead: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingBottom: 8 },
  close: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  screenBody: { padding: 16, gap: 8, paddingBottom: 60 },
  section: { fontSize: 11, fontWeight: "900", letterSpacing: 0.8, marginTop: 12 },
  memberRow: { flexDirection: "row", alignItems: "center", gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8 },
  boardRow: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 5 },
  barTrack: { height: 6, borderRadius: 3, backgroundColor: "rgba(148,163,184,0.25)", overflow: "hidden" },
  bar: { height: 6, borderRadius: 3 },
  logRow: { flexDirection: "row", alignItems: "flex-start", gap: 8, paddingVertical: 3 },
  sheetWrap: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 18, maxHeight: "90%" },
  sheetTitle: { fontSize: 20, fontWeight: "900" },
  hint: { fontSize: 13, marginTop: 4, marginBottom: 10, lineHeight: 18 },
  field: { flex: 1, marginBottom: 10 },
  rowFields: { flexDirection: "row", gap: 8 },
  label: { fontSize: 11, fontWeight: "800", letterSpacing: 0.6, marginBottom: 4, textTransform: "uppercase" },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  chipText: { fontSize: 13, fontWeight: "800", textTransform: "capitalize" },
  switchRow: { flexDirection: "row", alignItems: "center", marginVertical: 8 },
  send: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: ACCENT, borderRadius: 999, paddingVertical: 13, marginTop: 6 },
  sendText: { color: "#0B0618", fontWeight: "900", fontSize: 15 },
});
