/**
 * Per-user preference between the 3D Avatar Studio ("studio") and
 * distraction-free full-screen Chat-only mode ("chat").
 */
import * as SecureStore from "expo-secure-store";
import { useEffect, useState } from "react";

export type SophiaViewMode = "studio" | "chat";

export const DEFAULT_VIEW_MODE: SophiaViewMode = "studio";

const STORAGE_PREFIX = "sophia_view_mode_v1";

export function normalizeViewMode(value: string | null | undefined): SophiaViewMode {
  return value === "chat" ? "chat" : DEFAULT_VIEW_MODE;
}

export function viewModeStorageKey(userId?: string | null): string {
  const clean = typeof userId === "string" ? userId.replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 64) : "";
  return clean ? `${STORAGE_PREFIX}_${clean}` : STORAGE_PREFIX;
}

type Listener = (mode: SophiaViewMode) => void;

class ViewModeStore {
  private current: SophiaViewMode = DEFAULT_VIEW_MODE;
  private activeKey = STORAGE_PREFIX;
  private loadedKey: string | null = null;
  private listeners = new Set<Listener>();

  get(): SophiaViewMode {
    return this.current;
  }

  loadForUser(userId?: string | null): SophiaViewMode {
    const key = viewModeStorageKey(userId);
    if (this.loadedKey === key) return this.current;
    this.activeKey = key;
    this.loadedKey = key;
    let stored: string | null = null;
    try {
      stored = SecureStore.getItem(key);
    } catch {
      stored = null;
    }
    const next = normalizeViewMode(stored);
    if (next !== this.current) {
      this.current = next;
      this.emit();
    }
    return this.current;
  }

  set(mode: SophiaViewMode, userId?: string | null): void {
    const normalized = normalizeViewMode(mode);
    const key = userId !== undefined ? viewModeStorageKey(userId) : this.activeKey;
    this.activeKey = key;
    this.loadedKey = key;
    if (this.current !== normalized) {
      this.current = normalized;
      this.emit();
    }
    try {
      SecureStore.setItem(key, normalized);
    } catch {
      // Ignore storage errors on restricted platforms
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    for (const listener of this.listeners) listener(this.current);
  }
}

export const sophiaViewModeStore = new ViewModeStore();

export function useSophiaViewMode(userId?: string | null): [SophiaViewMode, (mode: SophiaViewMode) => void] {
  const [mode, setMode] = useState<SophiaViewMode>(() => sophiaViewModeStore.loadForUser(userId));
  useEffect(() => {
    setMode(sophiaViewModeStore.loadForUser(userId));
    return sophiaViewModeStore.subscribe(setMode);
  }, [userId]);
  return [mode, (next) => sophiaViewModeStore.set(next, userId)];
}
