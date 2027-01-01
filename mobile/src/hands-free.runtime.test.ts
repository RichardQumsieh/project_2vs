import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as conversation from "./voice-conversation";
import * as gesture from "./voice-gesture";
import * as levels from "./voice-levels";
import * as guard from "./hands-free-guard";
import { translate } from "./i18n-core";

type Node = { type: string; props: Record<string, any>; children: any[] };

function mount() {
  const slots: any[] = [];
  let cursor = 0;
  let dirty = false;
  let controller: any;
  let effects: (() => void)[] = [];
  let db: number | undefined = -60;
  let activeRecording = false;
  let prepared = false;
  let prepareGate: Promise<void> | null = null;
  let file = 0;
  let noticeOk = true;
  let recordingFlag: boolean | undefined = undefined;
  let startDelayPolls = 0;
  let polls = 0;

  const same = (a?: unknown[], b?: unknown[]) => Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));
  const hookReact = {
    createElement: (type: string, props: Record<string, any> | null, ...children: any[]): Node => ({ type, props: props ?? {}, children }),
    useState(initial: any) {
      const i = cursor++;
      if (!slots[i]) {
        const slot = { value: typeof initial === "function" ? initial() : initial };
        (slot as any).set = (next: any) => {
          const value = typeof next === "function" ? next(slot.value) : next;
          if (!Object.is(value, slot.value)) { slot.value = value; dirty = true; }
        };
        slots[i] = slot;
      }
      return [slots[i].value, slots[i].set];
    },
    useRef(initial: any) {
      const i = cursor++;
      if (!slots[i]) slots[i] = { current: initial };
      return slots[i];
    },
    useMemo(fn: () => any, deps: unknown[]) {
      const i = cursor++;
      if (!slots[i] || !same(slots[i].deps, deps)) slots[i] = { value: fn(), deps };
      return slots[i].value;
    },
    useCallback(fn: any, deps: unknown[]) { return hookReact.useMemo(() => fn, deps); },
    useEffect(fn: () => any, deps: unknown[]) {
      const i = cursor++;
      const prev = slots[i];
      if (!prev || !same(prev.deps, deps)) {
        const slot: any = { deps, cleanup: undefined };
        slots[i] = slot;
        effects.push(() => { prev?.cleanup?.(); slot.cleanup = fn(); });
      }
    },
    useSyncExternalStore(_sub: any, get: () => any) { return get(); },
  };

  const recorder = {
    uri: null as string | null,
    prepareToRecordAsync: vi.fn(async () => {
      if (prepared || activeRecording) throw new Error("Recorder already prepared");
      if (prepareGate) await prepareGate;
      prepared = true;
    }),
    record: vi.fn(() => {
      prepared = false;
      activeRecording = true;
      recorder.uri = "file:///voice-" + ++file + ".m4a";
    }),
    stop: vi.fn(async () => { activeRecording = false; prepared = false; }),
    getStatus: () => {
      polls += 1;
      // Simulate phones that report isRecording=false for the first few polls after record().
      const warming = polls <= startDelayPolls;
      return { metering: db, isRecording: recordingFlag ?? (activeRecording && !warming), durationMillis: warming ? 0 : 500 };
    },
  };
  const voiceStt = vi.fn(async (_body?: any, _cookie?: string) => ({ text: "Hello Sophia" }));
  const options = {
    cookie: "cookie",
    characterName: "Sophia",
    busy: false,
    speaking: false,
    onInterrupt: vi.fn(() => { options.speaking = false; }),
    onTranscript: vi.fn((_text: string) => { options.busy = true; }),
    onError: vi.fn(),
  };
  const jsx = (type: string, props: Record<string, any>): Node => {
    const { children, ...rest } = props ?? {};
    return { type, props: rest, children: Array.isArray(children) ? children : children === undefined ? [] : [children] };
  };
  const modules: Record<string, any> = {
    react: { ...hookReact, default: hookReact },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": {
      ActivityIndicator: "ActivityIndicator", Pressable: "Pressable", Text: "Text", View: "View",
      StyleSheet: { create: (s: any) => s },
    },
    "react-native-reanimated": {
      default: { View: "Animated.View" },
      Easing: { bezier: () => (v: number) => v },
      useAnimatedStyle: (fn: any) => fn(),
      useSharedValue: (v: any) => ({ value: v }),
      withTiming: (v: any) => v,
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "expo-audio": {
      RecordingPresets: { HIGH_QUALITY: {} },
      requestRecordingPermissionsAsync: async () => ({ granted: true }),
      setAudioModeAsync: async () => undefined,
      useAudioRecorder: () => recorder,
    },
    "expo-file-system/legacy": {
      EncodingType: { Base64: "base64" },
      deleteAsync: async () => undefined,
      readAsStringAsync: async () => "a".repeat(64),
    },
    "expo-haptics": {
      selectionAsync: async () => undefined,
      impactAsync: async () => undefined,
      ImpactFeedbackStyle: { Light: "light" },
    },
    "./api": { api: { voiceStt } },
    "./color": { withAlpha: (c: string) => c },
    "./i18n": { appLocale: () => "en", t: (key: any, vars?: any) => translate("en", key, vars) },
    "./connectivity": { connectivity: { isOnline: () => true }, useConnectivity: () => "online" },
    "./theme": { useColors: () => ({}) },
    "./voice-conversation": conversation,
    "./voice-gesture": gesture,
    "./voice-levels": levels,
    "./ai-upload-notice": { confirmAiUploadNotice: async () => noticeOk },
    "./hands-free-guard": guard,
  };
  const source = readFileSync(new URL("./agent-voice-bar.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const mod: any = { exports: {} };
  runInNewContext(code, {
    module: mod, exports: mod.exports,
    require: (name: string) => {
      if (!(name in modules)) throw new Error("Unexpected import " + name);
      return modules[name];
    },
    setInterval, clearInterval, setTimeout, clearTimeout, Date, Promise, Error, console,
  });
  const component = mod.exports;

  function render() {
    do {
      dirty = false;
      cursor = 0;
      controller = component.useAgentVoice(options);
      const pending = effects;
      effects = [];
      pending.forEach((fn) => fn());
    } while (dirty);
  }
  render();

  async function advance(ms = 0) {
    let left = ms;
    do {
      const step = Math.min(25, left);
      await vi.advanceTimersByTimeAsync(step);
      left -= step;
      if (dirty) render();
    } while (left > 0);
    render();
  }

  function find(componentName: "AgentVoiceButton" | "AgentVoiceLiveBar"): Node[] {
    render();
    // Render the presentational component with its own isolated hook state.
    const hookSlots = slots.splice(0, slots.length);
    const oldCursor = cursor;
    cursor = 0;
    effects = [];
    let tree: any;
    try {
      tree = component[componentName]({ voice: controller });
    } finally {
      slots.splice(0, slots.length, ...hookSlots);
      cursor = oldCursor;
      effects = [];
    }
    return collect(tree);
  }

  function collect(node: any): Node[] {
    if (Array.isArray(node)) return node.flatMap(collect);
    if (!node || typeof node !== "object") return [];
    if (typeof node.type === "function") return [];
    return [node, ...collect(node.children)];
  }

  async function tap() {
    const button = find("AgentVoiceButton").find((n) => n.type === "Pressable");
    if (!button) throw new Error("Headphones button not found");
    expect(button.props.disabled ?? false).toBe(false);
    button.props.onPress();
    await advance(0);
  }

  return {
    recorder, voiceStt, options, advance, tap, find,
    setNotice(ok: boolean) { noticeOk = ok; },
    warmUpPolls(n: number) { startDelayPolls = n; },
    setMeter(value: number | undefined) { db = value; },
    get voice() { render(); return controller; },
    speech(ms: number) {
      db = -15;
      return advance(ms);
    },
    silence(ms: number) {
      db = -60;
      return advance(ms);
    },
    noise(ms: number) { db = -35; return advance(ms); },
    missing(ms: number) { db = undefined; return advance(ms); },
    holdPrepare() {
      let release!: () => void;
      prepareGate = new Promise<void>((r) => { release = r; });
      return () => { prepareGate = null; release(); };
    },
    unmount() {
      for (const slot of slots) slot?.cleanup?.();
    },
  };
}

const mounted: ReturnType<typeof mount>[] = [];
function setup() {
  vi.useFakeTimers();
  const h = mount();
  mounted.push(h);
  return h;
}
afterEach(async () => {
  if (!mounted.length) return;
  mounted.splice(0).forEach((h) => h.unmount());
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
});

function labels(nodes: Node[]) {
  return nodes.map((n) => n.props.accessibilityLabel).filter(Boolean);
}

describe("headphones hands-free conversation", () => {
  it("starts real hands-free mode on one tap, auto-sends on silence, and listens again after the reply", async () => {
    const h = setup();
    await h.tap();
    expect(h.voice.handsFree).toBe(true);
    expect(h.voice.recording).toBe(true);
    expect(h.recorder.record).toHaveBeenCalledTimes(1);

    const bar = h.find("AgentVoiceLiveBar");
    expect(bar.filter((n) => n.type === "Pressable")).toHaveLength(1);
    expect(labels(bar)).toEqual(["Stop hands-free voice conversation"]);
    expect("sendNow" in h.voice).toBe(false);

    await h.speech(600);
    await h.silence(900);
    expect(h.voiceStt).not.toHaveBeenCalled();
    await h.silence(600);
    expect(h.voiceStt).toHaveBeenCalledTimes(1);
    expect(h.options.onTranscript).toHaveBeenCalledWith("Hello Sophia");

    // No listening while Sophia thinks or speaks.
    await h.silence(1000);
    expect(h.recorder.record).toHaveBeenCalledTimes(1);
    h.options.busy = false;
    h.options.speaking = true;
    await h.silence(1000);
    expect(h.recorder.record).toHaveBeenCalledTimes(1);

    // Resume even if the speech engine never calls back (muted reply or speech error).
    h.options.speaking = false;
    await h.silence(800);
    expect(h.voice.handsFree).toBe(true);
    expect(h.voice.recording).toBe(true);
    expect(h.recorder.record).toHaveBeenCalledTimes(2);

    await h.speech(600);
    await h.silence(1600);
    expect(h.options.onTranscript).toHaveBeenCalledTimes(2);
  });

  it("stops on a single tap while active and discards the unsent recording", async () => {
    const h = setup();
    await h.tap();
    await h.speech(400);
    // A tap within the 600 ms start grace is treated as the starting tap landing twice.
    await h.speech(400);
    await h.tap();
    await h.silence(2000);
    expect(h.voice.handsFree).toBe(false);
    expect(h.voice.recording).toBe(false);
    expect(h.voice.showBar).toBe(false);
    expect(h.voiceStt).not.toHaveBeenCalled();
    expect(h.recorder.record).toHaveBeenCalledTimes(1);
  });

  it("does not send a transcription that finishes after the user stopped", async () => {
    const h = setup();
    let release!: () => void;
    h.voiceStt.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ text: "Do not send" }); }));
    await h.tap();
    await h.speech(500);
    await h.silence(1500);
    expect(h.voice.transcribing).toBe(true);
    await h.tap();
    release();
    await h.silence(1000);
    expect(h.options.onTranscript).not.toHaveBeenCalled();
    expect(h.voice.handsFree).toBe(false);
    expect(h.recorder.record).toHaveBeenCalledTimes(1);
  });

  it("cancels a start that is still preparing, and the next single tap starts hands-free again", async () => {
    const h = setup();
    const release = h.holdPrepare();
    await h.tap();
    await h.tap();
    await h.tap();
    release();
    await h.silence(1000);
    expect(h.voice.handsFree).toBe(true);
    expect(h.voice.recording).toBe(true);
    await h.speech(500);
    await h.silence(1500);
    expect(h.options.onTranscript).toHaveBeenCalledWith("Hello Sophia");
    expect(h.options.onError).not.toHaveBeenCalled();
  });

  it("starts listening after a reply when activated while Sophia is thinking", async () => {
    const h = setup();
    h.options.busy = true;
    await h.tap();
    expect(h.voice.handsFree).toBe(true);
    expect(h.recorder.record).not.toHaveBeenCalled();
    h.options.busy = false;
    await h.silence(800);
    expect(h.voice.recording).toBe(true);
  });

  it("auto-sends when there is steady background noise", async () => {
    const h = setup();
    await h.tap();
    for (let i = 0; i < 4; i++) {
      await h.speech(150);
      await h.noise(150);
    }
    await h.noise(5000);
    expect(h.options.onTranscript).toHaveBeenCalledWith("Hello Sophia");
  });

  it("reports an error instead of listening forever when microphone levels are missing", async () => {
    const h = setup();
    await h.tap();
    await h.missing(4500);
    expect(h.voice.handsFree).toBe(false);
    expect(h.options.onError).toHaveBeenCalledTimes(1);
    expect(h.voiceStt).not.toHaveBeenCalled();
  });

  it("uses the shared hands-free controls in Studio and Chat-only mode, with no manual send-voice control", () => {
    const room = readFileSync(new URL("./avatar-room.tsx", import.meta.url), "utf8");
    const bar = readFileSync(new URL("./agent-voice-bar.tsx", import.meta.url), "utf8");
    expect(room.match(/<AgentVoiceButton voice=\{voice\}/g)).toHaveLength(2);
    expect(room.match(/<AgentVoiceLiveBar voice=\{voice\}/g)).toHaveLength(2);
    expect(room + bar).not.toMatch(/sendNow|Send spoken message now|Hold to talk/);
    const button = bar.slice(bar.indexOf("export function AgentVoiceButton"), bar.indexOf("const stylesStatic"));
    expect(button).not.toMatch(/onLongPress|onPressIn|numberOfTaps|double/i);
  });
});

