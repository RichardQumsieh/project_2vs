import * as SecureStore from "expo-secure-store";
import type { LittleWinEntry } from "./companion-api";

function safeKey(prefix: string, userId: string): string {
  const clean = userId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 40) || "me";
  return `${prefix}_${clean}`;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function hasSeenWelcomeBackToday(userId: string): Promise<boolean> {
  try {
    const val = await SecureStore.getItemAsync(safeKey("sophia_wb_date", userId));
    return val === todayKey();
  } catch {
    return false;
  }
}

export async function markWelcomeBackSeenToday(userId: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(safeKey("sophia_wb_date", userId), todayKey());
  } catch {
    // Non-fatal
  }
}

export async function loadLittleWins(userId: string): Promise<LittleWinEntry[]> {
  try {
    const raw = await SecureStore.getItemAsync(safeKey("sophia_little_wins", userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LittleWinEntry[]).slice(0, 20) : [];
  } catch {
    return [];
  }
}

export async function saveLittleWins(userId: string, wins: LittleWinEntry[]): Promise<void> {
  try {
    // Keep within SecureStore value size limits (~2 KB)
    await SecureStore.setItemAsync(safeKey("sophia_little_wins", userId), JSON.stringify(wins.slice(0, 15)));
  } catch {
    // Non-fatal
  }
}
