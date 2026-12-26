import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  StyleSheet: { create: (s: unknown) => s, absoluteFill: {}, hairlineWidth: 1 },
  View: "View",
  Pressable: "Pressable",
  Text: "Text",
  useWindowDimensions: () => ({ height: 800 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-blur", () => ({ BlurView: "BlurView" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("react-native-keyboard-controller", () => ({ useKeyboardState: () => 0 }));
vi.mock("react-native-reanimated", () => ({
  default: { View: "AnimatedView" },
  Easing: { bezier: () => () => 0 },
  useAnimatedStyle: () => ({}),
  useSharedValue: (v: unknown) => ({ value: v }),
  withTiming: (v: unknown) => v,
}));
vi.mock("./theme", () => ({ useColors: () => ({}) }));
vi.mock("./i18n", () => ({ t: (k: string) => k }));

import { studioSheetKeyboardFrame } from "./studio-glass-sheet";

describe("studio sheet keyboard frame", () => {
  it("rests at 70% of the window, pinned to the bottom, while the keyboard is closed", () => {
    expect(studioSheetKeyboardFrame({ windowHeight: 800, keyboardHeight: 0, insetTop: 24 })).toEqual({ bottom: 0, height: 560 });
    expect(studioSheetKeyboardFrame({ windowHeight: 800, keyboardHeight: -5, insetTop: 24 })).toEqual({ bottom: 0, height: 560 });
  });

  it("lifts the sheet by the keyboard height and shrinks it to the space above the keyboard", () => {
    const frame = studioSheetKeyboardFrame({ windowHeight: 800, keyboardHeight: 320, insetTop: 24 });
    expect(frame.bottom).toBe(320);
    // 800 - 320 - 24 - 8 = 448 px of room above the keyboard, less than the 560 px resting height.
    expect(frame.height).toBe(448);
    expect(frame.bottom + frame.height).toBeLessThanOrEqual(800 - 24);
  });

  it("keeps the resting height when there is still room above the keyboard", () => {
    expect(studioSheetKeyboardFrame({ windowHeight: 1000, keyboardHeight: 200, insetTop: 24 })).toEqual({ bottom: 200, height: 700 });
  });

  it("never shrinks below a usable 220 px, and treats a missing status bar inset as 12 px", () => {
    expect(studioSheetKeyboardFrame({ windowHeight: 600, keyboardHeight: 420, insetTop: 0 }).height).toBe(220);
    expect(studioSheetKeyboardFrame({ windowHeight: 800, keyboardHeight: 300, insetTop: 0 }).height).toBe(800 - 300 - 12 - 8);
  });

  it("animates the lift with timing, not springs", () => {
    const src = readFileSync(join(__dirname, "studio-glass-sheet.tsx"), "utf8");
    expect(src).toContain("withTiming(frame.bottom");
    expect(src).not.toMatch(/withSpring/);
  });
});
