import { describe, expect, it } from "vitest";
import { attachLinkPreview, cleanLinkPreview, firstLink, splitLinkPreview, youtubeId } from "./link-preview";
import { messagePreviewText, parseChatPayload } from "./chat-payload";

const img = "data:image/jpeg;base64," + "A".repeat(400);

describe("link previews inside the encrypted text", () => {
  it("round-trips and keeps the visible text exactly as typed", () => {
    const text = "Watch this https://youtu.be/dQw4w9WgXcQ ✨ مرحبا";
    const wire = attachLinkPreview(text, { url: "https://youtu.be/dQw4w9WgXcQ", title: "Never Gonna Give You Up — مرحبا", siteName: "YouTube", image: img });
    const split = splitLinkPreview(wire);
    expect(split.text).toBe(text);
    expect(split.preview?.title).toBe("Never Gonna Give You Up — مرحبا");
    expect(split.preview?.youtubeId).toBe("dQw4w9WgXcQ");
    expect(split.preview?.image).toBe(img);
  });
  it("is invisible to older apps: only tag characters follow the text and a space", () => {
    const text = "See https://example.com/a";
    const wire = attachLinkPreview(text, { url: "https://example.com/a", title: "Example" });
    const tail = wire.slice(text.length);
    expect(tail[0]).toBe(" ");
    for (const char of tail.slice(1)) expect(char.codePointAt(0)!).toBeGreaterThanOrEqual(0xe0001);
    // An old app's link regex stops at the space, so the URL stays intact.
    expect(/https?:\/\/[^\s<>"']+/.exec(wire)?.[0]).toBe("https://example.com/a");
  });
  it("parses as a normal text message with a preview, and the Inbox preview is clean", () => {
    const wire = attachLinkPreview("hi https://example.com", { url: "https://example.com", title: "Example" });
    const payload = parseChatPayload(wire);
    expect(payload.type).toBe("text");
    if (payload.type === "text") {
      expect(payload.text).toBe("hi https://example.com");
      expect(payload.preview?.title).toBe("Example");
    }
    expect(messagePreviewText(wire)).toBe("hi https://example.com");
  });
  it("rejects unsafe previews", () => {
    expect(cleanLinkPreview({ url: "javascript:alert(1)", title: "x" })).toBeNull();
    expect(cleanLinkPreview({ url: "https://a.com", title: "x", image: "data:image/svg+xml;base64,AAAA" })?.image).toBeUndefined();
    expect(cleanLinkPreview({ url: "https://a.com" })).toBeNull();
    expect(splitLinkPreview("plain text").preview).toBeNull();
    expect(splitLinkPreview("broken " + String.fromCodePoint(0xe0001) + String.fromCodePoint(0xe0041) + String.fromCodePoint(0xe007f)).text).toBe("broken");
  });
  it("finds links and YouTube ids", () => {
    expect(firstLink("go to www.example.com/x, now")).toBe("https://www.example.com/x");
    expect(firstLink("no links")).toBeNull();
    expect(youtubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3")).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://youtube.com/shorts/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://example.com/watch?v=dQw4w9WgXcQ")).toBeNull();
  });
});
