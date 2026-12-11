import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import {
  DEFAULT_PERSONA, currentTerms, describeTerms, validateMoney, validatePersona,
  type AgentPersona, type AgentTone, type NegotiationThread, type TrustRecord,
} from "../../frontend/lib/agents/negotiation";
import { nativeLivingKv } from "./living-kv";
import { PressableScale } from "./motion";
import { DealComposer, ThreadActionBar, humanMove, statusLine } from "./negotiation-bubble";
import { listThreads, loadPersona, loadTrust, removeThread, savePersona, subscribeNegotiations } from "./negotiation-store";
import { RoomsList } from "./room-ui";
import { TimeField } from "./date-time-picker";
import { useColors } from "./theme";
import { markQuest } from "./quest-store";

const NEON = "#67E8F9";
const DAYS = ["S", "M", "T", "W", "T", "F", "S"];
const TONES: AgentTone[] = ["warm", "brief", "formal", "playful"];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The owner's agent: who it is and what it may agree to without asking. */
export function AgentPersonaScreen({ onOpenNegotiations, onOpenKnowledge }: { onOpenNegotiations: () => void; onOpenKnowledge: () => void }) {
  const colors = useColors();
  const [persona, setPersona] = useState<AgentPersona | null>(null);
  const [limitText, setLimitText] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [hours, setHours] = useState({ start: "09:00", end: "21:00" });
  const [trust, setTrust] = useState<Record<string, TrustRecord>>({});
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void loadPersona(nativeLivingKv).then((value) => {
      setPersona(value);
      setLimitText(value.spendLimit ? String(value.spendLimit.amount) : "");
      setCurrency(value.spendLimit?.currency ?? "USD");
      setHours(value.hours);
    });
    void loadTrust(nativeLivingKv).then(setTrust).catch(() => undefined);
  }, []);

  const patch = useCallback((next: Partial<AgentPersona>) => {
    setSaved(false);
    setPersona((prev) => ({ ...(prev ?? DEFAULT_PERSONA), ...next }));
  }, []);

  if (!persona) return <View style={styles.page} />;

  const save = async () => {
    if (!HHMM.test(hours.start) || !HHMM.test(hours.end) || hours.end <= hours.start) {
      Alert.alert("Check the hours", "Use 24-hour times like 09:00 and 21:00, with the end after the start.");
      return;
    }
    let spendLimit: AgentPersona["spendLimit"] = null;
    if (limitText.trim()) {
      spendLimit = validateMoney({ amount: Number(limitText.replace(",", ".")), currency: currency.trim().toUpperCase() });
      if (!spendLimit) { Alert.alert("Check the limit", "Use a number and a 3-letter currency such as JOD or USD."); return; }
    }
    const clean = await savePersona(nativeLivingKv, validatePersona({ ...persona, hours, spendLimit }));
    setPersona(clean);
    setSaved(true);
    markQuest("agent");
  };

  const card = (children: React.ReactNode, key: string) => <Animated.View key={key} entering={FadeInDown.duration(220)} style={[styles.card, { borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>{children}</Animated.View>;
  const label = (text: string) => <Text style={[styles.label, { color: colors.muted }]}>{text}</Text>;
  const input = (value: string, onChange: (v: string) => void, placeholder: string, a11y: string, extra?: Partial<React.ComponentProps<typeof TextInput>>) =>
    <TextInput value={value} onChangeText={(v) => { setSaved(false); onChange(v); }} placeholder={placeholder} placeholderTextColor={colors.faint} accessibilityLabel={a11y} style={[styles.input, { color: colors.ink, borderColor: colors.line }]} {...extra} />;

  return <ScrollView style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    {card(<>
      <View style={styles.rowBetween}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.h1, { color: colors.ink }]}>Your negotiating agent</Text>
          <Text style={[styles.meta, { color: colors.muted }]}>When someone sends you a deal, your agent can counter or agree in principle inside these rules. It never commits: binding steps always wait for your tap.</Text>
        </View>
        <Switch value={persona.enabled} onValueChange={(enabled) => patch({ enabled })} accessibilityLabel="Agent on" trackColor={{ true: NEON }} />
      </View>
    </>, "intro")}
    {card(<>
      {label("Name")}
      {input(persona.name, (name) => patch({ name }), "Sophia", "Agent name", { maxLength: 40 })}
      {label("Tone")}
      <View style={styles.chips}>
        {TONES.map((tone) => <PressableScale key={tone} accessibilityRole="button" accessibilityState={{ selected: persona.tone === tone }} onPress={() => patch({ tone })} style={[styles.chip, persona.tone === tone ? { backgroundColor: NEON } : { borderColor: colors.line, borderWidth: 1 }]}>
          <Text style={[styles.chipText, { color: persona.tone === tone ? "#04111A" : colors.ink }]}>{tone}</Text>
        </PressableScale>)}
      </View>
    </>, "who")}
    {card(<>
      {label("Hours it may agree to")}
      <View style={styles.row}>
        <View style={styles.half}><TimeField value={hours.start} onChange={(start) => { setSaved(false); setHours((h) => ({ ...h, start })); }} label="Earliest time" clearable={false} quick={["07:00", "08:00", "09:00", "10:00", "12:00"]} /></View>
        <Text style={{ color: colors.muted }}>to</Text>
        <View style={styles.half}><TimeField value={hours.end} onChange={(end) => { setSaved(false); setHours((h) => ({ ...h, end })); }} label="Latest time" clearable={false} quick={["17:00", "19:00", "21:00", "22:00", "23:00"]} /></View>
      </View>
      {label("Days")}
      <View style={styles.chips}>
        {DAYS.map((day, index) => {
          const on = persona.days.includes(index);
          return <PressableScale key={index} accessibilityRole="button" accessibilityLabel={["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][index]} accessibilityState={{ selected: on }} onPress={() => patch({ days: on ? persona.days.filter((d) => d !== index) : [...persona.days, index].sort() })} style={[styles.day, on ? { backgroundColor: NEON } : { borderColor: colors.line, borderWidth: 1 }]}>
            <Text style={[styles.chipText, { color: on ? "#04111A" : colors.ink }]}>{day}</Text>
          </PressableScale>;
        })}
      </View>
      {label("Spending limit (empty = always ask me)")}
      <View style={styles.row}>
        {input(limitText, setLimitText, "50", "Spending limit", { keyboardType: "decimal-pad", style: [styles.input, styles.half, { color: colors.ink, borderColor: colors.line }] })}
        {input(currency, setCurrency, "USD", "Currency", { autoCapitalize: "characters", maxLength: 3, style: [styles.input, styles.half, { color: colors.ink, borderColor: colors.line }] })}
      </View>
      {label("Counter-offers before handing to you")}
      <View style={styles.chips}>
        {[0, 1, 2, 3, 5, 8].map((n) => <PressableScale key={n} accessibilityRole="button" accessibilityState={{ selected: persona.maxRounds === n }} onPress={() => patch({ maxRounds: n })} style={[styles.day, persona.maxRounds === n ? { backgroundColor: NEON } : { borderColor: colors.line, borderWidth: 1 }]}>
          <Text style={[styles.chipText, { color: persona.maxRounds === n ? "#04111A" : colors.ink }]}>{n}</Text>
        </PressableScale>)}
      </View>
      <View style={styles.rowBetween}>
        <Text style={[styles.body, { color: colors.ink }]}>Agree in principle when it fits</Text>
        <Switch value={persona.autoAccept} onValueChange={(autoAccept) => patch({ autoAccept })} accessibilityLabel="Agree in principle when it fits" trackColor={{ true: NEON }} />
      </View>
    </>, "rules")}
    {card(<>
      <View style={styles.rowBetween}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.body, { color: colors.ink }]}>Trust scores</Text>
          <Text style={[styles.meta, { color: colors.muted }]}>Kept only on this phone. Deals you commit raise a chat's score; declines lower it a little. Below your minimum, the agent always hands over.</Text>
        </View>
        <Switch value={persona.trustEnabled} onValueChange={(trustEnabled) => patch({ trustEnabled })} accessibilityLabel="Use trust scores" trackColor={{ true: NEON }} />
      </View>
      {persona.trustEnabled ? <View style={styles.chips}>
        {[0, 30, 50, 70].map((n) => <PressableScale key={n} accessibilityRole="button" accessibilityState={{ selected: persona.minTrust === n }} onPress={() => patch({ minTrust: n })} style={[styles.chip, persona.minTrust === n ? { backgroundColor: NEON } : { borderColor: colors.line, borderWidth: 1 }]}>
          <Text style={[styles.chipText, { color: persona.minTrust === n ? "#04111A" : colors.ink }]}>min {n}</Text>
        </PressableScale>)}
      </View> : null}
      {persona.trustEnabled && Object.keys(trust).length ? <Text style={[styles.meta, { color: colors.muted }]}>{Object.keys(trust).length} chat(s) scored · avg {Math.round(Object.values(trust).reduce((s, t) => s + t.score, 0) / Object.keys(trust).length)}</Text> : null}
    </>, "trust")}
    <PressableScale accessibilityRole="button" onPress={() => void save()} style={styles.primary}>
      <Ionicons name={saved ? "checkmark" : "save"} size={16} color="#04111A" />
      <Text style={styles.primaryText}>{saved ? "Saved" : "Save rules"}</Text>
    </PressableScale>
    <PressableScale accessibilityRole="button" onPress={onOpenKnowledge} style={[styles.secondary, { borderColor: colors.line }]}>
      <Ionicons name="library" size={16} color={colors.ink} />
      <Text style={[styles.secondaryText, { color: colors.ink }]}>Knowledge (private, shareable, public)</Text>
    </PressableScale>
    <PressableScale accessibilityRole="button" onPress={onOpenNegotiations} style={[styles.secondary, { borderColor: colors.line }]}>
      <Ionicons name="chatbubbles" size={16} color={colors.ink} />
      <Text style={[styles.secondaryText, { color: colors.ink }]}>Negotiations and deal rooms</Text>
    </PressableScale>
  </ScrollView>;
}

