/**
 * Living Studio: shared rules for multi-file web apps that Sophia builds and the phone runs in a
 * locked-down WebView. This file is mirrored byte-for-byte in frontend/lib/studio/spec.ts (the
 * phone imports that copy); a backend test fails if the two drift.
 */

export const STUDIO_PAYLOAD_PREFIX = "PM1STU:";

export const STUDIO_LIMITS = {
  maxFiles: 60,
  maxPathLength: 80,
  /** One text file (characters). */
  maxFileChars: 400_000,
  /** A whole bundle (UTF-8 bytes). Bigger data belongs in the app's own file store on the phone. */
  maxBundleBytes: 8_000_000,
  /** What a phone may send to /studio/generate as the current files (UTF-8 bytes). */
  maxEditInputBytes: 700_000,
  /** One model reply (characters). */
  maxModelReplyChars: 600_000,
  maxPatches: 40,
} as const;

export const STUDIO_TEXT_EXTENSIONS = ["html", "htm", "js", "css", "json", "svg", "txt", "md", "csv", "glsl"] as const;

export const STUDIO_CAPABILITIES = ["camera", "microphone", "photos", "storage", "files", "haptics", "clipboard", "sensors", "network"] as const;
export type StudioCapability = (typeof STUDIO_CAPABILITIES)[number];
/** Capabilities that ask the user the first time an app uses them. Storage, files and haptics stay private to the app. */
export const STUDIO_PROMPTED_CAPABILITIES: readonly StudioCapability[] = ["camera", "microphone", "photos", "clipboard", "sensors", "network"];

export type StudioFiles = { [path: string]: string };
export type StudioPatch = { path: string; find: string; replace: string };
export type StudioEdit = { files?: StudioFiles; patches?: StudioPatch[]; delete?: string[] };

const PATH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*(?:\/[A-Za-z0-9][A-Za-z0-9_-]*)*\.[A-Za-z0-9]{1,5}$/;

export function utf8Bytes(text: string) {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) { bytes += 4; i += 1; }
    else bytes += 3;
  }
  return bytes;
}

/** A safe relative path inside the bundle, or null. No "..", no absolute paths, text types only. */
export function normalizeStudioPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.trim().replace(/^\.\//, "");
  if (!path || path.length > STUDIO_LIMITS.maxPathLength || !PATH_PATTERN.test(path)) return null;
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (!(STUDIO_TEXT_EXTENSIONS as readonly string[]).includes(extension)) return null;
  return path;
}

export function studioBundleBytes(files: StudioFiles) {
  let total = 0;
  for (const [path, content] of Object.entries(files)) total += utf8Bytes(path) + utf8Bytes(content);
  return total;
}

export type StudioFilesResult = { ok: true; files: StudioFiles; bytes: number } | { ok: false; error: string };

export function validateStudioFiles(value: unknown, options: { requireIndex?: boolean } = {}): StudioFilesResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "The app has no files." };
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return { ok: false, error: "The app has no files." };
  if (entries.length > STUDIO_LIMITS.maxFiles) return { ok: false, error: "The app has more than " + STUDIO_LIMITS.maxFiles + " files." };
  const files: StudioFiles = {};
  for (const [rawPath, content] of entries) {
    const path = normalizeStudioPath(rawPath);
    if (!path) return { ok: false, error: "\"" + String(rawPath).slice(0, 60) + "\" is not an allowed file. Use simple relative paths with html, js, css, json, svg, txt, md, csv or glsl extensions." };
    if (typeof content !== "string") return { ok: false, error: path + " must be text." };
    if (content.length > STUDIO_LIMITS.maxFileChars) return { ok: false, error: path + " is too large." };
    if (content.includes("\u0000")) return { ok: false, error: path + " is not plain text." };
    files[path] = content;
  }
  if (options.requireIndex !== false && typeof files["index.html"] !== "string") return { ok: false, error: "The app needs an index.html file." };
  const bytes = studioBundleBytes(files);
  if (bytes > STUDIO_LIMITS.maxBundleBytes) return { ok: false, error: "The app is larger than " + Math.round(STUDIO_LIMITS.maxBundleBytes / 1_000_000) + " MB of code." };
  return { ok: true, files, bytes };
}

