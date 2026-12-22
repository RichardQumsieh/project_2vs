/**
 * Full-screen photorealistic Music Studio.
 * Tap the room to play or pause. Swipe to change rooms.
 */
import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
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
import { presenceApi } from "./presence-api";
import { listSavedSongs, saveSong, syncSongsToBackend } from "./studio-library";
import { vocalFileBase64 } from "./studio-mic";
import { StudioCreateWizard } from "./studio-create-wizard";
import { StudioImportFlow } from "./studio-import-flow";
import { StudioLibraryFlow } from "./studio-library-flow";
import { StudioSearchFlow, type SearchTrack } from "./studio-search-flow";
import { StudioMixerFlow } from "./studio-mixer-flow";
import { StudioNowPlaying } from "./studio-now-playing";
import { YoutubeEmbedPlayer, YOUTUBE_SKIP_ERRORS } from "./youtube-embed-player";
import type { CreateSongDraft } from "./studio-create-prompt";
import type { DeviceAudioTrack } from "./device-library";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const lang = appLocale() === "ar" ? "ar" : "en";

const GENRE_LABEL: Record<MusicGenre, CopyKey> = {
  classical: "ambient.genre.classical",
  cinematic: "ambient.genre.cinematic",
  modern: "ambient.genre.modern",
  acoustic: "ambient.genre.acoustic",
  synth: "ambient.genre.synth",
};

type Flow = "none" | "create" | "import" | "generations" | "library" | "search" | "mixer";

const LEFT_RAIL: Array<{ id: Flow; icon: keyof typeof Ionicons.glyphMap; label: CopyKey }> = [
  { id: "create", icon: "add-circle-outline", label: "studio.create" },
  { id: "import", icon: "cloud-upload-outline", label: "studio.import" },
  { id: "mixer", icon: "options-outline", label: "studio.mixer" },
];
const RIGHT_RAIL: Array<{ id: Flow; icon: keyof typeof Ionicons.glyphMap; label: CopyKey }> = [
  { id: "generations", icon: "sparkles-outline", label: "studio.generations" },
  { id: "library", icon: "library-outline", label: "studio.library" },
  { id: "search", icon: "search-outline", label: "studio.search" },
];

