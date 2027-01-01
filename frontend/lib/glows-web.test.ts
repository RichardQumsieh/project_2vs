import { describe, expect, it } from "vitest";
import { glowBubbles, glowCopy, glowGradient, glowSeconds, isSafeHttpsLink, webGlowAvatarUrl } from "./glows-web";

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

describe("web Glow profile photos", () => {
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const base = "https://api.example.test";
  it("loads uploaded photos directly from the current API", () => {
    expect(webGlowAvatarUrl("/profile-images/" + id, base)).toBe(base + "/profile-images/" + id + "?inline=1");
    expect(webGlowAvatarUrl("http://old.example.test/profile-images/" + id, base + "/")).toBe(base + "/profile-images/" + id + "?inline=1");
  });
  it("uses no image when there is no photo or the address is unsafe", () => {
    for (const value of [null, undefined, "", " ", "javascript:alert(1)", "//evil.example/a.jpg", "https://user:pass@example.com/a.jpg"]) {
      expect(webGlowAvatarUrl(value, base)).toBeNull();
    }
  });
});
