/** Hold-to-hum gesture state machine. Tap toggles play; hold >= 220ms records. Slide up after 300ms latches hands-free. */

export const HUM_HOLD_MS = 220;
export const HUM_HOLD_SLOP = 48;
export const HUM_LATCH_MS = 300;
export const HUM_LATCH_DY = 42;

export type HumHoldPhase = "idle" | "pressing" | "humming" | "latched";

export type HumHoldSnapshot = {
  phase: HumHoldPhase;
  pressedAt: number;
  originX: number;
  originY: number;
};

export function createHumHold(): HumHoldSnapshot {
  return { phase: "idle", pressedAt: 0, originX: 0, originY: 0 };
}

export function humHoldPressIn(state: HumHoldSnapshot, now: number, x = 0, y = 0): HumHoldSnapshot {
  return { phase: "pressing", pressedAt: now, originX: x, originY: y };
}

export function humHoldMove(state: HumHoldSnapshot, x: number, y: number, slop = HUM_HOLD_SLOP): HumHoldSnapshot {
  if (state.phase === "idle" || state.phase === "latched") return state;
  const dist = Math.hypot(x - state.originX, y - state.originY);
  // Generous slop: tiny finger jitter never cancels a hold or a live hum.
  if (dist <= slop) return state;
  return state;
}

export function humHoldTick(state: HumHoldSnapshot, now: number, holdMs = HUM_HOLD_MS): { state: HumHoldSnapshot; startHum: boolean } {
  if (state.phase !== "pressing") return { state, startHum: false };
  if (now - state.pressedAt < holdMs) return { state, startHum: false };
  return { state: { ...state, phase: "humming" }, startHum: true };
}

export function humHoldLatch(state: HumHoldSnapshot, now: number, y: number): { state: HumHoldSnapshot; latched: boolean } {
  if (state.phase !== "humming" && state.phase !== "pressing") return { state, latched: false };
  if (now - state.pressedAt < HUM_LATCH_MS) return { state, latched: false };
  if (state.originY - y < HUM_LATCH_DY) return { state, latched: false };
  return { state: { ...state, phase: "latched" }, latched: true };
}

export function humHoldLatchNow(state: HumHoldSnapshot): HumHoldSnapshot {
  if (state.phase === "idle") return { ...state, phase: "latched", pressedAt: state.pressedAt || Date.now() };
  return { ...state, phase: "latched" };
}

export function humHoldRelease(state: HumHoldSnapshot, now: number, holdMs = HUM_HOLD_MS): {
  state: HumHoldSnapshot;
  action: "tap" | "hum-release" | "latched" | "none";
} {
  if (state.phase === "latched") return { state, action: "latched" };
  if (state.phase === "humming") return { state: createHumHold(), action: "hum-release" };
  if (state.phase === "pressing") {
    const held = now - state.pressedAt >= holdMs;
    return { state: createHumHold(), action: held ? "hum-release" : "tap" };
  }
  return { state: createHumHold(), action: "none" };
}

export function humHoldCancel(state: HumHoldSnapshot): HumHoldSnapshot {
  if (state.phase === "latched") return state;
  return createHumHold();
}

export function humOverlayPointerEvents(): "none" {
  return "none";
}