describe("hands-free defensive fixes (Build 80 instant stop)", () => {
  it("keeps listening when the recorder reports isRecording=false and duration 0 while warming up", async () => {
    const h = setup();
    h.warmUpPolls(3);
    await h.tap();
    await h.silence(400);
    expect(h.voice.handsFree).toBe(true);
    expect(h.voice.recording).toBe(true);
    await h.speech(600);
    await h.silence(1600);
    expect(h.options.onTranscript).toHaveBeenCalledWith("Hello Sophia");
  });

  it("does not count -160 dB warm-up readings as the silence that ends a turn", async () => {
    const h = setup();
    await h.tap();
    await h.speech(600);
    h.setMeter(-160);
    await h.advance(3000);
    expect(h.voiceStt).not.toHaveBeenCalled();
    expect(h.voice.recording).toBe(true);
    await h.silence(1500);
    expect(h.voiceStt).toHaveBeenCalledTimes(1);
  });

  it("ignores a stop press that lands right after the starting tap, then allows stopping", async () => {
    const h = setup();
    await h.tap();
    const stop = h.find("AgentVoiceLiveBar").find((n) => n.type === "Pressable" && n.props.accessibilityLabel === "Stop hands-free voice conversation");
    expect(stop).toBeTruthy();
    stop!.props.onPress();
    await h.advance(0);
    expect(h.voice.handsFree).toBe(true);
    expect(h.voice.recording).toBe(true);
    await h.advance(700);
    const later = h.find("AgentVoiceLiveBar").find((n) => n.type === "Pressable" && n.props.accessibilityLabel === "Stop hands-free voice conversation");
    later!.props.onPress();
    await h.advance(0);
    expect(h.voice.handsFree).toBe(false);
  });

  it("places the stop button at the start of the bar, away from the headphones button", async () => {
    const h = setup();
    await h.tap();
    const bar = h.find("AgentVoiceLiveBar");
    const pressables = bar.filter((n) => n.type === "Pressable");
    expect(pressables[0].props.accessibilityLabel).toBe("Stop hands-free voice conversation");
  });

  it("treats a duplicated tap as one tap", async () => {
    const h = setup();
    await h.tap();
    await h.tap();
    expect(h.voice.handsFree).toBe(true);
    expect(h.voice.recording).toBe(true);
  });

  it("shows the consent prompt instead of stopping silently on a consent 403", async () => {
    const h = setup();
    const onConsentRequired = vi.fn();
    (h.options as any).onConsentRequired = onConsentRequired;
    h.voiceStt.mockImplementationOnce(async () => {
      throw Object.assign(new Error("Turn on cloud Sophia"), { status: 403, code: "cloud_sophia_consent_required" });
    });
    await h.tap();
    await h.speech(600);
    await h.silence(1600);
    expect(onConsentRequired).toHaveBeenCalledTimes(1);
    expect(h.voice.handsFree).toBe(false);
    expect(guard.lastHandsFreeStop()?.reason).toBe("consent_required");
  });

  it("records why hands-free stopped", async () => {
    const h = setup();
    await h.tap();
    await h.advance(800);
    await h.tap();
    expect(h.voice.handsFree).toBe(false);
    expect(guard.lastHandsFreeStop()?.reason).toBe("user_toggle");
  });

  it("ends hands-free only on a real background, not inactive, and not right after starting", () => {
    const t0 = 10_000;
    expect(guard.shouldEndOnAppState("inactive", t0, t0 + 5000)).toBe(false);
    expect(guard.shouldEndOnAppState("background", t0, t0 + 800)).toBe(false);
    expect(guard.shouldEndOnAppState("background", t0, t0 + 2000)).toBe(true);
    expect(guard.shouldEndOnAppState("active", t0, t0 + 9000)).toBe(false);
    const room = readFileSync(new URL("./avatar-room.tsx", import.meta.url), "utf8");
    expect(room).toContain("shouldEndOnAppState(state");
    expect(room).not.toMatch(/state !== "active"\) \{\s*voiceRef\.current\.cancelAndExit/);
  });

  it("classifies warm-up metering as no reading", () => {
    expect(guard.classifyMetering(-160)).toEqual({ kind: "none" });
    expect(guard.classifyMetering(undefined)).toEqual({ kind: "none" });
    expect(guard.classifyMetering(-30)).toEqual({ kind: "level", db: -30 });
  });
});

