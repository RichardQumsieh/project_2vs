import * as Location from "expo-location";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, Text, TextInput, View } from "react-native";
import { encodeActivityMarker, parseActivityMarker } from "../../frontend/lib/chat-activity";
import { LocationConsentModal } from "./horizon-components";
import { appLocale, t, type CopyKey } from "./i18n";
import { PressableScale } from "./motion";
import { presenceApi, type ActivityKind, type ChatActivity, type StudioWidget } from "./presence-api";
import { useColors } from "./theme";

const lang = appLocale() === "ar" ? "ar" : "en";

async function currentPoint(): Promise<{ lat: number; lng: number } | null> {
  const perm = await Location.getForegroundPermissionsAsync();
  if (!perm.granted) return null;
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  return { lat: pos.coords.latitude, lng: pos.coords.longitude };
}

export function ActivityLauncher({
  open,
  conversationId,
  onClose,
  onSend,
}: {
  open: boolean;
  conversationId: string;
  onClose: () => void;
  onSend: (plaintext: string) => Promise<unknown> | void;
}) {
  const colors = useColors();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [consent, setConsent] = useState(false);
  const [pendingKind, setPendingKind] = useState<ActivityKind | null>(null);
  const [widget, setWidget] = useState<StudioWidget>("breathing");

  async function launch(kind: ActivityKind, point?: { lat: number; lng: number } | null) {
    setBusy(true);
    setError("");
    try {
      const coords = point === undefined ? await currentPoint() : point;
      if ((kind === "place_vote" || kind === "day_plan") && !coords) {
        setPendingKind(kind);
        setConsent(true);
        setBusy(false);
        return;
      }
      const result = await presenceApi.createActivity(conversationId, {
        kind,
        lang,
        lat: coords?.lat,
        lng: coords?.lng,
        widget: kind === "studio" ? widget : undefined,
      });
      await onSend(encodeActivityMarker({ id: result.activity.id, kind: result.activity.kind, title: result.activity.title }));
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("activity.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function allow() {
    setConsent(false);
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) { setError(t("activity.needLocation")); return; }
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    if (pendingKind) await launch(pendingKind, { lat: pos.coords.latitude, lng: pos.coords.longitude });
  }

  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: colors.scrim }} onPress={onClose} />
      <View style={{ backgroundColor: colors.paper, padding: 18, gap: 10, borderTopLeftRadius: 24, borderTopRightRadius: 24 }}>
        <Text style={{ color: colors.ink, fontSize: 20, fontWeight: "800" }}>{t("activity.launch")}</Text>
        <PressableScale onPress={() => void launch("place_vote")} style={{ padding: 12, borderRadius: 14, backgroundColor: colors.lilac }}>
          <Text style={{ color: colors.ink, fontWeight: "800" }}>{t("activity.placeVote")}</Text>
        </PressableScale>
        <PressableScale onPress={() => void launch("day_plan")} style={{ padding: 12, borderRadius: 14, backgroundColor: colors.lilac }}>
          <Text style={{ color: colors.ink, fontWeight: "800" }}>{t("activity.dayPlan")}</Text>
        </PressableScale>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {(["breathing", "journal", "tictactoe", "checkin"] as StudioWidget[]).map((id) => (
            <Pressable key={id} onPress={() => setWidget(id)} style={{ borderWidth: 1, borderColor: widget === id ? colors.purple : colors.line, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6 }}>
              <Text style={{ color: colors.ink, fontSize: 12 }}>{t(("activity." + id) as CopyKey)}</Text>
            </Pressable>
          ))}
        </View>
        <PressableScale onPress={() => void launch("studio")} style={{ padding: 12, borderRadius: 14, backgroundColor: colors.purple }}>
          <Text style={{ color: "#fff", fontWeight: "800", textAlign: "center" }}>{t("activity.studio")}</Text>
        </PressableScale>
        {busy ? <ActivityIndicator color={colors.purple} /> : null}
        {error ? <Text style={{ color: colors.muted }}>{error}</Text> : null}
      </View>
      <LocationConsentModal visible={consent} onCancel={() => setConsent(false)} onAllow={() => void allow()} />
    </Modal>
  );
}

