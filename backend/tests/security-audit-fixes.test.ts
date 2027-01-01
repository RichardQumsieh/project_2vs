import assert from "node:assert/strict";
import test from "node:test";
import { stripImageMetadata, stripJpegMetadata, stripPngMetadata, stripWebpMetadata } from "../src/exif-strip.js";
import { updateAvatarSchema } from "../src/avatar.js";
import { updateAvatarSchema as legacyAvatarSchema } from "../src/schemas.js";
import { nowPlayingSchema, pinSongSchema, playEventInputSchema } from "../src/music-profile.js";
import { apiSecurityHeaders, hstsHeaderValue } from "../src/security-config.js";
import { safeRemoteUrl } from "../src/pulse-image-net.js";

test("stripJpegMetadata removes EXIF APP1 and COM segments while keeping SOI, DQT, SOS and image payload", () => {
  // Minimal JPEG: SOI + APP1 (EXIF GPS) + COM (comment) + DQT + SOS + image bytes + EOI
  const soi = [0xff, 0xd8];
  const app1Payload = [...Buffer.from("Exif\0\0GPS_LAT_31.95")];
  const app1Len = app1Payload.length + 2;
  const app1 = [0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff, ...app1Payload];
  const comPayload = [...Buffer.from("secret-camera-comment")];
  const comLen = comPayload.length + 2;
  const com = [0xff, 0xfe, (comLen >> 8) & 0xff, comLen & 0xff, ...comPayload];
  const dqt = [0xff, 0xdb, 0x00, 0x04, 0x01, 0x02];
  const sos = [0xff, 0xda, 0x00, 0x04, 0xaa, 0xbb, 0x11, 0x22, 0xff, 0xd9];

  const input = new Uint8Array([...soi, ...app1, ...com, ...dqt, ...sos]);
  const cleaned = stripJpegMetadata(input);
  const text = Buffer.from(cleaned).toString("latin1");

  assert.equal(cleaned[0], 0xff);
  assert.equal(cleaned[1], 0xd8);
  assert.equal(text.includes("GPS_LAT"), false);
  assert.equal(text.includes("secret-camera-comment"), false);
  // DQT and SOS preserved
  assert.deepEqual([...cleaned], [...soi, ...dqt, ...sos]);
});