/** Apply a model edit: whole-file writes, then find/replace patches, then deletions. */
export function applyStudioEdit(current: StudioFiles, edit: StudioEdit): StudioFilesResult {
  const next: StudioFiles = { ...current };
  for (const [rawPath, content] of Object.entries(edit.files ?? {})) {
    const path = normalizeStudioPath(rawPath);
    if (!path) return { ok: false, error: "\"" + String(rawPath).slice(0, 60) + "\" is not an allowed file." };
    if (typeof content !== "string") return { ok: false, error: path + " must be text." };
    next[path] = content;
  }
  const patches = edit.patches ?? [];
  if (patches.length > STUDIO_LIMITS.maxPatches) return { ok: false, error: "Too many patches in one change." };
  for (const patch of patches) {
    const path = normalizeStudioPath(patch?.path);
    if (!path || typeof next[path] !== "string") return { ok: false, error: "A patch targets a file that does not exist: " + String(patch?.path).slice(0, 60) };
    if (typeof patch.find !== "string" || !patch.find || typeof patch.replace !== "string") return { ok: false, error: "A patch for " + path + " needs find and replace text." };
    const at = next[path]!.indexOf(patch.find);
    if (at < 0) return { ok: false, error: "A patch for " + path + " did not match the current code. Copy the find text exactly." };
    next[path] = next[path]!.slice(0, at) + patch.replace + next[path]!.slice(at + patch.find.length);
  }
  for (const rawPath of edit.delete ?? []) {
    const path = normalizeStudioPath(rawPath);
    if (path && path !== "index.html") delete next[path];
  }
  return validateStudioFiles(next);
}

export function parseStudioEdit(value: unknown): { ok: true; edit: StudioEdit } | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "The change is not an object." };
  const record = value as Record<string, unknown>;
  const edit: StudioEdit = {};
  if (record.files !== undefined) {
    if (!record.files || typeof record.files !== "object" || Array.isArray(record.files)) return { ok: false, error: "files must map paths to text." };
    edit.files = {};
    for (const [path, content] of Object.entries(record.files as Record<string, unknown>)) {
      if (typeof content !== "string") return { ok: false, error: "files." + path.slice(0, 40) + " must be text." };
      edit.files[path] = content;
    }
  }
  if (record.patches !== undefined) {
    if (!Array.isArray(record.patches)) return { ok: false, error: "patches must be a list." };
    edit.patches = record.patches.map((entry) => {
      const patch = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
      return { path: String(patch.path ?? ""), find: typeof patch.find === "string" ? patch.find : "", replace: typeof patch.replace === "string" ? patch.replace : "" };
    });
  }
  if (record.delete !== undefined) {
    if (!Array.isArray(record.delete)) return { ok: false, error: "delete must be a list." };
    edit.delete = record.delete.filter((path): path is string => typeof path === "string");
  }
  if (!edit.files && !edit.patches && !edit.delete) return { ok: false, error: "The change has no files, patches or deletions." };
  return { ok: true, edit };
}

export type StudioDiff = { added: string[]; removed: string[]; changed: string[]; bytesBefore: number; bytesAfter: number; changedBytes: number };

export function studioDiff(before: StudioFiles, after: StudioFiles): StudioDiff {
  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];
  let changedBytes = 0;
  for (const [path, content] of Object.entries(after)) {
    if (!(path in before)) { added.push(path); changedBytes += utf8Bytes(content); }
    else if (before[path] !== content) { changed.push(path); changedBytes += Math.abs(utf8Bytes(content) - utf8Bytes(before[path]!)) || 1; }
  }
  for (const [path, content] of Object.entries(before)) if (!(path in after)) { removed.push(path); changedBytes += utf8Bytes(content); }
  return { added: added.sort(), removed: removed.sort(), changed: changed.sort(), bytesBefore: studioBundleBytes(before), bytesAfter: studioBundleBytes(after), changedBytes };
}

