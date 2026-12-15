import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import type { AgentPersona, NegotiationThread } from "../../frontend/lib/agents/negotiation";
import type { Conversation } from "./api";
import { request } from "./api";
import { nativeLivingKv } from "./living-kv";
import { queueLivingShare } from "./living-store";
import { PressableScale } from "./motion";
import { confirmCommit, confirmDecline, humanMove, sendNegotiation } from "./negotiation-bubble";
import { formatAgo, liveStatus, type LiveAction, type LiveState, type LiveStatus } from "./negotiation-live";
import { loadPersona, markNudged, resumeAgent, setTakenOver, subscribeNegotiations } from "./negotiation-store";
import { useColors } from "./theme";
import { threadHandle } from "./thread-bridge";
import { t } from "./i18n";

export const STATE_COLOR: Record<LiveState, string> = {
  negotiating: "#67E8F9", "your-turn": "#FBBF24", "their-turn": "#A5B4FC", paused: "#FBBF24",
  agreed: "#34D399", committed: "#34D399", declined: "#94A3B8", stuck: "#FB7185",
};
const STATE_ICON: Record<LiveState, keyof typeof Ionicons.glyphMap> = {
  negotiating: "sync", "your-turn": "hand-right", "their-turn": "hourglass", paused: "pause-circle",
  agreed: "thumbs-up", committed: "checkmark-done-circle", declined: "close-circle", stuck: "alert-circle",
};

/** Re-render every interval so "2m ago" and the stuck timeout stay true without new messages. */
export function useNow(intervalMs = 20_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function usePersona() {
  const [persona, setPersona] = useState<AgentPersona | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => void loadPersona(nativeLivingKv).then((value) => { if (alive) setPersona(value); }).catch(() => undefined);
    load();
    const stop = subscribeNegotiations(load);
    return () => { alive = false; stop(); };
  }, []);
  return persona;
}

// The other person's name, from the chat list (cached for a few minutes).
let names: { at: number; map: Map<string, string> } | null = null;
let loading: Promise<Map<string, string>> | null = null;
function loadNames() {
  if (names && Date.now() - names.at < 5 * 60_000) return Promise.resolve(names.map);
  loading ??= request<{ conversations: Conversation[] }>("/conversations").then((result) => {
    const map = new Map<string, string>();
    for (const c of result.conversations) map.set(c.id, c.type === "GROUP" ? c.title?.trim() || "the group" : c.peer?.displayName?.trim() || c.peer?.username || "them");
    names = { at: Date.now(), map };
    return map;
  }).finally(() => { loading = null; });
  return loading;
}

export function usePeerName(conversationId: string | null | undefined) {
  const [name, setName] = useState(() => (conversationId && names?.map.get(conversationId)) || "them");
  useEffect(() => {
    if (!conversationId) return;
    let alive = true;
    void loadNames().then((map) => { if (alive) setName(map.get(conversationId) ?? "them"); }).catch(() => undefined);
    return () => { alive = false; };
  }, [conversationId]);
  return name;
}

export function useLiveStatus(thread: NegotiationThread | null): LiveStatus | null {
  const now = useNow();
  const persona = usePersona();
  const peerName = usePeerName(thread?.conversationId);
  if (!thread) return null;
  return liveStatus(thread, { now, peerName, myAgent: { enabled: persona?.enabled ?? false, name: persona?.name ?? "Your agent", answerHumans: persona?.answerHumans ?? false } });
}

export function LiveStatusPill({ status, compact = false }: { status: LiveStatus; compact?: boolean }) {
  const colors = useColors();
  const color = STATE_COLOR[status.state];
  return <View style={[styles.pill, { borderColor: color + "88", backgroundColor: color + "1F" }]} accessibilityRole="text" accessibilityLabel={status.label + ". " + status.reason}>
    <View style={styles.pillHead}>
      <Ionicons name={STATE_ICON[status.state]} size={14} color={color} />
      <Text style={[styles.pillLabel, { color }]} numberOfLines={1}>{status.label}</Text>
      {status.lastMoveAt ? <Text style={[styles.pillAgo, { color: colors.muted }]}>{t("negotiationLiveUi.lastMove")}{" "}{formatAgo(Date.now() - Date.parse(status.lastMoveAt))}</Text> : null}
    </View>
    {compact ? null : <Text style={[styles.pillReason, { color: colors.ink }]}>{status.reason}</Text>}
  </View>;
}

