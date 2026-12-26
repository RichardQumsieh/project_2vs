/**
 * Full-screen photorealistic Music Studio + persistent global YouTube host.
 * Tap the room to play or pause the current queue item. Swipe to change rooms.
 * Keeps playback alive across screen navigation and entering/leaving the studio.
 */
import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Pressable,
  StatusBar,
  StyleSheet,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { EncodingType, readAsStringAsync } from "expo-file-system/legacy";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCallControls } from "./call-session";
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
import { MusicShareSheet } from "./music-share-sheet";
import { isShareableTrack } from "./music-share";
import { subscribeOpenMusicInStudio, takePendingMusicTrack } from "./music-share-nav";
import { StudioQueueSheet } from "./studio-queue-sheet";
import { DEFAULT_YOUTUBE_RATES, YoutubeEmbedPlayer, type YoutubeEmbedHandle, type YoutubeMeta } from "./youtube-embed-player";
import type { CreateSongDraft } from "./studio-create-prompt";
import type { DeviceAudioTrack } from "./device-library";
import { inferInspiredDraft } from "./player/inspire";
import { routeCenterTap } from "./player/center-tap";
import { currentTrack } from "./player/queue-store";
import { loadMiniVideoHidden, saveMiniVideoHidden } from "./player/mini-video-pref";
import { bindYoutubePip, subscribeYoutubePip, syncYoutubePipConfig } from "./player/youtube-pip";
import { songIsDraft, trackFromDevice, trackFromSearch, trackFromSong } from "./player/track-map";
import {
  bindPlayerAppState,
  clearPlayerQueue,
  dropQueueItem,
  enqueueLast,
  enqueueNext,
  handleYoutubeError,
  hydratePlayer,
  likeCurrent,
  moveQueueItem,
  onPlayerRuntime,
  pausePlayback,
  playTrackNow,
  playTracks,
  registerYoutubeBridge,
  repeatQueue,
  reportYoutubeEnded,
  reportYoutubeTick,
  resumeHistoryTrack,
  retryCurrentPlayback,
  runtimeState,
  seekPlayback,
  setPlayerError,
  setStudioVisible,
  shuffleQueue,
  skipNext,
  skipPrevious,
  togglePlay,
  type PlayerRuntimeState,
} from "./player/player-runtime";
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
type RailAction = { id: Exclude<Flow, "none" | "now" | "queue">; icon: keyof typeof Ionicons.glyphMap; label: CopyKey };

const LEFT_RAIL: RailAction[] = [
  { id: "create", icon: "sparkles-outline", label: "studio.create" },
  { id: "import", icon: "cloud-upload-outline", label: "studio.import" },
  { id: "mixer", icon: "options-outline", label: "studio.mixer" },
];

const RIGHT_RAIL: RailAction[] = [
  { id: "generations", icon: "layers-outline", label: "studio.generations" },
  { id: "library", icon: "library-outline", label: "studio.library" },
  { id: "search", icon: "logo-youtube", label: "studio.youtube" },
];

function sameStudioPlayerView(a: PlayerRuntimeState, b: PlayerRuntimeState) {
  return a.queue.playing === b.queue.playing
    && a.queue.index === b.queue.index
    && a.queue.items === b.queue.items
    && a.queue.durationMs === b.queue.durationMs
    && a.queue.shuffle === b.queue.shuffle
    && a.queue.repeat === b.queue.repeat
    && a.error === b.error
    && a.liked === b.liked
    && a.history === b.history
    && a.youtubeActive === b.youtubeActive
    && a.studioVisible === b.studioVisible;
}

function setMiniVideoPreference(hidden: boolean, setter: (value: boolean) => void) {
  setter(hidden);
  void saveMiniVideoHidden(hidden);
}

