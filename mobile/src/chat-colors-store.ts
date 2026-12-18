import * as SecureStore from "expo-secure-store";
import { useEffect, useState } from "react";
import {
  CHAT_COLORS_STORAGE_KEY,
  parseChatColorConfig,
  type ChatColorConfig,
} from "./chat-colors-model";

let cached: ChatColorConfig | null = null;
let loaded = false;
const listeners = new Set<(value: ChatColorConfig | null) => void>();

function notify() {
  for (const fn of listeners) fn(cached);
}

export function getChatColors(): ChatColorConfig | null {
  return cached;
}

export async function loadChatColors(): Promise<ChatColorConfig | null> {
  if (loaded) return cached;
  try {
    const raw = await SecureStore.getItemAsync(CHAT_COLORS_STORAGE_KEY);
    cached = parseChatColorConfig(raw);
    loaded = true;
    notify();
    return cached;
  } catch {
    loaded = true;
    return cached;
  }
}

export async function setChatColors(next: ChatColorConfig | null): Promise<void> {
  cached = next;
  loaded = true;
  notify();
  try {
    if (next) await SecureStore.setItemAsync(CHAT_COLORS_STORAGE_KEY, JSON.stringify(next));
    else await SecureStore.deleteItemAsync(CHAT_COLORS_STORAGE_KEY);
  } catch {
    // Keep in-memory state if SecureStore is unavailable.
  }
}

export function subscribeChatColors(fn: (value: ChatColorConfig | null) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useChatColors(): ChatColorConfig | null {
  const [value, setValue] = useState<ChatColorConfig | null>(() => cached);
  useEffect(() => {
    let alive = true;
    void loadChatColors().then((v) => { if (alive) setValue(v); });
    const unsub = subscribeChatColors((v) => { if (alive) setValue(v); });
    return () => { alive = false; unsub(); };
  }, []);
  return value;
}
