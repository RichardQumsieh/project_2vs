/** Emoji picker memory: recently used emoji and the default skin tone, kept on this device only. */
import * as SecureStore from "expo-secure-store";
import { useEffect, useState } from "react";
import { DEFAULT_EMOJI_PREFS, parseEmojiPrefs, pushRecent, toneOf, type EmojiPrefs, type SkinTone } from "./emoji-model";

const KEY = "sophia_emoji_prefs";
let cache: EmojiPrefs | null = null;
let loading: Promise<EmojiPrefs> | null = null;
const listeners = new Set<(prefs: EmojiPrefs) => void>();

function emit(next: EmojiPrefs) {
  cache = next;
  listeners.forEach((listener) => listener(next));
  void SecureStore.setItemAsync(KEY, JSON.stringify(next)).catch(() => undefined);
}

function load(): Promise<EmojiPrefs> {
  if (cache) return Promise.resolve(cache);
  loading ??= SecureStore.getItemAsync(KEY)
    .then((raw) => parseEmojiPrefs(raw))
    .catch(() => ({ ...DEFAULT_EMOJI_PREFS }))
    .then((prefs) => {
      cache ??= prefs;
      return cache;
    });
  return loading;
}

/** Call after an emoji is sent, inserted or used as a reaction. */
export function recordEmojiUse(emoji: string) {
  void load().then((prefs) => emit({ ...prefs, recents: pushRecent(prefs.recents, emoji) }));
}

/** Remembers a skin tone chosen from the long-press bar as the new default. */
export function chooseEmojiTone(emoji: string, tone: SkinTone = toneOf(emoji)) {
  void load().then((prefs) => emit({ recents: pushRecent(prefs.recents, emoji), tone }));
}

export function useEmojiPrefs(): EmojiPrefs {
  const [prefs, setPrefs] = useState<EmojiPrefs>(() => cache ?? DEFAULT_EMOJI_PREFS);
  useEffect(() => {
    let alive = true;
    const listener = (next: EmojiPrefs) => { if (alive) setPrefs(next); };
    listeners.add(listener);
    void load().then((loaded) => { if (alive) setPrefs(loaded); });
    return () => {
      alive = false;
      listeners.delete(listener);
    };
  }, []);
  return prefs;
}
