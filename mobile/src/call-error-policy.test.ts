import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CALL_ERROR_TOAST_MS,
  callErrorToastBottom,
  isCallEndedOrExpiredMessage,
  shouldRejoinGroupOnReconnect,
  shouldSendGroupHeartbeat,
  shouldSendTeardownSignal,
  shouldShowServerCallError,
} from "./call-error-policy";

const sessionSource = readFileSync(new URL("./call-session.tsx", import.meta.url), "utf8");

describe("call error and lifecycle policy", () => {
  it("blocks group heartbeats and reconnect joins until the invite/join is registered on the server", () => {
    const starting = { callId: "c1", kind: "group" as const, direction: "outgoing" as const, phase: "connecting" as const };
    expect(shouldSendGroupHeartbeat(starting, null)).toBe(false);
    expect(shouldRejoinGroupOnReconnect(starting, null)).toBe(false);

    const ringing = { ...starting, phase: "ringing" as const };
    expect(shouldSendGroupHeartbeat(ringing, "c1")).toBe(true);
    expect(shouldRejoinGroupOnReconnect(ringing, "c1")).toBe(true);

    const incomingRinging = { callId: "c2", kind: "group" as const, direction: "incoming" as const, phase: "ringing" as const };
    expect(shouldSendGroupHeartbeat(incomingRinging, "c2")).toBe(false);

    const direct = { callId: "c3", kind: "direct" as const, direction: "outgoing" as const, phase: "ringing" as const };
    expect(shouldSendGroupHeartbeat(direct, "c3")).toBe(false);
  });

  it("only sends teardown signals for outgoing calls that were registered on the server", () => {
    const startingOut = { callId: "c1", kind: "direct" as const, direction: "outgoing" as const, phase: "connecting" as const };
    expect(shouldSendTeardownSignal(startingOut, null)).toBe(false);
    expect(shouldSendTeardownSignal(startingOut, "c1")).toBe(true);

    const incoming = { callId: "c2", kind: "direct" as const, direction: "incoming" as const, phase: "ringing" as const };
    expect(shouldSendTeardownSignal(incoming, null)).toBe(true);
  });

  it("only displays 'ended or expired' when the user tried to answer or join an ended call", () => {
    const msg = "This call has ended or expired.";
    expect(isCallEndedOrExpiredMessage(msg)).toBe(true);

    // No active call (e.g. after hangup or 45s ring timeout): suppress
    expect(shouldShowServerCallError(msg, null)).toEqual({ show: false, closeCall: false });

    // Outgoing call starting or ringing: suppress
    expect(shouldShowServerCallError(msg, { callId: "c1", kind: "direct", direction: "outgoing", phase: "connecting" }))
      .toEqual({ show: false, closeCall: false });
    expect(shouldShowServerCallError(msg, { callId: "c2", kind: "group", direction: "outgoing", phase: "ringing" }))
      .toEqual({ show: false, closeCall: false });

    // User tapped Answer or Join on an ended call: show brief toast and close stuck connecting UI
    expect(shouldShowServerCallError(msg, { callId: "c3", kind: "group", direction: "incoming", phase: "connecting" }))
      .toEqual({ show: true, closeCall: true });
    expect(shouldShowServerCallError(msg, { callId: "c4", kind: "direct", direction: "incoming", phase: "connecting" }))
      .toEqual({ show: true, closeCall: true });

    // Other real server errors still display
    expect(shouldShowServerCallError("You cannot call this person.", null))
      .toEqual({ show: true, closeCall: false });
  });

  it("places the auto-hiding toast above the tab bar and safe area", () => {
    expect(CALL_ERROR_TOAST_MS).toBeGreaterThanOrEqual(2500);
    expect(CALL_ERROR_TOAST_MS).toBeLessThanOrEqual(4000);
    expect(callErrorToastBottom(0)).toBe(100);
    expect(callErrorToastBottom(34)).toBe(122);
  });

  it("call-session wires the lifecycle guards, ringback restart after InCallManager, and dismissible toast", () => {
    expect(sessionSource).toContain("shouldSendGroupHeartbeat(");
    expect(sessionSource).toContain("shouldRejoinGroupOnReconnect(");
    expect(sessionSource).toContain("shouldSendTeardownSignal(");
    expect(sessionSource).toContain("shouldShowServerCallError(");
    expect(sessionSource).toContain("useSafeAreaInsets()");
    expect(sessionSource).toContain("CALL_ERROR_TOAST_MS");
    expect(sessionSource).toContain('startCallLoop("ringback", true)');
    expect(sessionSource).toContain('t("alertToastUi.dismiss")');
  });
});