const ACTION_COPY: Record<LiveAction, { label: string; icon: keyof typeof Ionicons.glyphMap }> = {
  nudge: { label: t("negotiationLiveUi.nudge"), icon: "notifications-outline" },
  takeover: { label: t("negotiationLiveUi.takeOver"), icon: "hand-left-outline" },
  resume: { label: t("negotiationLiveUi.letMyAgentContinue"), icon: "sparkles-outline" },
  cancel: { label: t("negotiationLiveUi.cancelDeal"), icon: "close-outline" },
  counter: { label: t("negotiationLiveUi.counter"), icon: "swap-horizontal" },
  accept: { label: t("negotiationLiveUi.accept"), icon: "thumbs-up-outline" },
  commit: { label: t("negotiationBubble.approveCommit"), icon: "checkmark-done" },
  message: { label: t("mediaComposer.message"), icon: "chatbubble-ellipses-outline" },
  "open-chat": { label: t("negotiationLiveUi.openChat"), icon: "chatbubbles-outline" },
};

export async function nudge(thread: NegotiationThread) {
  if (thread.nudgedAt && Date.now() - Date.parse(thread.nudgedAt) < 10 * 60_000) {
    Alert.alert(t("negotiationLiveUi.alreadyNudged"), "You nudged " + formatAgo(Date.now() - Date.parse(thread.nudgedAt)) + ". Give them a moment.");
    return;
  }
  // A plain chat message: it notifies them, and opening the chat lets their agent answer.
  const text = "👋 Our agents have a deal waiting: “" + thread.title + "”. Open our chat so your agent can answer.";
  const handle = threadHandle(thread.conversationId);
  if (handle && !handle.isLocked()) await handle.send(text);
  else queueLivingShare(thread.conversationId, text);
  await markNudged(nativeLivingKv, thread.id);
}

export async function letAgentContinue(thread: NegotiationThread) {
  const reply = await resumeAgent(nativeLivingKv, thread.id);
  if (reply) await sendNegotiation(thread.conversationId, reply);
}

/** Runs one of the card's actions. Counter, message and open-chat need the screen, so they are callbacks. */
export function runLiveAction(action: LiveAction, thread: NegotiationThread, ui: { onCounter: () => void; onMessage: () => void; onOpenChat?: () => void }) {
  const fail = (error: unknown) => Alert.alert(t("groupPlanUi.couldnTDoThat"), error instanceof Error ? error.message : t("groupPlanUi.tryAgain"));
  switch (action) {
    case "nudge": return void nudge(thread).catch(fail);
    case "takeover": return void setTakenOver(nativeLivingKv, thread.id, true).catch(fail);
    case "resume": return void letAgentContinue(thread).catch(fail);
    case "cancel": return confirmDecline(thread);
    case "accept": return void humanMove(thread, "accept").catch(fail);
    case "commit": return confirmCommit(thread);
    case "counter": return ui.onCounter();
    case "message": return ui.onMessage();
    case "open-chat": return ui.onOpenChat?.();
  }
}

export function LiveActions({ status, thread, onCounter, onMessage, onOpenChat }: { status: LiveStatus; thread: NegotiationThread; onCounter: () => void; onMessage: () => void; onOpenChat?: () => void }) {
  const colors = useColors();
  const actions = status.actions.filter((action) => action !== "open-chat" || onOpenChat);
  if (!actions.length) return null;
  return <View style={styles.actions}>
    {actions.map((action, index) => {
      const primary = index === 0 && action !== "cancel";
      const danger = action === "cancel";
      return <PressableScale key={action} accessibilityRole="button" accessibilityLabel={ACTION_COPY[action].label} onPress={() => runLiveAction(action, thread, { onCounter, onMessage, onOpenChat })}
        style={[styles.action, primary ? { backgroundColor: "#67E8F9" } : { borderColor: colors.line, borderWidth: 1 }]}>
        <Ionicons name={ACTION_COPY[action].icon} size={14} color={primary ? "#04111A" : danger ? "#FB7185" : colors.ink} />
        <Text style={[styles.actionText, { color: primary ? "#04111A" : danger ? "#FB7185" : colors.ink }]}>{ACTION_COPY[action].label}</Text>
      </PressableScale>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  pill: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 8, gap: 4 },
  pillHead: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  pillLabel: { fontSize: 13, fontWeight: "900" },
  pillAgo: { fontSize: 12, fontWeight: "600" },
  pillReason: { fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  action: { minHeight: 40, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, borderRadius: 999 },
  actionText: { fontSize: 13, fontWeight: "800" },
});
