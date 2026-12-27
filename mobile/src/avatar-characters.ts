/**
 * Bundled 3D studio characters: Sophia (default) and Oscar.
 *
 * Each character's GLB is loaded lazily via its getter so the runtime only
 * decodes and holds the active character's mesh and textures in memory.
 */
import * as SecureStore from "expo-secure-store";
import { useEffect, useState } from "react";
import type { VoicePersona } from "./voice-select";
import { resolveLanguage, translate, type CopyKey, type TranslateVars } from "./i18n-core";

export type CharacterId = "sophia" | "oscar";

export const DEFAULT_CHARACTER_ID: CharacterId = "sophia";

const CHARACTER_STORAGE_KEY = "sophia_avatar_character_v1";
const CHARACTER_LANGUAGE_KEY = "sophia_app_language";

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

/**
 * Same language choice as i18n.ts, read without importing it: i18n.ts and expo-localization pull in expo modules,
 * which this module's unit tests cannot load. The device locale comes from Intl.
 */
function t(key: CopyKey, vars?: TranslateVars): string {
  let stored: string | null = null;
  let device: string | null = null;
  try { stored = SecureStore.getItem(CHARACTER_LANGUAGE_KEY); } catch { stored = null; }
  try { device = Intl.DateTimeFormat().resolvedOptions().locale ?? null; } catch { device = null; }
  return translate(resolveLanguage(stored, device), key, vars);
}

/** Character-specific UI copy using the active character's name and pronouns, in the app language. */
export function characterCopy(id: CharacterId): CharacterCopy {
  const c = getCharacter(id);
  const { pronouns: p } = c;
  const oscar = c.id === "oscar";
  const name = oscar ? t("character.oscar") : t("character.sophia");
  return {
    name,
    pronouns: p,
    talkPlaceholder: t("character.talkTo", { name }),
    emptyPrompt: oscar ? t("character.emptyOscar") : t("character.emptySophia"),
    movingOnOwn: oscar ? t("character.movingOnOwnOscar") : t("character.movingOnOwnSophia"),
    arriving: t("character.arriving", { name }),
    couldntAppear: t("character.couldntAppear", { name }),
    modelDidntLoad: oscar ? t("character.modelDidntLoadOscar") : t("character.modelDidntLoadSophia"),
    tryLoadingAgain: t("character.tryLoadingAgain", { name }),
    recenterLabel: t("character.recenter", { name }),
    dragToTurnLabel: oscar ? t("character.dragToTurnOscar") : t("character.dragToTurnSophia"),
    autoToggleLabel: oscar ? t("character.autoToggleOscar") : t("character.autoToggleSophia"),
    pastChatsLabel: t("character.pastChats", { name }),
    muteVoiceLabel: oscar ? t("character.muteVoiceOscar") : t("character.muteVoiceSophia"),
    unmuteVoiceLabel: oscar ? t("character.unmuteVoiceOscar") : t("character.unmuteVoiceSophia"),
    stopSpeakingLabel: t("character.stopSpeaking", { name }),
    sendToLabel: t("character.sendTo", { name }),
    phaseCopy: {
      model: oscar ? t("character.phaseModelOscar") : t("character.phaseModelSophia"),
      skin: oscar ? t("character.phaseSkinOscar") : t("character.phaseSkinSophia"),
      stage: t("character.phaseStage"),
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
