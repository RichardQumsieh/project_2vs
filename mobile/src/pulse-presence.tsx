/**
 * Pulse quiet extras: Ambient Stay with spatial sound and AI humming/songs,
 * plus compact Memory and Capsules entry. Relief Kit and Talk stay off this screen.
 * Motion is timing-only. Colors come from useColors().
 */
import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SessionUser } from "./api";
import { appLocale, t, type CopyKey } from "./i18n";
import { PressableScale } from "./motion";
import { ambientMix, playAmbient, playMusic, setAmbientMix, stopAmbient, stopAmbientAll, stopMusic } from "./ambient-audio";
import { presenceApi, type AmbientId } from "./presence-api";
import { localMusicPreset, type MusicComposition, type MusicStyle, type SpatialMode } from "./music-model";
import { useColors } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const lang = appLocale() === "ar" ? "ar" : "en";

const SOUND_LABEL: Record<AmbientId, CopyKey> = {
  rain: "ambient.rain",
  cafe: "ambient.cafe",
  fireplace: "ambient.fireplace",
  wind: "ambient.wind",
};

const STYLE_LABEL: Record<MusicStyle, CopyKey> = {
  humming: "ambient.style.humming",
  piano: "ambient.style.piano",
  lofi: "ambient.style.lofi",
  acoustic: "ambient.style.acoustic",
  choir: "ambient.style.choir",
};

const MIX_STEPS = [0.25, 0.5, 0.75, 1];

export function PulsePresenceDock({
  profile: _profile,
  onOpenMemory,
  onOpenCapsules,
}: {
  profile: SessionUser;
  onOpenMemory: () => void;
  onOpenCapsules: () => void;
  onOpenStudio?: () => void;
  onOpenHorizon?: () => void;
}) {
  const colors = useColors();
  const [ambientOpen, setAmbientOpen] = useState(false);

  return (
    <View style={{ paddingHorizontal: 18, paddingBottom: 10 }}>
      <View style={styles.quietBar}>
        <QuietPill icon="headset-outline" label={t("pulse.ambient")} hint={t("pulse.ambientHint")} onPress={() => setAmbientOpen(true)} />
        <QuietPill icon="book-outline" label={t("pulse.memory")} hint={t("memory.timelineTitle")} onPress={onOpenMemory} />
        <QuietPill icon="hourglass-outline" label={t("pulse.capsules")} hint={t("capsule.title")} onPress={onOpenCapsules} />
      </View>
      <AmbientModal visible={ambientOpen} onClose={() => setAmbientOpen(false)} />
    </View>
  );
}

function QuietPill({ icon, label, hint, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; hint: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label + ". " + hint} onPress={onPress} style={[styles.pill, { backgroundColor: colors.paper, borderColor: colors.line }]}>
      <Ionicons name={icon} size={14} color={colors.purple} />
      <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{label}</Text>
    </PressableScale>
  );
}

