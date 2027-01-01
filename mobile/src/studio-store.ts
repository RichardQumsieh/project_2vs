import {
  STUDIO_CAPABILITIES, studioBundleBytes, studioDiff, studioSlug, validateStudioFiles,
  type StudioCapability, type StudioFiles,
} from "../../frontend/lib/studio/spec";

/**
 * Living Studio storage. Every app lives in its own folder under the phone's private document
 * directory: versions (whole bundles, one JSON file each), chats, and the app's own data (a
 * key-value file plus a file store). Nothing here goes to the server, and nothing is in SQLite,
 * so an app is only limited by the phone's free space.
 *
 *   studio/index.json                   list of apps (metadata only)
 *   studio/apps/<id>/v/<n>.json         version n: files, prompt, diff
 *   studio/apps/<id>/chats.json         every chat about the app
 *   studio/apps/<id>/data/kv.json       sophia.storage
 *   studio/apps/<id>/data/files/<name>  sophia.files
 */

export type StudioFsEntry = { name: string; bytes: number; modified: number };
export type StudioFs = {
  readText: (path: string) => Promise<string | null>;
  writeText: (path: string, text: string) => Promise<void>;
  readBase64: (path: string) => Promise<string | null>;
  writeBase64: (path: string, base64: string) => Promise<void>;
  /** Removes a file or a whole folder. */
  remove: (path: string) => Promise<void>;
  list: (dir: string) => Promise<StudioFsEntry[]>;
  /** Total bytes under a folder (recursive). */
  size: (path: string) => Promise<number>;
  freeBytes: () => Promise<number | null>;
};

export type StudioOrigin = "sophia" | "template" | "remix";
export type StudioPermissions = Partial<Record<StudioCapability, "granted">>;
export type StudioAppMeta = {
  id: string;
  name: string;
  emoji: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  versions: number[];
  bytes: number;
  origin: StudioOrigin;
  remixOf?: string;
  permissions: StudioPermissions;
  activeChatId: string | null;
};
export type StudioVersion = {
  n: number;
  createdAt: string;
  prompt: string;
  reply?: string;
  chatId?: string;
  restoredFrom?: number;
  files: StudioFiles;
  bytes: number;
  diff: { added: string[]; removed: string[]; changed: string[]; changedBytes: number };
};
export type StudioVersionSummary = Omit<StudioVersion, "files">;
export type StudioMessage = { id: string; role: "user" | "assistant"; text: string; at: string; version?: number; error?: boolean };
export type StudioChat = { id: string; title: string; createdAt: string; updatedAt: string; messages: StudioMessage[] };

export const STUDIO_MAX_VERSIONS = 40;
export const STUDIO_MAX_CHATS = 30;
export const STUDIO_MAX_MESSAGES = 200;
export const STUDIO_KV_MAX_BYTES = 20_000_000;

const INDEX = "index.json";
const appDir = (id: string) => "apps/" + id;
const versionPath = (id: string, n: number) => appDir(id) + "/v/" + n + ".json";
const chatsPath = (id: string) => appDir(id) + "/chats.json";
export const studioDataDir = (id: string) => appDir(id) + "/data";
const kvPath = (id: string) => studioDataDir(id) + "/kv.json";
export const studioFilesDir = (id: string) => studioDataDir(id) + "/files";

const APP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const STUDIO_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 1024) return Math.max(0, Math.round(bytes || 0)) + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0) + " KB";
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB";
}

function readMeta(value: unknown): StudioAppMeta | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  if (typeof r.id !== "string" || !APP_ID.test(r.id) || typeof r.name !== "string") return null;
  const versions = Array.isArray(r.versions) ? r.versions.filter((n): n is number => Number.isInteger(n) && (n as number) > 0) : [];
  const permissions: StudioPermissions = {};
  if (r.permissions && typeof r.permissions === "object") {
    for (const cap of STUDIO_CAPABILITIES) if ((r.permissions as Record<string, unknown>)[cap] === "granted") permissions[cap] = "granted";
  }
  return {
    id: r.id,
    name: r.name.slice(0, 60),
    emoji: typeof r.emoji === "string" ? r.emoji.slice(0, 8) : "🧩",
    description: typeof r.description === "string" ? r.description.slice(0, 200) : "",
    createdAt: typeof r.createdAt === "string" ? r.createdAt : new Date(0).toISOString(),
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : new Date(0).toISOString(),
    version: Number.isInteger(r.version) ? r.version as number : versions[versions.length - 1] ?? 1,
    versions,
    bytes: typeof r.bytes === "number" ? r.bytes : 0,
    origin: r.origin === "remix" || r.origin === "template" ? r.origin : "sophia",
    ...(typeof r.remixOf === "string" ? { remixOf: r.remixOf.slice(0, 80) } : {}),
    permissions,
    activeChatId: typeof r.activeChatId === "string" ? r.activeChatId : null,
  };
}

