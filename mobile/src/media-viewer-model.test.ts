import { describe, expect, it } from "vitest";
import {
  encodeAlbumPayload,
  encodeImagePayload,
  encodeVideoPayload,
} from "../../frontend/lib/chat-payload";
import {
  aspectRatioForMedia,
  closestAspectRatio,
  computeAlbumTiles,
  dataUrlToBytes,
  extractChatMediaItems,
  findGalleryIndex,
  formatMediaCounter,
  formatVideoDuration,
  isMediaOnlyMessage,
} from "./media-viewer-model";

const KEY = "A".repeat(44);
const NONCE = "B".repeat(16);

function imgItem(index: number) {
  const hex = index.toString(16).padStart(12, "0");
  return {
    id: `00000000-0000-4000-8000-${hex}`,
    k: KEY,
    n: NONCE,
    mime: "image/jpeg" as const,
    w: 1200,
    h: 900,
    bytes: 40_000,
  };
}

describe("media-viewer-model", () => {
  it("computes compact album tiles up to 4 with +N overflow", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => imgItem(i + 1));
    const quad = computeAlbumTiles(twelve);
    expect(quad.visible).toHaveLength(4);
    expect(quad.overflowCount).toBe(8);
    expect(quad.mode).toBe("quad");

    const four = computeAlbumTiles(twelve.slice(0, 4));
    expect(four.visible).toHaveLength(4);
    expect(four.overflowCount).toBe(0);

    const three = computeAlbumTiles(twelve.slice(0, 3));
    expect(three.mode).toBe("triple");
    expect(three.overflowCount).toBe(0);

    const two = computeAlbumTiles(twelve.slice(0, 2));
    expect(two.mode).toBe("pair");
  });

  it("flattens images, albums, and videos in chronological order for swipe navigation", () => {
    const albumItems = [imgItem(2), imgItem(3), imgItem(4)];
    const messages = [
      {
        id: "m3",
        plaintext: encodeVideoPayload({
          id: imgItem(5).id,
          k: KEY,
          n: NONCE,
          mime: "video/mp4",
          duration: 18,
          bytes: 500_000,
        }),
        fromMe: false,
        senderUserId: "u2",
        createdAt: "2026-12-26T10:03:00.000Z",
      },
      {
        id: "m1",
        plaintext: encodeImagePayload(imgItem(1)),
        fromMe: true,
        senderUserId: "u1",
        createdAt: "2026-12-26T10:01:00.000Z",
      },
      {
        id: "m2",
        plaintext: encodeAlbumPayload({ items: albumItems, caption: "Trip" }),
        fromMe: true,
        senderUserId: "u1",
        createdAt: "2026-12-26T10:02:00.000Z",
      },
      {
        id: "m4",
        plaintext: "Just a text message",
        fromMe: false,
        senderUserId: "u2",
        createdAt: "2026-12-26T10:04:00.000Z",
      },
    ];

    const gallery = extractChatMediaItems(messages, "conv-1", (m) => (m.fromMe ? "You" : "Ben"));
    expect(gallery).toHaveLength(5);
    expect(gallery.map((g) => g.payload.id)).toEqual([
      imgItem(1).id,
      imgItem(2).id,
      imgItem(3).id,
      imgItem(4).id,
      imgItem(5).id,
    ]);
    expect(gallery[2]?.albumIndex).toBe(1);
    expect(gallery[2]?.albumTotal).toBe(3);
    expect(findGalleryIndex(gallery, "m2", imgItem(3).id)).toBe(2);
    expect(formatMediaCounter(2, 12)).toBe("3/12");
  });

  it("identifies media-only messages accurately", () => {
    expect(isMediaOnlyMessage(encodeImagePayload(imgItem(1)))).toBe(true);
    expect(isMediaOnlyMessage(encodeImagePayload({ ...imgItem(1), caption: "Hello" }))).toBe(false);
    expect(isMediaOnlyMessage(encodeAlbumPayload({ items: [imgItem(1), imgItem(2)] }))).toBe(true);
    expect(isMediaOnlyMessage(encodeAlbumPayload({ items: [imgItem(1), imgItem(2)], caption: "Sunset" }))).toBe(false);
    expect(isMediaOnlyMessage(encodeVideoPayload({ id: imgItem(1).id, k: KEY, n: NONCE, mime: "video/mp4", duration: 9, bytes: 120_000 }))).toBe(true);
    expect(isMediaOnlyMessage("plain text")).toBe(false);
  });

  it("formats video durations and maps aspect ratios cleanly", () => {
    expect(formatVideoDuration(7)).toBe("0:07");
    expect(formatVideoDuration(65)).toBe("1:05");
    expect(formatVideoDuration(0)).toBe("0:00");
    expect(aspectRatioForMedia(100, 1000)).toBeCloseTo(0.62);
    expect(aspectRatioForMedia(1000, 100)).toBeCloseTo(1.78);
    expect(closestAspectRatio(1920, 1080)).toBe("16:9");
    expect(closestAspectRatio(1080, 1920)).toBe("9:16");
    expect(closestAspectRatio(1000, 1000)).toBe("1:1");
  });

  it("decodes base64 image data URLs to Uint8Array", () => {
    const out = dataUrlToBytes("data:image/png;base64,iVBORw0K");
    expect(out?.mime).toBe("image/png");
    expect(out?.bytes[0]).toBe(0x89);
    expect(out?.bytes[1]).toBe(0x50);
    expect(dataUrlToBytes("not-a-url")).toBeNull();
  });
});