test("stripPngMetadata removes eXIf and tEXt chunks while keeping IHDR, IDAT, IEND", () => {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  function chunk(type: string, data: number[]) {
    const len = data.length;
    return [
      (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff,
      ...Buffer.from(type, "ascii"),
      ...data,
      0x00, 0x00, 0x00, 0x00, // dummy CRC
    ];
  }
  const ihdr = chunk("IHDR", [0, 0, 0, 1]);
  const exif = chunk("eXIf", [...Buffer.from("GPS_DATA")]);
  const textChunk = chunk("tEXt", [...Buffer.from("Author\0Secret")]);
  const idat = chunk("IDAT", [1, 2, 3]);
  const iend = chunk("IEND", []);

  const input = new Uint8Array([...sig, ...ihdr, ...exif, ...textChunk, ...idat, ...iend]);
  const cleaned = stripPngMetadata(input);
  const text = Buffer.from(cleaned).toString("latin1");

  assert.equal(text.includes("GPS_DATA"), false);
  assert.equal(text.includes("Author"), false);
  assert.deepEqual([...cleaned], [...sig, ...ihdr, ...idat, ...iend]);
});

test("stripWebpMetadata removes EXIF and XMP chunks and updates RIFF size", () => {
  function riffChunk(fourcc: string, data: number[]) {
    const len = data.length;
    const pad = len % 2 === 1 ? [0] : [];
    return [
      ...Buffer.from(fourcc, "ascii"),
      len & 0xff, (len >>> 8) & 0xff, (len >>> 16) & 0xff, (len >>> 24) & 0xff,
      ...data,
      ...pad,
    ];
  }
  const vp8 = riffChunk("VP8 ", [0x10, 0x20, 0x30, 0x40]);
  const exif = riffChunk("EXIF", [...Buffer.from("GPS_SECRET")]);
  const xmp = riffChunk("XMP ", [...Buffer.from("<xmp>secret</xmp>")]);
  const payload = [...vp8, ...exif, ...xmp];
  const riffSize = 4 + payload.length;
  const header = [
    ...Buffer.from("RIFF", "ascii"),
    riffSize & 0xff, (riffSize >>> 8) & 0xff, (riffSize >>> 16) & 0xff, (riffSize >>> 24) & 0xff,
    ...Buffer.from("WEBP", "ascii"),
  ];
  const input = new Uint8Array([...header, ...payload]);
  const cleaned = stripWebpMetadata(input);
  const text = Buffer.from(cleaned).toString("latin1");

  assert.equal(text.includes("GPS_SECRET"), false);
  assert.equal(text.includes("secret"), false);
  const newRiffSize = cleaned[4] | (cleaned[5] << 8) | (cleaned[6] << 16) | ((cleaned[7] << 24) >>> 0);
  assert.equal(newRiffSize, 4 + vp8.length);
  assert.equal(cleaned.byteLength, 12 + vp8.length);
});

test("stripImageMetadata leaves non-image bytes untouched", () => {
  const bytes = new Uint8Array([0x00, 0x01, 0x02, 0x03]);
  assert.deepEqual(stripImageMetadata(bytes, "video/mp4"), bytes);
});

test("avatar and music profile URL schemas reject non-http(s) schemes", () => {
  const badUrls = [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "ftp://example.com/a.png",
  ];
  for (const url of badUrls) {
    assert.equal(updateAvatarSchema.safeParse({ avatarUrl: url }).success, false, url);
    assert.equal(updateAvatarSchema.safeParse({ avatarModelUrl: url }).success, false, url);
    assert.equal(legacyAvatarSchema.safeParse({ avatarUrl: url }).success, false, url);
    assert.equal(nowPlayingSchema.safeParse({ playing: true, artworkUrl: url }).success, false, url);
    assert.equal(pinSongSchema.safeParse({ source: "youtube", title: "Song", artworkUrl: url }).success, false, url);
    assert.equal(playEventInputSchema.safeParse({ source: "youtube", surface: "studio", title: "Song", playedMs: 40000, artworkUrl: url }).success, false, url);
  }

  assert.equal(updateAvatarSchema.safeParse({ avatarUrl: "https://cdn.example.com/a.png" }).success, true);
  assert.equal(nowPlayingSchema.safeParse({ playing: true, artworkUrl: "https://i.ytimg.com/vi/abc/hqdefault.jpg" }).success, true);
});

test("Web Push SSRF guard rejects private, loopback, metadata, and non-https URLs", () => {
  const blocked = [
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://127.0.0.1/push",
    "https://169.254.169.254/latest/meta-data/",
    "https://10.0.0.5/internal",
    "https://192.168.1.1/admin",
    "https://[::1]/push",
    "https://localhost/push",
    "https://user:pass@fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com:8443/fcm/send/abc",
  ];
  for (const url of blocked) {
    assert.equal(safeRemoteUrl(url, { allowHttp: false }), null, url);
  }
  assert.ok(safeRemoteUrl("https://fcm.googleapis.com/fcm/send/abc", { allowHttp: false }));
  assert.ok(safeRemoteUrl("https://updates.push.services.mozilla.com/wpush/v2/abc", { allowHttp: false }));
});

test("apiSecurityHeaders emits HSTS when assumeHttps is true behind TLS proxy", () => {
  const local = apiSecurityHeaders("http");
  assert.equal(local["Strict-Transport-Security"], undefined);

  const behindProxy = apiSecurityHeaders("http", { assumeHttps: true });
  assert.equal(behindProxy["Strict-Transport-Security"], hstsHeaderValue);
});
