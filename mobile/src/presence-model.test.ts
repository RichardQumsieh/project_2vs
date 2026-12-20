import { describe, expect, it } from "vitest";
import { capsuleIsLocked, detectReliefIntent, encodeWav, formatCountdown, synthesizeAmbient } from "./presence-model";
import { encodeActivityMarker, parseActivityMarker } from "../../frontend/lib/chat-activity";
import { TABS, isTab, pageForNavTarget } from "./app-pages";

describe("presence model", () => {
  it("detects relief intent in English and Arabic", () => {
    expect(detectReliefIntent("I feel lonely")).toBe("lonely");
    expect(detectReliefIntent("أشعر بالوحدة")).toBe("lonely");
    expect(detectReliefIntent("hello there")).toBe("none");
  });

  it("formats capsule countdowns and lock state", () => {
    expect(formatCountdown(90_000)).toEqual({ days: 0, hours: 0, minutes: 1 });
    expect(capsuleIsLocked("2026-12-21T00:00:00.000Z", Date.parse("2026-12-20T00:00:00.000Z"))).toBe(true);
    expect(capsuleIsLocked("2026-12-19T00:00:00.000Z", Date.parse("2026-12-20T00:00:00.000Z"))).toBe(false);
  });

  it("synthesizes looping ambient WAVs without external URLs", () => {
    for (const kind of ["rain", "cafe", "fireplace", "wind"] as const) {
      const samples = synthesizeAmbient(kind, 1, 8000);
      expect(samples.length).toBe(8000);
      const wav = encodeWav(samples, 8000);
      expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
      expect(wav.length).toBe(44 + samples.length * 2);
    }
  });

  it("round-trips chat activity markers", () => {
    const encoded = encodeActivityMarker({ id: "act-1", kind: "place_vote", title: "Where should we go?" });
    expect(parseActivityMarker(encoded)).toEqual({ id: "act-1", kind: "place_vote", title: "Where should we go?" });
  });

  it("keeps Studio as a main tab beside Horizon", () => {
    expect(TABS).toEqual(["inbox", "moments", "studio", "horizon", "pulse"]);
    expect(isTab("studio")).toBe(true);
    expect(pageForNavTarget("studio")).toBe("studio");
  });
});
