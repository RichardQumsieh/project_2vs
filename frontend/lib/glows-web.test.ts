import { describe, expect, it } from "vitest";
import { glowBubbles, glowCopy, glowGradient, glowSeconds, isSafeHttpsLink } from "./glows-web";

describe("web glows", () => {
  it("draws template gradients and palette bubbles", () => {
    expect(glowGradient("vice-city")).toContain("#B4167E");
    expect(glowGradient("unknown")).toContain("#12002B");
    expect(glowBubbles({ design: { palette: ["#111111", "#222222"], background: "ocean", text: "", caption: "", font: "neon", textColor: "#fff", captionColor: "#fff", link: null } })).toEqual(["#111111", "#222222", "#111111", "#222222"]);
  });
  it("times and labels Glows", () => {
    expect(glowSeconds({ kind: "video", media: { mime: "video/mp4", durationSec: 42 } })).toBe(42);
    expect(glowSeconds({ kind: "text", media: null })).toBe(6);
    expect(glowCopy("ar").title).toBe("ومضات");
    expect(isSafeHttpsLink("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpsLink("https://example.com")).toBe(true);
  });
});
