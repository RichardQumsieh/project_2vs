import { STUDIO_CAPABILITIES, STUDIO_PROMPTED_CAPABILITIES, type StudioCapability } from "../../frontend/lib/studio/spec";
import { STUDIO_FILE_NAME, studioFilesDir, type StudioFs } from "./studio-store";

/**
 * The native half of window.sophia. Every message from a Studio app is untrusted: it is parsed,
 * permission-checked and size-limited here, whatever the in-page script claims.
 */

export type StudioReply = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string; code?: string };
export type StudioLog = { level: string; message: string };
export type StudioNetRequest = { url: string; method: string; headers: Record<string, string>; body: string | null; as: "text" | "base64" };
export type StudioNetResponse = { ok: boolean; status: number; headers: Record<string, string>; body: string };
export type StudioPhoto = { base64: string; mime: string; width: number; height: number; name: string };

export type StudioBridgeDeps = {
  appId: string;
  appName: string;
  /** Stored grants (only "granted" is remembered; a refusal asks again next time, after a cool-down). */
  isGranted: (capability: StudioCapability) => boolean;
  grant: (capability: StudioCapability) => Promise<void>;
  /** Native "Allow <app> to use your camera?" prompt. */
  ask: (capability: StudioCapability) => Promise<boolean>;
  fs: StudioFs;
  kvRead: () => Promise<Record<string, unknown>>;
  kvWrite: (data: Record<string, unknown>) => Promise<void>;
  haptics: (kind: "tap" | "success" | "warning" | "error") => Promise<void>;
  vibrate: (ms: number) => void;
  clipboardCopy: (text: string) => Promise<void>;
  clipboardPaste: () => Promise<string>;
  photosSave: (base64: string, mime: string, name: string) => Promise<void>;
  photosPick: (multiple: boolean) => Promise<StudioPhoto[]>;
  netFetch: (request: StudioNetRequest) => Promise<StudioNetResponse>;
  /** Hosts an app may never reach with sophia.net (Sophia's own API). */
  blockedHosts: string[];
  onLog?: (log: StudioLog) => void;
  now?: () => number;
};

export const STUDIO_DENY_COOLDOWN_MS = 15_000;
export const STUDIO_MAX_WRITE_BASE64 = 70_000_000;
export const STUDIO_MAX_KV_VALUE = 2_000_000;

class BridgeError extends Error {
  constructor(message: string, readonly code = "Error") { super(message); }
}

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml",
  mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", webm: "video/webm", mp4: "video/mp4", ogg: "audio/ogg",
  json: "application/json", txt: "text/plain", csv: "text/csv", html: "text/html", md: "text/markdown",
};

export function studioMimeFor(name: string) {
  return MIME_BY_EXTENSION[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";
}

/** sophia.net may only reach public https hosts, never Sophia's API, localhost or the local network. */
export function studioNetAllowed(raw: string, blockedHosts: string[]): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return "That is not a valid URL."; }
  if (url.protocol !== "https:") return "Only https:// addresses are allowed.";
  if (url.username || url.password) return "Addresses with passwords are not allowed.";
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (blockedHosts.some((blocked) => host === blocked || host.endsWith("." + blocked))) return "Apps can't call Sophia's own servers.";
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".invalid")) return "Apps can't reach this phone or your local network.";
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host) || /^\d+$/.test(host)) return "Apps can't reach your local network.";
  if (host.includes(":") && (host === "::1" || /^(fc|fd|fe80)/i.test(host) || host.startsWith("::ffff:"))) return "Apps can't reach your local network.";
  return null;
}

const PROMPTED = new Set<StudioCapability>(STUDIO_PROMPTED_CAPABILITIES);

