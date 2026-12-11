import type { JsonValue } from "../../frontend/lib/living/sandbox";
import type { MiniAppStore } from "../../frontend/lib/living/mini-runtime";
import { validateMiniAppDefinition, validateUiScreen, type MiniAppDefinition, type UiScreen } from "../../frontend/lib/living/ui-spec";

/**
 * The mini-app library and each mini-app's private storage. Both live in the phone's encrypted
 * SQLite database (see living-kv.ts); nothing here goes to the server. Every item is validated
 * again when it is read back, so a tampered row can never reach the renderer or the sandbox.
 */

export type LivingKv = {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
};

export type LibraryItem =
  | { kind: "miniapp"; app: MiniAppDefinition; savedAt: string }
  | { kind: "screen"; id: string; prompt: string; screen: UiScreen; savedAt: string };

export const LIBRARY_KEY = "living:library:v1";
export const LIBRARY_MAX = 60;
const storeKey = (appId: string) => "living:store:" + appId;

export function libraryItemId(item: LibraryItem) {
  return item.kind === "miniapp" ? item.app.id : item.id;
}

function readItem(value: unknown): LibraryItem | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const savedAt = typeof record.savedAt === "string" ? record.savedAt : new Date(0).toISOString();
  if (record.kind === "miniapp") {
    const app = validateMiniAppDefinition(record.app);
    return app.ok ? { kind: "miniapp", app: app.app, savedAt } : null;
  }
  if (record.kind === "screen" && typeof record.id === "string") {
    const screen = validateUiScreen(record.screen);
    return screen.ok ? { kind: "screen", id: record.id.slice(0, 64), prompt: typeof record.prompt === "string" ? record.prompt.slice(0, 400) : "", screen: screen.screen, savedAt } : null;
  }
  return null;
}

const listeners = new Set<() => void>();
export function subscribeLibrary(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function changed() { listeners.forEach((listener) => listener()); }

export async function loadLibrary(kv: LivingKv): Promise<LibraryItem[]> {
  const raw = await kv.get(LIBRARY_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map(readItem).filter((item): item is LibraryItem => item !== null) : [];
  } catch {
    return [];
  }
}

export async function saveLibraryItem(kv: LivingKv, item: LibraryItem) {
  const current = await loadLibrary(kv);
  const id = libraryItemId(item);
  const next = [item, ...current.filter((entry) => libraryItemId(entry) !== id)].slice(0, LIBRARY_MAX);
  await kv.set(LIBRARY_KEY, JSON.stringify(next));
  changed();
  return next;
}

export async function removeLibraryItem(kv: LivingKv, id: string) {
  const next = (await loadLibrary(kv)).filter((entry) => libraryItemId(entry) !== id);
  await kv.set(LIBRARY_KEY, JSON.stringify(next));
  await kv.remove(storeKey(id));
  changed();
  return next;
}

export async function loadMiniStore(kv: LivingKv, appId: string): Promise<MiniAppStore> {
  const raw = await kv.get(storeKey(appId));
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as { [key: string]: JsonValue } : {};
  } catch {
    return {};
  }
}

export async function saveMiniStore(kv: LivingKv, appId: string, store: MiniAppStore) {
  await kv.set(storeKey(appId), JSON.stringify(store));
}

export function memoryKv(): LivingKv & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (key) => data.get(key) ?? null,
    set: async (key, value) => { data.set(key, value); },
    remove: async (key) => { data.delete(key); },
  };
}

// Shares wait here until the target chat is open and unlocked, then go down its normal E2EE send path.
const queuedShares = new Map<string, string[]>();
export function queueLivingShare(conversationId: string, plaintext: string) {
  const list = queuedShares.get(conversationId) ?? [];
  list.push(plaintext);
  queuedShares.set(conversationId, list.slice(-5));
}
export function takeLivingShares(conversationId: string) {
  const list = queuedShares.get(conversationId) ?? [];
  queuedShares.delete(conversationId);
  return list;
}
