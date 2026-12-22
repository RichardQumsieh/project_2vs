/**
 * Full-screen photorealistic Music Studio.
 * Center-bottom button only hums. Tap the room to play or pause. Swipe to change rooms.
 */
import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Modal,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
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
  setImportStem,
  setMasterFx,
  onAmbientEngine,
  playArrangement,
  setStudioBpm,
  setStudioPitch,
  setStudioVowel,
  setTrackMix,
  stopAmbient,
  stopAmbientAll,
  stopMusic,
} from "./ambient-audio";
import { HUM_HOLD_MS, createHumHold, humHoldLatch, humHoldLatchNow, humHoldMove, humHoldPressIn, humHoldRelease, humHoldTick, humOverlayPointerEvents, type HumHoldSnapshot } from "./hum-hold";
import { clearHumRequest, onMusicRuntime, setStudioOpen } from "./music-controller";
import { currentMusicPrefs, loadMusicPrefs, saveMusicPrefs } from "./music-prefs-store";
import { createImportStem } from "./import-stem";
import { renderArrangementWav } from "./studio-export";
import { persistNeuralSongFields, type NeuralEngine } from "./neural-audio-model";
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
import {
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
import { listSavedSongs, saveSong, syncSongsToBackend } from "./studio-library";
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
import { StudioCreateWizard } from "./studio-create-wizard";
import { StudioImportFlow } from "./studio-import-flow";
import { StudioLibraryFlow } from "./studio-library-flow";
import { StudioSearchFlow } from "./studio-search-flow";
import { StudioMixerFlow } from "./studio-mixer-flow";
import type { CreateSongDraft } from "./studio-create-prompt";
import type { DeviceAudioTrack } from "./device-library";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const lang = appLocale() === "ar" ? "ar" : "en";
const HOLD_MS = HUM_HOLD_MS;

const GENRE_LABEL: Record<MusicGenre, CopyKey> = {
  classical: "ambient.genre.classical",
  cinematic: "ambient.genre.cinematic",
  modern: "ambient.genre.modern",
  acoustic: "ambient.genre.acoustic",
  synth: "ambient.genre.synth",
};

type Flow = "none" | "create" | "import" | "generations" | "library" | "search" | "mixer";

export function CozyStudio({ visible, onClose }: { visible: boolean; onClose: () => void }) {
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
  const devicePlayer = useRef<AudioPlayer | null>(null);
  const energyRef = useRef(0);
  const energyAt = useRef(0);
  const [room, setRoom] = useState<RoomId>("loft");
  const [knobs, setKnobs] = useState<VocalKnobs>(() => clampVocalKnobs(null));
  const [humElapsed, setHumElapsed] = useState(0);
  const [genre, setGenre] = useState<MusicGenre>("classical");
  const [arrangement, setArrangement] = useState<MusicArrangement>(() => localCoproduce(lang, "", null).arrangement);
  const [mixer, setMixer] = useState<Record<TrackId, TrackMix>>(defaultMixer);
  const [playing, setPlaying] = useState(false);
  const [flow, setFlow] = useState<Flow>("none");
  const [hummingUi, setHummingUi] = useState(false);
  const [humLevel, setHumLevel] = useState(0);
  const [humPitch, setHumPitch] = useState("");
  const [detected, setDetected] = useState("");
  const [songActive, setSongActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [energy, setEnergy] = useState(0);
  const [vocalUri, setVocalUri] = useState<string | null>(null);
  const [handsFree, setHandsFree] = useState(false);
  const [micPending, setMicPending] = useState(false);
  const [importStem, setImportStemState] = useState<ReturnType<typeof createImportStem> | null>(null);
  const [masterFx, setMasterFxState] = useState({ warmth: 0.28, low: 0, mid: 0, high: 0, space: 0.28, limiter: 0.86 });
  const [engineNote, setEngineNote] = useState("");
  const [engine, setEngine] = useState<NeuralEngine>("studio");
  const [neuralUri, setNeuralUri] = useState<string | null>(null);
  const [neuralModelId, setNeuralModelId] = useState<string | null>(null);
  const [durationMs, setDurationMs] = useState<15000 | 30000 | 60000 | 120000>(30000);
  const [loop, setLoop] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [transportDurationMs, setTransportDurationMs] = useState(30000);
  const [bpmDraft, setBpmDraft] = useState("");
  const [pillOpen, setPillOpen] = useState(false);
  const [glyph, setGlyph] = useState<"play" | "pause" | null>(null);
  const halo = useSharedValue(0);
  const glyphOpacity = useSharedValue(0);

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
    halo.value = withTiming(hummingUi ? 1 : 0, { duration: 220, easing: EASE });
  }, [hummingUi, halo]);
  useEffect(() => {
    glyphOpacity.value = withTiming(glyph ? 1 : 0, { duration: 220, easing: EASE });
  }, [glyph, glyphOpacity]);

  const haloStyle = useAnimatedStyle(() => ({
    opacity: 0.18 + halo.value * 0.55 + humLevel * 0.25,
    transform: [{ scale: 1 + halo.value * 0.18 + humLevel * 0.22 }],
  }));
  const glyphStyle = useAnimatedStyle(() => ({ opacity: glyphOpacity.value }));

  useEffect(() => {
    if (!visible) return;
    setStudioOpen(true);
    prefsReady.current = false;
    stopAmbient();
    void loadMusicPrefs().then((prefs) => {
      setRoom(prefs.room);
      setKnobs(clampVocalKnobs({ ...prefs.vocal, aiAuto: prefs.aiPitchAuto }));
      setStudioPitch(prefs.vocal);
      stopAmbient();
      if (prefs.lastArrangement) applyArrangement(prefs.lastArrangement);
      prefsReady.current = true;
    }).catch(() => { prefsReady.current = true; stopAmbient(); });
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
      try { devicePlayer.current?.pause(); devicePlayer.current?.remove(); } catch { /* closed */ }
      void endHumSession(async () => {
        try { await stream.stopFileRecordingAsync(); } catch { /* already closed */ }
        try { stream.stop(); } catch { /* already stopped */ }
      }).catch(() => undefined);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible || !prefsReady.current) return;
    stopAmbient();
    void saveMusicPrefs({ room, roomAmbienceEnabled: false, ambienceVolume: 0 });
  }, [room, visible]);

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
    if (!hummingUi) { setHumElapsed(0); return; }
    const timer = setInterval(() => setHumElapsed(Date.now() - humStartedAt.current), 100);
    return () => clearInterval(timer);
  }, [hummingUi]);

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
    const nextMixer = completeMixer(next.mixer);
    setArrangement({ ...next, mixer: nextMixer });
    setMixer(nextMixer);
    setGenre(next.genre);
    setStudioBpm(next.bpm);
    setSongActive(true);
    setDetected(`${next.key} · ${next.bpm} BPM · ${t(GENRE_LABEL[next.genre])}`);
    setBpmDraft(String(next.bpm));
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

  function flashGlyph(nextPlaying: boolean) {
    setGlyph(nextPlaying ? "play" : "pause");
    setTimeout(() => setGlyph(null), 720);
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
    setNeuralLoop(loop);
    await playNeuralMaster();
    await syncNeuralStems({ mixer, importUri: importStem?.uri ?? null, vocalUri, playing: true });
    setPlaying(true);
    setSongActive(true);
  }

  async function togglePlay() {
    if (humming.current || hummingUi) return;
    if (playing) {
      if (engine === "neural") pauseNeuralMaster();
      stopMusic();
      try { devicePlayer.current?.pause(); } catch { /* closed */ }
      setPlaying(false);
      flashGlyph(false);
      void saveMusicPrefs({ audioEnabled: false });
      return;
    }
    if (engine === "neural" && neuralUri) {
      await playNeuralTrack(neuralUri, arrangement.title);
      flashGlyph(true);
      void saveMusicPrefs({ lastArrangement: { ...arrangement, mixer }, audioEnabled: true, vocal: knobs, aiPitchAuto: knobs.aiAuto });
      return;
    }
    await playStudioSynth();
    flashGlyph(true);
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
    const takeMs = Date.now() - humStartedAt.current;
    if (!humTakeIsUsable(takeMs, pcm.length)) {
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

  function onHumPressIn(x = 0, y = 0) {
    holding.current = true;
    finishing.current = false;
    holdState.current = humHoldPressIn(createHumHold(), Date.now(), x, y);
    holdTimer.current = setTimeout(armHum, HOLD_MS);
  }

  function onHumMove(x: number, y: number) {
    holdState.current = humHoldMove(holdState.current, x, y);
    const latch = humHoldLatch(holdState.current, Date.now(), y);
    if (latch.latched) {
      holdState.current = latch.state;
      latched.current = true;
      setHandsFree(true);
    }
  }

  function onHumPressOut() {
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

  async function generateFromDraft(draft: CreateSongDraft, prompt: string) {
    if (busy) return;
    setBusy(true);
    setDurationMs(draft.durationMs);
    setGenre(draft.genre);
    try {
      const prefs = currentMusicPrefs();
      const result = await presenceApi.coproduce({
        message: prompt,
        lang,
        genre: draft.genre,
        arrangement,
        durationMs: draft.durationMs,
        instrumental: draft.instrumental,
        lyrics: draft.lyrics.trim() || undefined,
        vocalStyle: draft.instrumental ? undefined : draft.vocalStyle,
        renderMode: "neural",
        preferences: { favoriteMoods: prefs.favoriteMoods, favoriteInstruments: prefs.favoriteInstruments, favoriteStyles: prefs.favoriteStyles, disliked: prefs.disliked },
      });
      applyArrangement(result.arrangement);
      const neural = result.neural;
      const modelId = neural?.modelId || "music_v2_5";
      setNeuralModelId(modelId);
      const nextKnobs = vocalKnobsForPrompt(prompt, knobs);
      setKnobs(nextKnobs);
      setStudioPitch(nextKnobs);
      if (neural?.audioBase64) {
        const trackId = `${result.arrangement.title}-${Date.now().toString(36)}`;
        const uri = await loadNeuralMaster({ trackId, audioBase64: neural.audioBase64, durationMs: draft.durationMs });
        if (uri) {
          stopMusic();
          setNeuralUri(uri);
          setEngine("neural");
          setEngineNote(`ElevenLabs · ${modelId}`);
          setNeuralLoop(loop);
          await playNeuralMaster();
          await syncNeuralStems({ mixer: completeMixer(result.arrangement.mixer), importUri: importStem?.uri ?? null, vocalUri, playing: true });
          setPlaying(true);
          await saveSong({
            title: result.arrangement.title,
            arrangement: result.arrangement,
            vocalUri,
            neuralUri: uri,
            engine: "neural",
            modelId,
          });
        } else {
          setEngine("studio");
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
      setFlow("none");
    } catch {
      const local = localCoproduce(lang, prompt, arrangement);
      applyArrangement(local.arrangement);
      stopNeuralPlayback();
      setEngine("studio");
      playArrangement(local.arrangement);
      setPlaying(true);
      setNotice(t("ambient.musicFallback"));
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
    void syncSongsToBackend((songs) => presenceApi.saveMusicSongs(songs), rows).catch(() => undefined);
    setNotice(t("ambient.songSaved", { title: saved.title }));
  }

  async function playSaved(song: SavedSong) {
    if (!isMusicArrangement(song.arrangement)) return;
    applyArrangement(song.arrangement);
    setVocalUri(song.vocalUri);
    setNeuralUri(song.neuralUri ?? null);
    setNeuralModelId(song.modelId ?? null);
    if (song.vocalUri) void vocalFileBase64(song.vocalUri).then(loadStudioVocal).catch(() => undefined);
    else clearStudioVocal();
    if (song.neuralUri) {
      await playNeuralTrack(song.neuralUri, song.id);
      setEngineNote(song.modelId ? `ElevenLabs · ${song.modelId}` : t("ambient.engineNeural"));
    } else {
      stopNeuralPlayback();
      setEngine("studio");
      playArrangement(song.arrangement);
      setPlaying(true);
    }
    setFlow("none");
  }

  function playDevice(track: DeviceAudioTrack) {
    try { devicePlayer.current?.pause(); devicePlayer.current?.remove(); } catch { /* closed */ }
    stopNeuralPlayback();
    stopMusic();
    const player = createAudioPlayer(track.uri);
    devicePlayer.current = player;
    try { player.play(); } catch { /* native player may already be released */ }
    setEngine("studio");
    setPlaying(true);
    setSongActive(true);
    setDetected(track.title);
    setFlow("none");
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

  function close() {
    stopNeuralPlayback();
    stopAmbientAll();
    setPlaying(false);
    setFlow("none");
    onClose();
  }

  if (!visible) return null;

  const actions: Array<{ id: Flow; icon: keyof typeof Ionicons.glyphMap; label: CopyKey }> = [
    { id: "create", icon: "add-circle-outline", label: "studio.create" },
    { id: "import", icon: "cloud-upload-outline", label: "studio.import" },
    { id: "generations", icon: "sparkles-outline", label: "studio.generations" },
    { id: "library", icon: "library-outline", label: "studio.library" },
    { id: "search", icon: "search-outline", label: "studio.search" },
    { id: "mixer", icon: "options-outline", label: "studio.mixer" },
  ];

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={close} statusBarTranslucent presentationStyle="fullScreen">
      <GestureHandlerRootView style={styles.root}>
        <StatusBar barStyle="light-content" />
        <PhotoRoomStage
          room={room}
          energy={playing || hummingUi ? Math.max(energy, humLevel) : 0.12}
          active={visible}
          onRoomChange={setRoom}
          onSceneTap={() => { if (flow === "none") void togglePlay(); }}
        />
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
          <Pressable accessibilityLabel={t("ambient.saveSong")} onPress={() => void persist()} style={styles.glassBtn}>
            <Ionicons name="bookmark-outline" size={18} color="#F7F1E6" />
          </Pressable>
        </View>

        {glyph ? (
          <Animated.View pointerEvents="none" style={[styles.glyph, glyphStyle]}>
            <Ionicons name={glyph === "play" ? "play" : "pause"} size={34} color="#F7F1E6" />
          </Animated.View>
        ) : null}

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

        <View style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <View style={styles.actionRow}>
            {actions.map((action) => (
              <Pressable key={action.id} onPress={() => setFlow(action.id)} style={styles.actionBtn} accessibilityLabel={t(action.label)}>
                <Ionicons name={action.icon} size={18} color="#F7F1E6" />
                <Text style={styles.actionLabel}>{t(action.label)}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.heroWrap}>
            <Animated.View pointerEvents="none" style={[styles.halo, haloStyle]} />
            <View
              key="studio-hum-hold"
              accessibilityLabel={t("ambient.humHold")}
              onStartShouldSetResponder={() => true}
              onMoveShouldSetResponder={() => true}
              onResponderTerminationRequest={() => false}
              onResponderGrant={(event) => {
                if (latched.current) {
                  toggleHandsFree();
                  return;
                }
                onHumPressIn(event.nativeEvent.pageX, event.nativeEvent.pageY);
              }}
              onResponderMove={(event) => onHumMove(event.nativeEvent.pageX, event.nativeEvent.pageY)}
              onResponderRelease={onHumPressOut}
              onResponderTerminate={() => { if (!latched.current) onHumPressOut(); }}
              hitSlop={28}
              style={styles.heroHit}
            >
              <View style={styles.hero}>
                <Ionicons name="mic" size={30} color="#1A120C" />
              </View>
            </View>
            <Text style={styles.heroHint}>{hummingUi ? (handsFree ? t("ambient.handsFreeOn") : t("ambient.humRelease")) : t("studio.humHint")}</Text>
            <Pressable onPress={toggleHandsFree} style={styles.handsFree}>
              <Text style={styles.heroHint}>{handsFree ? t("ambient.handsFreeOn") : t("ambient.handsFree")}</Text>
            </Pressable>
          </View>
        </View>

        <StudioCreateWizard visible={flow === "create"} busy={busy} lang={lang} onClose={() => setFlow("none")} onGenerate={generateFromDraft} />
        <StudioImportFlow
          visible={flow === "import"}
          onClose={() => setFlow("none")}
          onUseStem={(uri, name) => {
            const stem = createImportStem(uri, name);
            setImportStemState(stem);
            void readAsStringAsync(uri, { encoding: EncodingType.Base64 }).then((base64) => {
              loadImportStem(base64, { loop: stem.loop, speed: stem.speed, pitch: stem.pitch });
              setImportStem({ loop: stem.loop, speed: stem.speed, pitch: stem.pitch });
            }).catch(() => setNotice(t("ambient.musicFallback")));
            setFlow("none");
          }}
          onMakeSong={async ({ notes, key, bpm, melody }) => {
            const contour = melody.slice(0, 24).map((note) => `${note.midi}@${note.startBeat.toFixed(2)}`).join(" ");
            const prompt = `Original commercial song following my recorded melody. Key ${key}, ${bpm} BPM. Melody MIDI: ${contour || "follow the take contour"}. ${notes}`.trim();
            await generateFromDraft({
              idea: prompt,
              genre,
              mood: "Intimate",
              era: "Modern polished",
              instrumental: false,
              vocalStyle: "Warm Female",
              lyrics: "",
              durationMs,
              bpm: String(bpm),
              key,
            }, prompt);
          }}
        />
        <StudioLibraryFlow visible={flow === "generations"} mode="generations" onClose={() => setFlow("none")} onPlaySong={(song) => void playSaved(song)} onPlayDevice={playDevice} />
        <StudioLibraryFlow visible={flow === "library"} mode="library" onClose={() => setFlow("none")} onPlaySong={(song) => void playSaved(song)} onPlayDevice={playDevice} />
        <StudioSearchFlow
          visible={flow === "search"}
          onClose={() => setFlow("none")}
          onInspired={(track) => {
            setFlow("create");
            void generateFromDraft({
              idea: `Compose a brand-new original piece inspired by the mood of ${track.artist} — ${track.title}. Do not copy the melody.`,
              genre: "cinematic",
              mood: "Epic",
              era: "Modern polished",
              instrumental: true,
              vocalStyle: "Warm Female",
              lyrics: "",
              durationMs: 30000,
              bpm: "",
              key: "",
            }, `Compose a brand-new original piece inspired by the mood of ${track.artist} — ${track.title}. Do not copy the melody.`);
          }}
        />
        <StudioMixerFlow
          visible={flow === "mixer"}
          onClose={() => setFlow("none")}
          playing={playing}
          positionMs={engine === "neural" ? positionMs : 0}
          durationMs={engine === "neural" ? transportDurationMs : durationMs}
          loop={loop}
          seed={arrangement.title}
          engineLabel={engine === "neural" ? (engineNote || t("ambient.engineNeural")) : t("ambient.engineStudio")}
          knobs={knobs}
          mixer={mixer}
          energy={energy}
          vowel={arrangement.vowel ?? "ooh"}
          masterFx={masterFx}
          onToggle={() => void togglePlay()}
          onSeek={(ms) => { if (engine === "neural") void seekNeuralMaster(ms); }}
          onLoop={() => { const next = !loop; setLoop(next); setNeuralLoop(next); }}
          onExportMp3={() => void exportMasterMp3()}
          onExportWav={() => void exportMix()}
          onPatchKnobs={patchKnobs}
          onPatchTrack={patchTrack}
          onVowel={(vowel: VocalVowel) => {
            setArrangement((current) => ({ ...current, vowel }));
            setStudioVowel(vowel);
          }}
          onMasterFx={(next) => { setMasterFxState(next); setMasterFx(next); }}
        />
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#07060A" },
  vignette: { ...StyleSheet.absoluteFill, backgroundColor: "transparent" },
  topBar: { position: "absolute", left: 14, right: 14, flexDirection: "row", justifyContent: "space-between", alignItems: "center", zIndex: 20, elevation: 20 },
  glassBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(10,8,12,0.38)" },
  pill: { maxWidth: "68%", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: "rgba(10,8,12,0.4)" },
  pillText: { color: "#F7F1E6", fontSize: 12, fontWeight: "700" },
  glyph: { position: "absolute", alignSelf: "center", top: "42%", width: 72, height: 72, borderRadius: 36, backgroundColor: "rgba(10,8,12,0.46)", alignItems: "center", justifyContent: "center" },
  humHint: { position: "absolute", left: 28, right: 28, bottom: 248, alignItems: "center", gap: 6 },
  humTitle: { color: "#F7F1E6", fontSize: 16, fontWeight: "700" },
  humMeta: { color: "rgba(247,241,230,0.78)", fontSize: 13 },
  levelTrack: { width: 160, height: 4, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.18)", overflow: "hidden" },
  levelFill: { height: 4, backgroundColor: "#F0C27A" },
  busy: { position: "absolute", alignSelf: "center", top: "46%" },
  notice: { position: "absolute", left: 24, right: 24, bottom: 228, textAlign: "center", color: "rgba(247,241,230,0.86)", fontSize: 12 },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center", gap: 8, zIndex: 20, elevation: 20 },
  actionRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, paddingHorizontal: 12 },
  actionBtn: { minWidth: 54, alignItems: "center", gap: 3, paddingHorizontal: 6, paddingVertical: 6, borderRadius: 14, backgroundColor: "rgba(10,8,12,0.42)" },
  actionLabel: { color: "rgba(247,241,230,0.86)", fontSize: 10, fontWeight: "700" },
  heroWrap: { alignItems: "center" },
  halo: { position: "absolute", top: 0, width: 108, height: 108, borderRadius: 54, backgroundColor: "rgba(240,194,122,0.55)" },
  heroHit: { width: 112, height: 112, borderRadius: 56, alignItems: "center", justifyContent: "center" },
  hero: { width: 78, height: 78, borderRadius: 39, backgroundColor: "#F3E6D0", alignItems: "center", justifyContent: "center" },
  heroHint: { marginTop: 8, color: "rgba(247,241,230,0.78)", fontSize: 12 },
  handsFree: { marginTop: 4, paddingHorizontal: 12, paddingVertical: 4 },
  pillEditor: { position: "absolute", top: 72, alignSelf: "center", flexDirection: "row", gap: 8, alignItems: "center", backgroundColor: "rgba(10,8,12,0.72)", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14 },
  bpmInput: { minWidth: 56, color: "#F7F1E6", borderBottomWidth: 1, borderBottomColor: "rgba(247,241,230,0.4)", paddingVertical: 2 },
});
