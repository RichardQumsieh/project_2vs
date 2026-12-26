import assert from "node:assert/strict";
import test from "node:test";
import {
  generateSimilarImage,
  normalizeImageDataUrl,
  RESTRICTED_IMAGE_MESSAGE,
  SIMILAR_IMAGE_LIMIT,
  SimilarImageError,
  type SimilarImageDeps,
  type VisionClassifier,
} from "../src/media-similar.js";
import { MediaError, type MediaProvider } from "../src/sophia-media.js";

// Valid minimal PNG bytes (header + IHDR chunk)
const SAMPLE_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
]);
const SAMPLE_PNG_URL = `data:image/png;base64,${SAMPLE_PNG_BYTES.toString("base64")}`;

function mockProvider(overrides?: Partial<MediaProvider>): MediaProvider {
  return {
    id: "mock-xai",
    imageModel: "grok-imagine-image-2.0",
    videoModel: "grok-imagine-video-1.5",
    supports: (kind) => kind === "image",
    generateImage: async () => ({
      bytes: new Uint8Array(SAMPLE_PNG_BYTES),
      mime: "image/png",
      model: "grok-imagine-image-2.0",
    }),
    startVideo: async () => ({ requestId: "v1", model: "grok-imagine-video-1.5" }),
    pollVideo: async () => ({ status: "pending", progress: 0 }),
    download: async () => ({ bytes: new Uint8Array(SAMPLE_PNG_BYTES), mime: "image/png" }),
    ...overrides,
  };
}

function mockClassifier(overrides?: Partial<VisionClassifier>): VisionClassifier {
  return {
    analyzeSource: async () => ({
      safe: true,
      adultOrSexual: false,
      unsafeMinor: false,
      prompt: "A warm golden-hour mountain landscape with dramatic clouds and pine trees",
    }),
    moderateOutput: async () => ({
      safe: true,
      adultOrSexual: false,
      unsafeMinor: false,
    }),
    ...overrides,
  };
}

test("normalizeImageDataUrl accepts valid PNG and rejects non-image bytes", () => {
  const ok = normalizeImageDataUrl(SAMPLE_PNG_URL);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.mime, "image/png");

  const bad = normalizeImageDataUrl("data:image/png;base64," + Buffer.from("not-an-image-at-all-123456").toString("base64"));
  assert.equal(bad.ok, false);
});

test("generateSimilarImage returns generated image when both source and output pass moderation", async () => {
  let genCalls = 0;
  let outModCalls = 0;
  const deps: SimilarImageDeps = {
    buckets: new Map(),
    provider: mockProvider({
      generateImage: async (input) => {
        genCalls++;
        assert.match(input.prompt, /safe-for-work, non-sexual/i);
        return { bytes: new Uint8Array(SAMPLE_PNG_BYTES), mime: "image/png", model: "grok-imagine-image-2.0" };
      },
    }),
    classifier: mockClassifier({
      moderateOutput: async () => {
        outModCalls++;
        return { safe: true, adultOrSexual: false, unsafeMinor: false };
      },
    }),
  };

  const res = await generateSimilarImage("user-1", { image: SAMPLE_PNG_URL, aspectRatio: "1:1" }, deps);
  assert.equal(genCalls, 1);
  assert.equal(outModCalls, 1);
  assert.equal(res.mime, "image/png");
  assert.equal(res.model, "grok-imagine-image-2.0");
  assert.ok(res.image.startsWith("data:image/png;base64,"));
});

test("generateSimilarImage refuses 18+/adult source image and never calls generator", async () => {
  let genCalls = 0;
  const deps: SimilarImageDeps = {
    buckets: new Map(),
    provider: mockProvider({
      generateImage: async () => {
        genCalls++;
        return { bytes: new Uint8Array(SAMPLE_PNG_BYTES), mime: "image/png", model: "grok-imagine-image-2.0" };
      },
    }),
    classifier: mockClassifier({
      analyzeSource: async () => ({
        safe: false,
        adultOrSexual: true,
        unsafeMinor: false,
        reason: "adult_content",
      }),
    }),
  };

  await assert.rejects(
    () => generateSimilarImage("user-1", { image: SAMPLE_PNG_URL }, deps),
    (err: unknown) => err instanceof SimilarImageError && err.code === "image_restricted" && err.statusCode === 422 && err.message === RESTRICTED_IMAGE_MESSAGE,
  );
  assert.equal(genCalls, 0);
});

