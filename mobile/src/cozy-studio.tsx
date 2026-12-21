/**
 * Full-screen photorealistic Ambient Stay studio.
 * Tap the hero button to play or pause. Hold it to hum a melody.
 */
import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  AppState,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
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
  setStudioBpm,
  setStudioVowel,
  setTrackMix,
  stopAmbientAll,
} from "./ambient-audio";
import { PhotoRoomStage } from "./photo-room-stage";
import { ROOM_PHOTOS } from "./room-photos";
import {
  MUSIC_GENRES,
  ROOM_IDS,
  TRACK_IDS,
  ambientForRoom,
  defaultMixer,
  isMusicArrangement,
  localCoproduce,
  type MusicArrangement,
  type MusicGenre,
  type RoomId,
  type SavedSong,
  type TrackId,
  type TrackMix,
  type VocalVowel,
} from "./music-model";
import { localHumArrangement } from "./music-harmony";
import { presenceApi } from "./presence-api";
import { listSavedSongs, saveSong } from "./studio-library";
import { vocalFileBase64 } from "./studio-mic";
import {
  HUM_STREAM_RATE,
  analyzeHumFile,
  analyzeHumPcm,
  ensureHumMic,
  liveHumMeter,
  mergeHumChunks,
  useAudioStream,
  beginHumSession,
  endHumSession,
  humTakeIsUsable,
} from "./hum-capture";
import { decodePcmBuffer } from "./wav-pcm";
import { formatKeyMatch } from "./key-detect";
import { midiToNoteName } from "./hum-melody";
import { useColors } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const lang = appLocale() === "ar" ? "ar" : "en";
const HOLD_MS = 250;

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
  harmony: "ambient.track.harmony",
  ambience: "ambient.track.ambience",
};
const GENRE_LABEL: Record<MusicGenre, CopyKey> = {
  classical: "ambient.genre.classical",
  cinematic: "ambient.genre.cinematic",
  modern: "ambient.genre.modern",
  acoustic: "ambient.genre.acoustic",
  synth: "ambient.genre.synth",
};

