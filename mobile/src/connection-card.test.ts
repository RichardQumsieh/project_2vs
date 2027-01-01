import { describe, expect, it, vi } from "vitest";
import { connectAndResume, connectionButtonLabel, connectionCopy, connectionOf } from "./connection-card-model";
import { historyToLines } from "./avatar-room-history";

const card = {
  id: "prompt-1",
  capability: "mail",
  reason: "not_connected",
  providers: [{ id: "google", action: "connect" }, { id: "microsoft", action: "connect" }],
  unavailable: [],
  lang: "en",
};

describe("inline connection card", () => {
  it("labels connect and reconnect buttons in English and Arabic", () => {
    expect(connectionButtonLabel({ id: "google", action: "connect" }, "en")).toBe("Connect Google");
    expect(connectionButtonLabel({ id: "microsoft", action: "connect" }, "en")).toBe("Connect Outlook");
    expect(connectionButtonLabel({ id: "google", action: "reconnect" }, "en")).toBe("Reconnect Google");
    expect(connectionButtonLabel({ id: "microsoft", action: "connect" }, "ar")).toBe("ربط Outlook");
    expect(connectionButtonLabel({ id: "google", action: "reconnect" }, "ar")).toBe("إعادة ربط Google");
    expect(connectionCopy("ar").retry).toBe("متابعة الطلب");
  });

  it("resumes automatically after a successful sign-in", async () => {
    const order: string[] = [];
    const result = await connectAndResume({
      provider: "google",
      lang: "en",
      authorize: async () => { order.push("auth"); return { type: "success", outcome: { provider: "google", ok: true, reason: null } }; },
      resume: async () => { order.push("resume"); },
    });
    expect(result).toEqual({ ok: true });
    expect(order).toEqual(["auth", "resume"]);
  });

  it("does not resume after denied sign-in", async () => {
    const resume = vi.fn(async () => undefined);
    const result = await connectAndResume({
      provider: "microsoft",
      lang: "ar",
      authorize: async () => ({ type: "success", outcome: { provider: "microsoft", ok: false, reason: "denied" } }),
      resume,
    });
    expect(resume).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: false, message: connectionCopy("ar").denied("microsoft") });
  });

  it("checks with the server when the browser closes without a callback", async () => {
    const resume = vi.fn(async () => undefined);
    const connected = await connectAndResume({ provider: "google", lang: "en", authorize: async () => ({ type: "closed" }), resume });
    expect(connected.ok).toBe(true);

    const cancelled = await connectAndResume({
      provider: "google",
      lang: "en",
      authorize: async () => ({ type: "closed" }),
      resume: async () => { throw Object.assign(new Error("not connected"), { code: "connection_incomplete" }); },
    });
    expect(cancelled).toEqual({ ok: false, message: connectionCopy("en").cancelled("google") });
  });

  it("allows retrying the request without signing in again", async () => {
    const authorize = vi.fn(async () => ({ type: "closed" as const }));
    const failed = await connectAndResume({
      provider: "google", lang: "en", authorize, alreadyConnected: true,
      resume: async () => { throw new Error("network"); },
    });
    expect(failed).toMatchObject({ ok: false, retryResume: true });
    const retried = await connectAndResume({ provider: "google", lang: "en", authorize, alreadyConnected: true, resume: async () => undefined });
    expect(retried.ok).toBe(true);
    expect(authorize).not.toHaveBeenCalled();
  });

  it("restores the card from saved conversation history", () => {
    const lines = historyToLines([
      { seq: 1, role: "user", text: "Read my emails" },
      { seq: 2, role: "sophia", text: "I couldn't access your email.", connection: card },
    ], "conversation-1");
    expect(lines[1]!.connection).toMatchObject({ id: "prompt-1", conversationId: "conversation-1" });
    expect(connectionOf({ id: 4 })).toBeNull();
  });
});