function MixRow({ label, value, onChange }: { label: string; value: number; onChange: (next: number) => void }) {
  const colors = useColors();
  return (
    <View style={{ gap: 6, paddingHorizontal: 20 }}>
      <Text style={{ color: colors.muted, fontSize: 12, fontWeight: "700" }}>{label}</Text>
      <View style={styles.soundRow}>
        {MIX_STEPS.map((step) => (
          <Pressable key={step} onPress={() => onChange(step)} style={[styles.soundChip, { borderColor: Math.abs(value - step) < 0.05 ? colors.purple : colors.line, backgroundColor: colors.paper }]}>
            <Text style={{ color: colors.ink, fontSize: 12 }}>{Math.round(step * 100)}%</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function AmbientModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const mix = ambientMix();
  const [kind, setKind] = useState<AmbientId>("rain");
  const [minutes, setMinutes] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [left, setLeft] = useState(0);
  const [cue, setCue] = useState(t("ambient.cueRest"));
  const [spatial, setSpatial] = useState<SpatialMode>(mix.spatial);
  const [ambientVol, setAmbientVol] = useState(mix.ambientVol);
  const [musicVol, setMusicVol] = useState(mix.musicVol);
  const [style, setStyle] = useState<MusicStyle>("humming");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [piece, setPiece] = useState<MusicComposition | null>(null);
  const [musicOn, setMusicOn] = useState(false);
  const [notice, setNotice] = useState("");
  const [remaining, setRemaining] = useState<number | null>(null);
  const pulse = useSharedValue(0.7);

  useEffect(() => {
    pulse.value = withTiming(playing || musicOn ? 1 : 0.7, { duration: 900, easing: EASE });
  }, [playing, musicOn, pulse]);
  const orb = useAnimatedStyle(() => ({ opacity: pulse.value }));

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

  useEffect(() => () => stopAmbientAll(), []);

  function applyMix(next: { ambientVol?: number; musicVol?: number; spatial?: SpatialMode }) {
    if (typeof next.ambientVol === "number") setAmbientVol(next.ambientVol);
    if (typeof next.musicVol === "number") setMusicVol(next.musicVol);
    if (next.spatial) setSpatial(next.spatial);
    setAmbientMix(next);
  }

  async function start() {
    await playAmbient(kind);
    setPlaying(true);
    setCue(kind === "cafe" ? t("ambient.cueStudy") : kind === "wind" ? t("ambient.cueWalk") : t("ambient.cueRest"));
  }

  function stop() {
    stopAmbient();
    setPlaying(false);
  }

  async function compose() {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await presenceApi.music({ style, prompt: prompt.trim() || undefined, lang });
      setPiece(result.composition);
      setRemaining(result.remainingToday);
      playMusic(result.composition);
      setMusicOn(true);
      setNotice(result.composition.source === "preset" || result.capped ? (result.capped ? t("ambient.musicCapped") : t("ambient.musicFallback")) : t("ambient.musicReady", { title: result.composition.title }));
    } catch {
      const fallback = localMusicPreset(style, lang, prompt);
      setPiece(fallback);
      playMusic(fallback);
      setMusicOn(true);
      setNotice(t("ambient.musicFallback"));
    } finally {
      setBusy(false);
    }
  }

  function close() {
    stopAmbientAll();
    setPlaying(false);
    setMusicOn(false);
    onClose();
  }

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={close}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          style={[styles.modal, { backgroundColor: colors.bg }]}
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 20, paddingTop: insets.top + 8 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.modalHead}>
            <Text style={[styles.modalTitle, { color: colors.ink }]}>{t("ambient.title")}</Text>
            <Pressable accessibilityLabel={t("ambient.close")} onPress={close}><Ionicons name="close" size={24} color={colors.ink} /></Pressable>
          </View>
          <Text style={{ color: colors.muted, paddingHorizontal: 20 }}>{t("ambient.subtitle")}</Text>
          <Animated.View style={[{ alignItems: "center", marginVertical: 14 }, orb]}>
            <View style={[styles.orb, { backgroundColor: colors.lilac, borderColor: colors.line }]}>
              <Ionicons name={playing || musicOn ? "musical-notes" : "headset-outline"} size={28} color={colors.purple} />
            </View>
          </Animated.View>
          <Text style={{ color: colors.ink, textAlign: "center", paddingHorizontal: 24 }}>{cue}</Text>
          <View style={styles.soundRow}>
            {(["rain", "cafe", "fireplace", "wind"] as AmbientId[]).map((id) => (
              <Pressable key={id} onPress={() => { setKind(id); if (playing) void playAmbient(id); }} style={[styles.soundChip, { borderColor: kind === id ? colors.purple : colors.line, backgroundColor: colors.paper }]}>
                <Text style={{ color: colors.ink, fontWeight: "700", fontSize: 12 }}>{t(SOUND_LABEL[id])}</Text>
              </Pressable>
            ))}
          </View>

          <Text style={{ color: colors.muted, textAlign: "center", marginTop: 12 }}>{t("ambient.spatial")}</Text>
          <View style={styles.soundRow}>
            {(["stereo", "wide"] as SpatialMode[]).map((mode) => (
              <Pressable key={mode} onPress={() => applyMix({ spatial: mode })} style={[styles.soundChip, { borderColor: spatial === mode ? colors.purple : colors.line, backgroundColor: colors.paper }]}>
                <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{mode === "wide" ? t("ambient.wide") : t("ambient.stereo")}</Text>
              </Pressable>
            ))}
          </View>

          <MixRow label={t("ambient.mixSound")} value={ambientVol} onChange={(value) => applyMix({ ambientVol: value })} />
          <MixRow label={t("ambient.mixMusic")} value={musicVol} onChange={(value) => applyMix({ musicVol: value })} />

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

          <View style={[styles.musicCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
            <Text style={[styles.cardTitle, { color: colors.ink }]}>{t("ambient.musicTitle")}</Text>
            <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>{t("ambient.musicHint")}</Text>
            <View style={styles.soundRow}>
              {(Object.keys(STYLE_LABEL) as MusicStyle[]).map((id) => (
                <Pressable key={id} onPress={() => setStyle(id)} style={[styles.soundChip, { borderColor: style === id ? colors.purple : colors.line }]}>
                  <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t(STYLE_LABEL[id])}</Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              value={prompt}
              onChangeText={setPrompt}
              placeholder={t("ambient.promptPlaceholder")}
              placeholderTextColor={colors.faint}
              style={[styles.prompt, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.bg }]}
            />
            <PressableScale onPress={() => void compose()} style={[styles.primary, { backgroundColor: colors.purple, marginHorizontal: 0 }]}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{busy ? t("ambient.composing") : t("ambient.compose")}</Text>}
            </PressableScale>
            {piece ? (
              <View style={{ gap: 6 }}>
                <Text style={{ color: colors.ink, fontWeight: "800" }}>{piece.title}</Text>
                <Text style={{ color: colors.muted }}>{piece.mood} · {piece.key} · {piece.bpm} BPM</Text>
                {piece.lyrics ? <Text style={{ color: colors.ink, fontStyle: "italic" }}>{t("ambient.lyrics")}: {piece.lyrics}</Text> : null}
                <PressableScale onPress={() => { if (musicOn) { stopMusic(); setMusicOn(false); } else { playMusic(piece); setMusicOn(true); } }} style={[styles.soundChip, { borderColor: colors.purple, alignSelf: "flex-start" }]}>
                  <Text style={{ color: colors.purple, fontWeight: "800" }}>{musicOn ? t("ambient.stopMusic") : t("ambient.playMusic")}</Text>
                </PressableScale>
              </View>
            ) : null}
            {notice ? <Text style={{ color: colors.muted }}>{notice}</Text> : null}
            {remaining !== null ? <Text style={{ color: colors.faint }}>{t("ambient.remaining", { count: remaining })}</Text> : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  quietBar: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  cardTitle: { fontSize: 16, fontWeight: "800" },
  modal: { flex: 1 },
  modalHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, marginBottom: 8 },
  modalTitle: { fontSize: 24, fontWeight: "800" },
  soundRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center", paddingHorizontal: 16, marginTop: 10 },
  soundChip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  primary: { marginHorizontal: 20, marginTop: 16, minHeight: 48, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  primaryText: { color: "#fff", fontWeight: "800" },
  orb: { width: 72, height: 72, borderRadius: 36, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  musicCard: { marginHorizontal: 18, marginTop: 18, borderWidth: 1, borderRadius: 18, padding: 14, gap: 10 },
  prompt: { borderWidth: 1, borderRadius: 14, minHeight: 44, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
});
