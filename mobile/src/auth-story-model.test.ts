import { describe, expect, it } from "vitest";
import {
  firstNameOf,
  isSixDigitCode,
  nextAfterRecovery,
  nextAfterSignIn,
  passcodeModeFor,
  passcodeProblem,
  showGoogleButton,
  storyCopy,
  storyDirection,
  storyProgress,
  STORY_ORDER,
} from "./auth-story-model";

describe("auth story", () => {
  it("turns pages forward and back in reading order", () => {
    expect(storyDirection("welcome", "signin")).toBe(1);
    expect(storyDirection("signin", "welcome")).toBe(-1);
    expect(storyDirection("signup-account", "signup-name")).toBe(-1);
    expect(storyDirection("recovery", "passcode")).toBe(1);
  });

  it("routes server answers the same for password and Google, except the vault step", () => {
    expect(nextAfterSignIn({ mfaRequired: true }, "password")).toBe("code");
    expect(nextAfterSignIn({ mfaRequired: true }, "google")).toBe("code");
    expect(nextAfterSignIn({ setupRequired: true }, "google")).toBe("authenticator");
    expect(nextAfterSignIn({ setupRequired: false }, "password")).toBe("arriving");
    expect(nextAfterSignIn({ setupRequired: false }, "google")).toBe("passcode");
    expect(nextAfterRecovery("password")).toBe("arriving");
    expect(nextAfterRecovery("google")).toBe("passcode");
  });

  it("asks new Google accounts to create a messaging password and existing ones to unlock", () => {
    expect(passcodeModeFor(true)).toBe("create");
    expect(passcodeModeFor(false)).toBe("unlock");
    expect(passcodeProblem("", "", "unlock")).toMatch(/Enter/);
    expect(passcodeProblem("anything", "", "unlock")).toBeNull();
    expect(passcodeProblem("short", "short", "create")).toMatch(/10/);
    expect(passcodeProblem("long-enough-pass", "different-pass", "create")).toMatch(/match/);
    expect(passcodeProblem("long-enough-pass", "long-enough-pass", "create")).toBeNull();
  });

  it("only shows Google when the server enables it and the native module exists", () => {
    const on = { google: { enabled: true, webClientId: "web.apps.googleusercontent.com" } };
    expect(showGoogleButton(on, true)).toBe(true);
    expect(showGoogleButton(on, false)).toBe(false);
    expect(showGoogleButton({ google: { enabled: false, webClientId: null } }, true)).toBe(false);
    expect(showGoogleButton({ google: { enabled: true, webClientId: null } }, true)).toBe(false);
    expect(showGoogleButton(null, true)).toBe(false);
  });

  it("gives every page a line of copy and keeps the progress dots in range", () => {
    for (const step of STORY_ORDER) {
      const copy = storyCopy(step, { signup: true, passcodeMode: "create" });
      expect(copy.title.length).toBeGreaterThan(0);
      for (const path of [{ signup: false, method: "password" as const }, { signup: true, method: "password" as const }, { signup: true, method: "google" as const }]) {
        const p = storyProgress(step, path);
        expect(p.index).toBeGreaterThanOrEqual(0);
        expect(p.index).toBeLessThan(p.total);
      }
    }
    expect(storyCopy("code", { firstName: "Richard" }).title).toContain("Richard");
    expect(storyProgress("signup-account", { signup: true, method: "password" })).toEqual({ index: 2, total: 5 });
  });

  it("small helpers", () => {
    expect(isSixDigitCode("123456")).toBe(true);
    expect(isSixDigitCode("12345a")).toBe(false);
    expect(firstNameOf("  Richard Qumsieh ")).toBe("Richard");
    expect(firstNameOf(null)).toBeNull();
  });
});
