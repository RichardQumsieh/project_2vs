/**
 * Full-screen photorealistic Music Studio.
 * Tap the room to play or pause the current queue item. Swipe to change rooms.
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
import { persistNeuralSongFields } from "./neural-audio-model";
import {
  loadNeuralMaster,
  neuralFileExists,
  neuralMasterUri,
  stopNeuralPlayback,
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
import { StudioMiniPlayer } from "./studio-mini-player";
import { StudioNowPlayingPanel } from "./studio-now-playing-panel";
import { StudioQueueSheet } from "./studio-queue-sheet";
import { YoutubeEmbedPlayer, YOUTUBE_SKIP_ERRORS } from "./youtube-embed-player";
import type { CreateSongDraft } from "./studio-create-prompt";
import type { DeviceAudioTrack } from "./device-library";
import { inferInspiredDraft } from "./player/inspire";
import { routeCenterTap } from "./player/center-tap";
import { currentTrack } from "./player/queue-store";
import { songIsDraft, trackFromDevice, trackFromSearch, trackFromSong } from "./player/track-map";
import {
  bindPlayerAppState,
  clearPlayerQueue,
  dropQueueItem,
  enqueueLast,
  enqueueNext,
  likeCurrent,
  moveQueueItem,
  onPlayerRuntime,
  pausePlayback,
  playTrackNow,
  playTracks,
  registerYoutubeBridge,
  repeatQueue,
  reportYoutubeEnded,
  reportYoutubeError,
  reportYoutubeTick,
  restoreStudioSession,
  resumeHistoryTrack,
  runtimeState,
  seekPlayback,
  setPlayerError,
  setStudioVisible,
  shuffleQueue,
  skipNext,
  skipPrevious,
  togglePlay,
  type PlayerRuntimeState,
} from "./player";
import type { HistoryEntry, PlayerTrack } from "./player/types";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const lang = appLocale() === "ar" ? "ar" : "en";

const GENRE_LABEL: Record<MusicGenre, CopyKey> = {
  classical: "ambient.genre.classical",
  cinematic: "ambient.genre.cinematic",
  modern: "ambient.genre.modern",
  acoustic: "ambient.genre.acoustic",
  synth: "ambient.genre.synth",
};

type Flow = "none" | "create" | "import" | "generations" | "library" | "search" | "mixer" | "now" | "queue";

const LEFT_RAIL: Array<{ id: Flow; icon: keyof typeof Ionicons.glyphMap; label: CopyKey }> = [
  { id: "create", icon: "add-circle-outline", label: "studio.create" },
  { id: "import", icon: "cloud-upload-outline", label: "studio.import" },
  { id: "mixer", icon: "options-outline", label: "studio.mixer" },
];
const RIGHT_RAIL: Array<{ id: Flow; icon: keyof typeof Ionicons.glyphMap; label: CopyKey }> = [
  { id: "generations", icon: "sparkles-outline", label: "studio.generations" },
  { id: "library", icon: "library-outline", label: "studio.library" },
  { id: "search", icon: "logo-youtube", label: "studio.youtube" },
];

export function CozyStudio({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const prefsReady = useRef(false);
  const energyRef = useRef(0);
  const energyAt = useRef(0);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastDraft = useRef<{ draft: CreateSongDraft; prompt: string } | null>(null);
  const [room, setRoom] = useState<RoomId>("loft");
  const [knobs, setKnobs] = useState<VocalKnobs>(() => clampVocalKnobs(null));
  const [genre, setGenre] = useState<MusicGenre>("classical");
  const [arrangement, setArrangement] = useState<MusicArrangement>(() => localCoproduce(lang, "", null).arrangement);
  const [mixer, setMixer] = useState<Record<TrackId, TrackMix>>(defaultMixer);
  const [flow, setFlow] = useState<Flow>("none");
  const [detected, setDetected] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [energy, setEnergy] = useState(0);
  const [vocalUri, setVocalUri] = useState<string | null>(null);
  const [importStem, setImportStemState] = useState<ReturnType<typeof createImportStem> | null>(null);
  const [masterFx, setMasterFxState] = useState({ warmth: 0.28, low: 0, mid: 0, high: 0, space: 0.28, limiter: 0.86 });
  const [engineNote, setEngineNote] = useState("");
  const [neuralUri, setNeuralUri] = useState<string | null>(null);
  const [neuralModelId, setNeuralModelId] = useState<string | null>(null);
  const [durationMs, setDurationMs] = useState<15000 | 30000 | 60000 | 120000>(30000);
  const [loop, setLoop] = useState(false);
  const [bpmDraft, setBpmDraft] = useState("");
  const [pillOpen, setPillOpen] = useState(false);
  const [glyph, setGlyph] = useState<"play" | "pause" | null>(null);
  const [player, setPlayer] = useState<PlayerRuntimeState>(() => runtimeState());
  const [focus, setFocus] = useState(false);
  const [youtubeSeek, setYoutubeSeek] = useState<number | null>(null);
  const [prefill, setPrefill] = useState<Partial<CreateSongDraft> | null>(null);
  const glyphOpacity = useSharedValue(0);
  const chromeOpacity = useSharedValue(1);

  const current = currentTrack(player.queue);
  const playing = player.queue.playing;
  const youtubeTrack = current?.source === "youtube" ? current : null;

  useEffect(() => onPlayerRuntime(setPlayer), []);
  useEffect(() => bindPlayerAppState(), []);

  useEffect(() => {
    glyphOpacity.value = withTiming(glyph ? 1 : 0, { duration: 220, easing: EASE });
  }, [glyph, glyphOpacity]);
  useEffect(() => {
    chromeOpacity.value = withTiming(focus ? 0 : 1, { duration: 280, easing: EASE });
  }, [chromeOpacity, focus]);

  const glyphStyle = useAnimatedStyle(() => ({ opacity: glyphOpacity.value }));
  const chromeStyle = useAnimatedStyle(() => ({ opacity: chromeOpacity.value }));

  useEffect(() => {
    registerYoutubeBridge({
      play: () => undefined,
      pause: () => undefined,
      seek: (seconds) => setYoutubeSeek(seconds),
    });
    return () => registerYoutubeBridge(null);
  }, []);

  useEffect(() => {
    if (!visible) {
      setStudioVisible(false);
      return;
    }
    setStudioOpen(true);
    setStudioVisible(true);
    prefsReady.current = false;
    stopAmbient();
    stopMusic();
    stopNeuralPlayback();
    void restoreStudioSession();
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
      setStudioVisible(false);
      stopAmbientAll();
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
    setYoutubeSeek(null);
  }, [youtubeTrack?.videoId]);

  useEffect(() => {
    if (!youtubeTrack || !playing || focus) return;
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => setFocus(true), 4200);
    return () => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
    };
  }, [youtubeTrack, playing, focus]);

  function applyArrangement(next: MusicArrangement) {
    const nextMixer = completeMixer(next.mixer);
    setArrangement({ ...next, mixer: nextMixer });
    setMixer(nextMixer);
    setGenre(next.genre);
    setStudioBpm(next.bpm);
    setDetected(`${next.key} · ${next.bpm} BPM · ${t(GENRE_LABEL[next.genre])}`);
    setBpmDraft(String(next.bpm));
  }

  function patchKnobs(patch: Partial<VocalKnobs>) {
    setKnobs((currentKnobs) => {
      const next = clampVocalKnobs({ ...currentKnobs, ...patch });
      setStudioPitch(next);
      if (patch.formant !== undefined) setStudioVowel(next.vowel);
      void saveMusicPrefs({ vocal: next, aiPitchAuto: next.aiAuto });
      return next;
    });
  }

  function patchTrack(id: TrackId, patch: Partial<TrackMix>) {
    setMixer((currentMixer) => {
      const next = { ...currentMixer, [id]: { ...currentMixer[id], ...patch } };
      setTrackMix(id, patch);
      return next;
    });
  }

  function flashGlyph(nextPlaying: boolean) {
    setGlyph(nextPlaying ? "play" : "pause");
    setTimeout(() => setGlyph(null), 720);
  }

  async function toggleCurrent() {
    const route = routeCenterTap(current);
    if (route.command === "none") return;
    const nextPlaying = !playing;
    await togglePlay();
    flashGlyph(nextPlaying);
  }

  async function generateFromDraft(draft: CreateSongDraft, prompt: string) {
    if (busy) return;
    lastDraft.current = { draft, prompt };
    setBusy(true);
    setDurationMs(draft.durationMs);
    setGenre(draft.genre);
    setPlayerError(null);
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
      if (!neural?.audioBase64) {
        const reason = neural?.detail || t("studio.generateFailed");
        setPlayerError({ message: reason, retryable: true });
        setNotice(reason);
        await saveSong({
          title: result.arrangement.title,
          arrangement: result.arrangement,
          vocalUri,
          neuralUri: null,
          engine: "neural",
          modelId,
        });
        return;
      }
      const trackId = `${result.arrangement.title}-${Date.now().toString(36)}`;
      const uri = await loadNeuralMaster({ trackId, audioBase64: neural.audioBase64, durationMs: draft.durationMs });
      if (!uri) {
        const reason = t("studio.generateFailed");
        setPlayerError({ message: reason, retryable: true });
        setNotice(reason);
        return;
      }
      stopNeuralPlayback();
      setNeuralUri(uri);
      setEngineNote(`ElevenLabs · ${modelId}`);
      const saved = await saveSong({
        title: result.arrangement.title,
        arrangement: result.arrangement,
        vocalUri,
        neuralUri: uri,
        engine: "neural",
        modelId,
      });
      await playTrackNow({
        id: saved.id,
        source: "neural",
        title: saved.title,
        artist: "ElevenLabs",
        uri,
        songId: saved.id,
        durationMs: draft.durationMs,
      });
      void saveMusicPrefs({ lastArrangement: result.arrangement, audioEnabled: true, vocal: nextKnobs });
      setFlow("none");
    } catch (error) {
      const reason = error instanceof Error ? `${t("studio.generateFailed")} ${error.message}` : t("studio.generateFailed");
      setPlayerError({ message: reason, retryable: true });
      setNotice(reason);
    } finally {
      setBusy(false);
    }
  }

  async function persist() {
    const saved = await saveSong({
      title: current?.title || arrangement.title,
      arrangement: { ...arrangement, mixer },
      vocalUri,
      ...persistNeuralSongFields({ neuralUri: current?.uri ?? neuralUri, engine: "neural", modelId: neuralModelId }),
    });
    const rows = await listSavedSongs();
    void syncSongsToBackend((songs) => presenceApi.saveMusicSongs(songs), rows).catch(() => undefined);
    setNotice(t("ambient.songSaved", { title: saved.title }));
  }

  async function playSaved(song: SavedSong) {
    if (songIsDraft(song)) {
      setNotice(t("studio.generationUnavailable"));
      return;
    }
    if (isMusicArrangement(song.arrangement)) applyArrangement(song.arrangement);
    setVocalUri(song.vocalUri);
    setNeuralUri(song.neuralUri ?? null);
    setNeuralModelId(song.modelId ?? null);
    if (song.vocalUri) void vocalFileBase64(song.vocalUri).then(loadStudioVocal).catch(() => undefined);
    else clearStudioVocal();
    const track = trackFromSong(song);
    if (!track) {
      setNotice(t("studio.draftNotRendered"));
      return;
    }
    await playTrackNow(track);
    setEngineNote(song.modelId ? `ElevenLabs · ${song.modelId}` : t("ambient.engineNeural"));
    setFlow("none");
  }

  async function renderDraft(song: SavedSong) {
    const prompt = song.arrangement?.title
      ? `Original commercial song titled ${song.title}. ${song.arrangement.mood || ""} ${song.arrangement.genre || ""} ${song.arrangement.bpm || ""} BPM.`.trim()
      : song.title;
    setFlow("create");
    setPrefill({ idea: prompt, genre: song.arrangement.genre, durationMs: 30000 });
    await generateFromDraft({
      idea: prompt,
      genre: song.arrangement.genre,
      mood: "Intimate",
      era: "Modern polished",
      instrumental: false,
      vocalStyle: "Warm Female",
      lyrics: "",
      durationMs: 30000,
      bpm: String(song.arrangement.bpm || ""),
      key: song.arrangement.key || "",
    }, prompt);
  }

  function playDevice(track: DeviceAudioTrack) {
    void playTrackNow(trackFromDevice(track));
    setFlow("none");
  }

  function playSearch(track: SearchTrack, queue: SearchTrack[], index: number) {
    const mapped = queue.map(trackFromSearch);
    void playTracks(mapped, index);
    setFlow("none");
  }

  function skipUnplayable(code: number) {
    if (!YOUTUBE_SKIP_ERRORS.has(code)) {
      reportYoutubeError(`${t("studio.youtubeUnplayable")} (${code})`);
      setNotice(`${t("studio.youtubeUnplayable")} (${code})`);
      return;
    }
    setNotice(t("studio.youtubeSkip"));
    void skipNext();
  }

  async function playImportResult(uri: string, title: string) {
    await playTrackNow({ id: `import-${Date.now().toString(36)}`, source: "import", title, artist: "Studio take", uri });
    setEngineNote(t("studio.enhanceDone"));
  }

  async function openInspired(track: { title: string; artist: string }) {
    const local = inferInspiredDraft(track.title, track.artist);
    try {
      const remote = await presenceApi.musicInspire({ title: track.title, channel: track.artist, lang });
      setPrefill({
        idea: remote.idea || local.idea,
        genre: remote.genre || local.genre,
        mood: remote.mood || local.mood,
        era: remote.era || local.era,
        instrumental: remote.instrumental ?? local.instrumental,
        bpm: remote.bpm || local.bpm,
        lyrics: "",
      });
    } catch {
      setPrefill({ ...local, lyrics: "" });
    }
    setFlow("create");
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
    const uri = current?.uri ?? neuralUri ?? neuralMasterUri();
    if (uri && await neuralFileExists(uri) && await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, { mimeType: "audio/mpeg", dialogTitle: current?.title || arrangement.title });
      setNotice(t("ambient.exported"));
      return;
    }
    await exportMix();
  }

  function close() {
    setStudioVisible(false);
    setFlow("none");
    onClose();
  }

  function onSceneTap() {
    if (focus) {
      setFocus(false);
      return;
    }
    if (flow === "none") void toggleCurrent();
  }

  if (!visible) return null;

  const showChrome = !focus;
  const showNowPlaying = Boolean(current) && !youtubeTrack;
  const error = player.error;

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

        {youtubeTrack?.videoId ? (
          <View style={[styles.youtubeCard, { top: insets.top + 58 }]}>
            <YoutubeEmbedPlayer
              videoId={youtubeTrack.videoId}
              playing={playing}
              seekTo={youtubeSeek}
              onTick={(time, duration, isPlaying) => reportYoutubeTick(time, duration, isPlaying)}
              onError={skipUnplayable}
              onEnded={() => { void reportYoutubeEnded(); }}
            />
            <View style={styles.youtubeMeta}>
              <Text style={styles.youtubeTitle} numberOfLines={1}>{youtubeTrack.title}</Text>
              <Pressable onPress={() => setFocus((currentFocus) => !currentFocus)} style={styles.focusBtn} accessibilityLabel={t("studio.focus")}>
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
            {detected ? (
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
            title={current?.title ?? ""}
            artist={current?.artist ?? ""}
            energy={playing ? Math.max(energy, 0.35) : 0.12}
            bpm={arrangement.bpm}
          />

          {flow === "none" ? (
            <>
              <View style={[styles.rail, styles.railLeft, { top: insets.top + 92, bottom: insets.bottom + 88 }]}>
                {LEFT_RAIL.map((action) => (
                  <Pressable key={action.id} onPress={() => setFlow(action.id)} style={styles.railBtn} accessibilityLabel={t(action.label)}>
                    <View style={styles.railIcon}><Ionicons name={action.icon} size={18} color="#F7F1E6" /></View>
                    <Text style={styles.railLabel}>{t(action.label)}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={[styles.rail, styles.railRight, { top: insets.top + 92, bottom: insets.bottom + 88 }]}>
                {RIGHT_RAIL.map((action) => (
                  <Pressable key={action.id} onPress={() => setFlow(action.id)} style={styles.railBtn} accessibilityLabel={t(action.label)}>
                    <View style={styles.railIcon}><Ionicons name={action.icon} size={18} color={action.id === "search" ? "#FF0033" : "#F7F1E6"} /></View>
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
                setArrangement((currentArrangement) => ({ ...currentArrangement, bpm }));
                setStudioBpm(bpm);
                setDetected(`${arrangement.key} · ${bpm} BPM · ${t(GENRE_LABEL[genre])}`);
                setPillOpen(false);
              }}><Text style={styles.pillText}>BPM</Text></Pressable>
            </View>
          ) : null}

          {busy ? <ActivityIndicator color="#F7F1E6" style={styles.busy} /> : null}
          {error ? (
            <View style={[styles.errorCard, { bottom: insets.bottom + 92 }]}>
              <Text style={styles.errorText}>{error.message}</Text>
              {error.retryable ? (
                <Pressable onPress={() => { if (lastDraft.current) void generateFromDraft(lastDraft.current.draft, lastDraft.current.prompt); }}>
                  <Text style={styles.retryText}>{t("studio.retry")}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : notice ? <Text style={[styles.notice, { bottom: insets.bottom + 92 }]}>{notice}</Text> : null}

          <StudioMiniPlayer
            track={current}
            playing={playing}
            bottom={insets.bottom + 16}
            onToggle={() => void toggleCurrent()}
            onOpen={() => setFlow("now")}
            onNext={() => void skipNext()}
          />
        </Animated.View>

        {focus && youtubeTrack ? (
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setFocus(false)} />
        ) : null}

        <StudioCreateWizard visible={flow === "create"} busy={busy} lang={lang} prefill={prefill} onClose={() => { setPrefill(null); setFlow("none"); }} onGenerate={generateFromDraft} />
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
            }).catch(() => setNotice(t("studio.importReadFailed")));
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
        <StudioLibraryFlow
          visible={flow === "generations"}
          mode="generations"
          liked={player.liked}
          history={player.history}
          onClose={() => setFlow("none")}
          onPlaySong={(song) => void playSaved(song)}
          onPlayDevice={playDevice}
          onPlayTrack={(track: PlayerTrack) => { void playTrackNow(track); setFlow("none"); }}
          onResumeHistory={(entry: HistoryEntry) => { void resumeHistoryTrack(entry.track, entry.positionMs); setFlow("none"); }}
          onRenderDraft={(song) => void renderDraft(song)}
        />
        <StudioLibraryFlow
          visible={flow === "library"}
          mode="library"
          liked={player.liked}
          history={player.history}
          onClose={() => setFlow("none")}
          onPlaySong={(song) => void playSaved(song)}
          onPlayDevice={playDevice}
          onPlayTrack={(track: PlayerTrack) => { void playTrackNow(track); setFlow("none"); }}
          onResumeHistory={(entry: HistoryEntry) => { void resumeHistoryTrack(entry.track, entry.positionMs); setFlow("none"); }}
          onRenderDraft={(song) => void renderDraft(song)}
        />
        <StudioSearchFlow
          visible={flow === "search"}
          onClose={() => setFlow("none")}
          onPlay={playSearch}
          onPlayNext={(track) => enqueueNext(trackFromSearch(track))}
          onAddToQueue={(track) => enqueueLast(trackFromSearch(track))}
          onInspired={(track) => { void openInspired(track); }}
        />
        <StudioNowPlayingPanel
          visible={flow === "now"}
          track={current}
          playing={playing}
          positionMs={player.queue.positionMs}
          durationMs={player.queue.durationMs}
          shuffle={player.queue.shuffle}
          repeat={player.queue.repeat}
          liked={Boolean(current && player.liked.some((row: { id: string }) => row.id === current.id))}
          onClose={() => setFlow("none")}
          onToggle={() => void toggleCurrent()}
          onSeek={(ms) => void seekPlayback(ms)}
          onPrev={() => void skipPrevious()}
          onNext={() => void skipNext()}
          onShuffle={shuffleQueue}
          onRepeat={repeatQueue}
          onQueue={() => setFlow("queue")}
          onLike={likeCurrent}
          onGenerateSimilar={() => { if (current) void openInspired({ title: current.title, artist: current.artist }); }}
        />
        <StudioQueueSheet
          visible={flow === "queue"}
          items={player.queue.items}
          index={player.queue.index}
          onClose={() => setFlow("now")}
          onPlayIndex={(index) => { void playTracks(player.queue.items, index); }}
          onMove={moveQueueItem}
          onRemove={(index) => { void dropQueueItem(index); }}
          onClear={() => { void clearPlayerQueue(); }}
        />
        <StudioMixerFlow
          visible={flow === "mixer"}
          onClose={() => setFlow("none")}
          playing={playing}
          positionMs={player.queue.positionMs}
          durationMs={player.queue.durationMs || durationMs}
          loop={loop || player.queue.repeat === "one"}
          seed={current?.title || arrangement.title}
          engineLabel={engineNote || t("ambient.engineNeural")}
          knobs={knobs}
          mixer={mixer}
          energy={energy}
          vowel={arrangement.vowel ?? "ooh"}
          masterFx={masterFx}
          onToggle={() => void toggleCurrent()}
          onSeek={(ms) => { void seekPlayback(ms); }}
          onLoop={() => { const next = !loop; setLoop(next); repeatQueue(); }}
          onExportMp3={() => void exportMasterMp3()}
          onExportWav={() => void exportMix()}
          onPatchKnobs={patchKnobs}
          onPatchTrack={patchTrack}
          onVowel={(vowel: VocalVowel) => {
            setArrangement((currentArrangement) => ({ ...currentArrangement, vowel }));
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
  errorCard: { position: "absolute", left: 72, right: 72, padding: 12, borderRadius: 16, backgroundColor: "rgba(10,8,12,0.72)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", gap: 8 },
  errorText: { color: "rgba(247,241,230,0.92)", fontSize: 12, textAlign: "center" },
  retryText: { color: "#F0C27A", fontWeight: "800", textAlign: "center" },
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
