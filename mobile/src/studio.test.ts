import { describe, expect, it, vi } from "vitest";
import { applyStudioEdit, isSketch3dFiles, isSketch3dShare, parseStudioShare, type StudioFiles } from "../../frontend/lib/studio/spec";
import { sketchFallbackApp } from "../../frontend/lib/studio/sketch-scenes";
import { createStudioBridge, studioNetAllowed, studioReplyScript, type StudioBridgeDeps } from "./studio-bridge";
import { STUDIO_CSP, buildStudioHtml, inlineStudioFiles, isStudioNavigationAllowed, studioBridgeScript, studioOrigin } from "./studio-html";
import { requestOpenStudio, subscribeOpenStudio, takePendingStudioApp } from "./studio-nav";
import { STUDIO_MAX_VERSIONS, StudioStore, formatBytes, memoryStudioFs } from "./studio-store";
import { loadStudioShare, studioSharePlaintext } from "./studio-transfer";
import type { MiniAppTransferDeps } from "./mini-app-transfer";

const files: StudioFiles = {
  "index.html": "<!doctype html><html><head><link rel=\"stylesheet\" href=\"style.css\"></head><body><img src=\"logo.svg\"><script src=\"app.js\" defer><\/script></body></html>",
  "style.css": "body{color:red}",
  "app.js": "var s = '<\/script><script>alert(1)<\/script>'; document.title = 'hi';",
  "logo.svg": "<svg xmlns='http://www.w3.org/2000/svg'></svg>",
};

describe("studio html", () => {
  it("inlines local files, escapes script breakouts and pins the CSP first", () => {
    const html = buildStudioHtml(files, { appId: "hair-mirror-ab12", name: "Hair", version: 2 });
    expect(html.startsWith("<!doctype html>\n<meta http-equiv=\"Content-Security-Policy\"")).toBe(true);
    expect(html).toContain("connect-src 'none'");
    expect(html).toContain("frame-src 'none'");
    expect(html).toContain("<style>\nbody{color:red}\n</style>");
    expect(html).toContain("data:image/svg+xml");
    expect(html).not.toContain("src=\"app.js\"");
    expect(html).toContain("'<\\/script><script>alert(1)<\\/script>'");
    expect(html.match(/<!doctype/gi)?.length).toBe(1);
    expect(STUDIO_CSP).not.toContain("https:");
  });

  it("leaves unknown references alone", () => {
    expect(inlineStudioFiles({ "index.html": "<script src=\"missing.js\"><\/script>" })).toContain("src=\"missing.js\"");
  });

  it("gives every app its own origin and blocks navigation away", () => {
    const origin = studioOrigin("Hair Mirror!");
    expect(origin).toBe("https://hair-mirror.studio.sophia.invalid");
    expect(isStudioNavigationAllowed(origin + "/", origin)).toBe(true);
    expect(isStudioNavigationAllowed(origin + "/#settings", origin)).toBe(true);
    expect(isStudioNavigationAllowed("about:blank", origin)).toBe(true);
    for (const bad of ["https://evil.com", origin + ".evil.com/", "file:///data/data/x", "javascript:alert(1)", "data:text/html,hi", "intent://x", "sophia://open", studioOrigin("other") + "/"]) {
      expect(isStudioNavigationAllowed(bad, origin)).toBe(false);
    }
  });
});

