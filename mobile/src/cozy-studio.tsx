/**
 * Full-screen photorealistic Ambient Stay studio.
 * Tap the hero button to play or pause. Hold it to hum a melody.
 */
import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  Modal,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import * as DocumentPicker from "expo-document-picker";
import { EncodingType, readAsStringAsync } from "expo-file-system/legacy";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { appLocale, t, type CopyKey } from "./i18n";
import {
  clearStudioVocal,
  loadStudioVocal,
  loadImportStem,
  clearImportStem,
  setImportStem,
  setMasterFx,
  onAmbientEngine,
  playAmbient,
  playArrangement,
  setStudioBpm,
  setStudioPitch,
  setStudioVowel,
  setTrackMix,
  stopAmbient,
  stopAmbientAll,
  stopMusic,
} from "./ambient-audio";
import { RotaryKnob } from "./components/RotaryKnob";
import { StudioFader } from "./components/StudioFader";
import { HUM_HOLD_MS, createHumHold, humHoldLatch, humHoldLatchNow, humHoldMove, humHoldPressIn, humHoldRelease, humHoldTick, humOverlayPointerEvents, type HumHoldSnapshot } from "./hum-hold";
import { clearHumRequest, onMusicRuntime, setStudioOpen } from "./music-controller";
import { currentMusicPrefs, loadMusicPrefs, musicPrefsHydrated, saveMusicPrefs } from "./music-prefs-store";
import { shouldPlayRoomAmbience } from "./cold-start-audio";
import { copyrightBadge, inspiredPrompt, type ReferenceTrack } from "./reference-music";
import { clampImportStem, createImportStem, isImportableAudio, remixPromptForImport, type ImportStem } from "./import-stem";
import { renderArrangementWav } from "./studio-export";
import { DURATION_OPTIONS, STUDIO_PRESETS, VOCAL_STYLES } from "./studio-presets";
import { StudioTransport } from "./studio-transport";
import { abEngine, persistNeuralSongFields, type AbSide, type NeuralEngine } from "./neural-audio-model";
import {
  loadNeuralMaster,
  neuralFileExists,
  neuralMasterUri,
  onNeuralTransport,
  pauseNeuralMaster,
  playNeuralMaster,
  seekNeuralMaster,
  setNeuralLoop,
  stopNeuralPlayback,
  syncNeuralStems,
} from "./neural-audio-player";
import { clampVocalKnobs, vocalKnobsForPrompt, type VocalKnobs } from "./pitch-engine";
import { PhotoRoomStage } from "./photo-room-stage";
import { ROOM_PHOTOS } from "./room-photos";
import {
  MUSIC_GENRES,
  ROOM_IDS,
  ambientForRoom,
  completeMixer,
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
import { deleteSong, listSavedSongs, saveSong, syncSongsToBackend } from "./studio-library";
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
const HOLD_MS = HUM_HOLD_MS;

const ROOM_LABEL: Record<RoomId, CopyKey> = {
  fireplace: "ambient.room.fireplace",
  loft: "ambient.room.loft",
  lounge: "ambient.room.lounge",
  observatory: "ambient.room.observatory",
};
const TRACK_LABEL: Record<TrackId, CopyKey> = {
  voice: "ambient.track.voice",
  lead: "ambient.track.lead",
  ensemble: "ambient.track.ensemble",
  chords: "ambient.track.chords",
  bass: "ambient.track.bass",
  drums: "ambient.track.drums",
  harmony: "ambient.track.harmony",
  import: "ambient.track.import",
  ambience: "ambient.track.ambience",
  master: "ambient.track.master",
};
const MIXER_CHANNELS: TrackId[] = ["lead", "ensemble", "chords", "bass", "drums", "harmony", "import", "ambience", "master"];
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
  const holdState = useRef<HumHoldSnapshot>(createHumHold());
  const holding = useRef(false);
  const humming = useRef(false);
  const humArmed = useRef(false);
  const humStartedAt = useRef(0);
  const finishing = useRef(false);
  const prefsReady = useRef(false);
  const latched = useRef(false);
  const recordingLive = useRef(false);
  const sheetScroll = useRef<{ scrollToEnd: (opts?: { animated?: boolean }) => void } | null>(null);
  const previewPlayer = useRef<AudioPlayer | null>(null);
  const energyRef = useRef(0);
  const energyAt = useRef(0);
  const [room, setRoom] = useState<RoomId>("loft");
  const [roomAudio, setRoomAudio] = useState(false);
  const [knobs, setKnobs] = useState<VocalKnobs>(() => clampVocalKnobs(null));
  const [humElapsed, setHumElapsed] = useState(0);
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
  const [handsFree, setHandsFree] = useState(false);
  const [micPending, setMicPending] = useState(false);
  const [keyboardPad, setKeyboardPad] = useState(0);
  const [referenceQuery, setReferenceQuery] = useState("");
  const [references, setReferences] = useState<ReferenceTrack[]>([]);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [importStem, setImportStemState] = useState<ImportStem | null>(null);
  const [originalTake, setOriginalTake] = useState<MusicArrangement | null>(null);
  const [abSide, setAbSide] = useState<"original" | "remix">("remix");
  const [masterFx, setMasterFxState] = useState({ warmth: 0.28, low: 0, mid: 0, high: 0, space: 0.28, limiter: 0.86 });
  const [engineNote, setEngineNote] = useState("");
  const [engineDetail, setEngineDetail] = useState("");
  const [engine, setEngine] = useState<NeuralEngine>("studio");
  const [neuralUri, setNeuralUri] = useState<string | null>(null);
  const [neuralModelId, setNeuralModelId] = useState<string | null>(null);
  const [abNeural, setAbNeural] = useState<AbSide>("neural");
  const [instrumental, setInstrumental] = useState(false);
  const [vocalStyle, setVocalStyle] = useState("Warm Female");
  const [lyrics, setLyrics] = useState("");
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [durationMs, setDurationMs] = useState<15000 | 30000 | 60000 | 120000>(30000);
  const [renderMode, setRenderMode] = useState<"auto" | "neural" | "studio">("auto");
  const [loop, setLoop] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [transportDurationMs, setTransportDurationMs] = useState(30000);
  const [bpmDraft, setBpmDraft] = useState("");
  const [pillOpen, setPillOpen] = useState(false);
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
    setStudioOpen(true);
    prefsReady.current = false;
    setRoomAudio(false);
    stopAmbient();
    void loadMusicPrefs().then((prefs) => {
      setRoom(prefs.room);
      setRoomAudio(prefs.roomAmbienceEnabled);
      setKnobs(clampVocalKnobs({ ...prefs.vocal, aiAuto: prefs.aiPitchAuto }));
      setStudioPitch(prefs.vocal);
      if (shouldPlayRoomAmbience(true, prefs.roomAmbienceEnabled)) void playAmbient(ambientForRoom(prefs.room));
      else stopAmbient();
      if (prefs.lastArrangement) applyArrangement(prefs.lastArrangement);
      prefsReady.current = true;
    }).catch(() => { prefsReady.current = true; stopAmbient(); });
    void listSavedSongs().then(setLibrary).catch(() => setLibrary([]));
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") return;
      if (humming.current || humArmed.current) void finishHum().catch(() => undefined);
    });
    return () => {
      app.remove();
      prefsReady.current = false;
      setStudioOpen(false);
      stopNeuralPlayback();
      stopAmbientAll();
      void endHumSession(async () => {
        try { await stream.stopFileRecordingAsync(); } catch { /* already closed */ }
        try { stream.stop(); } catch { /* already stopped */ }
      }).catch(() => undefined);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible || !prefsReady.current || !musicPrefsHydrated()) return;
    if (shouldPlayRoomAmbience(true, roomAudio)) void playAmbient(ambientForRoom(room));
    else stopAmbient();
    void saveMusicPrefs({ room, roomAmbienceEnabled: roomAudio, ambienceVolume: roomAudio ? Math.max(0.04, currentMusicPrefs().ambienceVolume || 0.12) : 0 });
  }, [room, roomAudio, visible]);

  useEffect(() => onMusicRuntime((runtime) => {
    if (runtime.humRequested && visible) {
      clearHumRequest();
      holdState.current = humHoldPressIn(createHumHold(), Date.now() - HOLD_MS - 1);
      holding.current = true;
      humArmed.current = true;
      void startHum().catch(() => setNotice(t("ambient.needMic")));
    }
  }), [visible]);

  useEffect(() => {
    if (!hummingUi || !recordingLive.current) { setHumElapsed(0); return; }
    const timer = setInterval(() => setHumElapsed(Date.now() - humStartedAt.current), 100);
    return () => clearInterval(timer);
  }, [hummingUi]);

  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", (event) => {
      setKeyboardPad(event.endCoordinates.height);
    });
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setKeyboardPad(0));
    return () => { show.remove(); hide.remove(); };
  }, []);

  useEffect(() => onNeuralTransport((state) => {
    setPositionMs(state.positionMs);
    if (state.durationMs > 0) setTransportDurationMs(state.durationMs);
    if (engine === "neural") setPlaying(state.isPlaying);
  }), [engine]);

  useEffect(() => {
    if (engine !== "neural" || !playing) return;
    void syncNeuralStems({ mixer, importUri: importStem?.uri ?? null, vocalUri, playing: true });
  }, [engine, playing, mixer, importStem, vocalUri]);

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

  function applyArrangement(next: MusicArrangement) {
    const mixer = completeMixer(next.mixer);
    setArrangement({ ...next, mixer });
    setMixer(mixer);
    setGenre(next.genre);
    setStudioBpm(next.bpm);
    setSongActive(true);
    setDetected(`${next.key} · ${next.bpm} BPM · ${t(GENRE_LABEL[next.genre])}`);
    setBpmDraft(String(next.bpm));
    setOriginalTake((current) => current ?? next);
  }

  function patchKnobs(patch: Partial<VocalKnobs>) {
    setKnobs((current) => {
      const next = clampVocalKnobs({ ...current, ...patch });
      setStudioPitch(next);
      if (patch.formant !== undefined) setStudioVowel(next.vowel);
      void saveMusicPrefs({ vocal: next, aiPitchAuto: next.aiAuto });
      return next;
    });
  }

  function patchTrack(id: TrackId, patch: Partial<TrackMix>) {
    setMixer((current) => {
      const next = { ...current, [id]: { ...current[id], ...patch } };
      setTrackMix(id, patch);
      return next;
    });
  }

  async function playStudioSynth() {
    stopNeuralPlayback();
    playArrangement({ ...arrangement, mixer, genre, pitch: knobs });
    setStudioPitch(knobs);
    setEngine("studio");
    setPlaying(true);
    setSongActive(true);
  }

  async function playNeuralTrack(uri: string, trackId: string) {
    stopMusic();
    const loaded = await loadNeuralMaster({ trackId, uri, durationMs });
    if (!loaded) {
      await playStudioSynth();
      return;
    }
    setNeuralUri(loaded);
    setEngine("neural");
    setAbNeural("neural");
    setNeuralLoop(loop);
    await playNeuralMaster();
    await syncNeuralStems({ mixer, importUri: importStem?.uri ?? null, vocalUri, playing: true });
    setPlaying(true);
    setSongActive(true);
  }

  async function togglePlay() {
    if (playing) {
      if (engine === "neural") pauseNeuralMaster();
      stopMusic();
      setPlaying(false);
      if (roomAudio) void playAmbient(ambientForRoom(room));
      void saveMusicPrefs({ audioEnabled: false });
      return;
    }
    if (engine === "neural" && neuralUri) {
      await playNeuralTrack(neuralUri, arrangement.title);
      void saveMusicPrefs({ lastArrangement: { ...arrangement, mixer }, audioEnabled: true, vocal: knobs, aiPitchAuto: knobs.aiAuto });
      return;
    }
    await playStudioSynth();
    void saveMusicPrefs({ lastArrangement: { ...arrangement, mixer }, audioEnabled: true, vocal: knobs, aiPitchAuto: knobs.aiAuto });
  }

  async function startHum() {
    setMicPending(true);
    const started = await beginHumSession(async () => {
      const ok = await ensureHumMic();
      if (!ok) throw new Error("mic");
      chunks.current = [];
      try { stream.stop(); } catch { /* clear a leftover stream */ }
      await stream.start();
      try {
        await stream.startFileRecordingAsync({ format: "wav" });
      } catch (error) {
        try { stream.stop(); } catch { /* already stopped */ }
        throw error;
      }
      humming.current = true;
      recordingLive.current = true;
      humStartedAt.current = Date.now();
      setHummingUi(true);
      setHumPitch("");
      setHumElapsed(0);
    });
    setMicPending(false);
    if (!started) {
      humming.current = false;
      recordingLive.current = false;
      setHummingUi(false);
      if (holding.current || latched.current) setNotice(t("ambient.needMic"));
    }
  }

  async function finishHum() {
    if (finishing.current) return;
    finishing.current = true;
    humming.current = false;
    recordingLive.current = false;
    latched.current = false;
    setHandsFree(false);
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
      finishing.current = false;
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
      finishing.current = false;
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
      stopNeuralPlayback();
      setEngine("studio");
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
      stopNeuralPlayback();
      setEngine("studio");
      playArrangement(local);
      setPlaying(true);
      setNotice(t("ambient.musicFallback"));
    } finally {
      setBusy(false);
      finishing.current = false;
    }
  }

  function armHum() {
    if (!holding.current) return;
    const tick = humHoldTick(holdState.current, Date.now(), HOLD_MS);
    holdState.current = tick.state;
    if (!tick.startHum && holdState.current.phase !== "humming") return;
    humArmed.current = true;
    void startHum().catch(() => {
      humming.current = false;
      setHummingUi(false);
      setNotice(t("ambient.needMic"));
    });
  }

  function onHeroPressIn(x = 0, y = 0) {
    holding.current = true;
    finishing.current = false;
    holdState.current = humHoldPressIn(createHumHold(), Date.now(), x, y);
    holdTimer.current = setTimeout(armHum, HOLD_MS);
  }

  function onHeroMove(x: number, y: number) {
    holdState.current = humHoldMove(holdState.current, x, y);
    const latch = humHoldLatch(holdState.current, Date.now(), y);
    if (latch.latched) {
      holdState.current = latch.state;
      latched.current = true;
      setHandsFree(true);
    }
  }

  function onHeroPressOut() {
    if (latched.current || holdState.current.phase === "latched") {
      holding.current = false;
      return;
    }
    holding.current = false;
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    const released = humHoldRelease(holdState.current.phase === "pressing" && humArmed.current ? { ...holdState.current, phase: "humming" } : holdState.current, Date.now(), HOLD_MS);
    holdState.current = released.state;
    if (released.action === "latched") return;
    if (released.action === "hum-release" || humArmed.current || humming.current || hummingUi) {
      void finishHum().catch(() => setNotice(t("ambient.humTooShort")));
    } else if (released.action === "tap") {
      void togglePlay().catch(() => undefined);
    }
  }

  function toggleHandsFree() {
    if (latched.current || humming.current || hummingUi) {
      latched.current = false;
      setHandsFree(false);
      void finishHum().catch(() => setNotice(t("ambient.humTooShort")));
      return;
    }
    holdState.current = humHoldLatchNow(humHoldPressIn(createHumHold(), Date.now() - HOLD_MS - 1));
    holding.current = true;
    latched.current = true;
    humArmed.current = true;
    setHandsFree(true);
    void startHum().catch(() => setNotice(t("ambient.needMic")));
  }

  async function coproduce() {
    if (busy) return;
    setBusy(true);
    try {
      const prefs = currentMusicPrefs();
      const result = await presenceApi.coproduce({
        message: prompt.trim() || undefined,
        lang,
        genre,
        arrangement,
        durationMs,
        instrumental,
        lyrics: lyrics.trim() || undefined,
        vocalStyle: instrumental ? undefined : vocalStyle,
        renderMode,
        preferences: { favoriteMoods: prefs.favoriteMoods, favoriteInstruments: prefs.favoriteInstruments, favoriteStyles: prefs.favoriteStyles, disliked: prefs.disliked },
      });
      applyArrangement(result.arrangement);
      setOriginalTake((current) => current ?? arrangement);
      setAbSide("remix");
      setReply(result.reply);
      const neural = result.neural;
      const modelId = neural?.modelId || "music_v2_5";
      setNeuralModelId(modelId);
      setEngineDetail(neural?.detail ?? "");
      const nextKnobs = vocalKnobsForPrompt(prompt, knobs);
      setKnobs(nextKnobs);
      setStudioPitch(nextKnobs);
      if (neural?.audioBase64) {
        const trackId = `${result.arrangement.title}-${Date.now().toString(36)}`;
        const uri = await loadNeuralMaster({ trackId, audioBase64: neural.audioBase64, durationMs });
        if (uri) {
          stopMusic();
          setNeuralUri(uri);
          setEngine("neural");
          setAbNeural("neural");
          setEngineNote(`ElevenLabs · ${modelId}`);
          setNeuralLoop(loop);
          await playNeuralMaster();
          await syncNeuralStems({ mixer: completeMixer(result.arrangement.mixer), importUri: importStem?.uri ?? null, vocalUri, playing: true });
          setPlaying(true);
        } else {
          setEngine("studio");
          setEngineNote(t("ambient.engineStudio"));
          playArrangement({ ...result.arrangement, pitch: nextKnobs });
          setPlaying(true);
        }
      } else {
        stopNeuralPlayback();
        setNeuralUri(null);
        setEngine("studio");
        setEngineNote(t("ambient.engineStudio"));
        playArrangement({ ...result.arrangement, pitch: nextKnobs });
        setPlaying(true);
      }
      void saveMusicPrefs({ lastArrangement: result.arrangement, audioEnabled: true, vocal: nextKnobs });
    } catch {
      const local = localCoproduce(lang, prompt, arrangement);
      applyArrangement(local.arrangement);
      setReply(local.reply);
      const nextKnobs = vocalKnobsForPrompt(prompt, knobs);
      setKnobs(nextKnobs);
      stopNeuralPlayback();
      setEngine("studio");
      setNeuralUri(null);
      setEngineNote(t("ambient.engineStudio"));
      playArrangement({ ...local.arrangement, pitch: nextKnobs });
      setPlaying(true);
      setNotice(t("ambient.musicFallback"));
      void saveMusicPrefs({ lastArrangement: local.arrangement, audioEnabled: true, vocal: nextKnobs });
    } finally {
      setBusy(false);
    }
  }

  async function persist() {
    const saved = await saveSong({
      title: arrangement.title,
      arrangement: { ...arrangement, mixer },
      vocalUri,
      ...persistNeuralSongFields({ neuralUri, engine, modelId: neuralModelId }),
    });
    const rows = await listSavedSongs();
    setLibrary(rows);
    void syncSongsToBackend((songs) => presenceApi.saveMusicSongs(songs), rows).catch(() => undefined);
    setNotice(t("ambient.songSaved", { title: saved.title }));
  }

  function confirmDelete(song: SavedSong) {
    Alert.alert(t("ambient.deleteSong"), t("ambient.deleteSongConfirm"), [
      { text: t("app.cancel"), style: "cancel" },
      { text: t("ambient.deleteSong"), style: "destructive", onPress: () => void removeSong(song) },
    ]);
  }

  async function removeSong(song: SavedSong) {
    if (playing && arrangement.title === song.title) {
      stopMusic();
      setPlaying(false);
    }
    await deleteSong(song.id);
    void presenceApi.deleteMusicSong(song.id).catch(() => undefined);
    setLibrary(await listSavedSongs());
    setNotice(t("ambient.songDeleted", { title: song.title }));
  }

  async function searchReference() {
    const q = referenceQuery.trim();
    if (!q) return;
    try {
      const result = await presenceApi.musicReference(q);
      setReferences(result.tracks);
    } catch {
      setReferences([]);
      setNotice(t("ambient.musicFallback"));
    }
  }

  function togglePreview(track: ReferenceTrack) {
    try { previewPlayer.current?.pause(); previewPlayer.current?.remove(); } catch { /* already closed */ }
    if (previewId === track.trackId) {
      previewPlayer.current = null;
      setPreviewId(null);
      return;
    }
    const player = createAudioPlayer(track.previewUrl);
    previewPlayer.current = player;
    setPreviewId(track.trackId);
    try { player.play(); } catch { /* native player may already be released */ }
  }

  async function pickImport() {
    const picked = await DocumentPicker.getDocumentAsync({ type: ["audio/*"], copyToCacheDirectory: true, multiple: false });
    if (picked.canceled || !picked.assets?.[0]) return;
    const asset = picked.assets[0];
    if (!isImportableAudio(asset.name ?? asset.uri, asset.mimeType)) return;
    const stem = createImportStem(asset.uri, asset.name ?? "Imported audio");
    setImportStemState(stem);
    try {
      const base64 = await readAsStringAsync(asset.uri, { encoding: EncodingType.Base64 });
      loadImportStem(base64, { loop: stem.loop, speed: stem.speed, pitch: stem.pitch });
    } catch {
      setNotice(t("ambient.musicFallback"));
    }
  }

  async function remixImported() {
    if (!importStem) return;
    setPrompt(remixPromptForImport(importStem, prompt));
    await coproduce();
  }

  async function exportMix() {
    const wav = renderArrangementWav({ ...arrangement, mixer });
    const directory = new Directory(Paths.cache, "sophia-exports");
    if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
    const file = new File(directory, `${arrangement.title.replace(/[^\w.-]+/g, "_").slice(0, 40) || "mix"}.wav`);
    if (!file.exists) file.create({ overwrite: true, intermediates: true });
    await file.write(wav);
    if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: "audio/wav", dialogTitle: arrangement.title });
    setNotice(t("ambient.exported"));
  }

  async function exportMasterMp3() {
    const uri = neuralUri ?? neuralMasterUri();
    if (uri && await neuralFileExists(uri) && await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, { mimeType: "audio/mpeg", dialogTitle: arrangement.title });
      setNotice(t("ambient.exported"));
      return;
    }
    await exportMix();
  }

  function applyAb(side: "original" | "remix") {
    setAbSide(side);
    const next = side === "original" ? (originalTake ?? arrangement) : arrangement;
    applyArrangement(next);
    stopNeuralPlayback();
    setEngine("studio");
    playArrangement({ ...next, mixer: completeMixer(next.mixer), pitch: knobs });
    setPlaying(true);
  }

  async function applyNeuralAb(side: AbSide) {
    setAbNeural(side);
    const nextEngine = abEngine(side, Boolean(neuralUri));
    if (nextEngine === "neural" && neuralUri) {
      await playNeuralTrack(neuralUri, arrangement.title);
      return;
    }
    await playStudioSynth();
  }

  function close() {
    stopNeuralPlayback();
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
        <PhotoRoomStage room={room} energy={playing || hummingUi ? Math.max(energy, humLevel) : 0.12} active={visible} onRoomChange={setRoom} />
        <View pointerEvents="none" style={styles.vignette} />

        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <Pressable accessibilityLabel={t("ambient.close")} onPress={close} style={styles.glassBtn}>
            <Ionicons name="chevron-back" size={22} color="#F7F1E6" />
          </Pressable>
          {songActive && detected ? (
            <Pressable onPress={() => setPillOpen((open) => !open)} style={styles.pill} accessibilityLabel={t("ambient.bpmLock")}>
              <Text style={styles.pillText}>{detected}</Text>
            </Pressable>
          ) : <View />}
          <Pressable accessibilityLabel={t("ambient.options")} onPress={() => setSheetOpen(true)} style={styles.glassBtn}>
            <Ionicons name="options-outline" size={20} color="#F7F1E6" />
          </Pressable>
        </View>

        {micPending && !hummingUi ? (
          <View pointerEvents={humOverlayPointerEvents()} style={styles.humHint}>
            <Text style={styles.humTitle}>{t("ambient.humAllowMic")}</Text>
          </View>
        ) : null}
        {hummingUi ? (
          <View pointerEvents={humOverlayPointerEvents()} style={styles.humHint}>
            <Text style={styles.humTitle}>{handsFree ? t("ambient.handsFreeOn") : t("ambient.humListening")}</Text>
            <Text style={styles.humMeta}>{humPitch ? `${t("ambient.humPitch")} ${humPitch}` : t("ambient.humListen")} · {(humElapsed / 1000).toFixed(1)}s</Text>
            <View style={styles.levelTrack}><View style={[styles.levelFill, { width: `${Math.round(humLevel * 100)}%` }]} /></View>
          </View>
        ) : null}
        {pillOpen ? (
          <View style={styles.pillEditor}>
            <TextInput value={bpmDraft} onChangeText={setBpmDraft} keyboardType="number-pad" style={styles.bpmInput} />
            <Pressable onPress={() => {
              const bpm = Math.max(48, Math.min(150, Number(bpmDraft) || arrangement.bpm));
              setArrangement((current) => ({ ...current, bpm }));
              setStudioBpm(bpm);
              setDetected(`${arrangement.key} · ${bpm} BPM · ${t(GENRE_LABEL[genre])}`);
              setPillOpen(false);
            }}><Text style={styles.pillText}>BPM</Text></Pressable>
          </View>
        ) : null}

        {busy ? <ActivityIndicator color="#F7F1E6" style={styles.busy} /> : null}
        {notice && !hummingUi ? <Text style={styles.notice}>{notice}</Text> : null}

        <View style={[styles.heroWrap, { paddingBottom: Math.max(insets.bottom, 16) + 10 }]}>
          <Animated.View pointerEvents="none" style={[styles.halo, haloStyle]} />
          <View
            key="studio-hero-hold"
            accessibilityLabel={playing ? t("ambient.stopMusic") : t("ambient.playMusic")}
            onStartShouldSetResponder={() => true}
            onMoveShouldSetResponder={() => true}
            onResponderTerminationRequest={() => false}
            onResponderGrant={(event) => {
              if (latched.current) {
                toggleHandsFree();
                return;
              }
              onHeroPressIn(event.nativeEvent.pageX, event.nativeEvent.pageY);
            }}
            onResponderMove={(event) => onHeroMove(event.nativeEvent.pageX, event.nativeEvent.pageY)}
            onResponderRelease={onHeroPressOut}
            onResponderTerminate={() => { if (!latched.current && !holding.current) onHeroPressOut(); }}
            hitSlop={28}
            style={styles.heroHit}
          >
          <View style={styles.hero}>
            <Ionicons name={hummingUi ? "mic" : playing ? "pause" : "play"} size={30} color="#1A120C" />
          </View>
          </View>
          <Text style={styles.heroHint}>{hummingUi ? (handsFree ? t("ambient.handsFreeOn") : t("ambient.humRelease")) : t("ambient.heroHint")}</Text>
          <Pressable onPress={toggleHandsFree} style={styles.handsFree}>
            <Text style={styles.heroHint}>{handsFree ? t("ambient.handsFreeOn") : t("ambient.handsFree")}</Text>
          </Pressable>
        </View>

        {sheetOpen ? (
          <Pressable style={styles.scrim} onPress={() => setSheetOpen(false)} />
        ) : null}
        <Animated.View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }, sheetStyle]} pointerEvents={sheetOpen ? "auto" : "none"}>
          <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={Platform.OS === "android" ? 24 : 0}>
            <View style={styles.sheetHandle} />
            <ScrollView ref={sheetScroll as never} contentContainerStyle={{ paddingBottom: 18 + keyboardPad }} keyboardShouldPersistTaps="handled">
              <Text style={[styles.sheetLabel, { color: colors.muted }]}>{t("ambient.rooms")}</Text>
              <View style={styles.thumbs}>
                {ROOM_IDS.map((id) => (
                  <Pressable key={id} onPress={() => setRoom(id)} style={[styles.thumb, { borderColor: room === id ? colors.purple : "transparent" }]}>
                    <Image source={ROOM_PHOTOS[id]} style={styles.thumbImg} />
                    <Text style={[styles.thumbLabel, { color: colors.ink }]}>{t(ROOM_LABEL[id])}</Text>
                  </Pressable>
                ))}
              </View>

              <StudioTransport
                playing={playing}
                positionMs={engine === "neural" ? positionMs : 0}
                durationMs={engine === "neural" ? transportDurationMs : durationMs}
                loop={loop}
                seed={arrangement.title}
                engineLabel={engine === "neural" ? (engineNote || t("ambient.engineNeural")) : t("ambient.engineStudio")}
                loopLabel={t("ambient.loop")}
                exportMp3Label={t("ambient.exportMp3")}
                exportWavLabel={t("ambient.exportWavShort")}
                onToggle={() => void togglePlay()}
                onSeek={(ms) => { if (engine === "neural") void seekNeuralMaster(ms); }}
                onLoop={() => {
                  const next = !loop;
                  setLoop(next);
                  setNeuralLoop(next);
                }}
                onExportMp3={() => void exportMasterMp3()}
                onExportWav={() => void exportMix()}
              />

              <Text style={[styles.sheetLabel, { color: colors.muted }]}>{t("ambient.style")}</Text>
              <View style={styles.row}>
                {MUSIC_GENRES.map((id) => (
                  <Pressable key={id} onPress={() => setGenre(id)} style={[styles.chip, { borderColor: genre === id ? colors.purple : colors.line, backgroundColor: colors.paper }]}>
                    <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t(GENRE_LABEL[id])}</Text>
                  </Pressable>
                ))}
              </View>

              <Text style={[styles.sheetLabel, { color: colors.muted }]}>{t("ambient.voiceKnobs")}</Text>
              <View style={[styles.row, { alignItems: "center" }]}>
                <Switch
                  value={knobs.aiAuto}
                  onValueChange={(value) => {
                    const next = clampVocalKnobs({ ...knobs, aiAuto: value });
                    setKnobs(next);
                    setStudioPitch(next);
                    void saveMusicPrefs({ vocal: next, aiPitchAuto: value });
                  }}
                />
                <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("ambient.aiPitchAuto")}</Text>
              </View>
              <View style={styles.knobRow}>
                <RotaryKnob label={t("ambient.knob.vocalLevel")} value={knobs.vocalLevel} min={0} max={1} defaultValue={0.86} onChange={(vocalLevel) => patchKnobs({ vocalLevel })} format={(value) => `${Math.round(value * 100)}`} />
                <RotaryKnob label={t("ambient.knob.retune")} value={knobs.retuneMs} min={0} max={120} defaultValue={36} onChange={(retuneMs) => patchKnobs({ retuneMs, aiAuto: false })} format={(value) => `${Math.round(value)}ms`} />
                <RotaryKnob label={t("ambient.knob.flex")} value={knobs.flexTune} min={0} max={1} defaultValue={0.45} onChange={(flexTune) => patchKnobs({ flexTune, aiAuto: false })} />
                <RotaryKnob label={t("ambient.knob.formant")} value={knobs.formant} min={0} max={1} defaultValue={0.5} onChange={(formant) => patchKnobs({ formant, aiAuto: false })} />
                <RotaryKnob label={t("ambient.knob.spread")} value={knobs.harmonySpread} min={0} max={1} defaultValue={0.55} onChange={(harmonySpread) => patchKnobs({ harmonySpread })} />
                <RotaryKnob label={t("ambient.knob.vibrato")} value={knobs.vibrato} min={0} max={1} defaultValue={0.26} onChange={(vibrato) => patchKnobs({ vibrato })} />
                <RotaryKnob label={t("ambient.knob.space")} value={knobs.space} min={0} max={1} defaultValue={0.36} onChange={(space) => patchKnobs({ space })} />
              </View>

              <Text style={[styles.sheetLabel, { color: colors.muted }]}>{t("ambient.mixer")}</Text>
              <View style={[styles.row, { alignItems: "center" }]}>
                <Switch value={roomAudio} onValueChange={setRoomAudio} />
                <Text style={{ color: colors.muted, fontSize: 12, flex: 1 }}>{t("ambient.roomAudio")}</Text>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.faderRow}>
                {MIXER_CHANNELS.map((id) => (
                  <StudioFader
                    key={id}
                    label={t(TRACK_LABEL[id])}
                    value={mixer[id]?.volume ?? 0.7}
                    meter={id === "ambience" ? (roomAudio ? 0.35 : 0) : energy}
                    mute={Boolean(mixer[id]?.mute) || (id === "ambience" && !roomAudio)}
                    solo={Boolean(mixer[id]?.solo)}
                    onChange={(volume) => {
                      patchTrack(id, { volume });
                      if (id === "ambience") setRoomAudio(volume > 0.02);
                    }}
                    onMute={() => {
                      if (id === "ambience") setRoomAudio(roomAudio ? false : true);
                      else patchTrack(id, { mute: !mixer[id].mute });
                    }}
                    onSolo={() => patchTrack(id, { solo: !mixer[id].solo })}
                    ink={colors.ink}
                  />
                ))}
              </ScrollView>
              <View style={styles.row}>
                {(["ooh", "aah", "mmh"] as VocalVowel[]).map((vowel) => (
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
                ))}
              </View>

              <Text style={[styles.sheetLabel, { color: colors.muted }]}>{t("ambient.masterFx")}</Text>
              <View style={styles.knobRow}>
                <RotaryKnob label={t("ambient.masterWarmth")} value={masterFx.warmth} min={0} max={1} defaultValue={0.28} onChange={(warmth) => { const next = { ...masterFx, warmth }; setMasterFxState(next); setMasterFx(next); }} />
                <RotaryKnob label={t("ambient.masterLow")} value={masterFx.low} min={-8} max={8} defaultValue={0} onChange={(low) => { const next = { ...masterFx, low }; setMasterFxState(next); setMasterFx(next); }} />
                <RotaryKnob label={t("ambient.masterMid")} value={masterFx.mid} min={-8} max={8} defaultValue={0} onChange={(mid) => { const next = { ...masterFx, mid }; setMasterFxState(next); setMasterFx(next); }} />
                <RotaryKnob label={t("ambient.masterHigh")} value={masterFx.high} min={-8} max={8} defaultValue={0} onChange={(high) => { const next = { ...masterFx, high }; setMasterFxState(next); setMasterFx(next); }} />
                <RotaryKnob label={t("ambient.masterSpace")} value={masterFx.space} min={0} max={1} defaultValue={0.28} onChange={(space) => { const next = { ...masterFx, space }; setMasterFxState(next); setMasterFx(next); }} />
                <RotaryKnob label={t("ambient.masterLimiter")} value={masterFx.limiter} min={0} max={1} defaultValue={0.86} onChange={(limiter) => { const next = { ...masterFx, limiter }; setMasterFxState(next); setMasterFx(next); }} />
              </View>
              <View style={styles.row}>
                <Pressable onPress={() => {
                  if (neuralUri) void applyNeuralAb(abNeural === "neural" ? "studio" : "neural");
                  else applyAb(abSide === "original" ? "remix" : "original");
                }} style={[styles.chip, { borderColor: colors.purple }]}>
                  <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("ambient.abCompare")}: {neuralUri ? (abNeural === "neural" ? t("ambient.abNeural") : t("ambient.abStudio")) : (abSide === "original" ? t("ambient.abOriginal") : t("ambient.abRemix"))}</Text>
                </Pressable>
                <Pressable onPress={() => void exportMix()} style={[styles.chip, { borderColor: colors.line }]}>
                  <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("ambient.exportWav")}</Text>
                </Pressable>
              </View>

              <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                <Text style={{ color: colors.ink, fontWeight: "800" }}>{t("ambient.coproduce")}</Text>
                <Text style={[styles.sheetLabel, { color: colors.muted, paddingHorizontal: 0 }]}>{t("ambient.presets")}</Text>
                <View style={styles.row}>
                  {STUDIO_PRESETS.map((preset) => (
                    <Pressable
                      key={preset.id}
                      onPress={() => {
                        setPrompt(preset.prompt);
                        setGenre(preset.genre);
                        if (preset.instrumental) setInstrumental(true);
                      }}
                      style={[styles.chip, { borderColor: colors.line, backgroundColor: colors.paper }]}
                    >
                      <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t(preset.labelKey)}</Text>
                    </Pressable>
                  ))}
                </View>
                <View style={styles.row}>
                  <Pressable onPress={() => setInstrumental(false)} style={[styles.chip, { borderColor: !instrumental ? colors.purple : colors.line }]}>
                    <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("ambient.vocalsLyrics")}</Text>
                  </Pressable>
                  <Pressable onPress={() => setInstrumental(true)} style={[styles.chip, { borderColor: instrumental ? colors.purple : colors.line }]}>
                    <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("ambient.instrumental")}</Text>
                  </Pressable>
                </View>
                {!instrumental ? (
                  <View style={styles.row}>
                    {VOCAL_STYLES.map((style) => (
                      <Pressable key={style.id} onPress={() => setVocalStyle(style.value)} style={[styles.chip, { borderColor: vocalStyle === style.value ? colors.purple : colors.line }]}>
                        <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t(style.labelKey)}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                <View style={styles.row}>
                  {DURATION_OPTIONS.map((option) => (
                    <Pressable key={option.ms} onPress={() => setDurationMs(option.ms)} style={[styles.chip, { borderColor: durationMs === option.ms ? colors.purple : colors.line }]}>
                      <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t(option.labelKey)}</Text>
                    </Pressable>
                  ))}
                </View>
                <View style={styles.row}>
                  <Pressable onPress={() => setRenderMode("neural")} style={[styles.chip, { borderColor: renderMode !== "studio" ? colors.purple : colors.line }]}>
                    <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("ambient.renderNeural")}</Text>
                  </Pressable>
                  <Pressable onPress={() => setRenderMode("studio")} style={[styles.chip, { borderColor: renderMode === "studio" ? colors.purple : colors.line }]}>
                    <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("ambient.renderStudio")}</Text>
                  </Pressable>
                </View>
                <TextInput
                  value={prompt}
                  onChangeText={setPrompt}
                  onFocus={() => { setTimeout(() => sheetScroll.current?.scrollToEnd({ animated: true }), 80); }}
                  placeholder={t("ambient.coproducePlaceholder")}
                  placeholderTextColor={colors.faint}
                  style={[styles.prompt, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.bg }]}
                />
                <Pressable onPress={() => setLyricsOpen((open) => !open)}>
                  <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.lyricsEditor")}</Text>
                </Pressable>
                {lyricsOpen ? (
                  <TextInput
                    value={lyrics}
                    onChangeText={setLyrics}
                    multiline
                    onFocus={() => { setTimeout(() => sheetScroll.current?.scrollToEnd({ animated: true }), 80); }}
                    placeholder={t("ambient.lyricsPlaceholder")}
                    placeholderTextColor={colors.faint}
                    style={[styles.prompt, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.bg, minHeight: 96 }]}
                  />
                ) : null}
                {engineNote ? (
                  <View style={{ alignSelf: "flex-start", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.line }}>
                    <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "800" }}>{engineNote}</Text>
                  </View>
                ) : null}
                {engineDetail && engine !== "neural" ? <Text style={{ color: colors.muted, fontSize: 12 }}>{engineDetail}</Text> : null}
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
                      setNeuralUri(song.neuralUri ?? null);
                      setNeuralModelId(song.modelId ?? null);
                      if (song.vocalUri) void vocalFileBase64(song.vocalUri).then(loadStudioVocal).catch(() => undefined);
                      else clearStudioVocal();
                      if (song.neuralUri) {
                        void playNeuralTrack(song.neuralUri, song.id).then(() => {
                          setEngineNote(song.modelId ? `ElevenLabs · ${song.modelId}` : t("ambient.engineNeural"));
                        });
                      } else {
                        stopNeuralPlayback();
                        setEngine("studio");
                        playArrangement(song.arrangement);
                        setPlaying(true);
                      }
                    }}>
                      <Text style={{ color: colors.purple, fontWeight: "700" }}>{t("ambient.loadSong")}</Text>
                    </Pressable>
                    <Pressable onPress={() => confirmDelete(song)}>
                      <Text style={{ color: colors.muted, fontWeight: "700" }}>{t("ambient.deleteSong")}</Text>
                    </Pressable>
                  </View>
                ))}
              </View>

              <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                <Text style={{ color: colors.ink, fontWeight: "800" }}>{t("ambient.reference")}</Text>
                <TextInput
                  value={referenceQuery}
                  onChangeText={setReferenceQuery}
                  onFocus={() => { setTimeout(() => sheetScroll.current?.scrollToEnd({ animated: true }), 80); }}
                  placeholder={t("ambient.referencePlaceholder")}
                  placeholderTextColor={colors.faint}
                  style={[styles.prompt, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.bg }]}
                />
                <Pressable onPress={() => void searchReference()} style={[styles.primary, { backgroundColor: colors.purple }]}>
                  <Text style={{ color: "#fff", fontWeight: "800" }}>{t("ambient.referenceSearch")}</Text>
                </Pressable>
                {references.map((track) => {
                  const badge = copyrightBadge(track);
                  return (
                    <View key={track.trackId || track.previewUrl} style={{ gap: 4, paddingVertical: 6 }}>
                      <Text style={{ color: colors.ink, fontWeight: "800" }}>{track.title}</Text>
                      <Text style={{ color: colors.muted, fontSize: 12 }}>{badge.line}</Text>
                      <Text style={{ color: colors.purple, fontWeight: "800", fontSize: 11 }}>{t("ambient.copyrightBadge")}</Text>
                      <Text style={{ color: colors.muted, fontSize: 11 }}>{badge.notice}</Text>
                      {track.trackViewUrl ? <Text style={{ color: colors.purple, fontSize: 11 }}>{track.trackViewUrl}</Text> : null}
                      <View style={styles.row}>
                        <Pressable onPress={() => togglePreview(track)} style={[styles.chip, { borderColor: colors.line }]}>
                          <Text style={{ color: colors.ink }}>{previewId === track.trackId ? t("ambient.referencePause") : t("ambient.referencePlay")}</Text>
                        </Pressable>
                        <Pressable onPress={() => { setPrompt(inspiredPrompt(track)); void coproduce(); }} style={[styles.chip, { borderColor: colors.purple }]}>
                          <Text style={{ color: colors.purple, fontWeight: "700" }}>{t("ambient.inspiredBy")}</Text>
                        </Pressable>
                      </View>
                    </View>
                  );
                })}
              </View>

              <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                <Pressable onPress={() => void pickImport()} style={[styles.primary, { backgroundColor: colors.purple }]}>
                  <Text style={{ color: "#fff", fontWeight: "800" }}>{t("ambient.importAudio")}</Text>
                </Pressable>
                {importStem ? (
                  <View style={{ gap: 8 }}>
                    <Text style={{ color: colors.ink }}>{importStem.name}</Text>
                    <View style={styles.row}>
                      <Pressable onPress={() => {
                        const next = clampImportStem({ ...importStem, loop: !importStem.loop });
                        setImportStemState(next);
                        setImportStem({ loop: next.loop, speed: next.speed, pitch: next.pitch });
                      }} style={[styles.chip, { borderColor: colors.line }]}>
                        <Text style={{ color: colors.ink }}>{t("ambient.importLoop")}</Text>
                      </Pressable>
                      <Pressable onPress={() => {
                        const next = clampImportStem({ ...importStem, trimEnd: importStem.trimEnd > 0.7 ? 0.7 : 1 });
                        setImportStemState(next);
                      }} style={[styles.chip, { borderColor: colors.line }]}>
                        <Text style={{ color: colors.ink }}>{t("ambient.importTrim")}</Text>
                      </Pressable>
                    </View>
                    <RotaryKnob label={t("ambient.knob.retune")} value={importStem.pitch} min={-12} max={12} defaultValue={0} onChange={(pitch) => {
                      const next = clampImportStem({ ...importStem, pitch });
                      setImportStemState(next);
                      setImportStem({ loop: next.loop, speed: next.speed, pitch: next.pitch });
                    }} />
                    <Pressable onPress={() => void remixImported()} style={[styles.chip, { borderColor: colors.purple, alignSelf: "flex-start" }]}>
                      <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.coproduce")}</Text>
                    </Pressable>
                    <Pressable onPress={() => { clearImportStem(); setImportStemState(null); }}>
                      <Text style={{ color: colors.muted }}>{t("ambient.clearTake")}</Text>
                    </Pressable>
                  </View>
                ) : null}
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
  heroHit: { width: 112, height: 112, borderRadius: 56, alignItems: "center", justifyContent: "center" },
  hero: { width: 78, height: 78, borderRadius: 39, backgroundColor: "#F3E6D0", alignItems: "center", justifyContent: "center" },
  knobRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 12, marginTop: 8 },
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
  faderRow: { paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  handsFree: { marginTop: 6, paddingHorizontal: 12, paddingVertical: 6 },
  pillEditor: { position: "absolute", top: 72, alignSelf: "center", flexDirection: "row", gap: 8, alignItems: "center", backgroundColor: "rgba(10,8,12,0.72)", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14 },
  bpmInput: { minWidth: 56, color: "#F7F1E6", borderBottomWidth: 1, borderBottomColor: "rgba(247,241,230,0.4)", paddingVertical: 2 },
});
