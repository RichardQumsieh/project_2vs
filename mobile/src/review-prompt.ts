/**
 * Tasteful Google Play in-app review prompt.
 *
 * Shown only after a positive moment (for example a generated image or video
 * finishing successfully), never during the first days of use, and at most once
 * every 90 days. Google decides whether the dialog actually appears and gives no
 * result back, so nothing in the app depends on it.
 */
import * as SecureStore from "expo-secure-store";
import * as StoreReview from "expo-store-review";
import { AppState, Platform } from "react-native";

const STATE_KEY = "sophia_review_prompt_v1";
const DAY_MS = 24 * 60 * 60_000;
export const REVIEW_MIN_DAYS_SINCE_FIRST_USE = 3;
export const REVIEW_MIN_SESSIONS = 3;
export const REVIEW_MIN_POSITIVE_MOMENTS = 2;
export const REVIEW_COOLDOWN_DAYS = 90;
const SESSION_GAP_MS = 30 * 60_000;
const PROMPT_DELAY_MS = 2500;

export type ReviewState = {
  firstUseAt: number;
  sessions: number;
  lastSessionAt: number;
  positiveMoments: number;
  lastPromptAt: number | null;
};

export function freshReviewState(now: number): ReviewState {
  return { firstUseAt: now, sessions: 1, lastSessionAt: now, positiveMoments: 0, lastPromptAt: null };
}

export function parseReviewState(raw: string | null, now: number): ReviewState {
  if (!raw) return freshReviewState(now);
  try {
    const value = JSON.parse(raw) as Partial<ReviewState>;
    if (typeof value.firstUseAt !== "number") return freshReviewState(now);
    return {
      firstUseAt: value.firstUseAt,
      sessions: typeof value.sessions === "number" ? value.sessions : 1,
      lastSessionAt: typeof value.lastSessionAt === "number" ? value.lastSessionAt : now,
      positiveMoments: typeof value.positiveMoments === "number" ? value.positiveMoments : 0,
      lastPromptAt: typeof value.lastPromptAt === "number" ? value.lastPromptAt : null,
    };
  } catch {
    return freshReviewState(now);
  }
}

/** Counts a new session when the app starts or returns after 30+ minutes. */
export function noteSession(state: ReviewState, now: number): ReviewState {
  if (now - state.lastSessionAt < SESSION_GAP_MS) return { ...state, lastSessionAt: now };
  return { ...state, sessions: state.sessions + 1, lastSessionAt: now };
}

export function reviewEligible(state: ReviewState, now: number): boolean {
  if (now - state.firstUseAt < REVIEW_MIN_DAYS_SINCE_FIRST_USE * DAY_MS) return false;
  if (state.sessions < REVIEW_MIN_SESSIONS) return false;
  if (state.positiveMoments < REVIEW_MIN_POSITIVE_MOMENTS) return false;
  if (state.lastPromptAt !== null && now - state.lastPromptAt < REVIEW_COOLDOWN_DAYS * DAY_MS) return false;
  return true;
}

async function load(now: number): Promise<ReviewState> {
  try {
    return parseReviewState(await SecureStore.getItemAsync(STATE_KEY), now);
  } catch {
    return freshReviewState(now);
  }
}

async function save(state: ReviewState): Promise<void> {
  try {
    await SecureStore.setItemAsync(STATE_KEY, JSON.stringify(state));
  } catch {
    // Not saved: the prompt simply stays hidden.
  }
}

let chain: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = chain.then(work, work);
  chain = next.catch(() => undefined);
  return next;
}

let started = false;

/** Records app sessions. Call once at startup. */
export function startReviewTracking(): void {
  if (started || Platform.OS !== "android") return;
  started = true;
  const now = Date.now();
  void serial(async () => {
    let state: ReviewState;
    try {
      const raw = await SecureStore.getItemAsync(STATE_KEY);
      // First launch: freshReviewState already counts this session.
      state = raw ? noteSession(parseReviewState(raw, now), now) : freshReviewState(now);
    } catch {
      return;
    }
    await save(state);
  });
  AppState.addEventListener("change", (next) => {
    if (next !== "active") return;
    const at = Date.now();
    void serial(async () => save(noteSession(await load(at), at)));
  });
}

/**
 * Call after a positive moment. Shows the Play review dialog if every rule allows it.
 * Never throws.
 */
export function notePositiveMoment(): void {
  if (Platform.OS !== "android") return;
  void serial(async () => {
    const now = Date.now();
    const state = await load(now);
    const updated = { ...state, positiveMoments: state.positiveMoments + 1 };
    if (!reviewEligible(updated, now)) {
      await save(updated);
      return;
    }
    // Record the attempt before asking, so a failure can't cause repeated prompts.
    await save({ ...updated, lastPromptAt: now });
    await new Promise((resolve) => setTimeout(resolve, PROMPT_DELAY_MS));
    try {
      if (AppState.currentState !== "active") return;
      if (!(await StoreReview.isAvailableAsync())) return;
      await StoreReview.requestReview();
    } catch {
      // Play declined or is unavailable; nothing to show and nothing to retry.
    }
  }).catch(() => undefined);
}
