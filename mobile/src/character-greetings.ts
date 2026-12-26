/**
 * Greetings the 3D characters say when you switch between Sophia and Oscar.
 * Pure logic (no React Native imports) so picking and debouncing are unit-tested.
 */
import type { CharacterId } from "./avatar-characters";

export const GREETING_DEBOUNCE_MS = 800;

export const CHARACTER_GREETINGS: Record<CharacterId, readonly string[]> = {
  sophia: [
    "Hi, I'm Sophia! Lovely to see you again.",
    "Hello there! What shall we create today?",
    "Sophia here, ready when you are.",
    "Hey! I saved you a seat. What's on your mind?",
    "Welcome back! Let's pick up where we left off.",
    "Hi! I've been looking forward to this.",
    "Hello, friend. Tell me what you're dreaming up today.",
  ],
  oscar: [
    "Oscar here. Good to see you!",
    "Hey, Oscar at your service. What's the plan?",
    "Hello! The studio is all yours.",
    "Well, hello there. Shall we get started?",
    "Hi! I brought my best ideas. Where do we begin?",
    "Good to have you back. What's next on the list?",
    "Hey there! Let's make something worth keeping.",
  ],
};

/** Pick a greeting for the character, never the same line twice in a row. */
export function pickGreeting(character: CharacterId, previous: string | null | undefined, random: () => number = Math.random): string {
  const lines = CHARACTER_GREETINGS[character];
  const pool = previous ? lines.filter((line) => line !== previous) : lines;
  const choices = pool.length > 0 ? pool : lines;
  const index = Math.min(choices.length - 1, Math.max(0, Math.floor(random() * choices.length)));
  return choices[index];
}

export type GreetingScheduler = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

const defaultScheduler: GreetingScheduler = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Debounces rapid switching: every selection restarts the timer, and only the character selected
 * last speaks, once the switching has settled for `delayMs`. If the burst ends back on the
 * character that was showing before it began, nothing is said.
 */
export function createGreetingDebouncer(options: {
  onSettled: (character: CharacterId) => void;
  delayMs?: number;
  scheduler?: GreetingScheduler;
}) {
  const delay = options.delayMs ?? GREETING_DEBOUNCE_MS;
  const scheduler = options.scheduler ?? defaultScheduler;
  let handle: unknown = null;
  let burstStart: CharacterId | null = null;
  let pending: CharacterId | null = null;

  const cancel = () => {
    if (handle !== null) scheduler.clear(handle);
    handle = null;
    burstStart = null;
    pending = null;
  };

  return {
    /** Record a switch from `from` to `to`. */
    select(from: CharacterId, to: CharacterId) {
      if (handle === null) burstStart = from;
      else scheduler.clear(handle);
      pending = to;
      handle = scheduler.set(() => {
        const start = burstStart;
        const settled = pending;
        handle = null;
        burstStart = null;
        pending = null;
        if (settled !== null && settled !== start) options.onSettled(settled);
      }, delay);
    },
    cancel,
  };
}
