/**
 * Bundled 3D studio characters: Sophia (default) and Oscar.
 *
 * Each character's GLB is loaded lazily via its getter so the runtime only
 * decodes and holds the active character's mesh and textures in memory.
 */
import * as SecureStore from "expo-secure-store";
import { useEffect, useState } from "react";
import type { VoicePersona } from "./voice-select";

export type CharacterId = "sophia" | "oscar";

export const DEFAULT_CHARACTER_ID: CharacterId = "sophia";

const CHARACTER_STORAGE_KEY = "sophia_avatar_character_v1";

export type CharacterPronouns = {
  subject: string;
  object: string;
  possessive: string;
  reflexive: string;
};

export type AvatarCharacter = {
  id: CharacterId;
  name: string;
  subtitle: string;
  persona: VoicePersona;
  pronouns: CharacterPronouns;
  glbFilename: string;
  accent: string;
  /** Lazy Metro asset resolver so the non-selected character is not loaded into RAM. */
  loadGlbModule: () => number;
};

export const CHARACTERS: Record<CharacterId, AvatarCharacter> = {
  sophia: {
    id: "sophia",
    name: "Sophia",
    subtitle: "Expressive studio companion",
    persona: "feminine",
    pronouns: { subject: "she", object: "her", possessive: "her", reflexive: "herself" },
    glbFilename: "sophia.glb",
    accent: "#A78BFA",
    loadGlbModule: () => require("../assets/avatars/sophia.glb") as number,
  },
  oscar: {
    id: "oscar",
    name: "Oscar",
    subtitle: "Classic studio companion",
    persona: "masculine",
    pronouns: { subject: "he", object: "him", possessive: "his", reflexive: "himself" },
    glbFilename: "cream-knit.glb",
    accent: "#60A5FA",
    loadGlbModule: () => require("../assets/avatars/cream-knit.glb") as number,
  },
};

export const CHARACTER_LIST: readonly AvatarCharacter[] = [CHARACTERS.sophia, CHARACTERS.oscar];

/** Normalise any persisted or external value; new and unset users always get Sophia. */
export function normalizeCharacterId(value: string | null | undefined): CharacterId {
  return value === "oscar" ? "oscar" : DEFAULT_CHARACTER_ID;
}

export function getCharacter(id: CharacterId = DEFAULT_CHARACTER_ID): AvatarCharacter {
  return CHARACTERS[id] ?? CHARACTERS[DEFAULT_CHARACTER_ID];
}

export type CharacterCopy = {
  name: string;
  pronouns: CharacterPronouns;
  talkPlaceholder: string;
  emptyPrompt: string;
  movingOnOwn: string;
  arriving: string;
  couldntAppear: string;
  modelDidntLoad: string;
  tryLoadingAgain: string;
  recenterLabel: string;
  dragToTurnLabel: string;
  autoToggleLabel: string;
  pastChatsLabel: string;
  muteVoiceLabel: string;
  unmuteVoiceLabel: string;
  stopSpeakingLabel: string;
  sendToLabel: string;
  phaseCopy: {
    model: string;
    skin: string;
    stage: string;
  };
};

/** Character-specific UI copy using the active character's name and pronouns. */
export function characterCopy(id: CharacterId): CharacterCopy {
  const c = getCharacter(id);
  const { name, pronouns: p } = c;
  const capPossessive = p.possessive.charAt(0).toUpperCase() + p.possessive.slice(1);
  return {
    name,
    pronouns: p,
    talkPlaceholder: `Talk to ${name}`,
    emptyPrompt: `Say hello, ask ${p.object} to change the studio to a rainy night, make an image, or send a message to a friend.`,
    movingOnOwn: `Moving on ${p.possessive} own`,
    arriving: `${name} is arriving`,
    couldntAppear: `${name} couldn't appear`,
    modelDidntLoad: `${capPossessive} 3D model didn't load on this phone. You can still talk to ${p.object} below.`,
    tryLoadingAgain: `Try loading ${name} again`,
    recenterLabel: `Recenter ${name}`,
    dragToTurnLabel: `${name}. Drag to turn ${p.object} around, pinch to zoom, double-tap to recenter.`,
    autoToggleLabel: `Let ${name} move on ${p.possessive} own`,
    pastChatsLabel: `Past chats with ${name}`,
    muteVoiceLabel: `Mute ${name}'s voice`,
    unmuteVoiceLabel: `Unmute ${name}'s voice`,
    stopSpeakingLabel: `Stop ${name} speaking`,
    sendToLabel: `Send to ${name}`,
    phaseCopy: {
      model: `Unpacking ${p.possessive} 3D model`,
      skin: `Painting ${p.possessive} true colours`,
      stage: "Setting the stage",
    },
  };
}

let currentCharacter: CharacterId = DEFAULT_CHARACTER_ID;
let hydrated = false;
const listeners = new Set<(id: CharacterId) => void>();

export async function loadSelectedCharacter(): Promise<CharacterId> {
  try {
    const raw = await SecureStore.getItemAsync(CHARACTER_STORAGE_KEY);
    const id = normalizeCharacterId(raw);
    hydrated = true;
    if (id !== currentCharacter) {
      currentCharacter = id;
      for (const listener of listeners) listener(id);
    }
    return id;
  } catch {
    hydrated = true;
    return currentCharacter;
  }
}

export async function saveSelectedCharacter(id: CharacterId): Promise<void> {
  const next = normalizeCharacterId(id);
  currentCharacter = next;
  hydrated = true;
  for (const listener of listeners) listener(next);
  try {
    await SecureStore.setItemAsync(CHARACTER_STORAGE_KEY, next);
  } catch {
    // Non-native / test environment: keep in-memory selection.
  }
}

export const avatarCharacterStore = {
  get: (): CharacterId => currentCharacter,
  set: (id: CharacterId): void => {
    void saveSelectedCharacter(id);
  },
  resetForTests: (id: CharacterId = DEFAULT_CHARACTER_ID): void => {
    currentCharacter = normalizeCharacterId(id);
    hydrated = false;
    for (const listener of listeners) listener(currentCharacter);
  },
  subscribe: (listener: (id: CharacterId) => void): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};

export function useAvatarCharacter(): [CharacterId, (id: CharacterId) => void] {
  const [id, setId] = useState<CharacterId>(() => avatarCharacterStore.get());
  useEffect(() => {
    const unsub = avatarCharacterStore.subscribe(setId);
    if (!hydrated) void loadSelectedCharacter();
    return unsub;
  }, []);
  return [id, avatarCharacterStore.set];
}
