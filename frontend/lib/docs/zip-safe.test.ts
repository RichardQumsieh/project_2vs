import { describe, expect, it } from "vitest";
import { DocError } from "./limits";
import { zipOf } from "./test-fixtures";
import { inspectZip, openZipSafe, utf8 } from "./zip-safe";

const big = { maxZipEntries: 20, maxZipEntryBytes: 1_000_000, maxZipTotalBytes: 2_000_000, maxZipRatio: 250 };

async function expectCode(promise: Promise<unknown> | (() => unknown), code: string) {
  try {
    await (typeof promise === "function" ? promise() : promise);
  } catch (error) {
    expect(error).toBeInstanceOf(DocError);
    expect((error as DocError).code).toBe(code);
    return;
  }
  throw new Error("expected a DocError " + code);
}

describe("zip bomb guard", () => {
  it("opens a normal archive and reads parts", async () => {
    const zip = await openZipSafe(await zipOf({ "a.txt": "héllo", "dir/b.xml": "<x/>" }));
    expect(zip.names.filter((n) => !n.endsWith("/")).sort()).toEqual(["a.txt", "dir/b.xml"]);
    expect(await zip.readText("a.txt")).toBe("héllo");
    await zip.verifyAll();
  });

  it("rejects an archive with too many entries before inflating anything", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 30; i++) files["f" + i + ".txt"] = "x";
    const bytes = await zipOf(files);
    await expectCode(() => inspectZip(bytes, big), "zip_bomb");
  });

  it("rejects an entry that declares a huge uncompressed size", async () => {
    const bytes = await zipOf({ "z.bin": new Uint8Array(3_000_000) });
    await expectCode(() => inspectZip(bytes, big), "zip_bomb");
  });

  it("rejects a suspicious compression ratio", async () => {
    const bytes = await zipOf({ "z.bin": new Uint8Array(900_000_0) });
    await expectCode(() => inspectZip(bytes, { ...big, maxZipEntryBytes: 50_000_000, maxZipTotalBytes: 50_000_000 }), "zip_bomb");
  });

  it("rejects when the total unpacked size is too large even if each entry is fine", async () => {
    const bytes = await zipOf({ "a.bin": Uint8Array.from({ length: 800_000 }, (_, i) => (i * 7919) & 255), "b.bin": Uint8Array.from({ length: 800_000 }, (_, i) => (i * 104729) & 255), "c.bin": Uint8Array.from({ length: 800_000 }, (_, i) => (i * 31) & 255) });
    await expectCode(() => inspectZip(bytes, big), "zip_bomb");
  });

  it("stops inflating an entry whose header lies about its size", async () => {
    const bytes = await zipOf({ "lie.bin": new Uint8Array(3_000_000) });
    const lying = bytes.slice();
    // Patch the central directory's uncompressed size (offset 24 in the record) down to 100 bytes.
    for (let i = 0; i < lying.length - 4; i++) {
      if (lying[i] === 0x50 && lying[i + 1] === 0x4b && lying[i + 2] === 1 && lying[i + 3] === 2) {
        lying[i + 24] = 100; lying[i + 25] = 0; lying[i + 26] = 0; lying[i + 27] = 0;
      }
    }
    const zip = await openZipSafe(lying, { ...big, maxZipRatio: 1_000_000 });
    await expectCode(zip.readBytes("lie.bin", 500_000), "zip_bomb");
  });

  it("rejects non-zip and truncated data", async () => {
    await expectCode(() => inspectZip(new Uint8Array(100)), "corrupt");
    const bytes = await zipOf({ "a.txt": "hello" });
    await expectCode(openZipSafe(bytes.slice(0, bytes.length - 10)), "corrupt");
  });

  it("rejects encrypted entries", async () => {
    const bytes = (await zipOf({ "a.txt": "hello" })).slice();
    for (let i = 0; i < bytes.length - 4; i++) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 1 && bytes[i + 3] === 2) bytes[i + 8] |= 1;
    }
    await expectCode(openZipSafe(bytes), "encrypted");
  });

  it("decodes UTF-8 without TextDecoder", () => {
    expect(utf8(Uint8Array.from(Buffer.from("a€😀", "utf8")))).toBe("a€😀");
  });
});
