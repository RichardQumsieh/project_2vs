/**
 * Pulse companion dock: voice talk, ambient co-presence, Relief Kits, check-ins.
 * Motion is timing-only. Colors come from useColors().
 */
import { Ionicons } from "@expo/vector-icons";
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import * as Location from "expo-location";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import type { SessionUser } from "./api";
import { AvatarStage } from "./avatar-stage";
import type { AvatarAction } from "./avatar-director";
import { LocationConsentModal } from "./horizon-components";
import { appLocale, t, type CopyKey } from "./i18n";
import { PressableScale, useReduceMotion } from "./motion";
import { playAmbient, stopAmbient } from "./ambient-audio";
import { presenceApi, type AmbientId, type CheckInResponse, type ReliefIntent, type ReliefKitResponse, type StudioWidget } from "./presence-api";
import { detectReliefIntent } from "./presence-model";
import { speechEngine, stopSophiaVoice } from "./sophia-voice";
import { useColors } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const lang = appLocale() === "ar" ? "ar" : "en";

const SOUND_LABEL: Record<AmbientId, CopyKey> = {
  rain: "ambient.rain",
  cafe: "ambient.cafe",
  fireplace: "ambient.fireplace",
  wind: "ambient.wind",
};

const WIDGET_LABEL: Record<StudioWidget, CopyKey> = {
  breathing: "activity.breathing",
  journal: "activity.journal",
  tictactoe: "activity.tictactoe",
  checkin: "activity.checkin",
};

export function PulsePresenceDock({
  profile,
  onOpenMemory,
  onOpenCapsules,
  onOpenStudio,
  onOpenHorizon,
}: {
  profile: SessionUser;
  onOpenMemory: () => void;
  onOpenCapsules: () => void;
  onOpenStudio: () => void;
  onOpenHorizon: () => void;
}) {
  const colors = useColors();
  const reduceMotion = useReduceMotion();
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [ambientOpen, setAmbientOpen] = useState(false);
  const [reliefOpen, setReliefOpen] = useState(false);
  const [reliefSeed, setReliefSeed] = useState<ReliefIntent>("stress");
  const [checkIn, setCheckIn] = useState<CheckInResponse | null>(null);
  const [draftIntent, setDraftIntent] = useState<ReliefIntent>("none");

  useEffect(() => {
    presenceApi.checkIn(lang).then(setCheckIn).catch(() => undefined);
  }, []);

  return (
    <View style={{ paddingHorizontal: 18, paddingBottom: 12, gap: 10 }}>
      {checkIn ? (
        <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(360).easing(EASE)} style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <Text style={[styles.cardTitle, { color: colors.ink }]}>{checkIn.title}</Text>
          <Text style={[styles.cardBody, { color: colors.muted }]}>{checkIn.body}</Text>
          <View style={styles.row}>
            <PressableScale onPress={onOpenMemory} style={[styles.chip, { borderColor: colors.line }]}>
              <Text style={{ color: colors.purple, fontWeight: "700", fontSize: 12 }}>{t("memory.openFromPulse")}</Text>
            </PressableScale>
          </View>
        </Animated.View>
      ) : null}

      <Text style={[styles.dockLabel, { color: colors.muted }]}>{t("pulse.presenceTitle")}</Text>
      <View style={styles.dock}>
        <DockButton icon="mic-outline" label={t("pulse.talkVoice")} hint={t("pulse.talkVoiceHint")} onPress={() => setVoiceOpen(true)} />
        <DockButton icon="headset-outline" label={t("pulse.ambient")} hint={t("pulse.ambientHint")} onPress={() => setAmbientOpen(true)} />
        <DockButton icon="leaf-outline" label={t("pulse.relief")} hint={t("pulse.reliefHint")} onPress={() => { setReliefSeed("stress"); setReliefOpen(true); }} />
        <DockButton icon="book-outline" label={t("pulse.memory")} hint={t("memory.timelineTitle")} onPress={onOpenMemory} />
        <DockButton icon="hourglass-outline" label={t("pulse.capsules")} hint={t("capsule.title")} onPress={onOpenCapsules} />
      </View>

      {draftIntent !== "none" ? (
        <PressableScale onPress={() => { setReliefSeed(draftIntent); setReliefOpen(true); }} style={[styles.offer, { backgroundColor: colors.lilac, borderColor: colors.line }]}>
          <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("relief.offer")}</Text>
          <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("relief.open")}</Text>
        </PressableScale>
      ) : null}

      <VoiceTalkModal visible={voiceOpen} profile={profile} onClose={() => setVoiceOpen(false)} onIntent={(intent) => { if (intent !== "none") setDraftIntent(intent); }} />
      <AmbientModal visible={ambientOpen} profile={profile} onClose={() => setAmbientOpen(false)} />
      <ReliefKitModal
        visible={reliefOpen}
        seed={reliefSeed}
        onClose={() => setReliefOpen(false)}
        onOpenStudio={onOpenStudio}
        onOpenHorizon={onOpenHorizon}
        onStartAmbient={() => { setReliefOpen(false); setAmbientOpen(true); }}
      />
    </View>
  );
}

