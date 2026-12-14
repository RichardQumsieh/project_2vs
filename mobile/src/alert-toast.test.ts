import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeAlert, closeCallbacks, currentAlert, INFO_AUTO_DISMISS_MS, installAlertOverride, makeAlertRequest, pushAlert,
  queuedAlertCount, resetAlertsForTest, swipeDismisses,
} from "./alert-toast";

describe("in-app alerts", () => {
  beforeEach(() => resetAlertsForTest());

  it("turns the sketch 'sent' notice into an info card that closes by itself", () => {
    const r = makeAlertRequest("⚽ Mono Ball sent", "Sophia drew it from your sketch. It's also saved in your Studio.");
    expect(r.tone).toBe("info");
    expect(r.autoDismissMs).toBe(INFO_AUTO_DISMISS_MS);
    expect(r.buttons).toEqual([{ text: "OK" }]);
  });

  it("keeps errors and choices on screen until the user closes them", () => {
    expect(makeAlertRequest("Couldn't make the 3D scene", "Try again.").autoDismissMs).toBeNull();
    expect(makeAlertRequest("Couldn’t remix", "x").tone).toBe("error");
    const confirm = makeAlertRequest("Delete this chat?", "This can't be undone.", [{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive" }]);
    expect(confirm.autoDismissMs).toBeNull();
    expect(confirm.buttons).toHaveLength(2);
    expect(makeAlertRequest("Remove app?", "", [{ text: "Remove", style: "destructive" }]).autoDismissMs).toBeNull();
  });

  it("respects cancelable: false", () => {
    expect(makeAlertRequest("A", "B", undefined, { cancelable: false }).cancelable).toBe(false);
    expect(makeAlertRequest("A", "B").cancelable).toBe(true);
  });

  it("runs the pressed button, and treats ✕/swipe/auto as a cancel", () => {
    const del = vi.fn(); const cancel = vi.fn(); const onDismiss = vi.fn();
    const r = makeAlertRequest("Delete?", "", [{ text: "Cancel", style: "cancel", onPress: cancel }, { text: "Delete", style: "destructive", onPress: del }], { onDismiss });
    expect(closeCallbacks(r, "button", 1)).toEqual([del]);
    expect(closeCallbacks(r, "close")).toEqual([cancel, onDismiss]);
    const ok = vi.fn();
    const lone = makeAlertRequest("Saved", "", [{ text: "Open", onPress: ok }]);
    expect(closeCallbacks(lone, "swipe")).toEqual([]);
    expect(closeCallbacks(lone, "button", 0)).toEqual([ok]);
  });

  it("queues alerts and closes only the one shown", () => {
    const a = makeAlertRequest("One"); const b = makeAlertRequest("Two");
    pushAlert(a); pushAlert(b);
    expect(currentAlert()?.id).toBe(a.id);
    closeAlert(b.id, "close");
    expect(currentAlert()?.id).toBe(a.id);
    closeAlert(a.id, "close");
    expect(currentAlert()?.id).toBe(b.id);
    closeAlert(b.id, "close");
    closeAlert(b.id, "close");
    expect(queuedAlertCount()).toBe(0);
  });

  it("routes Alert.alert into the queue", () => {
    const fake = { alert: vi.fn() };
    installAlertOverride(fake);
    fake.alert("⚽ Mono Ball sent", "Saved in your Studio.");
    expect(currentAlert()?.title).toBe("⚽ Mono Ball sent");
  });

  it("dismisses on a clear swipe down or sideways, not on small moves", () => {
    expect(swipeDismisses(0, 60)).toBe(true);
    expect(swipeDismisses(-90, 5)).toBe(true);
    expect(swipeDismisses(80, 10)).toBe(true);
    expect(swipeDismisses(0, 20)).toBe(false);
    expect(swipeDismisses(30, -40)).toBe(false);
    expect(swipeDismisses(3, 20, 0, 1.2)).toBe(true);
  });
});
