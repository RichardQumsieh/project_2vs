import { describe, expect, it, vi } from "vitest";
import type { SophiaMedia } from "./sophia-agent-api";
import { attachmentFor, encodeGeneratedMedia } from "./sophia-send-media";

const base: SophiaMedia = {
  id: "m1", kind: "image", status: "ready", progress: 100, prompt: "p", mime: "image/png", bytes: 4, durationSeconds: null,
  error: null, saved: false, sendable: true, fileUrl: "/sophia/media/m1/file", expiresAt: "", createdAt: "",
};

describe("send_media encoding", () => {
  it("passes a generated image to the normal photo attachment path", async () => {
    const prepare = vi.fn(async () => "payload");
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const out = await encodeGeneratedMedia("conv", base, " hi ", { download: async () => ({ bytes, mime: "image/png" }), prepare });
    expect(out).toBe("payload");
    expect(prepare).toHaveBeenCalledWith("conv", expect.objectContaining({ kind: "photo", caption: "hi", asset: expect.objectContaining({ bytes, mime: "image/png" }) }));
  });

  it("passes a video with its duration to the video path", () => {
    const media = attachmentFor({ ...base, kind: "video", mime: "video/mp4", durationSeconds: 8 }, new Uint8Array([1]), "video/mp4; codecs=avc1", "");
    expect(media).toMatchObject({ kind: "video", asset: { mime: "video/mp4", duration: 8 } });
  });

  it("refuses media that is not ready, too large, or downloaded empty", async () => {
    const deps = { download: async () => ({ bytes: new Uint8Array(), mime: "image/png" }), prepare: async () => "x" };
    await expect(encodeGeneratedMedia("c", { ...base, status: "pending" }, "", deps)).rejects.toThrow("isn't ready");
    await expect(encodeGeneratedMedia("c", { ...base, sendable: false }, "", deps)).rejects.toThrow("too large");
    await expect(encodeGeneratedMedia("c", base, "", deps)).rejects.toThrow("empty");
  });
});
