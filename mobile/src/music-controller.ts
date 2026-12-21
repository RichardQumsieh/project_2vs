/**
 * Shared music controller so the top bar, Studio, Sophia chat, and the 3D
 * avatar can play, twist, create, hum, and recall the same engine.
 */

import { playAmbient, playArrangement, setAmbientMix, setStudioPitch, stopAmbient, stopAmbientAll, stopMusic, musicPlaying } from "./ambient-audio";
import { inferMusicIntent, parseMusicAction, type MusicAction } from "./music-intent";
import { localCoproduce, type MusicArrangement } from "./music-model";
import { rememberMusicPreference, startupAudioState } from "./music-prefs";
import { currentMusicPrefs, loadMusicPrefs, musicPrefsHydrated, saveMusicPrefs } from "./music-prefs-store";
import { shouldPlayRoomAmbience } from "./cold-start-audio";
import { vocalKnobsForPrompt } from "./pitch-engine";
import { presenceApi } from "./presence-api";
import { loadNeuralMaster, playNeuralMaster, stopNeuralPlayback } from "./neural-audio-player";
import { ambientForRoom } from "./music-model";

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
  const start = startupAudioState(prefs);
  if (musicPrefsHydrated() && start.shouldPlayAmbience && shouldPlayRoomAmbience(true, prefs.roomAmbienceEnabled) && prefs.ambienceVolume > 0) {
    await playAmbient(ambientForRoom(prefs.room));
    setAmbientMix({ ambientVol: prefs.ambienceVolume });
    setState({ ambience: prefs.room });
  } else {
    stopAmbient();
    setState({ ambience: null });
  }
  if (start.shouldPlayMusic && prefs.lastArrangement) {
    arrangement = prefs.lastArrangement;
    playArrangement(prefs.lastArrangement);
    setState({ playing: true, title: prefs.lastArrangement.title });
  }
  return prefs;
}

export async function playSavedMusic() {
  if (state.playing || musicPlaying()) return;
  const prefs = currentMusicPrefs();
  const next = arrangement ?? prefs.lastArrangement ?? localCoproduce("en", prefs.favoriteMoods[0] ?? "soft evening music").arrangement;
  arrangement = next;
  playArrangement(next);
  setStudioPitch(prefs.vocal);
  setState({ playing: true, title: next.title, conducting: true });
  await saveMusicPrefs({ audioEnabled: true, lastArrangement: next });
}

export async function toggleSavedMusic() {
  if (state.playing || musicPlaying()) {
    stopMusic();
    stopNeuralPlayback();
    setState({ playing: false, conducting: false });
    await saveMusicPrefs({ audioEnabled: false });
    return;
  }
  await playSavedMusic();
}

export async function playArrangementNow(next: MusicArrangement, prompt = "") {
  arrangement = next;
  const knobs = vocalKnobsForPrompt(prompt, currentMusicPrefs().vocal);
  playArrangement({ ...next, pitch: next.pitch ?? knobs });
  setStudioPitch(knobs);
  setState({ playing: true, title: next.title, conducting: true });
  await saveMusicPrefs({ audioEnabled: true, lastArrangement: next, vocal: knobs });
}

export async function createMusicFromPrompt(prompt: string, lang: "en" | "ar" = "en") {
  const prefs = currentMusicPrefs();
  try {
    const result = await presenceApi.coproduce({
      message: prompt,
      lang,
      arrangement: arrangement ?? prefs.lastArrangement ?? undefined,
      preferences: { favoriteMoods: prefs.favoriteMoods, favoriteInstruments: prefs.favoriteInstruments, favoriteStyles: prefs.favoriteStyles, disliked: prefs.disliked },
    });
    if (result.neural?.audioBase64) {
      stopMusic();
      const uri = await loadNeuralMaster({ trackId: result.arrangement.title, audioBase64: result.neural.audioBase64 });
      if (uri) {
        await playNeuralMaster();
        arrangement = result.arrangement;
        setState({ playing: true, title: result.arrangement.title, conducting: true });
        await saveMusicPrefs({ audioEnabled: true, lastArrangement: result.arrangement });
        return result;
      }
    }
    stopNeuralPlayback();
    await playArrangementNow(result.arrangement, prompt);
    return result;
  } catch {
    const local = localCoproduce(lang, prompt, arrangement ?? prefs.lastArrangement);
    await playArrangementNow(local.arrangement, prompt);
    return local;
  }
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
  await playArrangementNow(next, prompt);
  return { reply: lang === "ar" ? "عدّلت المقطوعة الحالية." : "I reshaped the current piece.", arrangement: next };
}

export async function setRoomAmbience(kind: "rain" | "cafe" | "fireplace" | "wind" | "off") {
  if (kind === "off") {
    stopAmbient();
    setState({ ambience: null });
    await saveMusicPrefs({ roomAmbienceEnabled: false, ambienceVolume: 0 });
    return;
  }
  await playAmbient(kind);
  setAmbientMix({ ambientVol: currentMusicPrefs().ambienceVolume });
  setState({ ambience: kind });
  await saveMusicPrefs({ roomAmbienceEnabled: true });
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
      stopMusic();
      setState({ playing: false });
    } else if (action.action === "stop") {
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