/** Runs the in-page bridge against a tiny fake browser. */
function fakePage() {
  const posted: { id: number; op: string; args: unknown }[] = [];
  class FakeDocument { createElement(name: string) { return { nodeName: name.toUpperCase() }; } }
  const document = Object.assign(new FakeDocument(), { documentElement: {}, addEventListener: () => undefined, body: null });
  const realGum = vi.fn(async (constraints: unknown) => ({ constraints }));
  class MediaDevices { getUserMedia(c: unknown) { return realGum(c); } }
  const navigator = { mediaDevices: new MediaDevices() } as Record<string, unknown>;
  const window: Record<string, unknown> = { ReactNativeWebView: { postMessage: (raw: string) => posted.push(JSON.parse(raw)) }, addEventListener: () => undefined };
  const run = new Function("window", "document", "Document", "navigator", "MutationObserver", "HTMLIFrameElement", studioBridgeScript({ appId: "a-1", name: "A", version: 1 }));
  run(window, document, FakeDocument, navigator, undefined, undefined);
  const reply = (id: number, ok: boolean, result?: unknown, code?: string) => (window.__sophiaReply as (m: unknown) => void)({ id, ok, result, error: ok ? undefined : "no", code });
  return { window, document, navigator, posted, realGum, reply };
}

describe("studio bridge script", () => {
  it("parses, freezes window.sophia and routes calls through postMessage", async () => {
    const page = fakePage();
    const sophia = page.window.sophia as { app: { id: string }; storage: { get: (k: string, f?: unknown) => Promise<unknown>; set: (k: string, v: unknown) => Promise<unknown> } };
    expect(sophia.app.id).toBe("a-1");
    const got = sophia.storage.get("score", 0);
    expect(page.posted[0]).toMatchObject({ op: "storage.get", args: { key: "score" } });
    page.reply(page.posted[0]!.id, true, null);
    expect(await got).toBe(0);
    expect(() => { page.window.sophia = {}; }).toThrow();
    expect(page.window.RTCPeerConnection).toBeUndefined();
    expect(() => page.document.createElement("iframe")).toThrow(/Frames/);
    expect(page.document.createElement("canvas")).toMatchObject({ nodeName: "CANVAS" });
  });

  it("asks this app's permission before the real camera, and reports a refusal", async () => {
    const page = fakePage();
    const sophia = page.window.sophia as { camera: { start: (o: unknown) => Promise<unknown> } };
    const refused = sophia.camera.start({ facing: "user" });
    await Promise.resolve();
    expect(page.posted.at(-1)).toMatchObject({ op: "permission", args: "camera" });
    page.reply(page.posted.at(-1)!.id, true, false);
    await expect(refused).rejects.toMatchObject({ name: "PermissionDenied" });
    expect(page.realGum).not.toHaveBeenCalled();

    const allowed = (page.navigator.mediaDevices as { getUserMedia: (c: unknown) => Promise<unknown> }).getUserMedia({ video: { facingMode: "environment" } });
    await Promise.resolve();
    page.reply(page.posted.at(-1)!.id, true, true);
    await expect(allowed).resolves.toMatchObject({ constraints: { video: { facingMode: "environment" } } });
  });
});

function deps(overrides: Partial<StudioBridgeDeps> = {}) {
  const fs = memoryStudioFs();
  let kv: Record<string, unknown> = {};
  const granted = new Set<string>();
  const ask = vi.fn(async () => true);
  const base: StudioBridgeDeps = {
    appId: "a-1", appName: "A", isGranted: (cap) => granted.has(cap), grant: async (cap) => { granted.add(cap); }, ask, fs,
    kvRead: async () => ({ ...kv }), kvWrite: async (value) => { kv = value; },
    haptics: vi.fn(async () => undefined), vibrate: vi.fn(), clipboardCopy: vi.fn(async () => undefined), clipboardPaste: vi.fn(async () => "pasted"),
    photosSave: vi.fn(async () => undefined), photosPick: vi.fn(async () => []),
    netFetch: vi.fn(async () => ({ ok: true, status: 200, headers: {}, body: "hi" })), blockedHosts: ["api.sophia-build.com"],
  };
  return { deps: { ...base, ...overrides }, fs, ask, granted };
}
const msg = (id: number, op: string, args?: unknown) => JSON.stringify({ t: "sophia-studio", id, op, args });

