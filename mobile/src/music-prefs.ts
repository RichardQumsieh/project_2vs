/** Music and room-audio preferences. Fresh installs stay silent until asked. */

import { clampVocalKnobs, DEFAULT_VOCAL_KNOBS, type VocalKnobs } from "./pitch-engine";
import type { MusicArrangement, RoomId } from "./music-model";
import { ROOM_IDS } from "./music-model";

export type MusicPreferences = {
  audioEnabled: boolean;
  roomAmbienceEnabled: boolean;
  autoResumeMusic: boolean;
  autoRecallOnOpen: boolean;
  room: RoomId;
  ambienceVolume: number;
  favoriteMoods: string[];
  favoriteInstruments: string[];
  favoriteStyles: string[];
  disliked: string[];
  favoriteSongIds: string[];
  lastArrangement: MusicArrangement | null;
  vocal: VocalKnobs;
  aiPitchAuto: boolean;
};

export const DEFAULT_MUSIC_PREFS: MusicPreferences = {
  audioEnabled: false,
  roomAmbienceEnabled: false,
  autoResumeMusic: false,
  autoRecallOnOpen: false,
  room: "loft",
  ambienceVolume: 0.12,
  favoriteMoods: [],
  favoriteInstruments: [],
  favoriteStyles: [],
  disliked: [],
  favoriteSongIds: [],
  lastArrangement: null,
  vocal: { ...DEFAULT_VOCAL_KNOBS },
  aiPitchAuto: true,
};

function strings(value: unknown, max = 8): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim().slice(0, 40)).slice(0, max) : [];
}

export function parseMusicPreferences(raw: unknown): MusicPreferences {
  const row = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const room = typeof row.room === "string" && (ROOM_IDS as readonly string[]).includes(row.room) ? row.room as RoomId : DEFAULT_MUSIC_PREFS.room;
  const volume = typeof row.ambienceVolume === "number" ? Math.min(0.18, Math.max(0.04, row.ambienceVolume)) : DEFAULT_MUSIC_PREFS.ambienceVolume;
  return {
    audioEnabled: row.audioEnabled === true,
    roomAmbienceEnabled: row.roomAmbienceEnabled === true,
    autoResumeMusic: row.autoResumeMusic === true,
    autoRecallOnOpen: row.autoRecallOnOpen === true,
    room,
    ambienceVolume: volume,
    favoriteMoods: strings(row.favoriteMoods),
    favoriteInstruments: strings(row.favoriteInstruments),
    favoriteStyles: strings(row.favoriteStyles),
    disliked: strings(row.disliked),
    favoriteSongIds: strings(row.favoriteSongIds, 12),
    lastArrangement: row.lastArrangement && typeof row.lastArrangement === "object" ? row.lastArrangement as MusicArrangement : null,
    vocal: clampVocalKnobs(row.vocal as Partial<VocalKnobs> | undefined),
    aiPitchAuto: row.aiPitchAuto !== false,
  };
}

export function startupAudioState(prefs?: Partial<MusicPreferences> | null) {
  const parsed = parseMusicPreferences({ ...DEFAULT_MUSIC_PREFS, ...(prefs ?? {}) });
  return {
    audioEnabled: parsed.autoRecallOnOpen ? parsed.audioEnabled : false,
    roomAmbienceEnabled: parsed.autoRecallOnOpen ? parsed.roomAmbienceEnabled : false,
    autoResumeMusic: parsed.autoResumeMusic,
    shouldPlayAmbience: parsed.autoRecallOnOpen && parsed.roomAmbienceEnabled,
    shouldPlayMusic: parsed.autoRecallOnOpen && parsed.autoResumeMusic && parsed.audioEnabled,
  };
}

export function rememberMusicPreference(prefs: MusicPreferences, text: string): MusicPreferences {
  const next = { ...prefs, favoriteMoods: prefs.favoriteMoods.slice(), favoriteInstruments: prefs.favoriteInstruments.slice(), disliked: prefs.disliked.slice() };
  const lower = text.toLowerCase();
  const push = (list: string[], value: string) => { if (!list.includes(value)) list.push(value); };
  if (/\b(hate|don't like|do not like|dislike)\b/u.test(lower)) push(next.disliked, text.slice(0, 40));
  if (/\bsleep|lullaby\b/u.test(lower)) push(next.favoriteMoods, "sleep");
  if (/\bflute/u.test(lower)) push(next.favoriteInstruments, "flute");
  if (/\bviolin/u.test(lower)) push(next.favoriteInstruments, "violin");
  if (/\b(like|love|prefer)\b/u.test(lower) && next.favoriteMoods.length === 0 && next.favoriteInstruments.length === 0) {
    push(next.favoriteStyles, text.slice(0, 40));
  }
  return parseMusicPreferences(next);
}

export function compactPrefsForSync(prefs: MusicPreferences) {
  return {
    audioEnabled: prefs.audioEnabled,
    roomAmbienceEnabled: prefs.roomAmbienceEnabled,
    autoResumeMusic: prefs.autoResumeMusic,
    autoRecallOnOpen: prefs.autoRecallOnOpen,
    room: prefs.room,
    ambienceVolume: prefs.ambienceVolume,
    favoriteMoods: prefs.favoriteMoods,
    favoriteInstruments: prefs.favoriteInstruments,
    favoriteStyles: prefs.favoriteStyles,
    disliked: prefs.disliked,
    favoriteSongIds: prefs.favoriteSongIds,
    vocal: prefs.vocal,
    aiPitchAuto: prefs.aiPitchAuto,
  };
}