/** Local files index.html loads with <script src> or <link href> that are missing from the bundle. */
export function missingStudioReferences(files: StudioFiles): string[] {
  const html = files["index.html"] ?? "";
  const missing = new Set<string>();
  const pattern = /<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']/gi;
  for (const match of html.matchAll(pattern)) {
    const ref = match[1]!.trim();
    if (/^(?:[a-z]+:|\/\/|#)/i.test(ref)) continue;
    const path = normalizeStudioPath(ref);
    if (!path || typeof files[path] !== "string") missing.add(ref.slice(0, 80));
  }
  return [...missing];
}

/** Remote scripts, styles or fonts the sandbox will block (it has no network unless the user allows sophia.net). */
export function remoteStudioReferences(files: StudioFiles): string[] {
  const found = new Set<string>();
  for (const [path, content] of Object.entries(files)) {
    if (!/\.(html?|css)$/i.test(path)) continue;
    const pattern = /<(?:script|link|img|iframe)\b[^>]*?\b(?:src|href)\s*=\s*["']((?:https?:)?\/\/[^"']+)["']|@import\s+(?:url\()?["']?((?:https?:)?\/\/[^"')\s]+)/gi;
    for (const match of content.matchAll(pattern)) found.add((match[1] ?? match[2] ?? "").slice(0, 120));
  }
  return [...found].filter(Boolean);
}

/** A shared Studio app in a chat: only a card travels in the message; the bundle is an encrypted file. */
export type StudioShareRef = {
  v: 1;
  id: string;
  name: string;
  emoji: string;
  description?: string;
  version: number;
  bytes: number;
  /** "sketch3d": a Sketch → 3D scene. Chats show it as a live, spinnable 3D preview instead of a plain card. */
  kind?: "sketch3d";
  file: { id: string; k: string; n: string; bytes: number };
};

/** A Sketch → 3D bundle: three.js scene files plus the sketch image the scene reads as window.SKETCH. */
export function isSketch3dFiles(files: StudioFiles | Record<string, string>): boolean {
  const html = (files as Record<string, string>)["index.html"];
  return typeof (files as Record<string, string>)["sketch.js"] === "string" && typeof html === "string" && /sophia:three/i.test(html);
}

/** Cards sent before the "kind" field existed are recognised by the fixed names of the ready-made scenes. */
export function isSketch3dShare(ref: Pick<StudioShareRef, "kind" | "name">): boolean {
  return ref.kind === "sketch3d" || /^sketch (?:globe|cube)$|^sketch in 3d$/i.test(ref.name);
}

export function encodeStudioShare(ref: StudioShareRef) {
  return STUDIO_PAYLOAD_PREFIX + JSON.stringify(ref);
}

export function parseStudioShare(plaintext: string): StudioShareRef | null {
  if (typeof plaintext !== "string" || !plaintext.startsWith(STUDIO_PAYLOAD_PREFIX) || plaintext.length > 8_000) return null;
  try {
    const value = JSON.parse(plaintext.slice(STUDIO_PAYLOAD_PREFIX.length)) as Record<string, unknown>;
    const file = value.file as Record<string, unknown> | undefined;
    if (!value || value.v !== 1 || !file) return null;
    const text = (input: unknown, max: number) => typeof input === "string" ? input.trim().slice(0, max) : "";
    const id = text(value.id, 64);
    const name = text(value.name, 60);
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) || !name) return null;
    if (typeof file.id !== "string" || !/^[0-9a-f-]{36}$/i.test(file.id)) return null;
    if (typeof file.k !== "string" || file.k.length !== 44 || typeof file.n !== "string" || file.n.length !== 16) return null;
    const fileBytes = Number(file.bytes);
    const bytes = Number(value.bytes);
    const version = Number(value.version);
    if (!Number.isInteger(fileBytes) || fileBytes < 17 || fileBytes > 450_000_016) return null;
    if (!Number.isInteger(bytes) || bytes < 1 || !Number.isInteger(version) || version < 1) return null;
    const description = text(value.description, 200);
    return {
      v: 1, id, name, emoji: text(value.emoji, 8) || "🧩", version, bytes,
      ...(description ? { description } : {}),
      ...(value.kind === "sketch3d" ? { kind: "sketch3d" as const } : {}),
      file: { id: file.id, k: file.k, n: file.n, bytes: fileBytes },
    };
  } catch {
    return null;
  }
}

export type StudioBundle = { v: 1; id: string; name: string; emoji: string; description?: string; version: number; files: StudioFiles };

export function parseStudioBundle(value: unknown): { ok: true; bundle: StudioBundle } | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "This is not a Studio app." };
  const record = value as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.slice(0, 64) : "";
  const name = typeof record.name === "string" ? record.name.trim().slice(0, 60) : "";
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) || !name) return { ok: false, error: "This Studio app has no valid name." };
  const files = validateStudioFiles(record.files);
  if (!files.ok) return files;
  const description = typeof record.description === "string" ? record.description.trim().slice(0, 200) : "";
  return { ok: true, bundle: {
    v: 1, id, name, emoji: typeof record.emoji === "string" && record.emoji.trim() ? record.emoji.trim().slice(0, 8) : "🧩",
    version: Number.isInteger(record.version) && Number(record.version) > 0 ? Number(record.version) : 1,
    ...(description ? { description } : {}),
    files: files.files,
  } };
}

export function studioSlug(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "app";
}

/**
 * The bridge API every Studio app gets as window.sophia. The model's system prompt includes this
 * text, and docs/living-studio.md documents the same API for people.
 */