export type StudioStoreOptions = { now?: () => Date; randomId?: () => string };

export class StudioStore {
  private queue: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();
  private now: () => Date;
  private randomId: () => string;

  constructor(private fs: StudioFs, options: StudioStoreOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.randomId = options.randomId ?? (() => Math.random().toString(36).slice(2, 8));
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private changed() { this.listeners.forEach((listener) => listener()); }

  /** Index writes are serialized so two quick saves never lose each other. */
  private locked<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async readJson<T>(path: string, fallback: T): Promise<T> {
    const raw = await this.fs.readText(path);
    if (!raw) return fallback;
    try { return JSON.parse(raw) as T; } catch { return fallback; }
  }

  async listApps(): Promise<StudioAppMeta[]> {
    const raw = await this.readJson<unknown[]>(INDEX, []);
    return (Array.isArray(raw) ? raw : []).map(readMeta).filter((meta): meta is StudioAppMeta => meta !== null)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getApp(id: string) {
    return (await this.listApps()).find((meta) => meta.id === id) ?? null;
  }

  private async writeIndex(apps: StudioAppMeta[]) {
    await this.fs.writeText(INDEX, JSON.stringify(apps));
  }

  private async updateMeta(id: string, change: (meta: StudioAppMeta) => StudioAppMeta) {
    return this.locked(async () => {
      const apps = await this.listApps();
      const index = apps.findIndex((meta) => meta.id === id);
      if (index < 0) throw new Error("This app no longer exists.");
      apps[index] = change(apps[index]!);
      await this.writeIndex(apps);
      return apps[index]!;
    });
  }

  private newId(name: string, taken: Set<string>) {
    for (let i = 0; i < 20; i += 1) {
      const id = (studioSlug(name).slice(0, 40) + "-" + this.randomId()).replace(/[^a-z0-9-]/g, "").slice(0, 60);
      if (APP_ID.test(id) && !taken.has(id)) return id;
    }
    throw new Error("Could not name the app.");
  }

  async createApp(input: { name: string; emoji?: string; description?: string; files: StudioFiles; prompt: string; reply?: string; origin?: StudioOrigin; remixOf?: string; firstMessage?: string }): Promise<{ meta: StudioAppMeta; chat: StudioChat }> {
    const checked = validateStudioFiles(input.files);
    if (!checked.ok) throw new Error(checked.error);
    const at = this.now().toISOString();
    const result = await this.locked(async () => {
      const apps = await this.listApps();
      const id = this.newId(input.name, new Set(apps.map((meta) => meta.id)));
      const chat: StudioChat = { id: "c-" + this.randomId(), title: "Chat 1", createdAt: at, updatedAt: at, messages: [] };
      if (input.firstMessage ?? input.prompt) chat.messages.push({ id: "m-" + this.randomId(), role: "user", text: (input.firstMessage ?? input.prompt).slice(0, 2000), at });
      if (input.reply) chat.messages.push({ id: "m-" + this.randomId(), role: "assistant", text: input.reply.slice(0, 2000), at, version: 1 });
      const version: StudioVersion = { n: 1, createdAt: at, prompt: input.prompt.slice(0, 2000), ...(input.reply ? { reply: input.reply.slice(0, 2000) } : {}), chatId: chat.id, files: checked.files, bytes: checked.bytes, diff: { added: Object.keys(checked.files).sort(), removed: [], changed: [], changedBytes: checked.bytes } };
      await this.fs.writeText(versionPath(id, 1), JSON.stringify(version));
      await this.fs.writeText(chatsPath(id), JSON.stringify([chat]));
      const meta: StudioAppMeta = {
        id, name: input.name.trim().slice(0, 60) || "My app", emoji: input.emoji?.trim().slice(0, 8) || "🧩", description: input.description?.slice(0, 200) ?? "",
        createdAt: at, updatedAt: at, version: 1, versions: [1], bytes: checked.bytes, origin: input.origin ?? "sophia",
        ...(input.remixOf ? { remixOf: input.remixOf.slice(0, 80) } : {}), permissions: {}, activeChatId: chat.id,
      };
      await this.writeIndex([meta, ...apps]);
      return { meta, chat };
    });
    this.changed();
    return result;
  }

  async loadVersion(id: string, n: number): Promise<StudioVersion | null> {
    const raw = await this.readJson<StudioVersion | null>(versionPath(id, n), null);
    if (!raw) return null;
    const files = validateStudioFiles(raw.files);
    if (!files.ok) return null;
    return { ...raw, files: files.files };
  }

  async loadCurrent(id: string) {
    const meta = await this.getApp(id);
    return meta ? this.loadVersion(id, meta.version) : null;
  }

  async listVersions(id: string): Promise<StudioVersionSummary[]> {
    const meta = await this.getApp(id);
    if (!meta) return [];
    const out: StudioVersionSummary[] = [];
    for (const n of [...meta.versions].reverse()) {
      const version = await this.loadVersion(id, n);
      if (!version) continue;
      const { files: _files, ...summary } = version;
      out.push(summary);
    }
    return out;
  }

  /** Save a new version (every generation and every restore makes one) and make it current. */
  async addVersion(id: string, input: { files: StudioFiles; prompt: string; reply?: string; chatId?: string; restoredFrom?: number; name?: string; emoji?: string; description?: string }): Promise<StudioVersion> {
    const checked = validateStudioFiles(input.files);
    if (!checked.ok) throw new Error(checked.error);
    const version = await this.locked(async () => {
      const apps = await this.listApps();
      const index = apps.findIndex((entry) => entry.id === id);
      if (index < 0) throw new Error("This app no longer exists.");
      const meta = apps[index]!;
      const previous = await this.loadVersion(id, meta.version);
      const n = Math.max(0, ...meta.versions) + 1;
      const diff = studioDiff(previous?.files ?? {}, checked.files);
      const at = this.now().toISOString();
      const nextVersion: StudioVersion = {
        n, createdAt: at, prompt: input.prompt.slice(0, 2000), ...(input.reply ? { reply: input.reply.slice(0, 2000) } : {}),
        ...(input.chatId ? { chatId: input.chatId } : {}), ...(input.restoredFrom ? { restoredFrom: input.restoredFrom } : {}),
        files: checked.files, bytes: checked.bytes,
        diff: { added: diff.added, removed: diff.removed, changed: diff.changed, changedBytes: diff.changedBytes },
      };
      await this.fs.writeText(versionPath(id, n), JSON.stringify(nextVersion));
      const versions = [...meta.versions, n];
      const dropped = versions.length > STUDIO_MAX_VERSIONS ? versions.splice(0, versions.length - STUDIO_MAX_VERSIONS) : [];
      for (const old of dropped) await this.fs.remove(versionPath(id, old));
      apps[index] = {
        ...meta, version: n, versions, bytes: checked.bytes, updatedAt: at,
        ...(input.name?.trim() ? { name: input.name.trim().slice(0, 60) } : {}),
        ...(input.emoji?.trim() ? { emoji: input.emoji.trim().slice(0, 8) } : {}),
        ...(input.description?.trim() ? { description: input.description.trim().slice(0, 200) } : {}),
      };
      await this.writeIndex(apps);
      return nextVersion;
    });
    this.changed();
    return version;
  }

  /** Restoring copies an old version forward, so history is never lost. */
  async restoreVersion(id: string, n: number) {
    const old = await this.loadVersion(id, n);
    if (!old) throw new Error("That version is gone.");
    return this.addVersion(id, { files: old.files, prompt: "Restored version " + n, restoredFrom: n });
  }

  async renameApp(id: string, name: string, emoji?: string) {
    const meta = await this.updateMeta(id, (current) => ({ ...current, name: name.trim().slice(0, 60) || current.name, ...(emoji?.trim() ? { emoji: emoji.trim().slice(0, 8) } : {}) }));
    this.changed();
    return meta;
  }

  async deleteApp(id: string) {
    if (!APP_ID.test(id)) return;
    await this.locked(async () => {
      const apps = await this.listApps();
      await this.writeIndex(apps.filter((meta) => meta.id !== id));
    });
    await this.fs.remove(appDir(id));
    this.changed();
  }

  async setPermission(id: string, capability: StudioCapability, granted: boolean) {
    const meta = await this.updateMeta(id, (current) => {
      const permissions = { ...current.permissions };
      if (granted) permissions[capability] = "granted"; else delete permissions[capability];
      return { ...current, permissions };
    });
    this.changed();
    return meta;
  }

  /** Bundle, version history and the app's own data, in bytes. */
  async appSize(id: string) {
    const meta = await this.getApp(id);
    const [history, data] = await Promise.all([this.fs.size(appDir(id) + "/v"), this.fs.size(studioDataDir(id))]);
    return { bundle: meta?.bytes ?? 0, history, data, total: history + data };
  }

  // Chats ---------------------------------------------------------------

  async listChats(id: string): Promise<StudioChat[]> {
    const chats = await this.readJson<StudioChat[]>(chatsPath(id), []);
    return Array.isArray(chats) ? chats.filter((chat) => chat && typeof chat.id === "string" && Array.isArray(chat.messages)) : [];
  }

  private async writeChats(id: string, chats: StudioChat[]) {
    await this.fs.writeText(chatsPath(id), JSON.stringify(chats.slice(-STUDIO_MAX_CHATS)));
  }

  async createChat(id: string, title?: string): Promise<StudioChat> {
    const chat = await this.locked(async () => {
      const chats = await this.listChats(id);
      const at = this.now().toISOString();
      const created: StudioChat = { id: "c-" + this.randomId(), title: (title?.trim() || "Chat " + (chats.length + 1)).slice(0, 40), createdAt: at, updatedAt: at, messages: [] };
      await this.writeChats(id, [...chats, created]);
      return created;
    });
    await this.updateMeta(id, (current) => ({ ...current, activeChatId: chat.id }));
    this.changed();
    return chat;
  }

  async setActiveChat(id: string, chatId: string) {
    await this.updateMeta(id, (current) => ({ ...current, activeChatId: chatId }));
    this.changed();
  }

  async deleteChat(id: string, chatId: string) {
    await this.locked(async () => {
      const chats = (await this.listChats(id)).filter((chat) => chat.id !== chatId);
      await this.writeChats(id, chats);
      const apps = await this.listApps();
      const index = apps.findIndex((entry) => entry.id === id);
      if (index >= 0 && apps[index]!.activeChatId === chatId) {
        apps[index] = { ...apps[index]!, activeChatId: chats[chats.length - 1]?.id ?? null };
        await this.writeIndex(apps);
      }
    });
    this.changed();
  }

  async appendMessage(id: string, chatId: string, message: Omit<StudioMessage, "id" | "at">): Promise<StudioMessage> {
    const saved = await this.locked(async () => {
      const chats = await this.listChats(id);
      const chat = chats.find((entry) => entry.id === chatId);
      if (!chat) throw new Error("That chat is gone.");
      const at = this.now().toISOString();
      const entry: StudioMessage = { ...message, text: message.text.slice(0, 4000), id: "m-" + this.randomId(), at };
      chat.messages = [...chat.messages, entry].slice(-STUDIO_MAX_MESSAGES);
      chat.updatedAt = at;
      if (chat.messages.length === 1 && message.role === "user" && /^Chat \d+$/.test(chat.title)) chat.title = message.text.trim().slice(0, 32) || chat.title;
      await this.writeChats(id, chats);
      return entry;
    });
    this.changed();
    return saved;
  }

  // App data (sophia.storage / sophia.files) ------------------------------

  async kvRead(id: string): Promise<Record<string, unknown>> {
    const raw = await this.readJson<Record<string, unknown>>(kvPath(id), {});
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  }

  async kvWrite(id: string, data: Record<string, unknown>) {
    const text = JSON.stringify(data);
    if (text.length > STUDIO_KV_MAX_BYTES) throw new Error("This app's storage is full (20 MB). Use sophia.files for big data.");
    await this.fs.writeText(kvPath(id), text);
  }
}

/** For tests and previews of apps received in a chat: nothing touches the disk. */
export function memoryStudioFs(): StudioFs & { files: Map<string, string>; free: number | null } {
  const files = new Map<string, string>();
  const self = {
    files,
    free: 1_000_000_000 as number | null,
    readText: async (path: string) => files.get(path) ?? null,
    writeText: async (path: string, text: string) => { files.set(path, text); },
    readBase64: async (path: string) => files.get(path) ?? null,
    writeBase64: async (path: string, base64: string) => { files.set(path, base64); },
    remove: async (path: string) => { for (const key of [...files.keys()]) if (key === path || key.startsWith(path + "/")) files.delete(key); },
    list: async (dir: string) => [...files.entries()].filter(([key]) => key.startsWith(dir + "/") && !key.slice(dir.length + 1).includes("/")).map(([key, value]) => ({ name: key.slice(dir.length + 1), bytes: value.length, modified: 0 })),
    size: async (path: string) => [...files.entries()].filter(([key]) => key === path || key.startsWith(path + "/")).reduce((sum, [, value]) => sum + value.length, 0),
    freeBytes: async () => self.free,
  };
  return self;
}

export { studioBundleBytes };
