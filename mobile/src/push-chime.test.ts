import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const channels = vi.fn().mockResolvedValue(null);
vi.mock("expo-notifications", () => ({
  setNotificationChannelAsync: (...args: unknown[]) => channels(...args),
  AndroidImportance: { HIGH: 4, MAX: 5, DEFAULT: 3 },
  AndroidNotificationVisibility: { PUBLIC: 1 },
  setNotificationCategoryAsync: vi.fn().mockResolvedValue(null),
}));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));

const register = vi.fn();
vi.mock("./api", () => {
  class ApiError extends Error {
    constructor(message: string, public status: number) { super(message); }
  }
  return { ApiError, api: { registerPushDevice: (...args: unknown[]) => register(...args) } };
});

import { CHIME_SOUND, registerDeviceWithFallback, shouldRetryWithoutChannels } from "./push-registration";

describe("notification chime registration", () => {
  beforeEach(() => register.mockReset());

  it("tells the server about the chime channels", async () => {
    register.mockResolvedValue({ id: "d" });
    await registerDeviceWithFallback("android", "ExponentPushToken[x]", "cookie");
    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0][0]).toEqual({ platform: "android", token: "ExponentPushToken[x]", channels: ["messages_v2", "ai_v2"] });
  });

  it("retries without the flag when an older server rejects it with 400", async () => {
    register.mockImplementationOnce(() => Promise.reject(Object.assign(new Error("Invalid push device."), { status: 400 }))).mockResolvedValueOnce({ id: "d" });
    await registerDeviceWithFallback("android", "ExponentPushToken[x]", "cookie");
    expect(register).toHaveBeenCalledTimes(2);
    expect(register.mock.calls[1][0]).toEqual({ platform: "android", token: "ExponentPushToken[x]" });
  });

  it("retries only an older server's 400, not 429 or other failures", () => {
    expect(shouldRetryWithoutChannels(Object.assign(new Error("Invalid push device."), { status: 400 }))).toBe(true);
    expect(shouldRetryWithoutChannels(Object.assign(new Error("Too many"), { status: 429 }))).toBe(false);
    expect(shouldRetryWithoutChannels(Object.assign(new Error("Server"), { status: 500 }))).toBe(false);
    expect(shouldRetryWithoutChannels(new Error("Network request failed"))).toBe(false);
    expect(shouldRetryWithoutChannels(null)).toBe(false);
  });

  it("bundles the chime through the expo-notifications plugin", () => {
    const config = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
    const plugin = config.expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-notifications") as [string, { sounds?: string[] }];
    expect(plugin[1].sounds).toContain("./assets/sounds/sophia_chime.wav");
    expect(CHIME_SOUND).toBe("sophia_chime.wav");
  });

  it("keeps the chime under 1.2 s, unclipped and near -3 dBFS", () => {
    const data = readFileSync(new URL("../assets/sounds/sophia_chime.wav", import.meta.url));
    expect(data.toString("ascii", 0, 4)).toBe("RIFF");
    const rate = data.readUInt32LE(24);
    const samples = data.readUInt32LE(40) / 2;
    expect(samples / rate).toBeLessThan(1.2);
    let peak = 0;
    for (let i = 0; i < samples; i += 1) peak = Math.max(peak, Math.abs(data.readInt16LE(44 + i * 2)));
    expect(peak).toBeLessThan(32767);
    const db = 20 * Math.log10(peak / 32767);
    expect(db).toBeGreaterThan(-3.5);
    expect(db).toBeLessThan(-2.5);
    expect(data.readInt16LE(44 + (samples - 1) * 2)).toBe(0);
  });
});
