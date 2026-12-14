import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sessionVerdict, waitForSignalingSocket } from "../../frontend/lib/calls/signaling-reconnect";

const source = readFileSync(new URL("./call-session.tsx", import.meta.url), "utf8");

describe("mobile call signaling auth", () => {
  it("does not give up or claim the session expired on a bare 4401 close", () => {
    expect(source).not.toMatch(/event\.code === 4401 \|\| event\.code === 4403/);
    expect(source).toContain("void checkSession();");
    expect(source).toMatch(/sessionVerdict\(status\) === "rejected"/);
  });

  it("opens the socket with the signed-in session", () => {
    expect(source).toContain("openSignalingSocket(cookie)");
  });

  it("waits for the signaling socket before sending a call signal", () => {
    expect(source).toContain("waitForSignalingSocket(");
    expect(source).not.toContain("Call signaling is reconnecting. Please try again.");
  });

  it("reconnects when the app comes back to the foreground", () => {
    expect(source).toContain('if (state === "active") reconnectSignalRef.current?.();');
  });

  it("shared helper: network failures are not treated as an expired session", () => {
    expect(sessionVerdict(null)).toBe("unknown");
  });

  it("shared helper: a queued call is sent once the socket opens", async () => {
    let state = 0;
    const socket = { get readyState() { return state; }, send() {}, addEventListener() {} };
    setTimeout(() => { state = 1; }, 30);
    await expect(waitForSignalingSocket(() => socket, { timeoutMs: 500, pollMs: 10 })).resolves.toBe(socket);
  });
});