export const STUDIO_BRIDGE_DOC = [
  "RUNTIME: the app is a real web page (index.html + your js/css files) running full-screen in a sandboxed mobile WebView (Chromium on Android, WebKit on iOS).",
  "Modern JS, CSS, canvas, WebGL, Web Audio, <video>, pointer/touch events, requestAnimationFrame, Web Workers from blob: URLs all work.",
  "Link local files with <script src=\"app.js\"><\/script> and <link rel=\"stylesheet\" href=\"style.css\"> (classic scripts, no ES module imports between files). They are inlined before the app runs.",
  "There is NO network by default: no CDNs, no remote fonts/images/scripts, no fetch/XHR/WebSocket/WebRTC. Draw icons with inline SVG/emoji and write everything yourself.",
  "No navigation away from the app, no popups, no iframes. localStorage works but prefer sophia.storage.",
  "BRIDGE: window.sophia (all methods return Promises; wait for 'await sophia.ready' before calling them).",
  "sophia.app -> { id, name, version }.",
  "sophia.request(capability) -> Promise<boolean>; asks the user once per app. Capabilities: camera, microphone, photos, clipboard, sensors, network. Methods below ask automatically if needed and reject with an Error whose name is 'PermissionDenied' when refused; catch that and show a friendly message with a retry button.",
  "sophia.camera.start({ facing: 'user' | 'environment', audio?: boolean, width?: number, height?: number }) -> Promise<MediaStream>; show it with video.srcObject = stream; video.muted = true; video.playsInline = true; await video.play().",
  "sophia.camera.stop(stream); sophia.camera.switch(stream, facing) -> new MediaStream; sophia.camera.zoom(stream, level) -> Promise<boolean> (true if the hardware zoomed; otherwise scale the video with CSS transform);",
  "sophia.camera.torch(stream, on) -> Promise<boolean>; sophia.camera.snapshot(video, { mirror?: boolean, filter?: CSS filter string, quality?: 0..1 }) -> data URL (image/jpeg).",
  "For a selfie/mirror view, mirror the preview with CSS transform: scaleX(-1). Brightness/contrast can be CSS filter on the video plus a white 'ring light' border/overlay to light the face.",
  "sophia.microphone.start() -> Promise<MediaStream> (audio only; use Web Audio AnalyserNode or MediaRecorder).",
  "sophia.photos.save(dataUrl, { name? }) -> Promise<true> saves an image to the phone's gallery. sophia.photos.pick({ multiple?: boolean }) -> Promise<Array<{ dataUrl, width, height, name }>> (empty if cancelled).",
  "sophia.storage.get(key, fallback?) / set(key, jsonValue) / remove(key) / keys() / clear(): private key-value storage for this app on the phone (no prompt).",
  "sophia.files.write(name, data, { encoding?: 'utf8' | 'base64' | 'dataUrl' }) / read(name, { as?: 'text' | 'base64' | 'dataUrl' }) / list() -> [{ name, bytes, modified }] / remove(name) / usage() -> { bytes, freeBytes }: a private file store for this app, limited only by the phone's free space. Names: letters, digits, dot, dash, underscore.",
  "sophia.haptics.tap() / success() / warning() / error(); sophia.vibrate(ms).",
  "sophia.clipboard.copy(text); sophia.clipboard.paste() -> text (asks first).",
  "sophia.sensors.motion(callback) -> unsubscribe function; callback gets { x, y, z, alpha, beta, gamma } from the accelerometer and gyroscope (asks first).",
  "sophia.net.fetch(url, { method?, headers?, body?, as?: 'text' | 'json' | 'base64' }) -> { ok, status, headers, body }; https only, asks the user for network access first, no cookies.",
  "sophia.toast(text) shows a short native notice.",
  "3D: load the bundled three.js with <script src=\"sophia:three\"><\/script> (global THREE, r166, core only: no addons, no ES module imports). For touch camera controls add <script src=\"sophia:orbit\"><\/script>:",
  "const orbit = SophiaOrbit.attach(camera, renderer.domElement, { target?: {x,y,z}, distance?: 4, autoRotate?: true, autoRotateSpeed?: 0.6, minDistance?, maxDistance? }); call orbit.update(dt) every frame. One finger rotates, two fingers pinch-zoom, double-tap resets; auto-rotate pauses while touched. orbit.setAutoRotate(on), orbit.autoRotate, orbit.reset().",
].join("\n");

/** Libraries the phone's Studio runtime injects for <script src="sophia:NAME"><\/script>. */
export const STUDIO_RUNTIME_LIBS = ["three", "orbit"] as const;