export function createStudioBridge(deps: StudioBridgeDeps) {
  const now = deps.now ?? Date.now;
  const asking = new Map<StudioCapability, Promise<boolean>>();
  const deniedAt = new Map<StudioCapability, number>();
  let kvQueue: Promise<unknown> = Promise.resolve();
  function withKvLock<T>(task: () => Promise<T>): Promise<T> {
    const next = kvQueue.then(task, task);
    kvQueue = next.catch(() => undefined);
    return next;
  }
  const FORBIDDEN_KV_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  function safeKvKey(raw: unknown): string {
    const key = String(raw ?? "").slice(0, 200);
    if (FORBIDDEN_KV_KEYS.has(key)) throw new BridgeError("That storage key is reserved.");
    return key;
  }

  async function permission(value: unknown): Promise<boolean> {
    const capability = String(value) as StudioCapability;
    if (!(STUDIO_CAPABILITIES as readonly string[]).includes(capability)) throw new BridgeError("Unknown capability: " + String(value).slice(0, 30));
    if (!PROMPTED.has(capability) || deps.isGranted(capability)) return true;
    const last = deniedAt.get(capability);
    if (last !== undefined && now() - last < STUDIO_DENY_COOLDOWN_MS) return false;
    const inflight = asking.get(capability);
    if (inflight) return inflight;
    const task = (async () => {
      try {
        const allowed = await deps.ask(capability);
        if (allowed) { await deps.grant(capability); deniedAt.delete(capability); } else deniedAt.set(capability, now());
        return allowed;
      } finally {
        asking.delete(capability);
      }
    })();
    asking.set(capability, task);
    return task;
  }

  async function need(capability: StudioCapability, what: string) {
    if (!(await permission(capability))) throw new BridgeError("Permission for " + what + " was not granted.", "PermissionDenied");
  }

  function record(args: unknown): Record<string, unknown> {
    return args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {};
  }

  function fileName(value: unknown) {
    const name = typeof value === "string" ? value.trim() : "";
    if (!STUDIO_FILE_NAME.test(name) || name.includes("..")) throw new BridgeError("File names may use letters, digits, dot, dash and underscore.");
    return name;
  }

  async function run(op: string, args: unknown): Promise<unknown> {
    const a = record(args);
    switch (op) {
      case "permission":
        return permission(args);
      case "storage.get": {
        const key = safeKvKey(a.key);
        return withKvLock(async () => {
          const data = await deps.kvRead();
          return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
        });
      }
      case "storage.set": {
        const key = safeKvKey(a.key);
        if (!key) throw new BridgeError("Storage keys can't be empty.");
        const value = a.value === undefined ? null : a.value;
        if (JSON.stringify(value).length > STUDIO_MAX_KV_VALUE) throw new BridgeError("That value is too big for sophia.storage; use sophia.files.");
        return withKvLock(async () => {
          const data = { ...(await deps.kvRead()) };
          data[key] = value;
          await deps.kvWrite(data);
          return true;
        });
      }
      case "storage.remove": {
        const key = safeKvKey(a.key);
        return withKvLock(async () => {
          const data = { ...(await deps.kvRead()) };
          delete data[key];
          await deps.kvWrite(data);
          return true;
        });
      }
      case "storage.keys":
        return withKvLock(async () => Object.keys(await deps.kvRead()));
      case "storage.clear":
        return withKvLock(async () => {
          await deps.kvWrite({});
          return true;
        });
      case "files.write": {
        const name = fileName(a.name);
        const base64 = typeof a.base64 === "string" ? a.base64 : "";
        if (base64.length > STUDIO_MAX_WRITE_BASE64) throw new BridgeError("One file can be at most about 50 MB per write.");
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new BridgeError("The file data is not valid.");
        const free = await deps.fs.freeBytes();
        if (free !== null && free < base64.length) throw new BridgeError("Your phone is out of space.");
        await deps.fs.writeBase64(studioFilesDir(deps.appId) + "/" + name, base64);
        return true;
      }
      case "files.read": {
        const name = fileName(a.name);
        const base64 = await deps.fs.readBase64(studioFilesDir(deps.appId) + "/" + name);
        if (base64 === null) throw new BridgeError("No file called " + name + ".", "NotFound");
        return { base64, mime: studioMimeFor(name) };
      }
      case "files.list":
        return deps.fs.list(studioFilesDir(deps.appId));
      case "files.remove":
        await deps.fs.remove(studioFilesDir(deps.appId) + "/" + fileName(a.name));
        return true;
      case "files.usage":
        return { bytes: await deps.fs.size(studioFilesDir(deps.appId)), freeBytes: await deps.fs.freeBytes() };
      case "haptics": {
        const kind = args === "success" || args === "warning" || args === "error" ? args : "tap";
        await deps.haptics(kind);
        return true;
      }
      case "vibrate":
        deps.vibrate(Math.min(2000, Math.max(1, Math.round(Number(args) || 30))));
        return true;
      case "clipboard.copy":
        await deps.clipboardCopy(String(args ?? "").slice(0, 100_000));
        return true;
      case "clipboard.paste":
        await need("clipboard", "the clipboard");
        return deps.clipboardPaste();
      case "photos.save": {
        await need("photos", "your photos");
        const base64 = typeof a.base64 === "string" ? a.base64 : "";
        const mime = typeof a.mime === "string" && /^image\/(jpeg|png|webp|gif)$/.test(a.mime) ? a.mime : null;
        if (!mime || !base64 || base64.length > STUDIO_MAX_WRITE_BASE64) throw new BridgeError("Only JPEG, PNG, WebP or GIF images can be saved.");
        const name = typeof a.name === "string" && STUDIO_FILE_NAME.test(a.name) ? a.name : "studio-" + now() + "." + (mime === "image/jpeg" ? "jpg" : mime.slice(6));
        await deps.photosSave(base64, mime, name);
        return true;
      }
      case "photos.pick":
        await need("photos", "your photos");
        return deps.photosPick(a.multiple === true);
      case "net.fetch": {
        await need("network", "the internet");
        const url = String(a.url ?? "");
        const blocked = studioNetAllowed(url, deps.blockedHosts);
        if (blocked) throw new BridgeError(blocked, "NetworkBlocked");
        const method = String(a.method ?? "GET").toUpperCase();
        if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(method)) throw new BridgeError("Unsupported method.");
        const headers: Record<string, string> = {};
        for (const [name, value] of Object.entries(record(a.headers))) {
          if (/^(cookie|cookie2|host|origin|referer|proxy-.*|sec-.*)$/i.test(name) || typeof value !== "string") continue;
          headers[name.slice(0, 100)] = value.slice(0, 4000);
        }
        const body = typeof a.body === "string" ? a.body.slice(0, 5_000_000) : null;
        return deps.netFetch({ url, method, headers, body, as: a.as === "base64" ? "base64" : "text" });
      }
      default:
        throw new BridgeError("Unknown Studio request: " + op.slice(0, 40));
    }
  }

  return {
    permission,
    /** Handle one raw postMessage string. Returns the reply to inject, or null for logs and junk. */
    async handle(raw: string): Promise<StudioReply | null> {
      let message: { t?: unknown; id?: unknown; op?: unknown; args?: unknown };
      try { message = JSON.parse(raw) as typeof message; } catch { return null; }
      if (!message || message.t !== "sophia-studio" || typeof message.op !== "string") return null;
      if (message.op === "log") {
        const log = record(message.args);
        deps.onLog?.({ level: String(log.level ?? "error").slice(0, 10), message: String(log.message ?? "").slice(0, 500) });
        return null;
      }
      const id = Number(message.id);
      if (!Number.isInteger(id) || id < 1) return null;
      try {
        return { id, ok: true, result: await run(message.op, message.args) };
      } catch (error) {
        return { id, ok: false, error: error instanceof Error ? error.message : "Request failed", code: error instanceof BridgeError ? error.code : "Error" };
      }
    },
  };
}

/** The JavaScript that delivers a reply inside the WebView. */
export function studioReplyScript(reply: StudioReply) {
  return "window.__sophiaReply && window.__sophiaReply(" + JSON.stringify(reply).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029") + ");true;";
}