describe("studio bridge (native side)", () => {
  it("stores data per app and keeps file names safe", async () => {
    const { deps: d, fs } = deps();
    const bridge = createStudioBridge(d);
    expect(await bridge.handle(msg(1, "storage.set", { key: "k", value: { a: 1 } }))).toMatchObject({ ok: true });
    expect(await bridge.handle(msg(2, "storage.get", { key: "k" }))).toMatchObject({ result: { a: 1 } });
    expect(await bridge.handle(msg(3, "storage.keys"))).toMatchObject({ result: ["k"] });
    expect(await bridge.handle(msg(4, "files.write", { name: "shot.jpg", base64: "aGk=" }))).toMatchObject({ ok: true });
    expect(fs.files.get("apps/a-1/data/files/shot.jpg")).toBe("aGk=");
    expect(await bridge.handle(msg(5, "files.read", { name: "shot.jpg" }))).toMatchObject({ result: { base64: "aGk=", mime: "image/jpeg" } });
    for (const bad of ["../kv.json", "a/b.txt", ".hidden", ""]) expect(await bridge.handle(msg(6, "files.write", { name: bad, base64: "aGk=" }))).toMatchObject({ ok: false });
    expect(await bridge.handle(msg(7, "files.write", { name: "x.bin", base64: "not base64!" }))).toMatchObject({ ok: false });
    expect(await bridge.handle(msg(8, "files.list"))).toMatchObject({ result: [{ name: "shot.jpg" }] });
    expect(await bridge.handle("garbage")).toBeNull();
    expect(await bridge.handle(msg(9, "evil.op"))).toMatchObject({ ok: false });
  });

  it("asks once per capability, remembers a grant, and cools down after a refusal", async () => {
    let now = 1_000;
    const { deps: d, ask } = deps({ now: () => now });
    ask.mockResolvedValueOnce(false);
    const bridge = createStudioBridge(d);
    expect(await bridge.handle(msg(1, "clipboard.paste"))).toMatchObject({ ok: false, code: "PermissionDenied" });
    expect(await bridge.handle(msg(2, "permission", "clipboard"))).toMatchObject({ result: false });
    expect(ask).toHaveBeenCalledTimes(1);
    now += 20_000;
    expect(await bridge.handle(msg(3, "clipboard.paste"))).toMatchObject({ ok: true, result: "pasted" });
    expect(await bridge.handle(msg(4, "clipboard.paste"))).toMatchObject({ ok: true });
    expect(ask).toHaveBeenCalledTimes(2);
    // Private capabilities never prompt.
    expect(await bridge.handle(msg(5, "permission", "storage"))).toMatchObject({ result: true });
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("two calls at once share one prompt", async () => {
    let release: (value: boolean) => void = () => undefined;
    const { deps: d, ask } = deps();
    ask.mockImplementation(() => new Promise<boolean>((resolve) => { release = resolve; }));
    const bridge = createStudioBridge(d);
    const a = bridge.handle(msg(1, "permission", "camera"));
    const b = bridge.handle(msg(2, "permission", "camera"));
    await Promise.resolve();
    release(true);
    expect(await a).toMatchObject({ result: true });
    expect(await b).toMatchObject({ result: true });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("network is opt-in, https only, never Sophia's API or the local network, and strips cookies", async () => {
    const { deps: d } = deps();
    const bridge = createStudioBridge(d);
    expect(await bridge.handle(msg(1, "net.fetch", { url: "https://api.example.com/x", headers: { Cookie: "s=1", Accept: "text/plain" } }))).toMatchObject({ ok: true });
    expect(d.netFetch).toHaveBeenCalledWith(expect.objectContaining({ headers: { Accept: "text/plain" } }));
    for (const url of ["http://example.com", "https://api.sophia-build.com/auth/me", "https://x.api.sophia-build.com", "https://localhost", "https://192.168.1.1", "https://10.0.0.2", "https://[::1]/", "https://user:pw@example.com"]) {
      expect(studioNetAllowed(url, ["api.sophia-build.com"]), url).not.toBeNull();
    }
    expect(studioNetAllowed("https://example.com/data.json", ["api.sophia-build.com"])).toBeNull();
  });

  it("logs from the page are passed on, and replies are safe to inject", async () => {
    const onLog = vi.fn();
    const { deps: d } = deps({ onLog });
    await createStudioBridge(d).handle(JSON.stringify({ t: "sophia-studio", id: 0, op: "log", args: { level: "error", message: "boom" } }));
    expect(onLog).toHaveBeenCalledWith({ level: "error", message: "boom" });
    expect(studioReplyScript({ id: 1, ok: true, result: "a\u2028b<\/script>" })).toContain("\\u2028");
  });
});

describe("studio store", () => {
  const make = () => {
    let tick = 0;
    let id = 0;
    const fs = memoryStudioFs();
    return { fs, store: new StudioStore(fs, { now: () => new Date(Date.UTC(2026, 11, 11, 0, 0, tick++)), randomId: () => "id" + (id++).toString(36) }) };
  };

  it("creates apps with a first version and chat, then versions, restores and diffs", async () => {
    const { store } = make();
    const { meta, chat } = await store.createApp({ name: "Hair Mirror", emoji: "🪞", files, prompt: "camera to check my hair", reply: "Built it." });
    expect(meta.id).toMatch(/^hair-mirror-/);
    expect(chat.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    const edited = applyStudioEdit(files, { patches: [{ path: "style.css", find: "red", replace: "blue" }] });
    if (!edited.ok) throw new Error(edited.error);
    const v2 = await store.addVersion(meta.id, { files: edited.files, prompt: "make it blue", chatId: chat.id });
    expect(v2.n).toBe(2);
    expect(v2.diff.changed).toEqual(["style.css"]);
    const v3 = await store.restoreVersion(meta.id, 1);
    expect(v3.restoredFrom).toBe(1);
    expect((await store.loadCurrent(meta.id))?.files["style.css"]).toBe("body{color:red}");
    expect((await store.listVersions(meta.id)).map((v) => v.n)).toEqual([3, 2, 1]);
    expect((await store.getApp(meta.id))?.version).toBe(3);
  });

  it("keeps several chats per app, each with its own history", async () => {
    const { store } = make();
    const { meta, chat } = await store.createApp({ name: "Game", files, prompt: "a game" });
    const second = await store.createChat(meta.id);
    await store.appendMessage(meta.id, second.id, { role: "user", text: "add sound effects" });
    await store.appendMessage(meta.id, chat.id, { role: "user", text: "faster" });
    const chats = await store.listChats(meta.id);
    expect(chats).toHaveLength(2);
    expect(chats.find((c) => c.id === second.id)?.messages.map((m) => m.text)).toEqual(["add sound effects"]);
    expect(chats.find((c) => c.id === second.id)?.title).toBe("add sound effects");
    expect((await store.getApp(meta.id))?.activeChatId).toBe(second.id);
    await store.deleteChat(meta.id, second.id);
    expect(await store.listChats(meta.id)).toHaveLength(1);
  });

  it("caps history, tracks permissions and sizes, and deletes everything", async () => {
    const { store, fs } = make();
    const { meta } = await store.createApp({ name: "Big", files, prompt: "x" });
    for (let i = 0; i < STUDIO_MAX_VERSIONS + 3; i++) await store.addVersion(meta.id, { files: { ...files, "app.js": "var v = " + i + ";" }, prompt: "v" + i });
    const after = await store.getApp(meta.id);
    expect(after?.versions).toHaveLength(STUDIO_MAX_VERSIONS);
    expect(await store.loadVersion(meta.id, 1)).toBeNull();
    await store.setPermission(meta.id, "camera", true);
    expect((await store.getApp(meta.id))?.permissions).toEqual({ camera: "granted" });
    await store.setPermission(meta.id, "camera", false);
    expect((await store.getApp(meta.id))?.permissions).toEqual({});
    await store.kvWrite(meta.id, { a: 1 });
    expect(await store.kvRead(meta.id)).toEqual({ a: 1 });
    const size = await store.appSize(meta.id);
    expect(size.history).toBeGreaterThan(0);
    expect(size.data).toBeGreaterThan(0);
    await store.deleteApp(meta.id);
    expect(await store.listApps()).toEqual([]);
    expect([...fs.files.keys()].filter((key) => key.startsWith("apps/"))).toEqual([]);
  });

  it("rejects invalid bundles and formats sizes", async () => {
    const { store } = make();
    await expect(store.createApp({ name: "Bad", files: { "app.js": "x" }, prompt: "x" })).rejects.toThrow(/index\.html/);
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024 * 1024)).toBe("5.00 GB");
  });
});

describe("studio sharing", () => {
  const transferDeps = (): MiniAppTransferDeps & { uploaded: Uint8Array[] } => {
    const uploaded: Uint8Array[] = [];
    return {
      uploaded,
      encrypt: async (bytes) => ({ ciphertext: new Uint8Array([...bytes, ...new Array(16).fill(0)]), key: "k".repeat(44), nonce: "n".repeat(16) }),
      upload: async (_c, ciphertext) => { uploaded.push(ciphertext); return "123e4567-e89b-12d3-a456-426614174000"; },
      download: async () => uploaded[0]!,
      decrypt: async (ciphertext) => ciphertext.slice(0, ciphertext.byteLength - 16),
    };
  };

  it("sends a small encrypted card and loads the same bundle back", async () => {
    const d = transferDeps();
    const plaintext = await studioSharePlaintext(d, "conv", { id: "hair-mirror-ab", name: "Hair Mirror", emoji: "🪞", version: 4, files });
    expect(plaintext.length).toBeLessThan(1000);
    const ref = parseStudioShare(plaintext);
    expect(ref).toMatchObject({ id: "hair-mirror-ab", version: 4 });
    const bundle = await loadStudioShare(d, "conv", ref!);
    expect(bundle.files).toEqual(files);
  });

  it("marks Sketch → 3D cards so chats can show a live preview, and leaves other apps plain", async () => {
    const d = transferDeps();
    const sketch = sketchFallbackApp("make it a globe", "data:image/jpeg;base64,AA==");
    expect(isSketch3dFiles(sketch.files)).toBe(true);
    expect(isSketch3dFiles(files)).toBe(false);
    const sent = parseStudioShare(await studioSharePlaintext(d, "conv3", { id: "sketch-globe-ab", name: sketch.name, emoji: sketch.emoji, version: 1, files: sketch.files }))!;
    expect(sent.kind).toBe("sketch3d");
    expect(isSketch3dShare(sent)).toBe(true);
    const plain = parseStudioShare(await studioSharePlaintext(d, "conv4", { id: "hair-mirror-ab", name: "Hair Mirror", emoji: "🪞", version: 1, files }))!;
    expect(plain.kind).toBeUndefined();
    expect(isSketch3dShare(plain)).toBe(false);
    // cards sent before the flag existed are recognised by the ready-made scene names
    expect(isSketch3dShare({ name: "Sketch Globe" })).toBe(true);
    expect(isSketch3dShare({ name: "Sketch in 3D" })).toBe(true);
    expect(isSketch3dShare({ name: "Sketch pad" })).toBe(false);
  });

  it("refuses a bundle that does not match its card", async () => {
    const d = transferDeps();
    const plaintext = await studioSharePlaintext(d, "conv2", { id: "one", name: "One", emoji: "1", version: 1, files });
    const ref = parseStudioShare(plaintext)!;
    await expect(loadStudioShare(d, "conv2", { ...ref, id: "two" })).rejects.toThrow(/does not match/);
  });
});

describe("studio navigation", () => {
  it("hands a pending app to the Studio screen", () => {
    const seen: (string | null)[] = [];
    const stop = subscribeOpenStudio((id) => seen.push(id));
    requestOpenStudio("app-1");
    expect(seen).toEqual(["app-1"]);
    expect(takePendingStudioApp()).toBe("app-1");
    expect(takePendingStudioApp()).toBeNull();
    stop();
  });
});

describe("Living Studio hardening (CAS-149)", () => {
  it("strips <base> tags from generated HTML as defense-in-depth alongside CSP", () => {
    const html = buildStudioHtml(
      { "index.html": '<html><head><base href="https://evil.example/"></head><body><h1>Hi</h1></body></html>' },
      { appId: "demo", name: "Demo", version: 1 },
    );
    expect(html).not.toMatch(/<base\b/i);
    expect(html).toContain("base-uri 'none'");
  });

  it("serializes concurrent sophia.storage.set writes and blocks prototype keys", async () => {
    let kv: Record<string, unknown> = {};
    const fs = memoryStudioFs();
    const bridge = createStudioBridge({
      appId: "race-app",
      appName: "Race App",
      isGranted: () => false,
      grant: async () => undefined,
      ask: async () => false,
      fs,
      kvRead: async () => {
        await new Promise((r) => setTimeout(r, 5));
        return { ...kv };
      },
      kvWrite: async (next) => {
        await new Promise((r) => setTimeout(r, 5));
        kv = { ...next };
      },
      haptics: async () => undefined,
      vibrate: () => undefined,
      clipboardCopy: async () => undefined,
      clipboardPaste: async () => "",
      photosSave: async () => undefined,
      photosPick: async () => [],
      netFetch: async () => ({ ok: true, status: 200, headers: {}, body: "" }),
      blockedHosts: ["api.sophia-build.com"],
    });

    const [r1, r2, r3] = await Promise.all([
      bridge.handle(JSON.stringify({ t: "sophia-studio", id: 1, op: "storage.set", args: { key: "a", value: 1 } })),
      bridge.handle(JSON.stringify({ t: "sophia-studio", id: 2, op: "storage.set", args: { key: "b", value: 2 } })),
      bridge.handle(JSON.stringify({ t: "sophia-studio", id: 3, op: "storage.set", args: { key: "c", value: 3 } })),
    ]);
    expect(r1?.ok).toBe(true);
    expect(r2?.ok).toBe(true);
    expect(r3?.ok).toBe(true);
    expect(kv).toEqual({ a: 1, b: 2, c: 3 });

    const proto = await bridge.handle(JSON.stringify({ t: "sophia-studio", id: 4, op: "storage.set", args: { key: "__proto__", value: { polluted: true } } }));
    expect(proto?.ok).toBe(false);
    const ctor = await bridge.handle(JSON.stringify({ t: "sophia-studio", id: 5, op: "storage.get", args: { key: "constructor" } }));
    expect(ctor?.ok).toBe(false);
  });

  it("serializes concurrent addVersion calls and updates activeChatId when deleting the active chat", async () => {
    const fs = memoryStudioFs();
    const store = new StudioStore(fs);
    const { meta, chat } = await store.createApp({
      name: "Counter",
      files: { "index.html": "<h1>1</h1>" },
      prompt: "build counter",
    });

    const [v2, v3] = await Promise.all([
      store.addVersion(meta.id, { files: { "index.html": "<h1>2</h1>" }, prompt: "step 2" }),
      store.addVersion(meta.id, { files: { "index.html": "<h1>3</h1>" }, prompt: "step 3" }),
    ]);
    expect(new Set([v2.n, v3.n]).size).toBe(2);
    const updated = await store.getApp(meta.id);
    expect(updated?.versions).toEqual([1, 2, 3]);

    const chat2 = await store.createChat(meta.id, "Second");
    expect((await store.getApp(meta.id))?.activeChatId).toBe(chat2.id);
    await store.deleteChat(meta.id, chat2.id);
    expect((await store.getApp(meta.id))?.activeChatId).toBe(chat.id);
  });
});
