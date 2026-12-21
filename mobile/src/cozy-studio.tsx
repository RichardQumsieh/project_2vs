/**
 * Live 3D cozy rooms plus the multi-track music and voice studio.
 * High-frequency meters stay in refs; React only updates on user actions.
 */
import { Ionicons } from "@expo/vector-icons";
import { useAudioRecorder } from "expo-audio";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { appLocale, t, type CopyKey } from "./i18n";
import {
  clearStudioVocal,
  loadStudioVocal,
  onAmbientEngine,
  playAmbient,
  playArrangement,
  playStudioPad,
  setStudioBpm,
  setStudioSection,
  setStudioVocalFx,
  setTrackMix,
  stopAmbientAll,
} from "./ambient-audio";
import { CozyRoomStage } from "./cozy-room-stage";
import {
  MUSIC_SCALES,
  ROOM_IDS,
  SECTION_IDS,
  TRACK_IDS,
  ambientForRoom,
  defaultMixer,
  isMusicArrangement,
  localCoproduce,
  scaleNotes,
  type MusicArrangement,
  type MusicGenre,
  type MusicScale,
  type RoomId,
  type SavedSong,
  type TrackId,
  type TrackMix,
  type VocalFx,
} from "./music-model";
import { presenceApi } from "./presence-api";
import { listSavedSongs, renameSong, saveSong } from "./studio-library";
import { STUDIO_RECORD_OPTIONS, startStudioTake, stopStudioTake, studioMeterLevel, vocalFileBase64 } from "./studio-mic";
import { useColors } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const lang = appLocale() === "ar" ? "ar" : "en";

const ROOM_LABEL: Record<RoomId, CopyKey> = {
  fireplace: "ambient.room.fireplace",
  loft: "ambient.room.loft",
  lounge: "ambient.room.lounge",
  observatory: "ambient.room.observatory",
};
const TRACK_LABEL: Record<TrackId, CopyKey> = {
  voice: "ambient.track.voice",
  lead: "ambient.track.lead",
  chords: "ambient.track.chords",
  bass: "ambient.track.bass",
  drums: "ambient.track.drums",
  ambience: "ambient.track.ambience",
};
const SECTION_LABEL: Record<(typeof SECTION_IDS)[number], CopyKey> = {
  intro: "ambient.section.intro",
  verse: "ambient.section.verse",
  chorus: "ambient.section.chorus",
  bridge: "ambient.section.bridge",
  outro: "ambient.section.outro",
};
const SCALE_LABEL: Record<MusicScale, CopyKey> = {
  major: "ambient.scale.major",
  minor: "ambient.scale.minor",
  dorian: "ambient.scale.dorian",
  cinematic: "ambient.scale.cinematic",
  pentatonic: "ambient.scale.pentatonic",
};
const FX: VocalFx[] = ["clean", "warmth", "hall", "doubler"];
const FX_LABEL: Record<VocalFx, CopyKey> = {
  clean: "ambient.fx.clean",
  warmth: "ambient.fx.warmth",
  hall: "ambient.fx.hall",
  doubler: "ambient.fx.doubler",
};

