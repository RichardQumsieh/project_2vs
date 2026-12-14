/**
 * In-app replacement for React Native's Alert.alert.
 *
 * Native alert dialogs on some phones sit at the bottom of the screen, cover it and
 * give no obvious way out. Every Alert.alert call is routed here instead and shown as
 * a dismissible card at the bottom of the screen (see alert-toast-ui.tsx):
 * an ✕ button, swipe to dismiss, and auto-dismiss for plain info messages.
 * Pure logic lives here so it can be unit tested without React Native.
 */

export type AlertButtonStyle = "default" | "cancel" | "destructive";
export type AlertButton = {
  text?: string;
  onPress?: ((value?: string) => unknown) | (() => unknown) | null;
  style?: AlertButtonStyle;
  isPreferred?: boolean;
};
export type AlertOptions = {
  cancelable?: boolean | null;
  onDismiss?: (() => void) | null;
  userInterfaceStyle?: string;
};

export type AlertTone = "info" | "error";

export type AlertRequest = {
  id: number;
  title: string;
  message: string;
  buttons: AlertButton[];
  /** Android: false when the caller passed cancelable: false. */
  cancelable: boolean;
  onDismiss?: () => void;
  tone: AlertTone;
  /** Milliseconds until it closes by itself; null = stays until the user closes it. */
  autoDismissMs: number | null;
};

export const INFO_AUTO_DISMISS_MS = 6000;
export const LONG_INFO_AUTO_DISMISS_MS = 9000;

const ERROR_WORDS = /couldn[’']?t|could not|can[’']?t|cannot|unable|fail|error|not sent|not loaded|not saved|wrong|invalid|denied|expired|offline|check the|try again|problem|تعذّر|تعذر|يتعذّر|يتعذر|لا يمكن|فشل|خطأ|حاول مرة أخرى|غير صالح|انتهت صلاحية|لم يُمنح|لم تُرسَل|لم تُحفظ|تحقّق من/i;

export function alertTone(title: string, message: string): AlertTone {
  return ERROR_WORDS.test(title) || ERROR_WORDS.test(message) ? "error" : "info";
}

let nextId = 1;

/** Builds the request the same way the native alert interprets its arguments. */
export function makeAlertRequest(
  title?: string | null,
  message?: string | null,
  buttons?: readonly AlertButton[] | null,
  options?: AlertOptions | null,
): AlertRequest {
  const t = typeof title === "string" ? title : "";
  const m = typeof message === "string" ? message : "";
  const list = Array.isArray(buttons) ? buttons.filter((b) => !!b) : [];
  // Like the native alert: with no buttons there is a single OK.
  const resolved: AlertButton[] = list.length ? list.map((b) => ({ ...b })) : [{ text: "OK" }];
  const tone = alertTone(t, m);
  // Plain notices (at most one button, no choice to make) that are not errors go away by themselves.
  const plainInfo = resolved.length <= 1 && tone === "info" && !resolved.some((b) => b.style === "destructive");
  const autoDismissMs = plainInfo ? (t.length + m.length > 140 ? LONG_INFO_AUTO_DISMISS_MS : INFO_AUTO_DISMISS_MS) : null;
  return {
    id: nextId++,
    title: t,
    message: m,
    buttons: resolved,
    cancelable: options?.cancelable !== false,
    onDismiss: typeof options?.onDismiss === "function" ? options.onDismiss : undefined,
    tone,
    autoDismissMs,
  };
}

export type CloseReason = "button" | "close" | "swipe" | "auto" | "back";

/**
 * Which callbacks run when the card goes away.
 * - A pressed button runs its own onPress.
 * - Closing with ✕, a swipe, auto-dismiss or Back runs the cancel button's onPress (like dismissing a
 *   native alert), or onDismiss when there is none. A lone OK is never "pressed" by closing,
 *   so closing can't trigger an action the user didn't choose.
 */
export function closeCallbacks(request: AlertRequest, reason: CloseReason, buttonIndex?: number): Array<() => unknown> {
  if (reason === "button") {
    const button = buttonIndex === undefined ? undefined : request.buttons[buttonIndex];
    return button && typeof button.onPress === "function" ? [button.onPress as () => unknown] : [];
  }
  const cancel = request.buttons.length > 1 ? request.buttons.find((b) => b.style === "cancel") : undefined;
  const out: Array<() => unknown> = [];
  if (cancel && typeof cancel.onPress === "function") out.push(cancel.onPress as () => unknown);
  if (request.onDismiss) out.push(request.onDismiss);
  return out;
}

/** Whether a pan gesture should dismiss: far enough down or sideways, and mostly in that direction. */
export function swipeDismisses(dx: number, dy: number, vx = 0, vy = 0): boolean {
  const down = dy > 48 && Math.abs(dy) > Math.abs(dx) * 0.8;
  const side = Math.abs(dx) > 72 && Math.abs(dx) > Math.abs(dy) * 0.8;
  const flingDown = vy > 0.9 && dy > 16 && Math.abs(vy) >= Math.abs(vx);
  const flingSide = Math.abs(vx) > 0.9 && Math.abs(dx) > 24 && Math.abs(vx) > Math.abs(vy);
  return down || side || flingDown || flingSide;
}

// ---- store -------------------------------------------------------------------------------------

type Listener = () => void;
const queue: AlertRequest[] = [];
const listeners = new Set<Listener>();
let installed = false;

function emit() { for (const listener of [...listeners]) listener(); }

export function currentAlert(): AlertRequest | null { return queue[0] ?? null; }
export function queuedAlertCount(): number { return queue.length; }

export function subscribeAlerts(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function pushAlert(request: AlertRequest) {
  queue.push(request);
  // Keep the queue short: a burst of notices shouldn't pile up forever.
  while (queue.length > 4) queue.splice(1, 1);
  emit();
}

/** Removes the current alert (if it is still the one shown) and runs its close callbacks. */
export function closeAlert(id: number, reason: CloseReason, buttonIndex?: number) {
  // Only the alert on screen can be closed; a late timer for an earlier card must not drop the next one.
  if (!queue.length || queue[0]!.id !== id) return;
  const [request] = queue.splice(0, 1);
  emit();
  if (!request) return;
  for (const callback of closeCallbacks(request, reason, buttonIndex)) {
    try { callback(); } catch { /* a failing handler must not break the alert host */ }
  }
}

export function resetAlertsForTest() { queue.length = 0; emit(); }

/** Routes Alert.alert to the in-app card. Safe to call more than once. */
export function installAlertOverride(alertObject: { alert: (...args: any[]) => void }) {
  if (installed) return;
  installed = true;
  alertObject.alert = (title?: string | null, message?: string | null, buttons?: readonly AlertButton[] | null, options?: AlertOptions | null) => {
    pushAlert(makeAlertRequest(title, message, buttons, options));
  };
}

export function isAlertOverrideInstalled() { return installed; }
