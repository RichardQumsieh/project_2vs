import { describe, expect, it } from "vitest";
import { encodeImagePayload, parseChatPayload, messagePreviewText } from "./chat-payload";
import { attachLinkPreview, splitLinkPreview } from "./link-preview";
import { forwardContent, forwardKind, isForwardedPlaintext, markForwarded, mediaRefs, withMediaRefs } from "./forwarding";
import { rekeyCiphertext } from "./crypto/rekey";
import { asBufferSource, bytesToB64, randomBytes } from "./crypto/bytes";

const ID = "4f2b4b5e-8d43-4a43-9a52-3f0e1c2d3b4a";
const NEW_ID = "9a2b4b5e-8d43-4a43-9a52-3f0e1c2d3b4a";
const image = encodeImagePayload({ id: ID, k: "A".repeat(43) + "=", n: "B".repeat(16), mime: "image/jpeg", bytes: 2000, caption: "look" });

describe("forwarding", () => {
  it("marks text as forwarded invisibly, keeping its link preview", () => {
    const wire = attachLinkPreview("see https://example.com", { url: "https://example.com", title: "Example" });
    const fwd = markForwarded(wire);
    expect(isForwardedPlaintext(fwd)).toBe(true);
    expect(isForwardedPlaintext(wire)).toBe(false);
    const split = splitLinkPreview(fwd);
    expect(split.text).toBe("see https://example.com");
    expect(split.preview?.title).toBe("Example");
    const payload = parseChatPayload(fwd);
    expect(payload).toMatchObject({ type: "text", text: "see https://example.com" });
    // Older apps render the raw string: the visible part is only the text and a space.
    expect(fwd.replace(/[\u{E0000}-\u{E007F}]/gu, "")).toBe("see https://example.com ");
  });

  it("marks attachments with a field older apps ignore", () => {
    const fwd = markForwarded(image);
    expect(isForwardedPlaintext(fwd)).toBe(true);
    const payload = parseChatPayload(fwd);
    expect(payload.type).toBe("image");
    expect(messagePreviewText(fwd)).toBe(messagePreviewText(image));
  });

  it("knows what can be forwarded", () => {
    expect(forwardKind("hello")).toBe("text");
    expect(forwardKind(image)).toBe("image");
    expect(forwardKind("   ")).toBeNull();
    expect(forwardKind('PM1APP:{"name":"x"}')).toBeNull();
    expect(forwardKind('PM1CALL:{"callId":"x"}')).toBeNull();
    const reply = 'PM1RPL:' + JSON.stringify({ refs: [{ id: "m1", preview: "hi", fromMe: false }], body: "my answer" });
    expect(forwardKind(reply)).toBe("text");
    expect(forwardContent(reply)).toBe("my answer");
  });

  it("swaps attachments for re-keyed copies", () => {
    expect(mediaRefs(image)).toEqual([{ id: ID, k: "A".repeat(43) + "=", n: "B".repeat(16), bytes: 2000 }]);
    const moved = withMediaRefs(markForwarded(image), new Map([[ID, { id: NEW_ID, k: "C".repeat(43) + "=", n: "D".repeat(16), bytes: 2000 }]]));
    const payload = parseChatPayload(moved);
    expect(payload).toMatchObject({ type: "image", id: NEW_ID, k: "C".repeat(43) + "=", caption: "look" });
    expect(isForwardedPlaintext(moved)).toBe(true);
  });

  it("re-keys ciphertext so the copy shares no key", async () => {
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
    const nonce = randomBytes(12);
    const plain = new TextEncoder().encode("attachment bytes");
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: asBufferSource(nonce) }, key, asBufferSource(plain)));
    const keyB64 = bytesToB64(new Uint8Array(await crypto.subtle.exportKey("raw", key)));
    const next = await rekeyCiphertext(ciphertext, keyB64, bytesToB64(nonce));
    expect(next.key).not.toBe(keyB64);
    expect(next.ciphertext.byteLength).toBe(ciphertext.byteLength);
    const back = await rekeyCiphertext(next.ciphertext, next.key, next.nonce);
    const again = await crypto.subtle.importKey("raw", Uint8Array.from(atob(back.key), (c) => c.charCodeAt(0)), { name: "AES-GCM" }, false, ["decrypt"]);
    const opened = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: Uint8Array.from(atob(back.nonce), (c) => c.charCodeAt(0)) }, again, asBufferSource(back.ciphertext)));
    expect(new TextDecoder().decode(opened)).toBe("attachment bytes");
  });
});
