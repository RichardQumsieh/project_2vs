import { describe, expect, it } from "vitest";
import { onChatInfoRequest, requestChatInfo } from "./chat-info-bridge";

describe("chat info bridge", () => {
  it("delivers a request to the mounted thread only, and stops after unsubscribe", () => {
    const seen: string[] = [];
    const stop = onChatInfoRequest("a", (tab) => seen.push(tab));
    expect(requestChatInfo("b")).toBe(false);
    expect(requestChatInfo("a", "media")).toBe(true);
    expect(requestChatInfo("a")).toBe(true);
    stop();
    expect(requestChatInfo("a")).toBe(false);
    expect(seen).toEqual(["media", "board"]);
  });
});
