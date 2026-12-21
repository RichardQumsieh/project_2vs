import { describe, expect, it } from "vitest";
import vm from "node:vm";
import { AMBIENT_ENGINE_HTML } from "./ambient-engine";

type FakeNode = {
  started: boolean;
  stopped: boolean;
  start: (when?: number) => void;
  stop: (when?: number) => void;
  connect: () => void;
  disconnect: () => void;
  frequency?: { value: number; setValueAtTime: () => void; exponentialRampToValueAtTime: () => void };
  gain?: { value: number; setValueAtTime: () => void; exponentialRampToValueAtTime: () => void; setTargetAtTime: () => void };
};

function extractScript(html: string) {
  const match = html.match(/<script>([\s\S]*)<\/script>/);
  if (!match?.[1]) throw new Error("engine script missing");
  return match[1];
}

function param(initial = 0) {
  return {
    value: initial,
    setValueAtTime() {},
    exponentialRampToValueAtTime() {},
    linearRampToValueAtTime() {},
    setTargetAtTime() {},
    cancelScheduledValues() {},
  };
}

function createHarness(options?: { throwOnStart?: boolean; state?: string }) {
  let live = 0;
  let peak = 0;
  let contexts = 0;
  const state = { current: options?.state ?? "running", resumeCalls: 0 };

  function source(): FakeNode {
    const node: FakeNode = {
      started: false,
      stopped: false,
      connect() {},
      disconnect() {},
      start(when?: number) {
        if (options?.throwOnStart) {
          const error = new Error("InvalidStateError");
          error.name = "InvalidStateError";
          throw error;
        }
        if (typeof when === "number" && (!Number.isFinite(when) || when < 0)) {
          const error = new Error("RangeError");
          error.name = "RangeError";
          throw error;
        }
        if (!node.started) {
          node.started = true;
          live += 1;
          peak = Math.max(peak, live);
        }
      },
      stop() {
        if (node.started && !node.stopped) {
          node.stopped = true;
          live = Math.max(0, live - 1);
        }
      },
    };
    return node;
  }

  function audioNode() {
    return {
      connect() {},
      disconnect() {},
      gain: param(1),
      frequency: param(440),
      Q: param(1),
      pan: param(0),
      threshold: param(-24),
      knee: param(30),
      ratio: param(12),
      attack: param(0.003),
      release: param(0.25),
      delayTime: param(0),
      type: "sine",
      buffer: null as unknown,
      loop: false,
      fftSize: 256,
      frequencyBinCount: 128,
      getByteFrequencyData() {},
    };
  }

  class FakeAudioContext {
    currentTime = 1;
    sampleRate = 44100;
    destination = audioNode();
    onstatechange: (() => void) | null = null;
    constructor() { contexts += 1; }
    get state() { return state.current; }
    resume() {
      state.resumeCalls += 1;
      state.current = "running";
      return Promise.resolve();
    }
    suspend() {
      state.current = "suspended";
      return Promise.resolve();
    }
    close() {
      state.current = "closed";
      return Promise.resolve();
    }
    createGain() { return audioNode(); }
    createDynamicsCompressor() { return audioNode(); }
    createAnalyser() { return audioNode(); }
    createStereoPanner() { return audioNode(); }
    createConvolver() { return audioNode(); }
    createBiquadFilter() { return audioNode(); }
    createWaveShaper() { return audioNode(); }
    createDelay() { return audioNode(); }
    createOscillator() {
      return Object.assign(source(), audioNode());
    }
    createBufferSource() {
      return Object.assign(source(), audioNode());
    }
    createBuffer(channels: number, length: number) {
      return {
        getChannelData() { return new Float32Array(length); },
        duration: length / 44100,
        numberOfChannels: channels,
      };
    }
    decodeAudioData(_data: ArrayBuffer, ok?: (buffer: unknown) => void) {
      const buffer = this.createBuffer(1, 128);
      ok?.(buffer);
      return Promise.resolve(buffer);
    }
  }

  const sandbox: Record<string, unknown> = {
    window: {} as Record<string, unknown>,
    document: {
      hidden: false,
      addEventListener() {},
    },
    AudioContext: FakeAudioContext,
    setInterval: () => 1,
    clearInterval() {},
    Uint8Array,
    Float32Array,
    Math,
    JSON,
    Promise,
    isFinite,
    atob: (value: string) => value,
  };
  (sandbox.window as Record<string, unknown>).AudioContext = FakeAudioContext;
  (sandbox.window as Record<string, unknown>).addEventListener = () => {};
  (sandbox.window as Record<string, unknown>).ReactNativeWebView = { postMessage() {} };
  vm.createContext(sandbox);
  vm.runInContext(extractScript(AMBIENT_ENGINE_HTML), sandbox);
  const engine = (sandbox.window as { sophiaAmbient: { handle: (msg: unknown) => void } }).sophiaAmbient;
  return {
    engine,
    live: () => live,
    peak: () => peak,
    contexts: () => contexts,
    resumeCalls: () => state.resumeCalls,
    setState: (next: string) => { state.current = next; },
  };
}

describe("ambient engine runtime guards", () => {
  it("caps concurrent music sources while stealing the oldest voices", () => {
    const harness = createHarness();
    harness.engine.handle({ type: "unlock" });
    for (let i = 0; i < 40; i++) harness.engine.handle({ type: "pad", note: "A4", kit: "rhodes" });
    expect(harness.peak()).toBeGreaterThan(0);
    expect(harness.live()).toBeLessThanOrEqual(26);
    expect(harness.peak()).toBeLessThanOrEqual(30);
  });

  it("survives InvalidStateError from node start and rebuilds a closed context", () => {
    const throwing = createHarness({ throwOnStart: true });
    expect(() => throwing.engine.handle({ type: "pad", note: "C4", kit: "piano" })).not.toThrow();

    const harness = createHarness();
    harness.engine.handle({ type: "unlock" });
    expect(harness.contexts()).toBe(1);
    harness.setState("closed");
    harness.engine.handle({ type: "unlock" });
    expect(harness.contexts()).toBe(2);
  });

  it("resumes interrupted and suspended contexts", () => {
    const harness = createHarness({ state: "interrupted" });
    harness.engine.handle({ type: "unlock" });
    expect(harness.resumeCalls()).toBeGreaterThan(0);
    harness.setState("suspended");
    harness.engine.handle({ type: "resume" });
    expect(harness.resumeCalls()).toBeGreaterThan(1);
  });
});
