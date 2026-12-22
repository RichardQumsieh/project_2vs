/** Cold-start room audio planner. Unhydrated state is silent; OFF never starts ambience. */

import { type MusicPreferences } from "./music-prefs";

export type AmbienceCommand = { type: "playAmbient"; kind: "rain" | "cafe" | "fireplace" | "wind" } | { type: "stopAmbient" };

export function unhydratedAudioState() {
  return {
    hydrated: false,
    audioEnabled: false,
    roomAmbienceEnabled: false,
    roomVolume: 0,
  };
}

export function coldStartAmbienceCommands(_input: {
  hydrated: boolean;
  prefs?: Partial<MusicPreferences> | null;
}): AmbienceCommand[] {
  return [];
}

export function shouldPlayRoomAmbience(_hydrated: boolean, _roomAmbienceEnabled: boolean) {
  return false;
}
