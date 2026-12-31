import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  NativeModules: {},
  Platform: { OS: "android" },
}));
vi.mock("expo-file-system/legacy", () => ({
  documentDirectory: null,
}));

import {
  clearAutoTranslateCache,
  createTranslationConfirmation,
  getCachedTranslation,
  isAutoTranslateActiveForChat,
  isTranslatableText,
  resetAutoTranslateOnSignOut,
  setAutoTranslateBridgeForTests,
  setChatAutoTranslate,
  setGlobalAutoTranslate,
  translateMessageOnDevice,
} from "./auto-translate";
import { clearMemoryCacheForTests } from "./local-cache";

describe("auto-translate (100% on-device ML Kit)", () => {
  beforeEach(async () => {
    clearMemoryCacheForTests();
    await resetAutoTranslateOnSignOut();
  });

  afterEach(() => {
    setAutoTranslateBridgeForTests(null);
    clearAutoTranslateCache();
  });

  it("respects global toggle and per-chat override", async () => {
    await setGlobalAutoTranslate(true);
    expect(isAutoTranslateActiveForChat("c1")).toBe(true);
    await setChatAutoTranslate("c1", "off");
    expect(isAutoTranslateActiveForChat("c1")).toBe(false);
    await setGlobalAutoTranslate(false);
    expect(isAutoTranslateActiveForChat("c2")).toBe(false);
    await setChatAutoTranslate("c2", "on");
    expect(isAutoTranslateActiveForChat("c2")).toBe(true);
  });

  it("skips URLs, short strings and pure emoji/numbers", () => {
    expect(isTranslatableText("ok")).toBe(false);
    expect(isTranslatableText("https://example.com/abc")).toBe(false);
    expect(isTranslatableText("🎉🔥 123")).toBe(false);
    expect(isTranslatableText("مرحبا كيف حالك")).toBe(true);
  });

  it("detects language on-device, translates when different, caches locally, and wipes on sign-out", async () => {
    const identifyLanguage = vi.fn().mockResolvedValue("ar");
    const isModelDownloaded = vi.fn().mockResolvedValue(true);
    const translate = vi.fn().mockResolvedValue({ text: "Hello how are you", sourceLang: "ar", targetLang: "en" });
    setAutoTranslateBridgeForTests({
      identifyLanguage,
      isModelDownloaded,
      downloadModel: vi.fn().mockResolvedValue(true),
      translate,
      supportedLanguages: vi.fn().mockResolvedValue(["en", "ar"]),
    });

    const first = await translateMessageOnDevice("m1", "مرحبا كيف حالك", "en");
    expect(first).toEqual({
      text: "Hello how are you",
      sourceLang: "ar",
      targetLang: "en",
      engine: "mlkit",
    });
    expect(identifyLanguage).toHaveBeenCalledTimes(1);
    expect(translate).toHaveBeenCalledTimes(1);

    // Second call uses local cache without calling native bridge again
    const second = await translateMessageOnDevice("m1", "مرحبا كيف حالك", "en");
    expect(second?.text).toBe("Hello how are you");
    expect(translate).toHaveBeenCalledTimes(1);

    // Same-language message is skipped without translating
    identifyLanguage.mockResolvedValueOnce("en");
    const same = await translateMessageOnDevice("m2", "Hello friend", "en");
    expect(same).toBeNull();
    expect(translate).toHaveBeenCalledTimes(1);

    // Sign-out wipes cached translations
    await resetAutoTranslateOnSignOut();
    expect(getCachedTranslation("m1", "en")).toBeNull();
  });
});

describe("better translation confirmation", () => {
  it("waits for confirmation and runs only the selected message once", () => {
    const confirmation = createTranslationConfirmation<string>();
    const send = vi.fn();
    const confirm = () => {
      const message = confirmation.confirm();
      if (message !== null) send(message);
    };
    confirm();
    expect(send).not.toHaveBeenCalled();

    expect(confirmation.request("first")).toBe(true);
    expect(confirmation.request("second")).toBe(false);
    expect(send).not.toHaveBeenCalled();
    confirm();
    confirm();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("first");

    confirmation.request("second");
    confirm();
    expect(send).toHaveBeenLastCalledWith("second");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("does nothing after cancellation and allows a new request", () => {
    const confirmation = createTranslationConfirmation<string>();
    confirmation.request("first");
    confirmation.cancel();
    expect(confirmation.confirm()).toBeNull();
    expect(confirmation.request("first")).toBe(true);
    expect(confirmation.confirm()).toBe("first");
  });
});