function DockButton({ icon, label, hint, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; hint: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label + ". " + hint} onPress={onPress} style={[styles.dockBtn, { backgroundColor: colors.paper, borderColor: colors.line }]}>
      <Ionicons name={icon} size={18} color={colors.purple} />
      <Text style={{ color: colors.ink, fontSize: 11, fontWeight: "800" }}>{label}</Text>
    </PressableScale>
  );
}

function VoiceTalkModal({ visible, profile, onClose, onIntent }: { visible: boolean; profile: SessionUser; onClose: () => void; onIntent: (intent: ReliefIntent) => void }) {
  const colors = useColors();
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const [text, setText] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [action, setAction] = useState<AvatarAction>("idle");
  const history = useRef<Array<{ role: "user" | "sophia"; text: string }>>([]);

  useEffect(() => {
    if (!visible) {
      stopSophiaVoice();
      setAction("idle");
    }
  }, [visible]);

  async function send(message: string) {
    const clean = message.trim();
    if (!clean || busy) return;
    setBusy(true);
    setError("");
    setAction("thinking");
    try {
      const result = await presenceApi.voiceTurn({ message: clean, lang, history: history.current });
      history.current = [...history.current, { role: "user" as const, text: clean }, { role: "sophia" as const, text: result.reply }].slice(-8);
      setReply(result.reply);
      setRemaining(result.remainingToday);
      setText("");
      onIntent(result.intent !== "none" ? result.intent : detectReliefIntent(clean));
      if (result.crisis && result.helplines?.[0]) {
        setAction("calm");
      } else {
        setAction("talking");
        speechEngine().speak({ text: result.reply, onDone: () => setAction("idle"), onStopped: () => setAction("idle") });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("voice.failed"));
      setAction("idle");
    } finally {
      setBusy(false);
    }
  }

  async function startListen() {
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) { setError(t("voice.needMic")); return; }
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
    setListening(true);
    setAction("listening");
  }

  async function stopListen() {
    if (!listening) return;
    setListening(false);
    try { await recorder.stop(); } catch { /* already stopped */ }
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
    setAction("idle");
    if (!text.trim()) setError(t("voice.confirmHeard"));
  }

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose}>
      <View style={[styles.modal, { backgroundColor: colors.bg }]}>
        <View style={styles.modalHead}>
          <Text style={[styles.modalTitle, { color: colors.ink }]}>{t("voice.title")}</Text>
          <Pressable accessibilityLabel={t("voice.close")} onPress={onClose}><Ionicons name="close" size={24} color={colors.ink} /></Pressable>
        </View>
        <Text style={{ color: colors.muted, paddingHorizontal: 20 }}>{t("voice.subtitle")}</Text>
        <View style={{ height: 240, marginVertical: 8 }}>
          <AvatarStage person={profile} size={220} action={action} speechText={action === "talking" ? reply : ""} speechStartedAt={action === "talking" ? Date.now() : null} />
        </View>
        <Text style={{ color: colors.purple, textAlign: "center", fontWeight: "700" }}>
          {listening ? t("voice.listening") : busy ? t("voice.thinking") : action === "talking" ? t("voice.speaking") : t("voice.hold")}
        </Text>
        {reply ? <Text style={[styles.reply, { color: colors.ink }]}>{reply}</Text> : null}
        {remaining !== null ? <Text style={{ color: colors.faint, textAlign: "center" }}>{t("voice.remaining", { count: remaining })}</Text> : null}
        {error ? <Text style={{ color: colors.muted, textAlign: "center", paddingHorizontal: 20 }}>{error}</Text> : null}
        <Pressable
          onPressIn={() => void startListen()}
          onPressOut={() => void stopListen()}
          style={[styles.hold, { backgroundColor: listening ? colors.purple : colors.lilac }]}
        >
          <Ionicons name="mic" size={22} color={listening ? "#fff" : colors.purple} />
          <Text style={{ color: listening ? "#fff" : colors.purple, fontWeight: "800" }}>{t("voice.hold")}</Text>
        </Pressable>
        <Text style={{ color: colors.muted, textAlign: "center", marginTop: 8 }}>{t("voice.typeInstead")}</Text>
        <View style={[styles.inputRow, { borderColor: colors.line, backgroundColor: colors.paper }]}>
          <TextInput value={text} onChangeText={setText} placeholder={t("voice.placeholder")} placeholderTextColor={colors.faint} style={{ flex: 1, color: colors.ink }} />
          <Pressable onPress={() => void send(text)} disabled={busy}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("voice.send")}</Text></Pressable>
        </View>
      </View>
    </Modal>
  );
}