test("generateSimilarImage refuses unsafe minor source image and never calls generator", async () => {
  let genCalls = 0;
  const deps: SimilarImageDeps = {
    buckets: new Map(),
    provider: mockProvider({
      generateImage: async () => {
        genCalls++;
        return { bytes: new Uint8Array(SAMPLE_PNG_BYTES), mime: "image/png", model: "grok-imagine-image-2.0" };
      },
    }),
    classifier: mockClassifier({
      analyzeSource: async () => ({
        safe: false,
        adultOrSexual: false,
        unsafeMinor: true,
        reason: "unsafe_minor",
      }),
    }),
  };

  await assert.rejects(
    () => generateSimilarImage("user-1", { image: SAMPLE_PNG_URL }, deps),
    (err: unknown) => err instanceof SimilarImageError && err.code === "image_restricted" && err.statusCode === 422,
  );
  assert.equal(genCalls, 0);
});

test("generateSimilarImage discards generated image when output moderation flags 18+ or unsafe minor", async () => {
  for (const verdict of [
    { safe: false, adultOrSexual: true, unsafeMinor: false },
    { safe: false, adultOrSexual: false, unsafeMinor: true },
  ]) {
    const deps: SimilarImageDeps = {
      buckets: new Map(),
      provider: mockProvider(),
      classifier: mockClassifier({
        moderateOutput: async () => verdict,
      }),
    };
    await assert.rejects(
      () => generateSimilarImage("user-1", { image: SAMPLE_PNG_URL }, deps),
      (err: unknown) => err instanceof SimilarImageError && err.code === "image_restricted" && err.statusCode === 422,
    );
  }
});

test("generateSimilarImage maps provider refusal to image_restricted and fails closed on output moderation error", async () => {
  const refusedDeps: SimilarImageDeps = {
    buckets: new Map(),
    provider: mockProvider({
      generateImage: async () => {
        throw new MediaError("media_refused", "refused");
      },
    }),
    classifier: mockClassifier(),
  };
  await assert.rejects(
    () => generateSimilarImage("user-1", { image: SAMPLE_PNG_URL }, refusedDeps),
    (err: unknown) => err instanceof SimilarImageError && err.code === "image_restricted" && err.statusCode === 422,
  );

  const modErrDeps: SimilarImageDeps = {
    buckets: new Map(),
    provider: mockProvider(),
    classifier: mockClassifier({
      moderateOutput: async () => {
        throw new Error("vision timeout");
      },
    }),
  };
  await assert.rejects(
    () => generateSimilarImage("user-1", { image: SAMPLE_PNG_URL }, modErrDeps),
    (err: unknown) => err instanceof SimilarImageError && err.code === "image_restricted" && err.statusCode === 422,
  );
});

test("generateSimilarImage rejects unconfigured provider and invalid image data", async () => {
  const unconfDeps: SimilarImageDeps = {
    buckets: new Map(),
    provider: mockProvider({ supports: () => false }),
    classifier: mockClassifier(),
  };
  await assert.rejects(
    () => generateSimilarImage("user-1", { image: SAMPLE_PNG_URL }, unconfDeps),
    (err: unknown) => err instanceof SimilarImageError && err.code === "media_unconfigured" && err.statusCode === 503,
  );

  const deps: SimilarImageDeps = {
    buckets: new Map(),
    provider: mockProvider(),
    classifier: mockClassifier(),
  };
  await assert.rejects(
    () => generateSimilarImage("user-1", { image: "not-a-data-url" }, deps),
    (err: unknown) => err instanceof SimilarImageError && err.code === "invalid_image" && err.statusCode === 400,
  );
});

test("generateSimilarImage enforces per-user rate limit", async () => {
  const buckets = new Map();
  const deps: SimilarImageDeps = {
    buckets,
    provider: mockProvider(),
    classifier: mockClassifier(),
    now: () => 1_700_000_000_000,
  };
  for (let i = 0; i < SIMILAR_IMAGE_LIMIT; i++) {
    await generateSimilarImage("rate-user", { image: SAMPLE_PNG_URL }, deps);
  }
  await assert.rejects(
    () => generateSimilarImage("rate-user", { image: SAMPLE_PNG_URL }, deps),
    (err: unknown) => err instanceof SimilarImageError && err.code === "media_rate_limited" && err.statusCode === 429,
  );
});