export function ChatActivityCard({ conversationId, plaintext }: { conversationId: string; plaintext: string }) {
  const colors = useColors();
  const marker = parseActivityMarker(plaintext);
  const [activity, setActivity] = useState<ChatActivity | null>(null);
  const [note, setNote] = useState("");
  const [breath, setBreath] = useState(true);

  useEffect(() => {
    if (!marker) return;
    let live = true;
    const tick = () => presenceApi.getActivity(conversationId, marker.id).then((result) => { if (live) setActivity(result.activity); }).catch(() => undefined);
    tick();
    const timer = setInterval(tick, 4000);
    return () => { live = false; clearInterval(timer); };
  }, [conversationId, marker?.id]);

  useEffect(() => {
    const timer = setInterval(() => setBreath((value) => !value), 4000);
    return () => clearInterval(timer);
  }, []);

  if (!marker) return <Text style={{ color: colors.muted }}>{t("activity.failed")}</Text>;

  async function vote(choice: string) {
    const result = await presenceApi.voteActivity(conversationId, marker!.id, choice);
    setActivity(result.activity);
  }

  async function addNote() {
    if (!note.trim()) return;
    if (activity?.kind === "studio") {
      const prev = Array.isArray((activity.payload.state as { notes?: string[] } | undefined)?.notes) ? ((activity.payload.state as { notes: string[] }).notes) : [];
      const result = await presenceApi.patchActivity(conversationId, marker!.id, { widgetState: { ...(activity.payload.state ?? {}), notes: [...prev, note.trim()].slice(-20) } });
      setActivity(result.activity);
    } else {
      const result = await presenceApi.patchActivity(conversationId, marker!.id, { note: note.trim() });
      setActivity(result.activity);
    }
    setNote("");
  }

  async function playMove(index: number) {
    const state = (activity?.payload.state ?? {}) as { board?: string[]; turn?: string };
    const board = [...(state.board ?? Array(9).fill(""))];
    if (board[index] || (state.turn && state.turn !== "X" && activity?.createdByUserId)) return;
    board[index] = state.turn === "O" ? "O" : "X";
    const result = await presenceApi.patchActivity(conversationId, marker!.id, { widgetState: { board, turn: board[index] === "X" ? "O" : "X" } });
    setActivity(result.activity);
  }

  return (
    <View style={{ gap: 8, minWidth: 220 }}>
      <Text style={{ color: colors.ink, fontWeight: "800" }}>{marker.title}</Text>
      {!activity ? <Text style={{ color: colors.muted }}>{t("activity.syncing")}</Text> : null}
      {activity?.kind === "place_vote" ? (
        <View style={{ gap: 6 }}>
          {(activity.payload.places ?? []).map((place) => {
            const count = activity.tally?.counts[place.id] ?? 0;
            const mine = activity.myVote === place.id;
            return (
              <Pressable key={place.id} onPress={() => void vote(place.id)} style={{ borderWidth: 1, borderColor: mine ? colors.purple : colors.line, borderRadius: 12, padding: 8 }}>
                <Text style={{ color: colors.ink, fontWeight: "700" }}>{place.title}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>{place.neighborhood} · {place.costLabel} · {count}</Text>
              </Pressable>
            );
          })}
          {activity.tally?.leader ? <Text style={{ color: colors.purple, fontWeight: "700" }}>{t("activity.leader", { name: activity.payload.places?.find((p) => p.id === activity.tally?.leader)?.title ?? "" })}</Text> : null}
        </View>
      ) : null}
      {activity?.kind === "day_plan" ? (
        <View style={{ gap: 6 }}>
          {(activity.payload.stops ?? []).map((stop, index) => (
            <Text key={stop.id} style={{ color: colors.ink }}>{index + 1}. {stop.title}{stop.costLabel ? " · " + stop.costLabel : ""}</Text>
          ))}
          {(activity.payload.notes ?? []).map((row, index) => (
            <Text key={index} style={{ color: colors.muted, fontSize: 12 }}>{row.text}</Text>
          ))}
          <TextInput value={note} onChangeText={setNote} placeholder={t("activity.notePlaceholder")} placeholderTextColor={colors.faint} style={{ color: colors.ink, borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 8 }} />
          <Pressable onPress={() => void addNote()}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("activity.addNote")}</Text></Pressable>
        </View>
      ) : null}
      {activity?.kind === "studio" && activity.payload.widget === "breathing" ? (
        <Text style={{ color: colors.purple, fontSize: 22, fontWeight: "800", textAlign: "center" }}>{breath ? t("activity.breatheIn") : t("activity.breatheOut")}</Text>
      ) : null}
      {activity?.kind === "studio" && activity.payload.widget === "journal" ? (
        <View style={{ gap: 6 }}>
          <TextInput value={note} onChangeText={setNote} placeholder={t("activity.journalPlaceholder")} placeholderTextColor={colors.faint} style={{ color: colors.ink, borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 8 }} />
          <Pressable onPress={() => void addNote()}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("activity.addNote")}</Text></Pressable>
          {(((activity.payload.state as { notes?: string[] } | undefined)?.notes) ?? []).map((line, index) => (
            <Text key={index} style={{ color: colors.muted, fontSize: 12 }}>{line}</Text>
          ))}
        </View>
      ) : null}
      {activity?.kind === "studio" && activity.payload.widget === "tictactoe" ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", width: 168 }}>
          {(((activity.payload.state as { board?: string[] } | undefined)?.board) ?? Array(9).fill("")).map((cell, index) => (
            <Pressable key={index} onPress={() => void playMove(index)} style={{ width: 52, height: 52, borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ color: colors.ink, fontSize: 20, fontWeight: "800" }}>{cell || "·"}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {activity?.kind === "studio" && activity.payload.widget === "checkin" ? (
        <Text style={{ color: colors.muted }}>{t("activity.checkin")}</Text>
      ) : null}
    </View>
  );
}

export function isChatActivityMessage(plaintext: string) {
  return Boolean(parseActivityMarker(plaintext));
}