export function CozyStudio({
  visible,
  initialFlow = "none",
  onClose,
  onOpen,
}: {
  visible: boolean;
  initialFlow?: "none" | "now";
  onClose: () => void;
  onOpen?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const prefsReady = useRef(false);
  const energyRef = useRef(0);
  const energyAt = useRef(0);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastDraft = useRef<{ draft: CreateSongDraft; prompt: string } | null>(null);
  const youtubeRef = useRef<YoutubeEmbedHandle | null>(null);

  const [room, setRoom] = useState<RoomId>("loft");
  const [knobs, setKnobs] = useState<VocalKnobs>(() => clampVocalKnobs(null));
  const [genre, setGenre] = useState<MusicGenre>("classical");
  const [arrangement, setArrangement] = useState<MusicArrangement>(() => localCoproduce(lang, "", null).arrangement);
  const [mixer, setMixer] = useState<Record<TrackId, TrackMix>>(defaultMixer);
  const [flow, setFlow] = useState<Flow>(initialFlow);
  const [searchSeed, setSearchSeed] = useState<string | undefined>(undefined);
  const [pipHidden, setPipHidden] = useState(false);
  const [detected, setDetected] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [energy, setEnergy] = useState(0);
  const [vocalUri, setVocalUri] = useState<string | null>(null);
  const [importStem, setImportStemState] = useState<ReturnType<typeof createImportStem> | null>(null);
  const [masterFx, setMasterFxState] = useState({ warmth: 0.28, low: 0, mid: 0, high: 0, space: 0.28, limiter: 0.86 });
  const [engineNote, setEngineNote] = useState("");
  const [neuralUri, setNeuralUri] = useState<string | null>(null);
  const [shareTrack, setShareTrack] = useState<PlayerTrack | null>(null);

  useEffect(() => {
    const openShared = (track: PlayerTrack) => {
      void playTrackNow(track);
      setFlow("now");
    };
    const pending = takePendingMusicTrack();
    if (pending) openShared(pending);
    return subscribeOpenMusicInStudio(openShared);
  }, []);
  const [neuralModelId, setNeuralModelId] = useState<string | null>(null);
  const [durationMs, setDurationMs] = useState<15000 | 30000 | 60000 | 120000>(30000);
  const [loop, setLoop] = useState(false);
  const [glyph, setGlyph] = useState<"play" | "pause" | null>(null);
  const [player, setPlayer] = useState<PlayerRuntimeState>(() => runtimeState());
  const calls = useCallControls();
  const [mediaPipActive, setMediaPipActive] = useState(false);
  const [miniVideoHidden, setMiniVideoHidden] = useState(false);
  // Parked = moved off-screen. Set only after the hide fade finishes, cleared before the show fade.
  const [miniVideoParked, setMiniVideoParked] = useState(false);
  const miniVideoVis = useSharedValue(1);
  const miniVideoPrefLoaded = useRef(false);
  const [focus, setFocus] = useState(false);
  const [ytFullscreen, setYtFullscreen] = useState(false);
  const [ytLandscape, setYtLandscape] = useState(false);
  const [ytMenu, setYtMenu] = useState<"none" | "speed" | "captions">("none");
  const [ytMeta, setYtMeta] = useState<YoutubeMeta>({
    rates: DEFAULT_YOUTUBE_RATES,
    rate: 1,
    captionsEnabled: false,
    captionTracks: [],
    activeCaptionCode: null,
  });
  const [prefill, setPrefill] = useState<Partial<CreateSongDraft> | null>(null);
  const glyphOpacity = useSharedValue(0);
  const chromeOpacity = useSharedValue(1);
  const rotateDeg = useSharedValue(0);

  const current = currentTrack(player.queue);
  const playing = player.queue.playing;
  const youtubeTrack = current?.source === "youtube" ? current : null;

  function showNotice(text: string) {
    setNotice(text);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 2800);
  }

  // Routine clock ticks no longer reach this store; ignore position-only updates so the
  // studio tree (and the YouTube WebView) is not re-rendered several times per second.
  useEffect(() => onPlayerRuntime((next) => {
    setPlayer((prev) => (sameStudioPlayerView(prev, next) ? prev : next));
  }), []);
  useEffect(() => {
    void loadMiniVideoHidden().then((hidden) => {
      miniVideoPrefLoaded.current = true;
      setMiniVideoHidden(hidden);
      setMiniVideoParked(hidden);
      miniVideoVis.value = hidden ? 0 : 1;
    }).catch(() => { miniVideoPrefLoaded.current = true; });
  }, [miniVideoVis]);
  useEffect(() => {
    // Wait for the saved preference so a stored "hidden" never flashes the card on launch.
    if (!miniVideoPrefLoaded.current) return undefined;
    if (miniVideoHidden) {
      // YouTube Developer Policies III.I.9 forbid playing video/audio while hidden off-screen.
      if (youtubeTrack?.videoId && playing) {
        void pausePlayback();
        showNotice(t("player.youtubeHiddenPaused"));
      }
      miniVideoVis.value = withTiming(0, { duration: 220, easing: EASE });
      const timer = setTimeout(() => setMiniVideoParked(true), 240);
      return () => clearTimeout(timer);
    }
    setMiniVideoParked(false);
    miniVideoVis.value = withTiming(1, { duration: 260, easing: EASE });
    return undefined;
  }, [miniVideoHidden, miniVideoVis]);
  const miniVideoAnimStyle = useAnimatedStyle(() => ({
    opacity: miniVideoVis.value,
    transform: [{ translateY: (1 - miniVideoVis.value) * 10 }],
  }));
  useEffect(() => bindPlayerAppState(), []);
  useEffect(() => { void hydratePlayer(); }, []);

  useEffect(() => {
    glyphOpacity.value = withTiming(glyph ? 1 : 0, { duration: 220, easing: EASE });
  }, [glyph, glyphOpacity]);
  useEffect(() => {
    chromeOpacity.value = withTiming(focus ? 0 : 1, { duration: 280, easing: EASE });
  }, [chromeOpacity, focus]);

  useEffect(() => {
    rotateDeg.value = withTiming(ytFullscreen && ytLandscape ? 90 : 0, { duration: 240, easing: EASE });
  }, [ytFullscreen, ytLandscape, rotateDeg]);

  useEffect(() => {
    setYtMenu("none");
    setYtMeta({ rates: DEFAULT_YOUTUBE_RATES, rate: 1, captionsEnabled: false, captionTracks: [], activeCaptionCode: null });
  }, [youtubeTrack?.videoId]);

  const glyphStyle = useAnimatedStyle(() => ({ opacity: glyphOpacity.value }));
  const chromeStyle = useAnimatedStyle(() => ({ opacity: chromeOpacity.value }));
  const fsRotateStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotateDeg.value}deg` }] }));

  useEffect(() => {
    registerYoutubeBridge({
      play: () => youtubeRef.current?.play(),
      pause: () => youtubeRef.current?.pause(),
      seek: (seconds, allowSeekAhead) => youtubeRef.current?.seek(seconds, allowSeekAhead),
      reload: () => youtubeRef.current?.reload(),
    });
    return () => registerYoutubeBridge(null);
  }, []);

  useEffect(() => {
    setStudioVisible(visible);
    if (!visible) {
      setStudioOpen(false);
      setFocus(false);
      setYtFullscreen(false);
      setYtLandscape(false);
      setYtMenu("none");
      return;
    }
    setPipHidden(false);
    if (initialFlow === "now") setFlow("now");
    setStudioOpen(true);
    prefsReady.current = false;
    stopAmbient();
    void hydratePlayer();
    void loadMusicPrefs().then((prefs) => {
      setRoom(prefs.room);
      setKnobs(clampVocalKnobs({ ...prefs.vocal, aiAuto: prefs.aiPitchAuto }));
      setStudioPitch(prefs.vocal);
      stopAmbient();
      if (prefs.lastArrangement) applyArrangement(prefs.lastArrangement);
      prefsReady.current = true;
    }).catch(() => { prefsReady.current = true; stopAmbient(); });
  }, [visible, initialFlow]);

  // If YouTube starts playing while the mini video was hidden, automatically show it so playback is always visible.
  useEffect(() => {
    if (youtubeTrack?.videoId && playing && miniVideoHidden) {
      setMiniVideoPreference(false, setMiniVideoHidden);
    }
  }, [youtubeTrack?.videoId, playing, miniVideoHidden]);

  // Android square (1:1) Picture-in-Picture for YouTube; yields to active calls.
  useEffect(() => {
    const unsubState = subscribeYoutubePip(setMediaPipActive);
    const unsubEvents = bindYoutubePip(() => {
      void pausePlayback();
    });
    return () => {
      unsubState();
      unsubEvents();
    };
  }, []);

  useEffect(() => {
    syncYoutubePipConfig({
      youtubePlaying: Boolean(youtubeTrack?.videoId && playing),
      miniVideoHidden,
      callActive: calls.inCall,
    });
  }, [youtubeTrack?.videoId, playing, miniVideoHidden, calls.inCall]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (ytFullscreen) {
        setYtFullscreen(false);
        setYtLandscape(false);
        setYtMenu("none");
        return true;
      }
      if (flow !== "none") {
        setFlow("none");
        return true;
      }
      close();
      return true;
    });
    return () => sub.remove();
  }, [visible, flow, ytFullscreen]);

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
    if (!visible || !youtubeTrack || !playing || focus || ytFullscreen || flow !== "none") return;
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => setFocus(true), 4200);
    return () => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
    };
  }, [visible, youtubeTrack, playing, focus, flow]);

  function applyArrangement(next: MusicArrangement) {
    const nextMixer = completeMixer(next.mixer);
    setArrangement({ ...next, mixer: nextMixer });
    setMixer(nextMixer);
    setGenre(next.genre);
    setStudioBpm(next.bpm);
    setDetected(`${next.key} · ${next.bpm} BPM · ${t(GENRE_LABEL[next.genre])}`);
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
        showNotice(reason);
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
        showNotice(reason);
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
      showNotice(reason);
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
    showNotice(t("ambient.songSaved", { title: saved.title }));
  }

  async function playSaved(song: SavedSong) {
    if (songIsDraft(song)) {
      showNotice(t("studio.generationUnavailable"));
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
      showNotice(t("studio.draftNotRendered"));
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

  function handleQueueNext(track: PlayerTrack) {
    enqueueNext(track);
    showNotice(t("studio.playingNext", { title: track.title }));
  }

  function handleQueueAdd(track: PlayerTrack) {
    enqueueLast(track);
    showNotice(t("studio.addedToQueue", { title: track.title }));
  }

  async function onYoutubeError(code: number) {
    const outcome = await handleYoutubeError(code, {
      unplayable: t("studio.youtubeUnplayable"),
      transient: t("studio.youtubeTransientError"),
    });
    if (outcome === "skipped") showNotice(t("studio.youtubeSkip"));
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
    showNotice(t("ambient.exported"));
  }

  async function exportMasterMp3() {
    const uri = current?.uri ?? neuralUri ?? neuralMasterUri();
    if (uri && await neuralFileExists(uri) && await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, { mimeType: "audio/mpeg", dialogTitle: current?.title || arrangement.title });
      showNotice(t("ambient.exported"));
      return;
    }
    await exportMix();
  }

  function close() {
    setStudioVisible(false);
    setStudioOpen(false);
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

  if (!visible && !mediaPipActive && (!youtubeTrack?.videoId || pipHidden)) return null;
  const miniHiddenOutside = !visible && !mediaPipActive && miniVideoParked;

  const showChrome = visible && !focus;
  const showNowPlaying = visible && Boolean(current) && !youtubeTrack;
  const error = player.error;

  return (
    <View
      pointerEvents={visible || mediaPipActive ? "auto" : (!visible && miniVideoHidden) ? "none" : "box-none"}
      style={mediaPipActive ? styles.androidPipRoot : visible ? [styles.overlayRoot, styles.overlaySolid] : miniHiddenOutside ? styles.hiddenHost : [styles.floatingRoot, { bottom: insets.bottom + 92 }]}
    >
        {visible && !mediaPipActive ? (
          <>
            <StatusBar barStyle="light-content" hidden={ytFullscreen} />
            <PhotoRoomStage
              room={room}
              energy={playing ? Math.max(energy, 0.18) : 0.12}
              active={visible}
              onRoomChange={setRoom}
              onSceneTap={onSceneTap}
            />
            <View pointerEvents="none" style={styles.vignette} />
          </>
        ) : null}

        {youtubeTrack?.videoId ? (
          <Animated.View
            pointerEvents={miniVideoHidden && !ytFullscreen && !mediaPipActive ? "none" : "auto"}
            style={[mediaPipActive
              ? styles.androidPipStage
              : ytFullscreen
                ? styles.youtubeFullscreenOverlay
                : visible
                  ? (miniVideoParked ? styles.youtubeHiddenKeepAlive : [styles.youtubeCard, { top: insets.top + 58 }])
                  : styles.youtubePipInner, ytFullscreen || mediaPipActive ? null : miniVideoAnimStyle]}
          >
            <Animated.View
              style={ytFullscreen
                ? [
                  styles.youtubeFsStage,
                  ytLandscape
                    ? { width: winH, height: winW }
                    : { width: winW, height: winH },
                  fsRotateStyle,
                ]
                : styles.youtubeNormalStage}
            >
              <YoutubeEmbedPlayer
                ref={youtubeRef}
                videoId={youtubeTrack.videoId}
                playing={playing}
                fullscreen={ytFullscreen}
                onTick={(time, duration, isPlaying) => reportYoutubeTick(time, duration, isPlaying)}
                onError={(code) => { void onYoutubeError(code); }}
                onEnded={() => { void reportYoutubeEnded(); }}
                onMeta={setYtMeta}
                onExternalOpen={() => { void pausePlayback(); }}
              />
            </Animated.View>

            {visible && ytMenu === "speed" ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={ytFullscreen ? [styles.ytSubMenuFs, { bottom: insets.bottom + 64 }] : styles.ytSubMenu}
                contentContainerStyle={styles.ytSubMenuContent}
              >
                {(ytMeta.rates.length ? ytMeta.rates : DEFAULT_YOUTUBE_RATES).map((rate) => {
                  const active = Math.abs(ytMeta.rate - rate) < 0.01;
                  return (
                    <Pressable
                      key={String(rate)}
                      onPress={() => {
                        youtubeRef.current?.setRate(rate);
                        setYtMeta((prev) => ({ ...prev, rate }));
                        setYtMenu("none");
                      }}
                      style={[styles.ytChip, active ? styles.ytChipActive : null]}
                    >
                      <Text style={styles.ytChipText}>{rate}x</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}

            {visible && ytMenu === "captions" && ytMeta.captionTracks.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={ytFullscreen ? [styles.ytSubMenuFs, { bottom: insets.bottom + 64 }] : styles.ytSubMenu}
                contentContainerStyle={styles.ytSubMenuContent}
              >
                <Pressable
                  onPress={() => {
                    youtubeRef.current?.setCaptions(false);
                    setYtMeta((prev) => ({ ...prev, captionsEnabled: false, activeCaptionCode: null }));
                    setYtMenu("none");
                  }}
                  style={[styles.ytChip, !ytMeta.captionsEnabled ? styles.ytChipActive : null]}
                >
                  <Text style={styles.ytChipText}>Off</Text>
                </Pressable>
                {ytMeta.captionTracks.map((track) => {
                  const active = ytMeta.captionsEnabled && ytMeta.activeCaptionCode === track.languageCode;
                  return (
                    <Pressable
                      key={track.languageCode}
                      onPress={() => {
                        youtubeRef.current?.setCaptions(true, track.languageCode);
                        setYtMeta((prev) => ({ ...prev, captionsEnabled: true, activeCaptionCode: track.languageCode }));
                        setYtMenu("none");
                      }}
                      style={[styles.ytChip, active ? styles.ytChipActive : null]}
                    >
                      <Text style={styles.ytChipText}>{track.displayName}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}

            {!mediaPipActive ? <View style={ytFullscreen ? [styles.youtubeMetaFs, { paddingBottom: Math.max(insets.bottom, 12) }] : styles.youtubeMeta}>
              <Pressable onPress={() => void toggleCurrent()} hitSlop={8} style={styles.ytPlayBtn} accessibilityLabel={playing ? t("studio.pause") : t("studio.playNow")}>
                <Ionicons name={playing ? "pause" : "play"} size={14} color="#F7F1E6" />
              </Pressable>
              <Pressable style={{ flex: 1 }} onPress={() => { if (!visible) onOpen?.(); else if (!ytFullscreen) setFlow("now"); }}>
                <Text style={styles.youtubeTitle} numberOfLines={1}>{youtubeTrack.title}</Text>
              </Pressable>
              {visible ? (
                <>
                  <Pressable
                    onPress={() => {
                      if (ytMeta.captionTracks.length > 1) {
                        setYtMenu((m) => (m === "captions" ? "none" : "captions"));
                        return;
                      }
                      const next = !ytMeta.captionsEnabled;
                      youtubeRef.current?.setCaptions(next);
                      setYtMeta((prev) => ({ ...prev, captionsEnabled: next }));
                      setYtMenu("none");
                    }}
                    hitSlop={6}
                    style={[styles.ytCtrlBtn, ytMeta.captionsEnabled ? styles.ytCtrlBtnActive : null]}
                    accessibilityLabel={t("studio.captions")}
                  >
                    <Text style={styles.focusText}>{t("studio.captions")}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setYtMenu((m) => (m === "speed" ? "none" : "speed"))}
                    hitSlop={6}
                    style={[styles.ytCtrlBtn, ytMeta.rate !== 1 ? styles.ytCtrlBtnActive : null]}
                    accessibilityLabel={t("studio.speed")}
                  >
                    <Text style={styles.focusText}>{ytMeta.rate}x</Text>
                  </Pressable>
                  {ytFullscreen ? (
                    <Pressable
                      onPress={() => setYtLandscape((v) => !v)}
                      hitSlop={6}
                      style={[styles.ytCtrlBtn, ytLandscape ? styles.ytCtrlBtnActive : null]}
                      accessibilityLabel={t("studio.rotate")}
                    >
                      <Ionicons name="phone-landscape-outline" size={14} color="#F7F1E6" />
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => {
                      setYtMenu("none");
                      if (ytFullscreen) {
                        setYtFullscreen(false);
                        setYtLandscape(false);
                      } else {
                        setFocus(false);
                        setYtFullscreen(true);
                      }
                    }}
                    hitSlop={6}
                    style={styles.ytCtrlBtn}
                    accessibilityLabel={ytFullscreen ? t("studio.exitFullscreen") : t("studio.fullscreen")}
                  >
                    <Ionicons name={ytFullscreen ? "contract-outline" : "expand-outline"} size={14} color="#F7F1E6" />
                  </Pressable>
                  {!ytFullscreen ? (
                    <Pressable onPress={() => setMiniVideoPreference(true, setMiniVideoHidden)} hitSlop={6} style={styles.ytCtrlBtn} accessibilityLabel={t("studio.hideVideo")}>
                      <Ionicons name="eye-off-outline" size={14} color="#F7F1E6" />
                    </Pressable>
                  ) : null}
                  {!ytFullscreen ? (
                    <Pressable onPress={() => setFocus((currentFocus) => !currentFocus)} style={styles.focusBtn} accessibilityLabel={t("studio.focus")}>
                      <Text style={styles.focusText}>{t("studio.focus")}</Text>
                    </Pressable>
                  ) : null}
                </>
              ) : (
                <>
                  <Pressable onPress={() => onOpen?.()} hitSlop={6} style={styles.focusBtn} accessibilityLabel={t("music.openStudio")}>
                    <Ionicons name="expand-outline" size={13} color="#F7F1E6" />
                  </Pressable>
                  <Pressable onPress={() => setMiniVideoPreference(true, setMiniVideoHidden)} hitSlop={8} style={styles.focusBtn} accessibilityLabel={t("studio.hideVideo")}>
                    <Ionicons name="chevron-down" size={14} color="#F7F1E6" />
                  </Pressable>
                  <Pressable onPress={() => { void pausePlayback(); setPipHidden(true); }} hitSlop={6} style={styles.focusBtn} accessibilityLabel={t("ambient.close")}>
                    <Ionicons name="close" size={13} color="#F7F1E6" />
                  </Pressable>
                </>
              )}
            </View> : null}
            {visible && !ytFullscreen && !mediaPipActive ? (
              <View style={styles.ytPipHintRow}>
                <Ionicons name="browsers-outline" size={11} color="rgba(247,241,230,0.68)" />
                <Text style={styles.ytPipHintText} numberOfLines={1}>{t("player.youtubePipHint")}</Text>
              </View>
            ) : null}
          </Animated.View>
        ) : null}

        {visible && !mediaPipActive ? (
          <>
            <Animated.View pointerEvents={showChrome ? "box-none" : "none"} style={[styles.chrome, chromeStyle]}>
              <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
                <Pressable accessibilityLabel={t("ambient.close")} onPress={close} style={styles.glassBtn}>
                  <Ionicons name="chevron-back" size={22} color="#F7F1E6" />
                </Pressable>
                <Pressable
                  onPress={() => setFlow("now")}
                  style={styles.pill}
                  accessibilityLabel={t("studio.nowPlaying")}
                >
                  <Ionicons name="musical-notes" size={13} color="#F7F1E6" />
                  <Text style={styles.pillText} numberOfLines={1}>
                    {detected || current?.title || t("studio.pickSong")}
                  </Text>
                </Pressable>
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
                onPress={() => setFlow("now")}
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

              {busy ? <ActivityIndicator color="#F7F1E6" style={styles.busy} /> : null}
              {error ? (
                <View style={[styles.errorCard, { bottom: insets.bottom + 92 }]}>
                  <Text style={styles.errorText}>{error.message}</Text>
                  {error.retryable ? (
                    <Pressable onPress={() => {
                      if (current?.source === "youtube") void retryCurrentPlayback();
                      else if (lastDraft.current) void generateFromDraft(lastDraft.current.draft, lastDraft.current.prompt);
                      else void retryCurrentPlayback();
                    }}>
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
                }).catch(() => showNotice(t("studio.importReadFailed")));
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
              currentTrackId={current?.id ?? null}
              playing={playing}
              onClose={() => setFlow("none")}
              onTogglePlay={() => void toggleCurrent()}
              onPlaySong={(song) => void playSaved(song)}
              onPlayDevice={playDevice}
              onPlayTrack={(track: PlayerTrack) => { void playTrackNow(track); setFlow("none"); }}
              onResumeHistory={(entry: HistoryEntry) => { void resumeHistoryTrack(entry.track, entry.positionMs); setFlow("none"); }}
              onPlayNext={handleQueueNext}
              onAddToQueue={handleQueueAdd}
              onRenderDraft={(song) => void renderDraft(song)}
              onShare={(track) => { setFlow("none"); setShareTrack(track); }}
            />
            <StudioLibraryFlow
              visible={flow === "library"}
              mode="library"
              liked={player.liked}
              history={player.history}
              currentTrackId={current?.id ?? null}
              playing={playing}
              onClose={() => setFlow("none")}
              onTogglePlay={() => void toggleCurrent()}
              onPlaySong={(song) => void playSaved(song)}
              onPlayDevice={playDevice}
              onPlayTrack={(track: PlayerTrack) => { void playTrackNow(track); setFlow("none"); }}
              onResumeHistory={(entry: HistoryEntry) => { void resumeHistoryTrack(entry.track, entry.positionMs); setFlow("none"); }}
              onPlayNext={handleQueueNext}
              onAddToQueue={handleQueueAdd}
              onRenderDraft={(song) => void renderDraft(song)}
              onShare={(track) => { setFlow("none"); setShareTrack(track); }}
            />
            <StudioSearchFlow
              visible={flow === "search"}
              initialQuery={searchSeed}
              currentTrackId={current?.id ?? null}
              playing={playing}
              onClose={() => setFlow("none")}
              onTogglePlay={() => void toggleCurrent()}
              onPlay={playSearch}
              onPlayNext={(track) => handleQueueNext(trackFromSearch(track))}
              onAddToQueue={(track) => handleQueueAdd(trackFromSearch(track))}
              onInspired={(track) => { void openInspired(track); }}
              onShare={(track) => { setFlow("none"); setShareTrack(trackFromSearch(track)); }}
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
              queueCount={player.queue.items.length}
              onClose={() => setFlow("none")}
              onToggle={() => void toggleCurrent()}
              onSeek={(ms) => void seekPlayback(ms, true)}
              onPrev={() => void skipPrevious()}
              onNext={() => void skipNext()}
              onShuffle={shuffleQueue}
              onRepeat={repeatQueue}
              onQueue={() => setFlow("queue")}
              onOpenLibrary={() => setFlow("library")}
              videoHidden={miniVideoHidden}
              onToggleVideo={() => setMiniVideoPreference(!miniVideoHidden, setMiniVideoHidden)}
              onOpenYoutube={() => { setSearchSeed(undefined); setFlow("search"); }}
              onSelectStyle={(query) => { setSearchSeed(query); setFlow("search"); }}
              onLike={likeCurrent}
              onGenerateSimilar={() => { if (current) void openInspired({ title: current.title, artist: current.artist }); }}
              onShare={current && isShareableTrack(current) ? () => { setFlow("none"); setShareTrack(current); } : undefined}
            />
            <MusicShareSheet track={shareTrack} onClose={() => setShareTrack(null)} />
            <StudioQueueSheet
              visible={flow === "queue"}
              items={player.queue.items}
              index={player.queue.index}
              playing={playing}
              onClose={() => setFlow("now")}
              onPlayIndex={(index) => { void playTracks(player.queue.items, index); }}
              onTogglePlay={() => void toggleCurrent()}
              onMove={moveQueueItem}
              onRemove={(index) => { void dropQueueItem(index); }}
              onClear={() => { void clearPlayerQueue(); }}
              onAddFromLibrary={() => setFlow("library")}
              onAddFromYoutube={() => setFlow("search")}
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
          </>
        ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  overlayRoot: { ...StyleSheet.absoluteFill, zIndex: 60, elevation: 60 },
  overlaySolid: { backgroundColor: "#07060A" },
  floatingRoot: { position: "absolute", right: 12, width: 184, zIndex: 45, elevation: 14 },
  // Hidden mini card: kept laid out at its normal size and moved far off-screen so the
  // WebView stays attached and Android keeps the video (and its audio) playing.
  hiddenHost: { position: "absolute", left: -4000, top: 0, width: 184, zIndex: 1 },
  youtubeHiddenKeepAlive: { position: "absolute", left: -4000, top: 0, width: 320 },
  vignette: { ...StyleSheet.absoluteFill, backgroundColor: "transparent" },
  chrome: { ...StyleSheet.absoluteFill, zIndex: 20 },
  topBar: { position: "absolute", left: 14, right: 14, flexDirection: "row", justifyContent: "space-between", alignItems: "center", zIndex: 22 },
  glassBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(10,8,12,0.38)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" },
  pill: { maxWidth: "66%", flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: "rgba(10,8,12,0.46)", borderWidth: 1, borderColor: "rgba(255,255,255,0.14)" },
  pillText: { color: "#F7F1E6", fontSize: 12, fontWeight: "700", flexShrink: 1 },
  glyph: { position: "absolute", alignSelf: "center", top: "46%", width: 72, height: 72, borderRadius: 36, backgroundColor: "rgba(10,8,12,0.46)", alignItems: "center", justifyContent: "center" },
  busy: { position: "absolute", alignSelf: "center", top: "46%" },
  notice: { position: "absolute", left: 72, right: 72, textAlign: "center", color: "rgba(247,241,230,0.92)", fontSize: 12, fontWeight: "700" },
  errorCard: { position: "absolute", left: 72, right: 72, padding: 12, borderRadius: 16, backgroundColor: "rgba(10,8,12,0.72)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", gap: 8 },
  errorText: { color: "rgba(247,241,230,0.92)", fontSize: 12, textAlign: "center" },
  retryText: { color: "#F0C27A", fontWeight: "800", textAlign: "center" },
  rail: { position: "absolute", justifyContent: "center", gap: 14, zIndex: 21 },
  railLeft: { left: 10 },
  railRight: { right: 10 },
  railBtn: { alignItems: "center", gap: 4 },
  railIcon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(10,8,12,0.42)", borderWidth: 1, borderColor: "rgba(255,255,255,0.14)" },
  railLabel: { color: "rgba(247,241,230,0.86)", fontSize: 10, fontWeight: "700" },
  youtubeCard: { position: "absolute", alignSelf: "center", width: "88%", borderRadius: 16, overflow: "hidden", backgroundColor: "rgba(8,7,10,0.55)", borderWidth: 1, borderColor: "rgba(255,255,255,0.16)", shadowColor: "#000", shadowOpacity: 0.35, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 12, zIndex: 30 },
  youtubePipInner: { width: "100%", borderRadius: 14, overflow: "hidden", backgroundColor: "rgba(8,7,10,0.86)", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", shadowColor: "#000", shadowOpacity: 0.34, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } },
  youtubeMeta: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 10, paddingVertical: 7, gap: 8 },
  ytPlayBtn: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.14)" },
  youtubeTitle: { flex: 1, color: "#F7F1E6", fontSize: 12, fontWeight: "700" },
  youtubeNormalStage: { width: "100%" },
  youtubeFullscreenOverlay: { ...StyleSheet.absoluteFill, backgroundColor: "#000", zIndex: 80, elevation: 80, alignItems: "center", justifyContent: "center" },
  youtubeFsStage: { alignItems: "center", justifyContent: "center" },
  youtubeMetaFs: { position: "absolute", left: 0, right: 0, bottom: 0, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingTop: 10, gap: 8, backgroundColor: "rgba(8,7,10,0.78)" },
  ytSubMenu: { flexGrow: 0, backgroundColor: "rgba(8,7,10,0.78)", borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.1)" },
  ytSubMenuFs: { position: "absolute", left: 12, right: 12, flexGrow: 0, borderRadius: 14, backgroundColor: "rgba(8,7,10,0.86)", borderWidth: 1, borderColor: "rgba(255,255,255,0.14)" },
  ytSubMenuContent: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 7 },
  ytChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.1)" },
  ytChipActive: { backgroundColor: "rgba(139,92,246,0.55)" },
  ytChipText: { color: "#F7F1E6", fontSize: 11, fontWeight: "800" },
  ytCtrlBtn: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 10, backgroundColor: "rgba(255,255,255,0.12)", alignItems: "center", justifyContent: "center" },
  ytCtrlBtnActive: { backgroundColor: "rgba(139,92,246,0.55)" },
  focusBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.12)" },
  focusText: { color: "#F7F1E6", fontSize: 11, fontWeight: "800" },
  androidPipRoot: { ...StyleSheet.absoluteFill, backgroundColor: "#000", zIndex: 999, elevation: 999, alignItems: "center", justifyContent: "center" },
  androidPipStage: { ...StyleSheet.absoluteFill, backgroundColor: "#000", justifyContent: "center" },
  ytPipHintRow: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingBottom: 7, paddingTop: 1 },
  ytPipHintText: { flex: 1, color: "rgba(247,241,230,0.68)", fontSize: 10.5, fontWeight: "500" },
});
