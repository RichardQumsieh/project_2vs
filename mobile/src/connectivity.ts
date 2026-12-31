/**
 * App-wide internet connectivity monitor with flapping debounce and reconnect hooks.
 * Combines passive signals from api.ts (zero extra traffic when healthy) with a
 * lightweight GET /health confirmation/recovery probe, so no extra native module is needed.
 */
import { useEffect, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";

export type ConnectivityState = "online" | "offline" | "reconnected";

export type ConnectivityOptions = {
  probe: () => Promise<boolean>;
  /** Wait before confirming offline on a single failure to debounce brief blips. */
  offlineDebounceMs?: number;
  /** How long to display "Back online" before hiding the banner. */
  reconnectedBannerMs?: number;
  /** Interval to probe while offline so recovery is noticed promptly. */
  offlineProbeIntervalMs?: number;
};

export class ConnectivityMonitor {
  private state: ConnectivityState = "online";
  private listeners = new Set<(state: ConnectivityState) => void>();
  private reconnectListeners = new Set<() => void>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private offlinePollTimer: ReturnType<typeof setInterval> | null = null;
  private recentFailureAt = 0;
  private probing = false;
  private appActive = true;
  private readonly probe: () => Promise<boolean>;
  private readonly offlineDebounceMs: number;
  private readonly reconnectedBannerMs: number;
  private readonly offlineProbeIntervalMs: number;

  constructor(options: ConnectivityOptions) {
    this.probe = options.probe;
    this.offlineDebounceMs = options.offlineDebounceMs ?? 1200;
    this.reconnectedBannerMs = options.reconnectedBannerMs ?? 2600;
    this.offlineProbeIntervalMs = options.offlineProbeIntervalMs ?? 4000;
  }

  getState(): ConnectivityState {
    return this.state;
  }

  isOnline(): boolean {
    return this.state !== "offline";
  }

  subscribe(listener: (state: ConnectivityState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  onReconnect(listener: () => void): () => void {
    this.reconnectListeners.add(listener);
    return () => { this.reconnectListeners.delete(listener); };
  }

  setAppActive(active: boolean): void {
    const wasInactive = !this.appActive;
    this.appActive = active;
    if (!active) {
      this.stopOfflinePoll();
      return;
    }
    if (this.state === "offline") {
      this.startOfflinePoll();
      void this.checkNow();
    } else if (wasInactive) {
      void this.checkNow();
    }
  }

  reportNetworkSuccess(): void {
    this.clearDebounce();
    this.recentFailureAt = 0;
    if (this.state === "offline") {
      this.stopOfflinePoll();
      this.setState("reconnected");
      for (const listener of this.reconnectListeners) {
        try { listener(); } catch { /* isolate listener errors */ }
      }
      this.clearHide();
      this.hideTimer = setTimeout(() => {
        this.hideTimer = null;
        if (this.state === "reconnected") this.setState("online");
      }, this.reconnectedBannerMs);
    }
  }

  reportNetworkFailure(): void {
    if (this.state === "offline") return;
    const now = Date.now();
    // Two rapid failures within 3s confirm offline right away; a single failure triggers a debounced probe.
    if (this.recentFailureAt > 0 && now - this.recentFailureAt < 3000) {
      this.clearDebounce();
      this.goOffline();
      return;
    }
    this.recentFailureAt = now;
    if (this.debounceTimer) return;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.checkNow();
    }, this.offlineDebounceMs);
  }

  async checkNow(): Promise<boolean> {
    if (this.probing) return this.isOnline();
    this.probing = true;
    try {
      const ok = await this.probe();
      if (ok) {
        this.reportNetworkSuccess();
      } else {
        this.goOffline();
      }
      return ok;
    } catch {
      this.goOffline();
      return false;
    } finally {
      this.probing = false;
    }
  }

  dispose(): void {
    this.clearDebounce();
    this.clearHide();
    this.stopOfflinePoll();
    this.listeners.clear();
    this.reconnectListeners.clear();
  }

  private goOffline(): void {
    this.clearDebounce();
    this.clearHide();
    if (this.state !== "offline") {
      this.setState("offline");
    }
    if (this.appActive) this.startOfflinePoll();
  }

  private setState(next: ConnectivityState): void {
    if (this.state === next) return;
    this.state = next;
    for (const listener of this.listeners) {
      try { listener(next); } catch { /* isolate listener errors */ }
    }
  }

  private clearDebounce(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private clearHide(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private startOfflinePoll(): void {
    if (this.offlinePollTimer) return;
    this.offlinePollTimer = setInterval(() => {
      if (this.appActive && this.state === "offline") {
        void this.checkNow();
      }
    }, this.offlineProbeIntervalMs);
  }

  private stopOfflinePoll(): void {
    if (this.offlinePollTimer) {
      clearInterval(this.offlinePollTimer);
      this.offlinePollTimer = null;
    }
  }
}

const rawApiBase = process.env.EXPO_PUBLIC_API_URL || "https://api.sophia-build.com";
const API_BASE = rawApiBase.endsWith("/") ? rawApiBase.slice(0, -1) : rawApiBase;

async function defaultHealthProbe(): Promise<boolean> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 4500) : null;
  try {
    const response = await fetch(`${API_BASE}/health`, {
      method: "GET",
      cache: "no-store",
      ...(controller ? { signal: controller.signal } : {}),
    });
    return response.status > 0;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const connectivity = new ConnectivityMonitor({ probe: defaultHealthProbe });

let appStateBound = false;
export function ensureConnectivityLifecycle(): void {
  if (appStateBound) return;
  appStateBound = true;
  if (typeof AppState?.addEventListener === "function") {
    AppState.addEventListener("change", (next: AppStateStatus) => {
      connectivity.setAppActive(next === "active");
    });
  }
}

export function useConnectivity(): ConnectivityState {
  const [state, setState] = useState<ConnectivityState>(() => connectivity.getState());
  useEffect(() => {
    ensureConnectivityLifecycle();
    setState(connectivity.getState());
    return connectivity.subscribe(setState);
  }, []);
  return state;
}
