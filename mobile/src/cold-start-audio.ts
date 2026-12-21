/** Cold-start room audio planner. Unhydrated state is silent; OFF never starts ambience. */

import { ambientForRoom } from "./music-model";
import { parseMusicPreferences, type MusicPreferences } from "./music-prefs";

export type AmbienceCommand = { type: "playAmbient"; kind: "rain" | "cafe" | "fireplace" | "wind" } | { type: "stopAmbient" };

export function unhydratedAudioState() {
  return {
    hydrated: false,
    audioEnabled: false,
    roomAmbienceEnabled: false,
    roomVolume: 0,
  };
}

export function coldStartAmbienceCommands(input: {
  hydrated: boolean;
  prefs?: Partial<MusicPreferences> | null;
}): AmbienceCommand[] {
  if (!input.hydrated) return [];
  const prefs = parseMusicPreferences({ ...(input.prefs ?? {}) });
  if (!prefs.roomAmbienceEnabled) return [];
  return [{ type: "playAmbient", kind: ambientForRoom(prefs.room) }];
}

export function shouldPlayRoomAmbience(hydrated: boolean, roomAmbienceEnabled: boolean) {
  return hydrated && roomAmbienceEnabled === true;
}