export function CozyStudio({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const prefsReady = useRef(false);
  const devicePlayer = useRef<AudioPlayer | null>(null);
  const energyRef = useRef(0);
  const energyAt = useRef(0);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [room, setRoom] = useState<RoomId>("loft");
  const [knobs, setKnobs] = useState<VocalKnobs>(() => clampVocalKnobs(null));
  const [genre, setGenre] = useState<MusicGenre>("classical");
  const [arrangement, setArrangement] = useState<MusicArrangement>(() => localCoproduce(lang, "", null).arrangement);
  const [mixer, setMixer] = useState<Record<TrackId, TrackMix>>(defaultMixer);
  const [playing, setPlaying] = useState(false);
  const [flow, setFlow] = useState<Flow>("none");
  const [detected, setDetected] = useState("");
  const [songActive, setSongActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [energy, setEnergy] = useState(0);
  const [vocalUri, setVocalUri] = useState<string | null>(null);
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
  const [nowTitle, setNowTitle] = useState("");
  const [nowArtist, setNowArtist] = useState("");
  const [youtube, setYoutube] = useState<{ track: SearchTrack; queue: SearchTrack[]; index: number } | null>(null);
  const [youtubePlaying, setYoutubePlaying] = useState(false);
  const [focus, setFocus] = useState(false);
  const glyphOpacity = useSharedValue(0);
  const chromeOpacity = useSharedValue(1);

  useEffect(() => {
    glyphOpacity.value = withTiming(glyph ? 1 : 0, { duration: 220, easing: EASE });
  }, [glyph, glyphOpacity]);
  useEffect(() => {
    chromeOpacity.value = withTiming(focus ? 0 : 1, { duration: 280, easing: EASE });
  }, [chromeOpacity, focus]);

  const glyphStyle = useAnimatedStyle(() => ({ opacity: glyphOpacity.value }));
  const chromeStyle = useAnimatedStyle(() => ({ opacity: chromeOpacity.value }));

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
    return () => {
      prefsReady.current = false;
      setStudioOpen(false);
      stopNeuralPlayback();
      stopAmbientAll();
      try { devicePlayer.current?.pause(); devicePlayer.current?.remove(); } catch { /* closed */ }
    };
  }, [visible]);

  useEffect(() => {
    if (!visible || !prefsReady.current) return;
    stopAmbient();
    void saveMusicPrefs({ room, roomAmbienceEnabled: false, ambienceVolume: 0 });
  }, [room, visible]);

  useEffect(() => onMusicRuntime((runtime) => {
    if (runtime.humRequested && visible) clearHumRequest();
  }), [visible]);

  useEffect(() => onNeuralTransport((state) => {
    setPositionMs(state.positionMs);
    if (state.durationMs > 0) setTransportDurationMs(state.durationMs);
    if (engine === "neural") setPlaying(state.isPlaying);
  }), [engine]);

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

  useEffect(() => {
    if (!youtube || !youtubePlaying || focus) return;
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => setFocus(true), 4200);
    return () => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
    };
  }, [youtube, youtubePlaying, focus]);

  function applyArrangement(next: MusicArrangement) {
    const nextMixer = completeMixer(next.mixer);
    setArrangement({ ...next, mixer: nextMixer });
    setMixer(nextMixer);
    setGenre(next.genre);
    setStudioBpm(next.bpm);
    setSongActive(true);
    setDetected(`${next.key} · ${next.bpm} BPM · ${t(GENRE_LABEL[next.genre])}`);
    setBpmDraft(String(next.bpm));
    setNowTitle(next.title);
    setNowArtist(t(GENRE_LABEL[next.genre]));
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

  function stopDevice() {
    try { devicePlayer.current?.pause(); devicePlayer.current?.remove(); } catch { /* closed */ }
    devicePlayer.current = null;
  }

  function stopYoutube() {
    setYoutube(null);
    setYoutubePlaying(false);
    setFocus(false);
  }

  async function playStudioSynth() {
    stopYoutube();
    stopDevice();
    stopNeuralPlayback();
    playArrangement({ ...arrangement, mixer, genre, pitch: knobs });
    setStudioPitch(knobs);
    setEngine("studio");
    setPlaying(true);
    setSongActive(true);
    setNowTitle(arrangement.title);
  }

  async function playNeuralTrack(uri: string, trackId: string) {
    stopYoutube();
    stopDevice();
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
    if (youtube) {
      setYoutubePlaying((current) => !current);
      flashGlyph(!youtubePlaying);
      return;
    }
    if (playing) {
      if (engine === "neural") pauseNeuralMaster();
      stopMusic();
      try { devicePlayer.current?.pause(); } catch { /* closed */ }
      setPlaying(false);
      flashGlyph(false);
      void saveMusicPrefs({ audioEnabled: false });
      return;
    }
    if (devicePlayer.current) {
      try { devicePlayer.current.play(); } catch { /* native player may already be released */ }
      setPlaying(true);
      flashGlyph(true);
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
          stopYoutube();
          stopDevice();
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
    } catch (error) {
      const local = localCoproduce(lang, prompt, arrangement);
      applyArrangement(local.arrangement);
      stopNeuralPlayback();
      setEngine("studio");
      playArrangement(local.arrangement);
      setPlaying(true);
      setNotice(error instanceof Error ? `${t("ambient.musicFallback")} ${error.message}` : t("ambient.musicFallback"));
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
    } else if (song.vocalUri) {
      stopYoutube();
      stopNeuralPlayback();
      stopMusic();
      stopDevice();
      const player = createAudioPlayer(song.vocalUri);
      devicePlayer.current = player;
      try { player.play(); } catch { /* native player may already be released */ }
      setEngine("studio");
      setPlaying(true);
      setSongActive(true);
      setNowTitle(song.title);
      setNowArtist("");
    } else {
      stopNeuralPlayback();
      setEngine("studio");
      playArrangement(song.arrangement);
      setPlaying(true);
    }
    setFlow("none");
  }

  function playDevice(track: DeviceAudioTrack) {
    stopYoutube();
    stopDevice();
    stopNeuralPlayback();
    stopMusic();
    const player = createAudioPlayer(track.uri);
    devicePlayer.current = player;
    try { player.play(); } catch { /* native player may already be released */ }
    setEngine("studio");
    setPlaying(true);
    setSongActive(true);
    setDetected(track.title);
    setNowTitle(track.title);
    setNowArtist("");
    setFlow("none");
  }

  function playPreview(track: SearchTrack) {
    if (!track.previewUrl) {
      setNotice(t("studio.searchFailed"));
      return;
    }
    stopYoutube();
    stopDevice();
    stopNeuralPlayback();
    stopMusic();
    const player = createAudioPlayer(track.previewUrl);
    devicePlayer.current = player;
    try { player.play(); } catch { /* native player may already be released */ }
    setPlaying(true);
    setSongActive(true);
    setNowTitle(track.title);
    setNowArtist(track.artist);
    setDetected(`${track.title}`);
    setFlow("none");
  }

  function playYoutube(track: SearchTrack, queue: SearchTrack[], index: number) {
    if (!track.videoId) return;
    stopDevice();
    stopNeuralPlayback();
    stopMusic();
    setYoutube({ track, queue, index });
    setYoutubePlaying(true);
    setPlaying(true);
    setSongActive(true);
    setNowTitle(track.title);
    setNowArtist(track.artist);
    setFocus(false);
    setFlow("none");
  }

  function skipUnplayable(code: number) {
    if (!youtube || !YOUTUBE_SKIP_ERRORS.has(code)) {
      setNotice(`${t("studio.youtubeUnplayable")} (${code})`);
      return;
    }
    const nextIndex = youtube.queue.findIndex((row, index) => index > youtube.index && Boolean(row.videoId));
    if (nextIndex < 0) {
      setNotice(t("studio.youtubeUnplayable"));
      stopYoutube();
      setPlaying(false);
      return;
    }
    setNotice(t("studio.youtubeSkip"));
    playYoutube(youtube.queue[nextIndex]!, youtube.queue, nextIndex);
  }

  async function playImportResult(uri: string, title: string) {
    await playNeuralTrack(uri, title);
    setNowTitle(title);
    setNowArtist("");
    setEngineNote(t("studio.enhanceDone"));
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
    stopDevice();
    stopYoutube();
    setPlaying(false);
    setFlow("none");
    onClose();
  }

  function onSceneTap() {
    if (focus) {
      setFocus(false);
      return;
    }
    if (flow === "none") void togglePlay();
  }

  if (!visible) return null;

  const showChrome = !focus;
  const showNowPlaying = playing && !youtube && Boolean(nowTitle);

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={close} statusBarTranslucent presentationStyle="fullScreen">
      <GestureHandlerRootView style={styles.root}>
        <StatusBar barStyle="light-content" />
        <PhotoRoomStage
          room={room}
          energy={playing ? Math.max(energy, 0.18) : 0.12}
          active={visible}
          onRoomChange={setRoom}
          onSceneTap={onSceneTap}
        />
        <View pointerEvents="none" style={styles.vignette} />

        {youtube?.track.videoId ? (
          <View style={[styles.youtubeCard, { top: insets.top + 58 }]}>
            <YoutubeEmbedPlayer
              videoId={youtube.track.videoId}
              playing={youtubePlaying}
              onError={skipUnplayable}
              onEnded={() => {
                const next = youtube.queue[youtube.index + 1];
                if (next?.videoId) playYoutube(next, youtube.queue, youtube.index + 1);
                else setYoutubePlaying(false);
              }}
            />
            <View style={styles.youtubeMeta}>
              <Text style={styles.youtubeTitle} numberOfLines={1}>{youtube.track.title}</Text>
              <Pressable onPress={() => setFocus((current) => !current)} style={styles.focusBtn} accessibilityLabel={t("studio.focus")}>
                <Text style={styles.focusText}>{t("studio.focus")}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        <Animated.View pointerEvents={showChrome ? "box-none" : "none"} style={[styles.chrome, chromeStyle]}>
          <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
            <Pressable accessibilityLabel={t("ambient.close")} onPress={close} style={styles.glassBtn}>
              <Ionicons name="chevron-back" size={22} color="#F7F1E6" />
            </Pressable>
            {songActive && detected ? (
              <Pressable onPress={() => setPillOpen((open) => !open)} style={styles.pill} accessibilityLabel={t("ambient.bpmLock")}>
                <Text style={styles.pillText} numberOfLines={1}>{detected}</Text>
              </Pressable>
            ) : <View />}
            <Pressable accessibilityLabel={t("ambient.saveSong")} onPress={() => void persist()} style={styles.glassBtn}>
              <Ionicons name="bookmark-outline" size={18} color="#F7F1E6" />
            </Pressable>
          </View>

          <StudioNowPlaying
            visible={showNowPlaying}
            title={nowTitle}
            artist={nowArtist}
            energy={energy}
            bpm={arrangement.bpm}
          />

          {flow === "none" ? (
            <>
              <View style={[styles.rail, styles.railLeft, { top: insets.top + 92, bottom: insets.bottom + 28 }]}>
                {LEFT_RAIL.map((action) => (
                  <Pressable key={action.id} onPress={() => setFlow(action.id)} style={styles.railBtn} accessibilityLabel={t(action.label)}>
                    <View style={styles.railIcon}><Ionicons name={action.icon} size={18} color="#F7F1E6" /></View>
                    <Text style={styles.railLabel}>{t(action.label)}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={[styles.rail, styles.railRight, { top: insets.top + 92, bottom: insets.bottom + 28 }]}>
                {RIGHT_RAIL.map((action) => (
                  <Pressable key={action.id} onPress={() => setFlow(action.id)} style={styles.railBtn} accessibilityLabel={t(action.label)}>
                    <View style={styles.railIcon}><Ionicons name={action.icon} size={18} color="#F7F1E6" /></View>
                    <Text style={styles.railLabel}>{t(action.label)}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}

          {glyph ? (
            <Animated.View pointerEvents="none" style={[styles.glyph, glyphStyle]}>
              <Ionicons name={glyph === "play" ? "play" : "pause"} size={34} color="#F7F1E6" />
            </Animated.View>
          ) : null}

          {pillOpen ? (
            <View style={[styles.pillEditor, { top: insets.top + 56 }]}>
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
          {notice ? <Text style={[styles.notice, { bottom: insets.bottom + 24 }]}>{notice}</Text> : null}
        </Animated.View>

        {focus && youtube ? (
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setFocus(false)} />
        ) : null}

        <StudioCreateWizard visible={flow === "create"} busy={busy} lang={lang} onClose={() => setFlow("none")} onGenerate={generateFromDraft} />
        <StudioImportFlow
          visible={flow === "import"}
          onClose={() => setFlow("none")}
          onPlayResult={(uri, title) => { void playImportResult(uri, title); }}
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
          onPlayYoutube={playYoutube}
          onPlayPreview={playPreview}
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
  chrome: { ...StyleSheet.absoluteFill, zIndex: 20 },
  topBar: { position: "absolute", left: 14, right: 14, flexDirection: "row", justifyContent: "space-between", alignItems: "center", zIndex: 22 },
  glassBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(10,8,12,0.38)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" },
  pill: { maxWidth: "62%", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: "rgba(10,8,12,0.4)", borderWidth: 1, borderColor: "rgba(255,255,255,0.1)" },
  pillText: { color: "#F7F1E6", fontSize: 12, fontWeight: "700" },
  glyph: { position: "absolute", alignSelf: "center", top: "46%", width: 72, height: 72, borderRadius: 36, backgroundColor: "rgba(10,8,12,0.46)", alignItems: "center", justifyContent: "center" },
  busy: { position: "absolute", alignSelf: "center", top: "46%" },
  notice: { position: "absolute", left: 72, right: 72, textAlign: "center", color: "rgba(247,241,230,0.86)", fontSize: 12 },
  rail: { position: "absolute", justifyContent: "center", gap: 14, zIndex: 21 },
  railLeft: { left: 10 },
  railRight: { right: 10 },
  railBtn: { alignItems: "center", gap: 4 },
  railIcon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(10,8,12,0.42)", borderWidth: 1, borderColor: "rgba(255,255,255,0.14)" },
  railLabel: { color: "rgba(247,241,230,0.86)", fontSize: 10, fontWeight: "700" },
  pillEditor: { position: "absolute", alignSelf: "center", flexDirection: "row", gap: 8, alignItems: "center", backgroundColor: "rgba(10,8,12,0.72)", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, zIndex: 24 },
  bpmInput: { minWidth: 56, color: "#F7F1E6", borderBottomWidth: 1, borderBottomColor: "rgba(247,241,230,0.4)", paddingVertical: 2 },
  youtubeCard: { position: "absolute", alignSelf: "center", width: "88%", borderRadius: 16, overflow: "hidden", backgroundColor: "rgba(8,7,10,0.55)", borderWidth: 1, borderColor: "rgba(255,255,255,0.16)", shadowColor: "#000", shadowOpacity: 0.35, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 12, zIndex: 30 },
  youtubeMeta: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  youtubeTitle: { flex: 1, color: "#F7F1E6", fontSize: 12, fontWeight: "700" },
  focusBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.12)" },
  focusText: { color: "#F7F1E6", fontSize: 11, fontWeight: "800" },
});
