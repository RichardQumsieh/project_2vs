/**
 * Sophia's voice. The default engine is the cloud neural voice (POST /voice/tts, see
 * cloud-voice-engine.ts); on-device text-to-speech (expo-speech) is the fallback.
 *
 * Everything talks to the `SpeechEngine` interface, so a server voice (for
 * example an xAI or other cloud TTS that streams audio plus word timings) can be
 * swapped in later with `setSpeechEngine()` without touching the Avatar Room.
 */
import * as Speech from "expo-speech";
import * as Localization from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { createCloudSpeechEngine } from "./cloud-voice-engine";
import { pickVoice, speakableText, speechLanguage, type VoiceInfo, type VoicePersona } from "./voice-select";
import { avatarCharacterStore, getCharacter } from "./avatar-characters";

export type SpeakCallbacks = {
  /** Audio actually started (engines often lag 100–400 ms). */
  onStart?: () => void;
  /** The engine reached the word starting at this character of the original text. */
  onBoundary?: (charIndex: number) => void;
  /** Finished naturally. */
  onDone?: () => void;
  /** Stopped early by `stop()`. */
  onStopped?: () => void;
  onError?: (error: Error) => void;
  /** Live loudness 0..1 of the real audio, when the engine can measure it. */
  onLevel?: (level: number) => void;
};

export type SpeakRequest = SpeakCallbacks & {
  text: string;
  /** 1 = the engine's natural rate. */
  rate?: number;
  /** The avatar's emotion for this line; shapes the delivery of the cloud voice. */
  emotion?: string;
};

export interface SpeechEngine {
  readonly id: string;
  /** Whether this engine reports word boundaries (else the estimate drives sync). */
  readonly reportsBoundaries: boolean;
  speak(request: SpeakRequest): void;
  stop(): void;
}

/** A touch under the default rate and pitch: unhurried and warm, not robotic. */
export const SOPHIA_RATE = 0.96;
const SOPHIA_PITCH = 0.98;
/** Default companion persona: Sophia is feminine; Oscar switches dynamically to masculine. */
export const SOPHIA_PERSONA: VoicePersona = "feminine";

let voiceCache: Promise<VoiceInfo[]> | null = null;

function voices() {
  voiceCache ??= Speech.getAvailableVoicesAsync()
    .then((list) => {
      // Android can answer empty until its TTS service binds; ask again next time.
      if (list.length === 0) voiceCache = null;
      return list as VoiceInfo[];
    })
    .catch(() => {
      voiceCache = null;
      return [];
    });
  return voiceCache;
}

function deviceLocale() {
  try {
    return Localization.getLocales()[0]?.languageTag ?? "en-US";
  } catch {
    return "en-US";
  }
}

/** On-device TTS through expo-speech. */
export function createDeviceSpeechEngine(persona: VoicePersona = SOPHIA_PERSONA): SpeechEngine {
  let token = 0;
  return {
    id: "device",
    reportsBoundaries: true,
    speak(request) {
      const mine = ++token;
      const live = () => mine === token;
      void Speech.stop().catch(() => undefined);
      const spoken = speakableText(request.text);
      // speakableText can shift characters; boundaries map back by word order.
      const offsets = mapOffsets(request.text, spoken);
      void voices().then((list) => {
        if (!live()) return;
        const language = speechLanguage(request.text, deviceLocale());
        const voice = pickVoice(list, language, persona);
        Speech.speak(spoken.slice(0, Speech.maxSpeechInputLength || 4000), {
          language: voice?.language ?? language,
          voice: voice?.identifier,
          rate: request.rate ?? SOPHIA_RATE,
          // Without a known masculine voice, a slightly lower pitch keeps it in character.
          pitch: persona === "masculine" && voice && !/male|-x-(iom|iol|tpd|rjs|gbd)/i.test(`${voice.name} ${voice.identifier}`) ? SOPHIA_PITCH * 0.94 : SOPHIA_PITCH,
          onStart: () => { if (live()) request.onStart?.(); },
          onBoundary: (event: unknown) => {
            if (!live()) return;
            const charIndex = (event as { charIndex?: unknown } | null)?.charIndex;
            if (typeof charIndex === "number") request.onBoundary?.(offsets(charIndex));
          },
          onDone: () => { if (live()) request.onDone?.(); },
          onStopped: () => { if (live()) request.onStopped?.(); },
          onError: (error: Error) => { if (live()) request.onError?.(error); },
        });
      });
    },
    stop() {
      token += 1;
      void Speech.stop().catch(() => undefined);
    },
  };
}

/** Maps a character offset in the cleaned text back to the original by word number. */
function mapOffsets(original: string, spoken: string) {
  if (original === spoken) return (index: number) => index;
  const starts = (text: string) => [...text.matchAll(/\S+/g)].map((match) => match.index ?? 0);
  const from = starts(spoken);
  const to = starts(original);
  return (index: number) => {
    let word = 0;
    while (word + 1 < from.length && from[word + 1] <= index) word += 1;
    return to[Math.min(word, to.length - 1)] ?? 0;
  };
}

let engine: SpeechEngine | null = null;
let enginePersona: VoicePersona | null = null;
let customEngine = false;

export function speechEngine(): SpeechEngine {
  if (customEngine && engine) return engine;
  const persona = getCharacter(avatarCharacterStore.get()).persona;
  if (!engine || enginePersona !== persona) {
    enginePersona = persona;
    engine = createCloudSpeechEngine({ fallback: createDeviceSpeechEngine(persona), persona });
  }
  return engine;
}

/** Swap in another engine, e.g. a server TTS. Stops whatever is speaking now. */
export function setSpeechEngine(next: SpeechEngine) {
  engine?.stop();
  engine = next;
  customEngine = true;
}

export function stopSophiaVoice() {
  engine?.stop();
}

const MUTE_KEY = "sophia.voiceMuted";

export async function loadVoiceMuted(): Promise<boolean> {
  const value = await SecureStore.getItemAsync(MUTE_KEY).catch(() => null);
  return value === "1";
}

export async function saveVoiceMuted(muted: boolean): Promise<void> {
  await SecureStore.setItemAsync(MUTE_KEY, muted ? "1" : "0").catch(() => undefined);
}

const AUTO_SEND_KEY = "sophia.autoSend";

/** Off unless the person turned it on: Sophia asks before sending anything. */
export async function loadAutoSend(): Promise<boolean> {
  const value = await SecureStore.getItemAsync(AUTO_SEND_KEY).catch(() => null);
  return value === "1";
}

export async function saveAutoSend(enabled: boolean): Promise<void> {
  await SecureStore.setItemAsync(AUTO_SEND_KEY, enabled ? "1" : "0").catch(() => undefined);
}