function AmbientModal({ visible, profile, onClose }: { visible: boolean; profile: SessionUser; onClose: () => void }) {
  const colors = useColors();
  const [kind, setKind] = useState<AmbientId>("rain");
  const [minutes, setMinutes] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [left, setLeft] = useState(0);
  const [cue, setCue] = useState(t("ambient.cueRest"));
  const pulse = useSharedValue(0.7);

  useEffect(() => {
    pulse.value = withTiming(playing ? 1 : 0.7, { duration: 900, easing: EASE });
  }, [playing, pulse]);
  const orb = useAnimatedStyle(() => ({ opacity: pulse.value, transform: [{ scale: 0.96 + pulse.value * 0.04 }] }));

  useEffect(() => {
    if (!playing || minutes <= 0) return;
    setLeft(minutes * 60);
    const timer = setInterval(() => {
      setLeft((value) => {
        if (value <= 1) {
          stopAmbient();
          setPlaying(false);
          setCue(t("ambient.timerDone"));
          return 0;
        }
        return value - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [playing, minutes]);

  useEffect(() => () => stopAmbient(), []);

  async function start() {
    await playAmbient(kind);
    setPlaying(true);
    setCue(kind === "cafe" ? t("ambient.cueStudy") : kind === "wind" ? t("ambient.cueWalk") : t("ambient.cueRest"));
  }

  function stop() {
    stopAmbient();
    setPlaying(false);
  }

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={() => { stop(); onClose(); }}>
      <View style={[styles.modal, { backgroundColor: colors.bg }]}>
        <View style={styles.modalHead}>
          <Text style={[styles.modalTitle, { color: colors.ink }]}>{t("ambient.title")}</Text>
          <Pressable onPress={() => { stop(); onClose(); }}><Ionicons name="close" size={24} color={colors.ink} /></Pressable>
        </View>
        <Text style={{ color: colors.muted, paddingHorizontal: 20 }}>{t("ambient.subtitle")}</Text>
        <Animated.View style={[{ alignItems: "center", marginVertical: 12 }, orb]}>
          <AvatarStage person={profile} size={180} action={playing ? "calm" : "idle"} />
        </Animated.View>
        <Text style={{ color: colors.ink, textAlign: "center", paddingHorizontal: 24 }}>{cue}</Text>
        <View style={styles.soundRow}>
          {(["rain", "cafe", "fireplace", "wind"] as AmbientId[]).map((id) => (
            <Pressable key={id} onPress={() => { setKind(id); if (playing) void playAmbient(id); }} style={[styles.soundChip, { borderColor: kind === id ? colors.purple : colors.line, backgroundColor: colors.paper }]}>
              <Text style={{ color: colors.ink, fontWeight: "700", fontSize: 12 }}>{t(SOUND_LABEL[id])}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={{ color: colors.muted, textAlign: "center", marginTop: 8 }}>{t("ambient.timer")}</Text>
        <View style={styles.soundRow}>
          {[0, 10, 20, 30].map((value) => (
            <Pressable key={value} onPress={() => setMinutes(value)} style={[styles.soundChip, { borderColor: minutes === value ? colors.purple : colors.line }]}>
              <Text style={{ color: colors.ink, fontSize: 12 }}>{value === 0 ? t("ambient.timerOff") : t("ambient.timerMin", { count: value })}</Text>
            </Pressable>
          ))}
        </View>
        {playing && minutes > 0 ? <Text style={{ color: colors.purple, textAlign: "center" }}>{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</Text> : null}
        <PressableScale onPress={() => playing ? stop() : void start()} style={[styles.primary, { backgroundColor: colors.purple }]}>
          <Text style={styles.primaryText}>{playing ? t("ambient.stop") : t("ambient.start")}</Text>
        </PressableScale>
      </View>
    </Modal>
  );
}

function ReliefKitModal({
  visible, seed, onClose, onOpenStudio, onOpenHorizon, onStartAmbient,
}: {
  visible: boolean;
  seed: ReliefIntent;
  onClose: () => void;
  onOpenStudio: () => void;
  onOpenHorizon: () => void;
  onStartAmbient: () => void;
}) {
  const colors = useColors();
  const [intent, setIntent] = useState<ReliefIntent>(seed);
  const [kit, setKit] = useState<ReliefKitResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [consent, setConsent] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);

  useEffect(() => { if (visible) { setIntent(seed === "none" ? "stress" : seed); setKit(null); } }, [visible, seed]);

  async function load(nextIntent = intent, point = coords) {
    setBusy(true);
    setError("");
    try {
      const result = await presenceApi.reliefKit({
        intent: nextIntent === "none" ? "stress" : nextIntent,
        lang,
        lat: point?.lat,
        lng: point?.lng,
      });
      setKit(result);
      if (result.needsLocation) setConsent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("relief.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function allowLocation() {
    setConsent(false);
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) { setError(t("relief.needLocation")); return; }
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    const point = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    setCoords(point);
    await load(intent, point);
  }

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose}>
      <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 20, gap: 12, paddingBottom: 40 }}>
        <View style={styles.modalHead}>
          <Text style={[styles.modalTitle, { color: colors.ink }]}>{t("relief.title")}</Text>
          <Pressable onPress={onClose}><Ionicons name="close" size={24} color={colors.ink} /></Pressable>
        </View>
        <Text style={{ color: colors.muted }}>{t("relief.subtitle")}</Text>
        <View style={styles.soundRow}>
          {(["lonely", "stress", "overwhelm", "bored"] as ReliefIntent[]).map((id) => (
            <Pressable key={id} onPress={() => { setIntent(id); void load(id); }} style={[styles.soundChip, { borderColor: intent === id ? colors.purple : colors.line }]}>
              <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t(("relief." + id) as CopyKey)}</Text>
            </Pressable>
          ))}
        </View>
        <PressableScale onPress={() => void load()} style={[styles.primary, { backgroundColor: colors.purple }]}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{t("relief.open")}</Text>}
        </PressableScale>
        {error ? <Text style={{ color: colors.muted }}>{error}</Text> : null}
        {kit ? (
          <View style={{ gap: 10 }}>
            <Text style={[styles.cardTitle, { color: colors.ink }]}>{kit.title}</Text>
            <PressableScale onPress={() => { void playAmbient(kit.soundscape); onStartAmbient(); }} style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("relief.sound")}</Text>
              <Text style={{ color: colors.ink }}>{t(SOUND_LABEL[kit.soundscape])}</Text>
            </PressableScale>
            <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("relief.place")}</Text>
              {kit.place ? (
                <>
                  <Text style={{ color: colors.ink, fontWeight: "700" }}>{kit.place.title}</Text>
                  <Text style={{ color: colors.muted }}>{kit.place.neighborhood} · {kit.place.costLabel}</Text>
                  {kit.place.mapsUrl ? <Pressable onPress={() => void Linking.openURL(kit.place!.mapsUrl!)}><Text style={{ color: colors.purple }}>{kit.place.mapsUrl}</Text></Pressable> : null}
                  <Pressable onPress={onOpenHorizon}><Text style={{ color: colors.purple, fontWeight: "700" }}>{t("tab.horizon")}</Text></Pressable>
                </>
              ) : (
                <>
                  <Text style={{ color: colors.muted }}>{kit.honestPlaceNote || t("relief.noPlace")}</Text>
                  {kit.needsLocation ? <Pressable onPress={() => setConsent(true)}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("relief.allowLocation")}</Text></Pressable> : null}
                </>
              )}
              <Text style={{ color: colors.faint, fontSize: 12 }}>{t("relief.estimated")}</Text>
            </View>
            <PressableScale onPress={onOpenStudio} style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("relief.studio")}</Text>
              <Text style={{ color: colors.ink }}>{t(WIDGET_LABEL[kit.studioWidget])}</Text>
            </PressableScale>
          </View>
        ) : null}
      </ScrollView>
      <LocationConsentModal visible={consent} onCancel={() => setConsent(false)} onAllow={() => void allowLocation()} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 18, padding: 14, gap: 6 },
  cardTitle: { fontSize: 16, fontWeight: "800" },
  cardBody: { fontSize: 14, lineHeight: 20 },
  dockLabel: { fontSize: 12, fontWeight: "800", letterSpacing: 0.4, textTransform: "uppercase" },
  dock: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  dockBtn: { width: "31%", minHeight: 64, borderWidth: 1, borderRadius: 16, alignItems: "center", justifyContent: "center", gap: 4, padding: 8 },
  chip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6 },
  row: { flexDirection: "row", gap: 8 },
  offer: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 4 },
  modal: { flex: 1, paddingTop: 54 },
  modalHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, marginBottom: 8 },
  modalTitle: { fontSize: 24, fontWeight: "800" },
  reply: { textAlign: "center", paddingHorizontal: 24, fontSize: 16, lineHeight: 22, marginTop: 8 },
  hold: { marginHorizontal: 20, marginTop: 16, minHeight: 52, borderRadius: 18, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  inputRow: { margin: 20, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 8 },
  soundRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center", paddingHorizontal: 16, marginTop: 10 },
  soundChip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  primary: { marginHorizontal: 20, marginTop: 16, minHeight: 48, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  primaryText: { color: "#fff", fontWeight: "800" },
});
