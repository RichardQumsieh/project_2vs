/**
 * Shared music controller so the top bar, Studio, Sophia chat, and the 3D
 * avatar can play, create, hum, and recall the same player.
 */

import { stopAmbient, stopAmbientAll, stopMusic } from "./ambient-audio";
import { inferMusicIntent, parseMusicAction, type MusicAction } from "./music-intent";
import { type MusicArrangement } from "./music-model";
import { rememberMusicPreference, startupAudioState } from "./music-prefs";
import { currentMusicPrefs, loadMusicPrefs, saveMusicPrefs } from "./music-prefs-store";
import { presenceApi } from "./presence-api";
import { loadNeuralMaster, stopNeuralPlayback } from "./neural-audio-player";
import { listSavedSongs } from "./studio-library";
import { hydratePlayer, onPlayerRuntime, pausePlayback, playTrackNow, playerQueue, togglePlay } from "./player/player-runtime";
import { currentTrack } from "./player/queue-store";
import { reportMusicPlayback } from "./music-history-tracker";

export type MusicRuntimeState = {
  playing: boolean;
  title: string | null;
  ambience: string | null;
  listening: boolean;
  conducting: boolean;
  studioOpen: boolean;
  humRequested: boolean;
};

type Listener = (state: MusicRuntimeState) => void;

let arrangement: MusicArrangement | null = null;
let lastDispatch = { key: "", at: 0 };
let state: MusicRuntimeState = {
  playing: false,
  title: null,
  ambience: null,
  listening: false,
  conducting: false,
  studioOpen: false,
  humRequested: false,
};
const listeners = new Set<Listener>();

onPlayerRuntime((player) => {
  const track = currentTrack(player.queue);
  const nextPlaying = player.queue.playing;
  const nextTitle = track?.title ?? state.title;
  if (track) {
    const src = track.source === "youtube" ? "youtube" : track.source === "neural" ? "sophia" : "device";
    reportMusicPlayback(
      {
        source: src,
        surface: "studio",
        videoId: track.videoId ?? null,
        sharedTrackId: track.songId ?? null,
        title: track.title,
        artist: track.artist || "Sophia Studio",
        artworkUrl: track.artworkUrl ?? null,
        durationMs: player.queue.durationMs || track.durationMs || null,
      },
      nextPlaying,
      player.queue.durationMs || track.durationMs || null,
    );
  } else {
    reportMusicPlayback(null, false);
  }
  if (state.playing !== nextPlaying || state.title !== nextTitle) {
    state = { ...state, playing: nextPlaying, title: nextTitle, conducting: nextPlaying };
    emit();
  }
});

function emit() {
  for (const listener of listeners) listener(state);
}

function setState(patch: Partial<MusicRuntimeState>) {
  state = { ...state, ...patch };
  emit();
}

export function musicRuntime() {
  return state;
}

