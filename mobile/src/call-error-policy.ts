/**
 * Pure call lifecycle and error-toast rules, kept free of native modules so they can be tested.
 */

export const CALL_ERROR_TOAST_MS = 3200;

export type CallLifecycleSnapshot = {
  callId: string;
  kind: "direct" | "group";
  direction: "incoming" | "outgoing";
  phase: "ringing" | "connecting" | "active";
};

/**
 * Only send group heartbeats once the call has been registered on the server
 * (via call:group-invite or call:group-join). Firing a heartbeat while
 * openStream() is still running hits Redis before the invite arrives and
 * produces a false "This call has ended or expired." error.
 */
export function shouldSendGroupHeartbeat(
  call: CallLifecycleSnapshot | null,
  registeredCallId: string | null,
): boolean {
  if (!call || call.kind !== "group") return false;
  if (call.direction === "incoming" && call.phase === "ringing") return false;
  return registeredCallId === call.callId;
}

/**
 * Only re-announce call:group-join on WebSocket reconnect once the call has
 * already been registered on the server; otherwise a socket opening during
 * startCall() races ahead of call:group-invite.
 */
export function shouldRejoinGroupOnReconnect(
  call: CallLifecycleSnapshot | null,
  registeredCallId: string | null,
): boolean {
  return shouldSendGroupHeartbeat(call, registeredCallId);
}

/**
 * Only send a teardown signal (call:end / call:group-leave / call:reject) when
 * the server knows about the call (incoming invite or already-sent outgoing invite).
 */
export function shouldSendTeardownSignal(
  call: CallLifecycleSnapshot | null,
  registeredCallId: string | null,
): boolean {
  if (!call) return false;
  if (call.direction === "incoming") return true;
  return registeredCallId === call.callId;
}

export function isCallEndedOrExpiredMessage(message: string): boolean {
  return /call\s+(has\s+)?ended\s+or\s+expired/i.test(message);
}

/**
 * Decide whether a server call:error message should be toasted to the user.
 * "This call has ended or expired." is only shown when the user actually tried
 * to answer or join an ended call — never during outgoing call setup,
 * background heartbeats, or after the call has already been dismissed.
 */
export function shouldShowServerCallError(
  message: string,
  call: CallLifecycleSnapshot | null,
): { show: boolean; closeCall: boolean } {
  const trimmed = message.trim();
  if (!trimmed) return { show: false, closeCall: false };
  if (isCallEndedOrExpiredMessage(trimmed)) {
    const tryingToJoin = Boolean(
      call && call.direction === "incoming" && call.phase === "connecting",
    );
    return { show: tryingToJoin, closeCall: tryingToJoin };
  }
  return { show: true, closeCall: false };
}

/**
 * Bottom offset for the dismissible call error toast so it stays above the
 * bottom tab bar and home-indicator safe area without covering bottom controls.
 */
export function callErrorToastBottom(safeAreaBottom: number): number {
  return Math.max(12, Math.round(safeAreaBottom)) + 88;
}
