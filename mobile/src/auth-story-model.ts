/**
 * The sign-in / sign-up story: which page comes next, what each page says, and small validators.
 * Pure (no React Native) so it is unit-tested; auth-story.tsx draws it.
 */

export type StoryStep =
  | "welcome"
  | "signin"
  | "signup-name"
  | "signup-account"
  | "code"
  | "authenticator"
  | "recovery"
  | "passcode"
  | "arriving";

export type AuthMethod = "password" | "google";

/** Reading order, used for the page-turn direction (forward slides in from the right). */
export const STORY_ORDER: StoryStep[] = [
  "welcome", "signin", "signup-name", "signup-account", "code", "authenticator", "recovery", "passcode", "arriving",
];

export type StoryCopy = { eyebrow: string; title: string; line: string };

export function storyCopy(step: StoryStep, ctx: { signup?: boolean; passcodeMode?: PasscodeMode; firstName?: string | null } = {}): StoryCopy {
  const hello = ctx.firstName ? `, ${ctx.firstName}` : "";
  switch (step) {
    case "welcome":
      return { eyebrow: "YOUR DAY, IN GOOD HANDS", title: "A little more\nroom to think.", line: "Your conversations and chief of staff, together in one calm space." };
    case "signin":
      return { eyebrow: "CHAPTER ONE", title: "Welcome back.", line: "Pick up right where you left off." };
    case "signup-name":
      return { eyebrow: "CHAPTER ONE", title: "First, what should\nwe call you?", line: "This is how people will know you on Sophia." };
    case "signup-account":
      return { eyebrow: "CHAPTER TWO", title: "Now, a key only\nyou hold.", line: "Your email and a strong password open your space." };
    case "code":
      return { eyebrow: "ONE MORE KNOCK", title: `Is it really you${hello}?`, line: "Enter the code from your authenticator app, or an unused recovery code." };
    case "authenticator":
      return { eyebrow: ctx.signup ? "CHAPTER THREE" : "SECURE YOUR ACCOUNT", title: "Lock it with a\nsecond key.", line: "Add Sophia to an authenticator app, then enter the 6-digit code it shows." };
    case "recovery":
      return { eyebrow: "SAVE THESE ONCE", title: "Keep a way\nback in.", line: "These one-time codes recover your account if you lose your authenticator. Save them somewhere private." };
    case "passcode":
      return ctx.passcodeMode === "create"
        ? { eyebrow: "LAST PAGE", title: "Seal your\nmessages.", line: "Choose a messaging password. It encrypts your chats on this phone; Sophia never sees it." }
        : { eyebrow: "LAST PAGE", title: `Unlock your\nmessages${hello}.`, line: "Enter your Sophia messaging password to open your encrypted chats on this phone." };
    case "arriving":
      return { eyebrow: "", title: "Opening your space…", line: "" };
  }
}

/** +1 when the story moves forward, -1 when it goes back. */
export function storyDirection(from: StoryStep, to: StoryStep): 1 | -1 {
  return STORY_ORDER.indexOf(to) >= STORY_ORDER.indexOf(from) ? 1 : -1;
}

/** Progress dots: which "chapter" of the current path a step is, and how many there are. */
export function storyProgress(step: StoryStep, path: { signup: boolean; method: AuthMethod | null }): { index: number; total: number } {
  const steps: StoryStep[] = path.method === "google"
    ? ["welcome", "authenticator", "recovery", "passcode"]
    : path.signup
      ? ["welcome", "signup-name", "signup-account", "authenticator", "recovery"]
      : ["welcome", "signin", "code"];
  const index = Math.max(0, steps.indexOf(step === "code" && path.method === "google" ? "authenticator" : step));
  return { index, total: steps.length };
}

export type SignInResultLike =
  | { mfaRequired: true }
  | { setupRequired: true }
  | { setupRequired: false };

/** Where a sign-in answer from the server (password or Google) sends the story. */
export function nextAfterSignIn(result: SignInResultLike, method: AuthMethod): StoryStep {
  if ("mfaRequired" in result && result.mfaRequired) return "code";
  if ("setupRequired" in result && result.setupRequired) return "authenticator";
  return method === "google" ? "passcode" : "arriving";
}

/** After the recovery codes are saved. Password sign-ups already know their vault password. */
export function nextAfterRecovery(method: AuthMethod): StoryStep {
  return method === "google" ? "passcode" : "arriving";
}

export type PasscodeMode = "create" | "unlock";

export function passcodeModeFor(isNewAccount: boolean): PasscodeMode {
  return isNewAccount ? "create" : "unlock";
}

/** Messaging (vault) password check. Returns a friendly error or null. */
export function passcodeProblem(passcode: string, confirm: string, mode: PasscodeMode): string | null {
  if (!passcode) return "Enter your messaging password.";
  if (mode === "unlock") return null;
  if (passcode.length < 10) return "Use at least 10 characters.";
  if (passcode !== confirm) return "Those passwords don't match.";
  return null;
}

export function isSixDigitCode(value: string) {
  return /^\d{6}$/.test(value);
}

/** Show "Continue with Google" only when the server enabled it and the native module exists. */
export function showGoogleButton(providers: { google?: { enabled?: boolean; webClientId?: string | null } } | null, nativeAvailable: boolean): boolean {
  return Boolean(nativeAvailable && providers?.google?.enabled && providers.google.webClientId);
}

/** First name for friendly copy ("Is it really you, Richard?"). */
export function firstNameOf(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first.slice(0, 24) : null;
}