export function CozyStudio({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const chunks = useRef<Float32Array[]>([]);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holding = useRef(false);
  const humming = useRef(false);
  const humArmed = useRef(false);
  const humStartedAt = useRef(0);
  const energyRef = useRef(0);
  const energyAt = useRef(0);
  const [room, setRoom] = useState<RoomId>("fireplace");
  const [genre, setGenre] = useState<MusicGenre>("classical");
  const [arrangement, setArrangement] = useState<MusicArrangement>(() => localCoproduce(lang, "", null).arrangement);
  const [mixer, setMixer] = useState<Record<TrackId, TrackMix>>(defaultMixer);
  const [playing, setPlaying] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [hummingUi, setHummingUi] = useState(false);
  const [humLevel, setHumLevel] = useState(0);
  const [humPitch, setHumPitch] = useState("");
  const [detected, setDetected] = useState("");
  const [songActive, setSongActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [reply, setReply] = useState("");
  const [library, setLibrary] = useState<SavedSong[]>([]);
  const [notice, setNotice] = useState("");
  const [energy, setEnergy] = useState(0);
  const [vocalUri, setVocalUri] = useState<string | null>(null);
  const sheet = useSharedValue(0);
  const halo = useSharedValue(0);

  const { stream } = useAudioStream({
    sampleRate: HUM_STREAM_RATE,
    channels: 1,
    encoding: "int16",
    onBuffer: (buffer) => {
      if (!humming.current) return;
      const pcm = decodePcmBuffer(buffer.data, "int16", buffer.channels);
      chunks.current.push(pcm);
      const live = liveHumMeter(buffer.data, "int16", buffer.sampleRate, buffer.channels);
      setHumLevel(live.level);
      setHumPitch(live.voiced ? midiToNoteName(live.midi) : "");
    },
  });

  useEffect(() => {
    sheet.value = withTiming(sheetOpen ? 1 : 0, { duration: 280, easing: EASE });
  }, [sheetOpen, sheet]);
  useEffect(() => {
    halo.value = withTiming(hummingUi ? 1 : 0, { duration: 220, easing: EASE });
  }, [hummingUi, halo]);

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - sheet.value) * 420 }],
    opacity: sheet.value,
  }));
  const haloStyle = useAnimatedStyle(() => ({
    opacity: 0.18 + halo.value * 0.55 + humLevel * 0.25,
    transform: [{ scale: 1 + halo.value * 0.18 + humLevel * 0.22 }],
  }));

  useEffect(() => {
    if (!visible) return;
    void playAmbient(ambientForRoom(room));
    void listSavedSongs().then(setLibrary).catch(() => setLibrary([]));
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") return;
      if (humming.current || humArmed.current) void finishHum().catch(() => undefined);
    });
    return () => {
      app.remove();
      stopAmbientAll();
      void endHumSession(async () => {
        try { await stream.stopFileRecordingAsync(); } catch { /* already closed */ }
        try { stream.stop(); } catch { /* already stopped */ }
      }).catch(() => undefined);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    void playAmbient(ambientForRoom(room));
  }, [room, visible]);

  useEffect(() => onAmbientEngine((payload) => {
    if (payload.type === "energy" && typeof payload.value === "number") {
      energyRef.current = payload.value;
      const now = Date.now();
      if (now - energyAt.current > 180) {
        energyAt.current = now;
        setEnergy(payload.value);
      }
    }
  }), []);

  function completeMixer(mixer?: Partial<Record<TrackId, TrackMix>>) {
    const base = defaultMixer();
    const next = { ...base };
    for (const id of TRACK_IDS) {
      if (mixer?.[id]) next[id] = { ...base[id], ...mixer[id] };
    }
    return next;
  }

  function applyArrangement(next: MusicArrangement) {
    const mixer = completeMixer(next.mixer);
    setArrangement({ ...next, mixer });
    setMixer(mixer);
    setGenre(next.genre);
    setStudioBpm(next.bpm);
    setSongActive(true);
    setDetected(`${next.key} · ${next.bpm} BPM · ${t(GENRE_LABEL[next.genre])}`);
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
    setSongActive(true);
  }

  async function startHum() {
    const started = await beginHumSession(async () => {
      const ok = await ensureHumMic();
      if (!ok) throw new Error("mic");
      chunks.current = [];
      humming.current = true;
      humStartedAt.current = Date.now();
      setHummingUi(true);
      setHumPitch("");
      try { stream.stop(); } catch { /* clear a leftover stream */ }
      await stream.start();
      try {
        await stream.startFileRecordingAsync({ format: "wav" });
      } catch (error) {
        try { stream.stop(); } catch { /* already stopped */ }
        throw error;
      }
    });
    if (!started) {
      humming.current = false;
      setHummingUi(false);
      if (holding.current) setNotice(t("ambient.needMic"));
    }
  }

  async function finishHum() {
    humming.current = false;
    setHummingUi(false);
    setHumLevel(0);
    let uri: string | null = null;
    humArmed.current = false;
    await endHumSession(async () => {
      try {
        const recorded = await stream.stopFileRecordingAsync();
        uri = recorded.uri;
      } catch { /* file recording may already be closed */ }
      try { stream.stop(); } catch { /* already stopped */ }
    });

    const pcm = mergeHumChunks(chunks.current);
    chunks.current = [];
    const durationMs = Date.now() - humStartedAt.current;
    if (!humTakeIsUsable(durationMs, pcm.length)) {
      setNotice(t("ambient.humTooShort"));
      return;
    }
    let analyzed = analyzeHumPcm(pcm, HUM_STREAM_RATE);
    if (analyzed.notes.length === 0 && uri) {
      try {
        const fromFile = await analyzeHumFile(uri);
        analyzed = { ...fromFile.analysis, key: fromFile.key };
      } catch { /* keep pcm analysis */ }
    }
    if (!analyzed || analyzed.notes.length === 0) {
      setNotice(t("ambient.humTooShort"));
      return;
    }

    const match = formatKeyMatch(analyzed.key);
    setDetected(`${analyzed.key.label} · ${analyzed.bpm} BPM · ${t(GENRE_LABEL[genre])}`);
    setNotice(match);
    setBusy(true);
    try {
      if (uri) {
        setVocalUri(uri);
        loadStudioVocal(await vocalFileBase64(uri));
      }
      const result = await presenceApi.humToMusic({
        melody: analyzed.notes.map((note) => ({
          midi: note.midi,
          startBeat: note.startBeat,
          durationBeats: note.durationBeats,
          velocity: note.velocity,
        })),
        key: analyzed.key.tonic,
        scale: analyzed.key.scale,
        bpm: analyzed.bpm,
        genre,
        room,
        lang,
      });
      applyArrangement(result.arrangement);
      setReply(result.reply);
      playArrangement(result.arrangement);
      setPlaying(true);
    } catch {
      const local = localHumArrangement({
        melody: analyzed.notes.map((note) => ({
          midi: note.midi,
          startBeat: note.startBeat,
          durationBeats: note.durationBeats,
          velocity: note.velocity,
        })),
        key: analyzed.key.tonic,
        scale: analyzed.key.scale,
        bpm: analyzed.bpm,
        genre,
        lang,
      });
      applyArrangement(local);
      playArrangement(local);
      setPlaying(true);
      setNotice(t("ambient.musicFallback"));
    } finally {
      setBusy(false);
    }
  }

  function onHeroPressIn() {
    holding.current = true;
    holdTimer.current = setTimeout(() => {
      if (!holding.current) return;
      humArmed.current = true;
      void startHum().catch(() => {
        humming.current = false;
        setHummingUi(false);
        setNotice(t("ambient.needMic"));
      });
    }, HOLD_MS);
  }

  function onHeroPressOut() {
    holding.current = false;
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    if (humArmed.current || humming.current || hummingUi) void finishHum().catch(() => setNotice(t("ambient.humTooShort")));
    else void togglePlay().catch(() => undefined);
  }

  async function coproduce() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await presenceApi.coproduce({ message: prompt.trim() || undefined, lang, genre, arrangement });
      applyArrangement(result.arrangement);
      setReply(result.reply);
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
    setSheetOpen(false);
    onClose();
  }

  if (!visible) return null;

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={close} statusBarTranslucent presentationStyle="fullScreen">
      <View style={styles.root}>
        <StatusBar barStyle="light-content" />
        <PhotoRoomStage room={room} energy={playing || hummingUi ? Math.max(energy, humLevel) : 0.12} active={visible} />
        <View pointerEvents="none" style={styles.vignette} />

        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <Pressable accessibilityLabel={t("ambient.close")} onPress={close} style={styles.glassBtn}>
            <Ionicons name="chevron-back" size={22} color="#F7F1E6" />
          </Pressable>
          {songActive && detected ? (
            <View style={styles.pill}><Text style={styles.pillText}>{detected}</Text></View>
          ) : <View />}
          <Pressable accessibilityLabel={t("ambient.options")} onPress={() => setSheetOpen(true)} style={styles.glassBtn}>
            <Ionicons name="options-outline" size={20} color="#F7F1E6" />
          </Pressable>
        </View>

        {hummingUi ? (
          <View style={styles.humHint}>
            <Text style={styles.humTitle}>{t("ambient.humHold")}</Text>
            <Text style={styles.humMeta}>{humPitch ? `${t("ambient.humPitch")} ${humPitch}` : t("ambient.humListen")}</Text>
            <View style={styles.levelTrack}><View style={[styles.levelFill, { width: `${Math.round(humLevel * 100)}%` }]} /></View>
          </View>
        ) : null}

        {busy ? <ActivityIndicator color="#F7F1E6" style={styles.busy} /> : null}
        {notice && !hummingUi ? <Text style={styles.notice}>{notice}</Text> : null}

        <View style={[styles.heroWrap, { paddingBottom: Math.max(insets.bottom, 16) + 10 }]}>
          <Animated.View style={[styles.halo, haloStyle]} />
          <Pressable
            accessibilityLabel={playing ? t("ambient.stopMusic") : t("ambient.playMusic")}
            onPressIn={onHeroPressIn}
            onPressOut={onHeroPressOut}
            style={styles.hero}
          >
            <Ionicons name={hummingUi ? "mic" : playing ? "pause" : "play"} size={30} color="#1A120C" />
          </Pressable>
          <Text style={styles.heroHint}>{hummingUi ? t("ambient.humRelease") : t("ambient.heroHint")}</Text>
        </View>

        {sheetOpen ? (
          <Pressable style={styles.scrim} onPress={() => setSheetOpen(false)} />
        ) : null}
        <Animated.View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }, sheetStyle]} pointerEvents={sheetOpen ? "auto" : "none"}>
          <KeyboardAvoidingView behavior="padding">
            <View style={styles.sheetHandle} />
            <ScrollView contentContainerStyle={{ paddingBottom: 18 }} keyboardShouldPersistTaps="handled">
              <Text style={[styles.sheetLabel, { color: colors.muted }]}>{t("ambient.rooms")}</Text>
              <View style={styles.thumbs}>
                {ROOM_IDS.map((id) => (
                  <Pressable key={id} onPress={() => setRoom(id)} style={[styles.thumb, { borderColor: room === id ? colors.purple : "transparent" }]}>
                    <Image source={ROOM_PHOTOS[id]} style={styles.thumbImg} />
                    <Text style={[styles.thumbLabel, { color: colors.ink }]}>{t(ROOM_LABEL[id])}</Text>
                  </Pressable>
                ))}
              </View>

              <Text style={[styles.sheetLabel, { color: colors.muted }]}>{t("ambient.style")}</Text>
              <View style={styles.row}>
                {MUSIC_GENRES.map((id) => (
                  <Pressable key={id} onPress={() => setGenre(id)} style={[styles.chip, { borderColor: genre === id ? colors.purple : colors.line, backgroundColor: colors.paper }]}>
                    <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t(GENRE_LABEL[id])}</Text>
                  </Pressable>
                ))}
              </View>

              <Text style={[styles.sheetLabel, { color: colors.muted }]}>{t("ambient.mixer")}</Text>
              {TRACK_IDS.map((id) => (
                <View key={id} style={[styles.track, { borderColor: colors.line, backgroundColor: colors.paper }]}>
                  <Text style={{ color: colors.ink, fontWeight: "800", width: 86 }}>{t(TRACK_LABEL[id])}</Text>
                  <Pressable onPress={() => patchTrack(id, { mute: !mixer[id].mute })} style={[styles.mini, { borderColor: mixer[id].mute ? colors.purple : colors.line }]}>
                    <Text style={{ color: colors.ink }}>{t("ambient.mute")}</Text>
                  </Pressable>
                  <Pressable onPress={() => patchTrack(id, { solo: !mixer[id].solo })} style={[styles.mini, { borderColor: mixer[id].solo ? colors.purple : colors.line }]}>
                    <Text style={{ color: colors.ink }}>{t("ambient.solo")}</Text>
                  </Pressable>
                  {[0.25, 0.5, 0.75, 1].map((step) => (
                    <Pressable key={step} onPress={() => patchTrack(id, { volume: step })} style={[styles.mini, { borderColor: Math.abs(mixer[id].volume - step) < 0.05 ? colors.purple : colors.line }]}>
                      <Text style={{ color: colors.ink, fontSize: 11 }}>{Math.round(step * 100)}</Text>
                    </Pressable>
                  ))}
                  <Pressable onPress={() => patchTrack(id, { reverb: mixer[id].reverb > 0.3 ? 0.1 : 0.45 })} style={[styles.mini, { borderColor: colors.line }]}>
                    <Text style={{ color: colors.ink, fontSize: 11 }}>{t("ambient.reverb")}</Text>
                  </Pressable>
                  {id === "harmony" ? (["ooh", "aah", "mmh"] as VocalVowel[]).map((vowel) => (
                    <Pressable
                      key={vowel}
                      onPress={() => {
                        setArrangement((current) => ({ ...current, vowel }));
                        setStudioVowel(vowel);
                      }}
                      style={[styles.mini, { borderColor: (arrangement.vowel ?? "ooh") === vowel ? colors.purple : colors.line }]}
                    >
                      <Text style={{ color: colors.ink, fontSize: 11 }}>{t(vowel === "aah" ? "ambient.vowel.aah" : vowel === "mmh" ? "ambient.vowel.mmh" : "ambient.vowel.ooh")}</Text>
                    </Pressable>
                  )) : null}
                </View>
              ))}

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
              </View>

              <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                <Text style={{ color: colors.ink, fontWeight: "800" }}>{t("ambient.library")}</Text>
                <Pressable onPress={() => void persist()} style={[styles.chip, { borderColor: colors.purple, alignSelf: "flex-start" }]}>
                  <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.saveSong")}</Text>
                </Pressable>
                {library.length === 0 ? <Text style={{ color: colors.muted }}>{t("ambient.emptyLibrary")}</Text> : library.map((song) => (
                  <View key={song.id} style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                    <Text style={{ color: colors.ink, flex: 1 }}>{song.title}</Text>
                    <Pressable onPress={() => {
                      if (!isMusicArrangement(song.arrangement)) return;
                      applyArrangement(song.arrangement);
                      setVocalUri(song.vocalUri);
                      if (song.vocalUri) void vocalFileBase64(song.vocalUri).then(loadStudioVocal).catch(() => undefined);
                      else clearStudioVocal();
                      playArrangement(song.arrangement);
                      setPlaying(true);
                    }}>
                      <Text style={{ color: colors.purple, fontWeight: "700" }}>{t("ambient.loadSong")}</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#07060A" },
  vignette: { ...StyleSheet.absoluteFill, backgroundColor: "transparent", borderWidth: 0 },
  topBar: { position: "absolute", left: 14, right: 14, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  glassBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(10,8,12,0.38)" },
  pill: { maxWidth: "68%", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: "rgba(10,8,12,0.4)" },
  pillText: { color: "#F7F1E6", fontSize: 12, fontWeight: "700" },
  humHint: { position: "absolute", left: 28, right: 28, bottom: 168, alignItems: "center", gap: 6 },
  humTitle: { color: "#F7F1E6", fontSize: 16, fontWeight: "700" },
  humMeta: { color: "rgba(247,241,230,0.78)", fontSize: 13 },
  levelTrack: { width: 160, height: 4, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.18)", overflow: "hidden" },
  levelFill: { height: 4, backgroundColor: "#F0C27A" },
  busy: { position: "absolute", alignSelf: "center", top: "46%" },
  notice: { position: "absolute", left: 24, right: 24, bottom: 148, textAlign: "center", color: "rgba(247,241,230,0.86)", fontSize: 12 },
  heroWrap: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center" },
  halo: { position: "absolute", bottom: 52, width: 108, height: 108, borderRadius: 54, backgroundColor: "rgba(240,194,122,0.55)" },
  hero: { width: 78, height: 78, borderRadius: 39, backgroundColor: "#F3E6D0", alignItems: "center", justifyContent: "center" },
  heroHint: { marginTop: 10, color: "rgba(247,241,230,0.78)", fontSize: 12 },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.28)" },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "74%", borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: "rgba(18,16,22,0.94)", paddingHorizontal: 8, paddingTop: 8 },
  sheetHandle: { alignSelf: "center", width: 42, height: 4, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.22)", marginBottom: 8 },
  sheetLabel: { paddingHorizontal: 12, marginTop: 10, fontSize: 12, fontWeight: "700" },
  thumbs: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 12, marginTop: 8 },
  thumb: { width: "47%", borderWidth: 2, borderRadius: 14, overflow: "hidden" },
  thumbImg: { width: "100%", height: 92 },
  thumbLabel: { paddingHorizontal: 8, paddingVertical: 6, fontSize: 12, fontWeight: "700" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 12, marginTop: 8 },
  chip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  mini: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 5 },
  track: { marginHorizontal: 12, marginTop: 8, borderWidth: 1, borderRadius: 14, padding: 8, flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" },
  card: { marginHorizontal: 12, marginTop: 14, borderWidth: 1, borderRadius: 16, padding: 12, gap: 8 },
  prompt: { borderWidth: 1, borderRadius: 12, minHeight: 44, paddingHorizontal: 12, paddingVertical: 8 },
  primary: { minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
});
