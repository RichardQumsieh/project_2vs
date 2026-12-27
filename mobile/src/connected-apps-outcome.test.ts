import { describe, expect, it } from "vitest";
import { connectedMeanwhile, connectOutcome } from "./connected-apps-outcome";

describe("connected apps return handling", () => {
  it("reads the status from the app deep link", () => {
    expect(connectOutcome("com.sophia.messenger://connected-apps?provider=google&status=connected")).toMatchObject({ ok: true, provider: "google" });
    expect(connectOutcome("com.sophia.messenger://connected-apps?provider=microsoft&status=error&reason=denied")).toMatchObject({ ok: false, reason: "denied" });
    expect(connectOutcome("com.sophia.messenger://connected-apps")).toBeNull();
  });

  it("detects a connection that finished even when the browser returned no deep link", () => {
    expect(connectedMeanwhile({ connected: false, status: null, connectedAt: null }, { connected: true, status: "CONNECTED", connectedAt: "2026-12-27T00:00:00Z" })).toBe(true);
    expect(connectedMeanwhile({ connected: true, status: "RECONNECT", connectedAt: "a" }, { connected: true, status: "CONNECTED", connectedAt: "a" })).toBe(true);
    expect(connectedMeanwhile({ connected: false, status: null, connectedAt: null }, { connected: false, status: null, connectedAt: null })).toBe(false);
    expect(connectedMeanwhile({ connected: true, status: "CONNECTED", connectedAt: "a" }, { connected: true, status: "CONNECTED", connectedAt: "a" })).toBe(false);
  });
});