export function onMusicRuntime(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setStudioOpen(open: boolean) {
  setState({ studioOpen: open });
}

export async function bootMusicRuntime() {
  const prefs = await loadMusicPrefs();
  await hydratePlayer().catch(() => undefined);
  const start = startupAudioState(prefs);
  stopAmbient();
  stopMusic();
  stopNeuralPlayback();
  setState({ ambience: null, playing: false, title: prefs.lastArrangement?.title ?? null });
  void start;
  if (prefs.lastArrangement) arrangement = prefs.lastArrangement;
  return prefs;
}

async function playLatestNeuralSong() {
  const songs = await listSavedSongs().catch(() => []);
  const song = songs.find((row) => Boolean(row.neuralUri));
  if (!song?.neuralUri) return false;
  await playTrackNow({
    id: song.id,
    source: "neural",
    title: song.title,
    artist: "ElevenLabs",
    uri: song.neuralUri,
    songId: song.id,
  });
  arrangement = song.arrangement;
  setState({ playing: true, title: song.title, conducting: true });
  await saveMusicPrefs({ audioEnabled: true, lastArrangement: song.arrangement });
  return true;
}

export async function playSavedMusic() {
  if (state.playing) return;
  const queued = currentTrack(playerQueue());
  if (queued) {
    await togglePlay();
    setState({ playing: true, title: queued.title, conducting: true });
    return;
  }
  await playLatestNeuralSong();
}

export async function toggleSavedMusic() {
  if (state.playing) {
    await pausePlayback();
    stopMusic();
    stopNeuralPlayback();
    setState({ playing: false, conducting: false });
    await saveMusicPrefs({ audioEnabled: false });
    return;
  }
  await playSavedMusic();
}

export async function playArrangementNow(next: MusicArrangement, _prompt = "") {
  arrangement = next;
  const songs = await listSavedSongs().catch(() => []);
  const match = songs.find((row) => row.arrangement.title === next.title && row.neuralUri);
  if (match?.neuralUri) {
    await playTrackNow({
      id: match.id,
      source: "neural",
      title: match.title,
      artist: "ElevenLabs",
      uri: match.neuralUri,
      songId: match.id,
    });
    setState({ playing: true, title: match.title, conducting: true });
    await saveMusicPrefs({ audioEnabled: true, lastArrangement: next });
    return;
  }
  setState({ playing: false, title: next.title, conducting: false });
}

export async function createMusicFromPrompt(prompt: string, lang: "en" | "ar" = "en") {
  const prefs = currentMusicPrefs();
  const result = await presenceApi.coproduce({
    message: prompt,
    lang,
    arrangement: arrangement ?? prefs.lastArrangement ?? undefined,
    renderMode: "neural",
    preferences: { favoriteMoods: prefs.favoriteMoods, favoriteInstruments: prefs.favoriteInstruments, favoriteStyles: prefs.favoriteStyles, disliked: prefs.disliked },
  });
  arrangement = result.arrangement;
  if (result.neural?.audioBase64) {
    stopMusic();
    const uri = await loadNeuralMaster({ trackId: result.arrangement.title, audioBase64: result.neural.audioBase64 });
    if (uri) {
      stopNeuralPlayback();
      await playTrackNow({
        id: `gen-${Date.now().toString(36)}`,
        source: "neural",
        title: result.arrangement.title,
        artist: "ElevenLabs",
        uri,
      });
      setState({ playing: true, title: result.arrangement.title, conducting: true });
      await saveMusicPrefs({ audioEnabled: true, lastArrangement: result.arrangement });
      return result;
    }
  }
  stopNeuralPlayback();
  setState({ playing: false, title: result.arrangement.title, conducting: false });
  return result;
}

export async function twistMusic(prompt: string, lang: "en" | "ar" = "en") {
  const current = arrangement ?? currentMusicPrefs().lastArrangement;
  const intent = inferMusicIntent(prompt);
  if (!current) return createMusicFromPrompt(prompt, lang);
  const next: MusicArrangement = {
    ...current,
    bpm: /\bslower\b/i.test(prompt) ? Math.max(48, current.bpm - 10) : intent.mood !== "default" ? intent.bpm : current.bpm,
    warmth: /\bwarmer|softer\b/i.test(prompt) ? 0.84 : current.warmth,
    ensemble: intent.ensemble.length ? intent.ensemble : current.ensemble,
    instruments: intent.ensemble.length ? intent.ensemble : current.instruments,
  };
  if (/\bsofter\b/i.test(prompt)) {
    next.mixer = { ...current.mixer, drums: { ...current.mixer.drums, mute: true, volume: 0 }, lead: { ...current.mixer.lead, volume: 0.56 } };
  }
  arrangement = next;
  await saveMusicPrefs({ lastArrangement: next });
  return { reply: lang === "ar" ? "عدّلت المقطوعة الحالية." : "I reshaped the current piece.", arrangement: next };
}

export async function setRoomAmbience(_kind: "rain" | "cafe" | "fireplace" | "wind" | "off") {
  stopAmbient();
  setState({ ambience: null });
  await saveMusicPrefs({ roomAmbienceEnabled: false, ambienceVolume: 0 });
}

export function requestHumCapture() {
  setState({ humRequested: true, listening: true, studioOpen: true, conducting: true });
}

export function clearHumRequest() {
  setState({ humRequested: false, listening: false });
}

export async function dispatchMusicAction(action: MusicAction, lang: "en" | "ar" = "en") {
  const key = `${action.action}:${action.prompt ?? ""}:${action.ambience ?? ""}`;
  if (key === lastDispatch.key && Date.now() - lastDispatch.at < 1600) return state;
  lastDispatch = { key, at: Date.now() };
  setState({ conducting: true });
  try {
    if (action.action === "play" || action.action === "recall") await playSavedMusic();
    else if (action.action === "pause" || action.action === "mute") {
      await pausePlayback();
      stopMusic();
      setState({ playing: false });
    } else if (action.action === "stop") {
      await pausePlayback();
      stopAmbientAll();
      setState({ playing: false, ambience: null });
    } else if (action.action === "ambience") {
      await setRoomAmbience(action.ambience ?? "off");
    } else if (action.action === "create") {
      await createMusicFromPrompt(action.prompt ?? "soft music", lang);
    } else if (action.action === "twist") {
      await twistMusic(action.prompt ?? "softer", lang);
    } else if (action.action === "hum") {
      requestHumCapture();
    } else if (action.action === "save_pref" && action.preference) {
      const next = rememberMusicPreference(currentMusicPrefs(), action.preference);
      await saveMusicPrefs(next);
    } else if (action.action === "reference") {
      setState({ studioOpen: true, conducting: true });
      try { await presenceApi.musicReference(action.prompt ?? "music"); } catch { /* studio reference panel can retry */ }
    }
  } finally {
    if (action.action !== "hum") setState({ conducting: state.playing });
  }
  return state;
}

export async function dispatchMusicPrompt(prompt: string, lang: "en" | "ar" = "en") {
  const action = parseMusicAction(prompt);
  if (!action) return null;
  return dispatchMusicAction(action, lang);
}

export function currentArrangement() {
  return arrangement;
}
