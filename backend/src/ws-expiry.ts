/**
 * Node clamps any setTimeout delay above 2^31-1 ms (about 24.8 days) to 1 ms.
 * Sessions last 90 days, so a plain setTimeout(expiresAt - now) fired almost
 * immediately and closed every call signaling socket with 4401 "Session expired".
 * This timer re-arms in safe chunks until the real expiry.
 */
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

export function scheduleAt(expiresAtMs: number, onExpire: () => void, now: () => number = Date.now): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let cancelled = false;
  const arm = () => {
    if (cancelled) return;
    const remaining = expiresAtMs - now();
    if (remaining <= 0) {
      timer = null;
      onExpire();
      return;
    }
    timer = setTimeout(arm, Math.min(remaining, MAX_TIMER_DELAY_MS));
    // Never keep the process alive just for a session expiry check.
    (timer as { unref?: () => void }).unref?.();
  };
  arm();
  return () => {
    cancelled = true;
    if (timer) clearTimeout(timer);
    timer = null;
  };
}