export function CozyStudio({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const recorder = useAudioRecorder(STUDIO_RECORD_OPTIONS);
  const energyRef = useRef(0);
  const voiceRef = useRef(0);
  const [room, setRoom] = useState<RoomId>("fireplace");
  const [pulse, setPulse] = useState(true);
  const [genre, setGenre] = useState<MusicGenre>("modern");
  const [arrangement, setArrangement] = useState<MusicArrangement>(() => localCoproduce(lang, "").arrangement);
  const [mixer, setMixer] = useState<Record<TrackId, TrackMix>>(defaultMixer);
  const [playing, setPlaying] = useState(false);
  const [section, setSection] = useState(0);
  const [recording, setRecording] = useState(false);
  const [vocalUri, setVocalUri] = useState<string | null>(null);
  const [vocalLevel, setVocalLevel] = useState(0);
  const [fx, setFx] = useState<VocalFx>("warmth");
  const [prompt, setPrompt] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [library, setLibrary] = useState<SavedSong[]>([]);
  const [notice, setNotice] = useState("");
  const [lyrics, setLyrics] = useState("");
  const drawer = useSharedValue(0);

  useEffect(() => {
    drawer.value = withTiming(visible ? 1 : 0, { duration: 280, easing: EASE });
  }, [visible, drawer]);
  const sheet = useAnimatedStyle(() => ({ opacity: drawer.value, transform: [{ translateY: (1 - drawer.value) * 18 }] }));

  useEffect(() => {
    if (!visible) return;
    void playAmbient(ambientForRoom(room));
    void listSavedSongs().then(setLibrary).catch(() => setLibrary([]));
    return () => stopAmbientAll();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    void playAmbient(ambientForRoom(room));
  }, [room, visible]);

  useEffect(() => onAmbientEngine((payload) => {
    if (payload.type === "energy" && typeof payload.value === "number") energyRef.current = payload.value;
    if (payload.type === "section" && typeof payload.lyrics === "string") setLyrics(payload.lyrics);
  }), []);

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      const level = studioMeterLevel(recorder);
      voiceRef.current = level;
      setVocalLevel(level);
    }, 120);
    return () => clearInterval(timer);
  }, [recording, recorder]);

  const pads = useMemo(() => scaleNotes(arrangement.key, arrangement.scale, 4), [arrangement.key, arrangement.scale]);

  function applyArrangement(next: MusicArrangement) {
    setArrangement(next);
    setMixer(next.mixer ?? defaultMixer());
    setGenre(next.genre);
    setStudioBpm(next.bpm);
  }

  function patchTrack(id: TrackId, patch: Partial<TrackMix>) {
    setMixer((current) => {
      const next = { ...current, [id]: { ...current[id], ...patch } };
      setTrackMix(id, patch);
      return next;
    });
  }

  async function togglePlay() {
    if (playing) {
      stopAmbientAll();
      setPlaying(false);
      void playAmbient(ambientForRoom(room));
      return;
    }
    playArrangement({ ...arrangement, mixer, genre });
    setPlaying(true);
  }

  async function recordTake() {
    try {
      await startStudioTake(recorder);
      setRecording(true);
    } catch {
      setNotice(t("ambient.needMic"));
    }
  }

  async function finishTake() {
    const uri = await stopStudioTake(recorder);
    setRecording(false);
    voiceRef.current = 0;
    setVocalLevel(0);
    if (!uri) return;
    setVocalUri(uri);
    try {
      loadStudioVocal(await vocalFileBase64(uri));
    } catch {
      setNotice(t("ambient.musicFallback"));
    }
  }

  function clearTake() {
    setVocalUri(null);
    clearStudioVocal();
  }

  async function coproduce() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await presenceApi.coproduce({ message: prompt.trim() || undefined, lang, genre, arrangement });
      applyArrangement(result.arrangement);
      setReply(result.reply);
      setRemaining(result.remainingToday);
      playArrangement(result.arrangement);
      setPlaying(true);
    } catch {
      const local = localCoproduce(lang, prompt, arrangement);
      applyArrangement(local.arrangement);
      setReply(local.reply);
      playArrangement(local.arrangement);
      setPlaying(true);
      setNotice(t("ambient.musicFallback"));
    } finally {
      setBusy(false);
    }
  }

  async function persist() {
    const saved = await saveSong({ title: arrangement.title, arrangement: { ...arrangement, mixer }, vocalUri });
    setLibrary(await listSavedSongs());
    setNotice(t("ambient.songSaved", { title: saved.title }));
  }

  function close() {
    stopAmbientAll();
    setPlaying(false);
    onClose();
  }

  if (!visible) return null;

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={close}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior="padding">
        <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 16, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={{ color: colors.ink, fontSize: 20, fontWeight: "800" }}>{t("ambient.studioTitle")}</Text>
          <Pressable accessibilityLabel={t("ambient.close")} onPress={close}><Ionicons name="close" size={24} color={colors.ink} /></Pressable>
        </View>
        <Text style={{ color: colors.muted, paddingHorizontal: 16, marginBottom: 6 }}>{t("ambient.studioHint")}</Text>
        <View style={{ height: 280 }}>
          <CozyRoomStage room={room} active={visible} pulse={pulse} energyRef={energyRef} voiceRef={voiceRef} />
        </View>
        {lyrics ? <Text style={{ color: colors.ink, textAlign: "center", paddingHorizontal: 16, fontStyle: "italic" }}>{lyrics}</Text> : null}
        <Animated.View style={[{ flex: 1 }, sheet]}>
          <ScrollView contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 16 }} keyboardShouldPersistTaps="handled">
            <Text style={[styles.label, { color: colors.muted }]}>{t("ambient.rooms")}</Text>
            <View style={styles.row}>
              {ROOM_IDS.map((id) => (
                <Pressable key={id} onPress={() => setRoom(id)} style={[styles.chip, { borderColor: room === id ? colors.purple : colors.line, backgroundColor: colors.paper }]}>
                  <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t(ROOM_LABEL[id])}</Text>
                </Pressable>
              ))}
            </View>
            <View style={[styles.row, { justifyContent: "space-between", paddingHorizontal: 16 }]}>
              <Text style={{ color: colors.ink }}>{t("ambient.pulseLights")}</Text>
              <Switch value={pulse} onValueChange={setPulse} trackColor={{ true: colors.purple, false: colors.line }} />
            </View>

            <View style={styles.row}>
              {(["classical", "modern"] as MusicGenre[]).map((id) => (
                <Pressable key={id} onPress={() => { setGenre(id); applyArrangement(localCoproduce(lang, id === "classical" ? "classical nocturne" : "modern beat", arrangement).arrangement); }} style={[styles.chip, { borderColor: genre === id ? colors.purple : colors.line }]}>
                  <Text style={{ color: colors.ink, fontWeight: "700" }}>{id === "classical" ? t("ambient.genre.classical") : t("ambient.genre.modern")}</Text>
                </Pressable>
              ))}
              <Pressable onPress={() => void togglePlay()} style={[styles.chip, { borderColor: colors.purple, backgroundColor: colors.purple }]}>
                <Text style={{ color: "#fff", fontWeight: "800" }}>{playing ? t("ambient.stopMusic") : t("ambient.playMusic")}</Text>
              </Pressable>
            </View>

            <Text style={[styles.label, { color: colors.muted }]}>{t("ambient.tempo")} · {arrangement.bpm}</Text>
            <View style={styles.row}>
              {[55, 68, 86, 100, 120, 140].map((bpm) => (
                <Pressable key={bpm} onPress={() => { setArrangement((cur) => ({ ...cur, bpm })); setStudioBpm(bpm); }} style={[styles.chip, { borderColor: arrangement.bpm === bpm ? colors.purple : colors.line }]}>
                  <Text style={{ color: colors.ink, fontSize: 12 }}>{bpm}</Text>
                </Pressable>
              ))}
            </View>

            <Text style={[styles.label, { color: colors.muted }]}>{t("ambient.keyScale")}</Text>
            <View style={styles.row}>
              {MUSIC_SCALES.map((scale) => (
                <Pressable key={scale} onPress={() => setArrangement((cur) => ({ ...cur, scale }))} style={[styles.chip, { borderColor: arrangement.scale === scale ? colors.purple : colors.line }]}>
                  <Text style={{ color: colors.ink, fontSize: 12 }}>{t(SCALE_LABEL[scale])}</Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.row}>
              {SECTION_IDS.map((id, index) => (
                <Pressable key={id} onPress={() => { setSection(index); setStudioSection(index); }} style={[styles.chip, { borderColor: section === index ? colors.purple : colors.line }]}>
                  <Text style={{ color: colors.ink, fontSize: 12 }}>{t(SECTION_LABEL[id])}</Text>
                </Pressable>
              ))}
            </View>

            {TRACK_IDS.map((id) => (
              <View key={id} style={[styles.track, { borderColor: colors.line, backgroundColor: colors.paper }]}>
                <Text style={{ color: colors.ink, fontWeight: "800", width: 78 }}>{t(TRACK_LABEL[id])}</Text>
                <Pressable onPress={() => patchTrack(id, { mute: !mixer[id].mute })} style={[styles.mini, { borderColor: mixer[id].mute ? colors.purple : colors.line }]}><Text style={{ color: colors.ink }}>{t("ambient.mute")}</Text></Pressable>
                <Pressable onPress={() => patchTrack(id, { solo: !mixer[id].solo })} style={[styles.mini, { borderColor: mixer[id].solo ? colors.purple : colors.line }]}><Text style={{ color: colors.ink }}>{t("ambient.solo")}</Text></Pressable>
                {[0.25, 0.5, 0.75, 1].map((step) => (
                  <Pressable key={step} onPress={() => patchTrack(id, { volume: step })} style={[styles.mini, { borderColor: Math.abs(mixer[id].volume - step) < 0.05 ? colors.purple : colors.line }]}>
                    <Text style={{ color: colors.ink, fontSize: 11 }}>{Math.round(step * 100)}</Text>
                  </Pressable>
                ))}
                <Pressable onPress={() => patchTrack(id, { pan: mixer[id].pan > 0 ? -0.4 : mixer[id].pan < 0 ? 0 : 0.4 })} style={[styles.mini, { borderColor: colors.line }]}>
                  <Text style={{ color: colors.ink, fontSize: 11 }}>{t("ambient.pan")}</Text>
                </Pressable>
                <Pressable onPress={() => patchTrack(id, { reverb: mixer[id].reverb > 0.3 ? 0.1 : 0.45 })} style={[styles.mini, { borderColor: colors.line }]}>
                  <Text style={{ color: colors.ink, fontSize: 11 }}>{t("ambient.reverb")}</Text>
                </Pressable>
              </View>
            ))}

            <Text style={[styles.label, { color: colors.muted }]}>{t("ambient.vocalLevel")}</Text>
            <View style={[styles.meter, { backgroundColor: colors.line }]}><View style={{ width: `${Math.round(vocalLevel * 100)}%`, height: 8, backgroundColor: colors.purple, borderRadius: 8 }} /></View>
            <View style={styles.row}>
              <Pressable onPress={() => recording ? void finishTake() : void recordTake()} style={[styles.chip, { borderColor: colors.purple }]}>
                <Text style={{ color: colors.purple, fontWeight: "800" }}>{recording ? t("ambient.stopRecord") : vocalUri ? t("ambient.overdub") : t("ambient.record")}</Text>
              </Pressable>
              <Pressable onPress={clearTake} style={[styles.chip, { borderColor: colors.line }]}><Text style={{ color: colors.ink }}>{t("ambient.clearTake")}</Text></Pressable>
              {FX.map((id) => (
                <Pressable key={id} onPress={() => { setFx(id); setStudioVocalFx(id); }} style={[styles.chip, { borderColor: fx === id ? colors.purple : colors.line }]}>
                  <Text style={{ color: colors.ink, fontSize: 12 }}>{t(FX_LABEL[id])}</Text>
                </Pressable>
              ))}
            </View>

            <Text style={[styles.label, { color: colors.muted }]}>{t("ambient.pads")}</Text>
            <View style={styles.row}>
              {pads.map((note) => (
                <Pressable key={note} onPress={() => playStudioPad(note, arrangement.kit.lead)} style={[styles.pad, { backgroundColor: colors.lilac, borderColor: colors.line }]}>
                  <Text style={{ color: colors.ink, fontWeight: "800" }}>{note}</Text>
                </Pressable>
              ))}
            </View>

            <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Text style={{ color: colors.ink, fontWeight: "800" }}>{t("ambient.coproduce")}</Text>
              <TextInput
                value={prompt}
                onChangeText={setPrompt}
                placeholder={t("ambient.coproducePlaceholder")}
                placeholderTextColor={colors.faint}
                style={[styles.prompt, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.bg }]}
              />
              <Pressable onPress={() => void coproduce()} style={[styles.primary, { backgroundColor: colors.purple }]}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: "#fff", fontWeight: "800" }}>{t("ambient.coproduceSend")}</Text>}
              </Pressable>
              {reply ? <Text style={{ color: colors.ink }}>{reply}</Text> : null}
              {remaining !== null ? <Text style={{ color: colors.faint }}>{t("ambient.coproduceLeft", { count: remaining })}</Text> : null}
            </View>

            <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Text style={{ color: colors.ink, fontWeight: "800" }}>{t("ambient.library")}</Text>
              <Pressable onPress={() => void persist()} style={[styles.chip, { borderColor: colors.purple, alignSelf: "flex-start" }]}>
                <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.saveSong")}</Text>
              </Pressable>
              {library.length === 0 ? <Text style={{ color: colors.muted }}>{t("ambient.emptyLibrary")}</Text> : library.map((song) => (
                <View key={song.id} style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                  <Text style={{ color: colors.ink, flex: 1 }}>{song.title}</Text>
                  <Pressable onPress={() => { if (isMusicArrangement(song.arrangement)) { applyArrangement(song.arrangement); setVocalUri(song.vocalUri); playArrangement(song.arrangement); setPlaying(true); } }}>
                    <Text style={{ color: colors.purple, fontWeight: "700" }}>{t("ambient.loadSong")}</Text>
                  </Pressable>
                  <Pressable onPress={() => void renameSong(song.id, song.title + " ·").then(() => listSavedSongs().then(setLibrary))}>
                    <Text style={{ color: colors.muted }}>{t("ambient.renameSong")}</Text>
                  </Pressable>
                </View>
              ))}
            </View>
            {notice ? <Text style={{ color: colors.muted, paddingHorizontal: 16 }}>{notice}</Text> : null}
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  label: { paddingHorizontal: 16, marginTop: 10, fontSize: 12, fontWeight: "700" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, marginTop: 8 },
  chip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  mini: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 5 },
  track: { marginHorizontal: 16, marginTop: 8, borderWidth: 1, borderRadius: 14, padding: 8, flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" },
  meter: { marginHorizontal: 16, marginTop: 6, height: 8, borderRadius: 8, overflow: "hidden" },
  pad: { borderWidth: 1, borderRadius: 12, minWidth: 52, minHeight: 44, alignItems: "center", justifyContent: "center" },
  card: { marginHorizontal: 16, marginTop: 14, borderWidth: 1, borderRadius: 16, padding: 12, gap: 8 },
  prompt: { borderWidth: 1, borderRadius: 12, minHeight: 44, paddingHorizontal: 12, paddingVertical: 8 },
  primary: { minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
});
