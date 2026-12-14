import { describe, expect, it, vi } from "vitest";
import {
  SignalingSessionExpiredError,
  SignalingUnavailableError,
  sessionVerdict,
  signalingRetryDelay,
  waitForSignalingSocket,
  type SignalingSocketLike,
} from "./signaling-reconnect";

function fakeSocket(readyState: number) {
  const listeners = new Map<string, (() => void)[]>();
  const socket: SignalingSocketLike & { emit: (type: string) => void } = {
    readyState,
    send: vi.fn(),
    addEventListener: (type, listener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    removeEventListener: (type, listener) => {
      listeners.set(type, (listeners.get(type) ?? []).filter((item) => item !== listener));
    },
    emit: (type) => { for (const listener of listeners.get(type) ?? []) listener(); },
  };
  return socket;
}

describe("call signaling reconnect", () => {
  it("backs off exponentially and caps at 15 seconds", () => {
    const mid = () => 0.5;
    expect(signalingRetryDelay(0, mid)).toBe(500);
    expect(signalingRetryDelay(1, mid)).toBe(1000);
    expect(signalingRetryDelay(3, mid)).toBe(4000);
    expect(signalingRetryDelay(10, mid)).toBe(15_000);
  });

  it("only treats a real 401/403 as a rejected session", () => {
    expect(sessionVerdict(401)).toBe("rejected");
    expect(sessionVerdict(403)).toBe("rejected");
    expect(sessionVerdict(200)).toBe("valid");
    expect(sessionVerdict(500)).toBe("unknown");
    expect(sessionVerdict(0)).toBe("unknown");
    expect(sessionVerdict(null)).toBe("unknown");
  });

  it("returns an open socket immediately", async () => {
    const socket = fakeSocket(1);
    await expect(waitForSignalingSocket(() => socket)).resolves.toBe(socket);
  });

  it("waits for a connecting socket instead of failing on the first try", async () => {
    const socket = fakeSocket(0);
    setTimeout(() => { socket.readyState = 1; socket.emit("open"); }, 20);
    await expect(waitForSignalingSocket(() => socket, { timeoutMs: 1000 })).resolves.toBe(socket);
  });

  it("queues the call while the socket is closed and reconnecting", async () => {
    let socket: SignalingSocketLike | null = null;
    const reconnect = vi.fn(() => {
      setTimeout(() => { socket = fakeSocket(1); }, 30);
    });
    const result = await waitForSignalingSocket(() => socket, { timeoutMs: 1000, reconnect });
    expect(reconnect).toHaveBeenCalled();
    expect(result.readyState).toBe(1);
  });

  it("survives a socket that closes while connecting and is replaced", async () => {
    let socket = fakeSocket(0);
    const first = socket;
    setTimeout(() => { first.readyState = 3; first.emit("close"); socket = fakeSocket(1); }, 20);
    const result = await waitForSignalingSocket(() => socket, { timeoutMs: 1000 });
    expect(result).not.toBe(first);
    expect(result.readyState).toBe(1);
  });

  it("fails with a gentle message after the timeout", async () => {
    await expect(waitForSignalingSocket(() => null, { timeoutMs: 200, pollMs: 20 }))
      .rejects.toBeInstanceOf(SignalingUnavailableError);
    await expect(waitForSignalingSocket(() => null, { timeoutMs: 50, pollMs: 20 }))
      .rejects.not.toThrow(/reconnecting/);
  });

  it("reports an expired session only when it was confirmed", async () => {
    await expect(waitForSignalingSocket(() => null, { timeoutMs: 200, sessionExpired: () => true }))
      .rejects.toBeInstanceOf(SignalingSessionExpiredError);
  });
});
