import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";

process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-that-is-at-least-32-characters-long";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

const {
  buildIconArtPrompt,
  designThemeWithAi,
  inferLauncherIcon,
  SOPHIA_ICON_APPEARANCE,
  inferLiveStyle,
  signThemeAssetToken,
  verifyThemeAssetToken,
} = await import("../src/theme-ai-designer.js");
const { themeRoutes } = await import("../src/routes/themes.js");

const SECRET = "test-secret-key-for-theme-assets-32chars!!";

describe("AI Theme Designer", () => {
  it("infers appropriate live wallpaper styles and launcher icons", () => {
    assert.equal(inferLiveStyle("deep ocean waves at twilight"), "waves");
    assert.equal(inferLiveStyle("starry night sky cosmos"), "particles");
    assert.equal(inferLiveStyle("warm golden champagne bokeh"), "bokeh");
    assert.equal(inferLiveStyle("minimal frosted glass silk"), "silk");
    assert.equal(inferLiveStyle("northern lights aurora"), "aurora");

    assert.equal(inferLauncherIcon("emerald forest mist", "#10B981"), "emerald");
    assert.equal(inferLauncherIcon("desert sunset gold", "#F59E0B"), "gold");
    assert.equal(inferLauncherIcon("sakura rose quartz", "#EC4899"), "rose");
    assert.equal(inferLauncherIcon("midnight obsidian noir", "#64748B"), "obsidian");
  });

  it("signs and verifies theme asset tokens and rejects tampering or expiry", () => {
    const token = signThemeAssetToken("themes/u1/abc.png", SECRET, 1000);
    assert.equal(verifyThemeAssetToken(token, SECRET, 1001), "themes/u1/abc.png");
    assert.equal(verifyThemeAssetToken(token + "x", SECRET, 1001), null);
    assert.equal(verifyThemeAssetToken(token, "wrong-secret", 1001), null);
    assert.equal(verifyThemeAssetToken(token, SECRET, 1000 + 60 * 60 * 24 * 31), null);
  });

  it("generates parametric live wallpaper, chat colours, and B2-backed static wallpaper via POST /themes/ai-design", async () => {
    const uploaded = new Map<string, Uint8Array>();
    const app = Fastify();
    await app.register(themeRoutes, {
      requireUser: async () => ({ sub: "u1", username: "richard" }) as never,
      modelConfig: { apiKey: "", baseUrl: "https://api.x.ai/v1", model: "test" },
      signingSecret: SECRET,
      mediaProvider: {
        id: "mock",
        imageModel: "mock-img",
        videoModel: "mock-vid",
        supports: () => true,
        generateImage: async () => ({ bytes: new Uint8Array([137, 80, 78, 71]), mime: "image/png", model: "mock-img" }),
        startVideo: async () => ({ requestId: "r1", model: "mock-vid" }),
        pollVideo: async () => ({ status: "pending", progress: 0 }),
      },
      assetStorage: {
        put: async (key, bytes) => { uploaded.set(key, bytes); },
        signedDownloadUrl: async (key) => `https://b2.example.com/${key}?sig=ok`,
      },
    });

    const res = await app.inject({
      method: "POST",
      url: "/themes/ai-design",
      payload: { prompt: "Northern lights ocean twilight", kind: "full", refine: "more vibrant" },
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.ok(body.liveWallpaper.dark.length === 4);
    assert.ok(body.liveWallpaper.light.length === 4);
    assert.ok(body.chatColors.outgoingDark.startsWith("#"));
    assert.ok(body.staticWallpaperPath.startsWith("/themes/assets?token="));
    assert.equal(uploaded.size, 1);

    const assetRes = await app.inject({ method: "GET", url: body.staticWallpaperPath });
    assert.equal(assetRes.statusCode, 302);
    assert.match(String(assetRes.headers.location), /^https:\/\/b2\.example\.com\/themes\/u1\/.*\.png\?sig=ok$/);
  });

  it("gracefully falls back with imageNotice when media provider is unavailable", async () => {
    const out = await designThemeWithAi(
      { userId: "u1", prompt: "Desert dusk", kind: "static-wallpaper" },
      { modelConfig: { apiKey: "", baseUrl: "https://api.x.ai/v1", model: "test" }, mediaProvider: null, storage: null },
    );
    assert.ok(out.liveWallpaper);
    assert.ok(out.chatColors);
    assert.equal(out.staticWallpaperPath, undefined);
    assert.ok(out.imageNotice);
  });

  it("always features Sophia in the AI icon prompt, whatever the user's idea", () => {
    for (const idea of ["neon cyberpunk city", "pastel clouds", "minimal gold", ""]) {
      const prompt = buildIconArtPrompt(idea);
      assert.match(prompt, /Sophia/);
      assert.ok(prompt.includes(SOPHIA_ICON_APPEARANCE));
      assert.match(prompt, /no text/);
    }
    const refined = buildIconArtPrompt("ocean", "softer teal glow");
    assert.match(refined, /Sophia/);
    assert.match(refined, /ocean, softer teal glow/);
  });

  it("sends the Sophia icon prompt to the image provider for icon designs", async () => {
    const prompts: string[] = [];
    await designThemeWithAi(
      { userId: "u1", prompt: "Neon cyberpunk", kind: "icon" },
      {
        modelConfig: { apiKey: "", baseUrl: "https://api.x.ai/v1", model: "test" },
        mediaProvider: {
          id: "mock",
          imageModel: "mock-img",
          videoModel: "mock-vid",
          supports: () => true,
          generateImage: async (input: { prompt: string }) => {
            prompts.push(input.prompt);
            return { bytes: new Uint8Array([137, 80, 78, 71]), mime: "image/png", model: "mock-img" };
          },
          startVideo: async () => ({ requestId: "r1", model: "mock-vid" }),
          pollVideo: async () => ({ status: "pending", progress: 0 }),
        } as never,
        storage: {
          put: async () => {},
          signedDownloadUrl: async () => "https://b2.example.com/icon.png?sig=ok",
        } as never,
      },
    );
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /Sophia/);
    assert.match(prompts[0], /Neon cyberpunk/);
  });
});
