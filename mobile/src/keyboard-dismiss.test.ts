import { describe, expect, it, vi } from "vitest";

const { dismissSpy, blurSpy } = vi.hoisted(() => ({
  dismissSpy: vi.fn(),
  blurSpy: vi.fn(),
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: dismissSpy },
  TextInput: {
    State: {
      currentlyFocusedInput: () => ({ blur: blurSpy }),
    },
  },
}));

import { dismissKeyboard, hasTransitioned } from "./keyboard-dismiss";

describe("keyboard-dismiss", () => {
  it("default driver blurs focused input and dismisses Keyboard", () => {
    dismissSpy.mockClear();
    blurSpy.mockClear();
    dismissKeyboard();
    expect(blurSpy).toHaveBeenCalledTimes(1);
    expect(dismissSpy).toHaveBeenCalledTimes(1);
  });

  it("blurs the focused input before dismissing the keyboard", () => {
    const calls: string[] = [];
    dismissKeyboard({
      blurFocusedInput: () => calls.push("blur"),
      dismiss: () => calls.push("dismiss"),
    });
    expect(calls).toEqual(["blur", "dismiss"]);
  });

  it("works when blurFocusedInput is omitted", () => {
    const dismiss = vi.fn();
    dismissKeyboard({ dismiss });
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it("detects navigation and overlay transitions accurately", () => {
    expect(hasTransitioned(["avatar", "home", false], ["avatar", "home", false])).toBe(false);
    expect(hasTransitioned(["avatar", "home", false], ["inbox", "app", false])).toBe(true);
    expect(hasTransitioned(["inbox", "app", false], ["chat", "app", true])).toBe(true);
    expect(hasTransitioned(["a"], ["a", "b"])).toBe(true);
    expect(hasTransitioned([null], ["conv-1"])).toBe(true);
    expect(hasTransitioned([NaN], [NaN])).toBe(false);
  });
});
