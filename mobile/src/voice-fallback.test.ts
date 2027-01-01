import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as cloud from "./cloud-voice";

class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}

vi.mock("expo-secure-store", () => ({ getItemAsync: async () => null, setItemAsync: async () => undefined }));

type Listener = (status: Record<string, unknown>) => void;

function loadEngine(opts: { tts: (body: unknown) => Promise<unknown>; deviceOptIn: boolean }) {
  const players: { listeners: Listener[]; play: unknown; autoStart: boolean }[] = [];
  const fallback = { id: "device", reportsBoundaries: true, speak: vi.fn(), stop: vi.fn() };
  const pref = { enabled: opts.deviceOptIn };
  const modules: Record<string, unknown> = {
    "expo-audio": {
      setAudioModeAsync: async () => undefined,
      getRecordingPermissionsAsync: async () => ({ granted: false }),
      createAudioPlayer: () => {
        const listeners: Listener[] = [];
        const p = {
          listeners,
          play: vi.fn(),
          pause: vi.fn(),
          remove: vi.fn(),
          addListener: (_: string, fn: Listener) => { listeners.push(fn); return { remove() {} }; },
        };
        players.push(p as never);
        return p;
      },
    },
    "expo-file-system/legacy": {
      EncodingType: { Base64: "base64" },
      cacheDirectory: "file:///cache/",
      deleteAsync: async () => undefined,
      writeAsStringAsync: async () => undefined,
    },
    "./api": { ApiError, api: { voiceTts: opts.tts } },
    "./cloud-voice": cloud,
    "./voice-fallback-pref": {
      deviceVoiceFallbackEnabled: () => pref.enabled,
      loadDeviceVoiceFallback: async () => pref.enabled,
    },
  };
  const source = readFileSync(new URL("./cloud-voice-engine.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod: { exports: Record<string, any> } = { exports: {} };
  runInNewContext(code, { module: mod, exports: mod.exports, require: (n: string) => { if (!(n in modules)) throw new Error("Unexpected import " + n); return modules[n]; }, setTimeout, clearTimeout, Date, Promise, Map, Set, Error, console });
  return { mod: mod.exports, fallback, players };
}

const flush = async (ms = 0) => { await vi.advanceTimersByTimeAsync(ms); };

describe("Sophia voice fallback", () => {
  it("retries a busy cloud voice once and plays it instead of falling back", async () => {
    vi.useFakeTimers();
    const tts = vi.fn()
      .mockRejectedValueOnce(new ApiError("busy", 503, "tts_busy"))
      .mockResolvedValue({ audio: "AAAA", duration: 1 });
    const h = loadEngine({ tts, deviceOptIn: false });
    const engine = h.mod.createCloudSpeechEngine({ fallback: h.fallback });
    const onDone = vi.fn();
    engine.speak({ text: "Hello there.", onDone });
    await flush(10);
    expect(tts).toHaveBeenCalledTimes(1);
    await flush(500);
    expect(tts).toHaveBeenCalledTimes(2);
    expect(h.players).toHaveLength(1);
    expect(h.fallback.speak).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("stays silent and finishes the reply when the cloud voice fails and the device voice is off", async () => {
    vi.useFakeTimers();
    const tts = vi.fn().mockRejectedValue(new ApiError("down", 502, "tts_failed"));
    const h = loadEngine({ tts, deviceOptIn: false });
    const engine = h.mod.createCloudSpeechEngine({ fallback: h.fallback });
    const unavailable = vi.fn();
    h.mod.subscribeVoiceUnavailable(unavailable);
    const onDone = vi.fn();
    engine.speak({ text: "Hello there.", onDone });
    await flush(1000);
    expect(tts).toHaveBeenCalledTimes(2);
    expect(h.fallback.speak).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(unavailable).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("uses the device voice only when the accessibility setting is on", async () => {
    vi.useFakeTimers();
    const tts = vi.fn().mockRejectedValue(new ApiError("bad", 400, "tts_bad_request"));
    const h = loadEngine({ tts, deviceOptIn: true });
    const engine = h.mod.createCloudSpeechEngine({ fallback: h.fallback });
    engine.speak({ text: "Hello there." });
    await flush(1000);
    expect(tts).toHaveBeenCalledTimes(1);
    expect(h.fallback.speak).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("does not switch off the cloud voice for 10 minutes after one busy error", async () => {
    vi.useFakeTimers();
    const tts = vi.fn().mockRejectedValue(new ApiError("busy", 503, "tts_busy"));
    const h = loadEngine({ tts, deviceOptIn: false });
    const engine = h.mod.createCloudSpeechEngine({ fallback: h.fallback });
    engine.speak({ text: "First reply." });
    await flush(1000);
    const callsAfterFirst = tts.mock.calls.length;
    tts.mockResolvedValue({ audio: "AAAA", duration: 1 });
    engine.speak({ text: "Second reply." });
    await flush(1000);
    expect(tts.mock.calls.length).toBeGreaterThan(callsAfterFirst);
    expect(h.players.length).toBeGreaterThan(0);
    vi.useRealTimers();
  });

  it("waits about 11 seconds before giving up on playback start", async () => {
    vi.useFakeTimers();
    const tts = vi.fn().mockResolvedValue({ audio: "AAAA", duration: 1 });
    const h = loadEngine({ tts, deviceOptIn: false });
    const engine = h.mod.createCloudSpeechEngine({ fallback: h.fallback });
    const onDone = vi.fn();
    engine.speak({ text: "Hello there.", onDone });
    await flush(100);
    expect(h.players).toHaveLength(1);
    await flush(7_000);
    expect(onDone).not.toHaveBeenCalled();
    await flush(4_500);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(h.fallback.speak).not.toHaveBeenCalled();
    expect(h.mod.PLAYBACK_START_TIMEOUT_MS).toBe(11_000);
    vi.useRealTimers();
  });

  it("classifies busy separately from unavailable", () => {
    const h = loadEngine({ tts: async () => ({}), deviceOptIn: false });
    expect(h.mod.isVoiceUnavailableError(new ApiError("busy", 503, "tts_busy"))).toBe(false);
    expect(h.mod.isVoiceUnavailableError(new ApiError("off", 503, "tts_unavailable"))).toBe(true);
    expect(h.mod.isRetryableVoiceError(new ApiError("busy", 503, "tts_busy"))).toBe(true);
    expect(h.mod.isRetryableVoiceError(new ApiError("bad", 400, "tts_bad_request"))).toBe(false);
    expect(h.mod.COOLDOWN_MS).toBe(60_000);
  });

  it("defaults the device-voice fallback setting to off", async () => {
    const pref = await import("./voice-fallback-pref");
    pref.resetDeviceVoiceFallbackForTests();
    expect(pref.deviceVoiceFallbackEnabled()).toBe(false);
    expect(await pref.loadDeviceVoiceFallback()).toBe(false);
  });
});