/** Every negotiation on this phone, with its transcript and take-over controls. */
export function NegotiationsScreen({ onOpenChat }: { onOpenChat: (conversationId: string) => void }) {
  const colors = useColors();
  const [threads, setThreads] = useState<NegotiationThread[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [counterOpen, setCounterOpen] = useState(false);
  const [tab, setTab] = useState<"deals" | "rooms">("deals");
  useEffect(() => {
    let alive = true;
    const load = () => void listThreads(nativeLivingKv).then((list) => { if (alive) setThreads(list); }).catch(() => { if (alive) setThreads([]); });
    load();
    const stop = subscribeNegotiations(load);
    return () => { alive = false; stop(); };
  }, []);
  const open = threads?.find((thread) => thread.id === openId) ?? null;
  return <View style={styles.page}>
    <View style={[styles.chips, { paddingHorizontal: 16, paddingTop: 12 }]}>
      {(["deals", "rooms"] as const).map((id) => <PressableScale key={id} accessibilityRole="tab" accessibilityState={{ selected: tab === id }} onPress={() => setTab(id)} style={[styles.chip, tab === id ? { backgroundColor: NEON } : { borderColor: colors.line, borderWidth: 1 }]}>
        <Text style={[styles.chipText, { color: tab === id ? "#04111A" : colors.ink }]}>{id === "deals" ? "Deals" : "Deal rooms"}</Text>
      </PressableScale>)}
    </View>
    {tab === "rooms" ? <RoomsList /> : <ScrollView contentContainerStyle={styles.content}>
      {threads && threads.length === 0 ? <View style={[styles.card, { borderColor: colors.line }]}>
        <Text style={[styles.body, { color: colors.ink }]}>No negotiations yet</Text>
        <Text style={[styles.meta, { color: colors.muted }]}>In any chat, tap + then "Agent deal" to propose a time or price. Your agents talk; you approve.</Text>
      </View> : null}
      {threads?.map((thread) => <PressableScale key={thread.id} accessibilityRole="button" accessibilityLabel={thread.title} onPress={() => setOpenId(thread.id)} onLongPress={() => Alert.alert("Remove from this phone?", thread.title, [{ text: "Cancel", style: "cancel" }, { text: "Remove", style: "destructive", onPress: () => void removeThread(nativeLivingKv, thread.id) }])} style={[styles.card, { borderColor: thread.status === "escalated" || (thread.status === "agreed" && !thread.committedByMe) ? NEON : colors.line }]}>
        <View style={styles.rowBetween}>
          <Text style={[styles.body, { color: colors.ink, flex: 1 }]} numberOfLines={1}>{thread.title}</Text>
          <Text style={[styles.badge, { color: NEON }]}>{thread.status}</Text>
        </View>
        <Text style={[styles.meta, { color: colors.muted }]} numberOfLines={1}>{describeTerms(currentTerms(thread) ?? { title: thread.title })}</Text>
        <Text style={[styles.meta, { color: colors.muted }]}>{statusLine(thread)} · {thread.entries.length} moves</Text>
      </PressableScale>)}
    </ScrollView>}
    <Modal visible={Boolean(open)} animationType="slide" onRequestClose={() => setOpenId(null)}>
      <View style={[styles.page, { backgroundColor: colors.scheme === "dark" ? "#070914" : colors.paper, paddingTop: 48 }]}>
        <View style={[styles.rowBetween, { paddingHorizontal: 18 }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => setOpenId(null)} hitSlop={12}><Ionicons name="chevron-down" size={24} color={colors.ink} /></Pressable>
          <Text style={[styles.h1, { color: colors.ink, flex: 1, marginLeft: 10 }]} numberOfLines={1}>{open?.title}</Text>
          {open ? <Pressable accessibilityRole="button" accessibilityLabel="Open chat" onPress={() => { setOpenId(null); onOpenChat(open.conversationId); }} hitSlop={12}><Ionicons name="chatbubble-ellipses" size={22} color={NEON} /></Pressable> : null}
        </View>
        <ScrollView contentContainerStyle={styles.content}>
          {open?.entries.map(({ message, fromMe }) => <View key={message.id} style={[styles.move, { alignSelf: fromMe ? "flex-end" : "flex-start", borderColor: fromMe ? NEON + "88" : colors.line }]}>
            <Text style={[styles.badge, { color: fromMe ? NEON : colors.muted }]}>{fromMe ? "You" : "Them"}{message.by === "agent" ? " · " + (message.agentName ?? "agent") + " (agent)" : ""} · {new Date(message.at).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}</Text>
            <Text style={[styles.body, { color: colors.ink }]}>{message.summary}</Text>
            {message.reason ? <Text style={[styles.meta, { color: colors.muted }]}>Why: {message.reason}</Text> : null}
          </View>)}
          {open ? <>
            <Text style={[styles.badge, { color: NEON, marginTop: 8 }]}>{statusLine(open)}</Text>
            <ThreadActionBar thread={open} onCounter={() => setCounterOpen(true)} />
          </> : null}
        </ScrollView>
      </View>
      {open ? <DealComposer open={counterOpen} title="Counter-offer" initial={currentTerms(open)} onClose={() => setCounterOpen(false)} onSubmit={async (terms) => { setCounterOpen(false); await humanMove(open, "counter", terms); }} /> : null}
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: 16, gap: 12, paddingBottom: 120 },
  card: { borderWidth: 1, borderRadius: 20, padding: 14, gap: 8 },
  h1: { fontSize: 19, fontWeight: "900" },
  body: { fontSize: 15, fontWeight: "700" },
  meta: { fontSize: 13, lineHeight: 18 },
  label: { fontSize: 11, fontWeight: "800", letterSpacing: 0.6, textTransform: "uppercase", marginTop: 4 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  half: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  rowBetween: { flexDirection: "row", alignItems: "center", gap: 10, justifyContent: "space-between" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  day: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  chipText: { fontWeight: "800", fontSize: 13, textTransform: "capitalize" },
  badge: { fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.5 },
  move: { maxWidth: "86%", borderWidth: 1, borderRadius: 16, padding: 10, gap: 4 },
  primary: { flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", backgroundColor: NEON, paddingVertical: 14, borderRadius: 999 },
  primaryText: { color: "#04111A", fontWeight: "900", fontSize: 15 },
  secondary: { flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", borderWidth: 1, paddingVertical: 13, borderRadius: 999 },
  secondaryText: { fontWeight: "800", fontSize: 15 },
});
