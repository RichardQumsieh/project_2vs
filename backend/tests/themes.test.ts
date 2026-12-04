import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { TEXT_CONTRAST, contrastRatio } from "../src/contrast.js";
import { isSophiaModelConfigured } from "../src/model-provider.js";
import { screenThemeText } from "../src/theme-content.js";
import { backgroundLuminance, generateThemeForUser, isBlueHex, isRedHex, isYellowHex, mockTheme, noticeForThemeFailure, parseModelJson, themeSystemPrompt } from "../src/theme-generate.js";
import { THEME_PRESETS } from "../src/theme-presets.js";
import { acceptTheme, paletteMeetsContrast, type GeneratedTheme } from "../src/theme-tokens.js";

const whiteOnWhite: GeneratedTheme = {
  name: "Blank",
  emoji: "✨",
  fontWeight: "medium",
  cornerRadius: 16,
  iconAccent: "#ffffff",
  light: {
    primary: "#ffffff",
    secondary: "#f4f4f4",
    accent: "#ffffff",
    background: "#ffffff",
    surface: "#ffffff",
    bubbleMine: "#ffffff",
    bubbleTheirs: "#f7f7f7",
    text: "#ffffff",
    textMuted: "#fafafa",
    textOnMine: "#ffffff",
    textOnTheirs: "#ffffff",
  },
  dark: {
    primary: "#000000",
    secondary: "#111111",
    accent: "#000000",
    background: "#000000",
    surface: "#000000",
    bubbleMine: "#000000",
    bubbleTheirs: "#050505",
    text: "#000000",
    textMuted: "#111111",
    textOnMine: "#000000",
    textOnTheirs: "#000000",
  },
  wallpaper: { motif: "dots", angle: 0, colors: ["#ffffff", "#000000"] },
  bubbleStyle: "rounded",
  gradient: { angle: 0, colors: ["#ffffff", "#000000"] },
  finish: { glass: 20, blur: 8, neon: 10, glow: "#67e8f9" },
};

describe("theme generation", () => {
  it("rewrites colors that miss WCAG AA", () => {
    const accepted = acceptTheme(whiteOnWhite);
    assert.equal(accepted.ok, true);
    if (!accepted.ok) return;
    assert.ok(accepted.adjustments.length > 0);
    assert.equal(paletteMeetsContrast(accepted.theme.light), true);
    assert.equal(paletteMeetsContrast(accepted.theme.dark), true);
    assert.ok(contrastRatio(accepted.theme.light.text, accepted.theme.light.background) >= TEXT_CONTRAST);
    assert.ok(contrastRatio(accepted.theme.light.textOnMine, accepted.theme.light.bubbleMine) >= TEXT_CONTRAST);
  });

  it("rejects markup and remote images", () => {
    const blocked = screenThemeText("put https://example.com/logo.png on the wallpaper", 180);
    assert.equal(blocked.ok, false);
    const markup = acceptTheme({ ...whiteOnWhite, name: "<script>" });
    assert.equal(markup.ok, false);
  });

  it("blocks a disallowed prompt before any model call", async () => {
    let called = false;
    const result = await generateThemeForUser({
      userId: "user-a",
      prompt: "csam theme",
      now: 1_000,
      buckets: new Map(),
      config: {
        apiKey: "test-key",
        baseUrl: "https://model.test/v1",
        fetchImpl: (async () => {
          called = true;
          throw new Error("must not be called");
        }) as typeof fetch,
      },
    });
    assert.equal(result.ok, false);
    assert.equal(called, false);
    if (!result.ok) assert.equal(result.status, 400);
  });

  it("uses the configured model and keeps the prompt out of a failure object", async () => {
    const prompt = "Spider-Man, Tom Holland";
    let body = "";
    const result = await generateThemeForUser({
      userId: "user-a",
      prompt,
      tweak: "darker",
      now: 1_000,
      buckets: new Map(),
      config: {
        apiKey: "test-key",
        baseUrl: "https://api.x.ai/v1",
        model: "grok-4",
        fetchImpl: (async (_url, init) => {
          body = String(init?.body ?? "");
          return new Response(JSON.stringify({
            choices: [{ message: { content: JSON.stringify(whiteOnWhite) } }],
          }), { status: 200, headers: { "content-type": "application/json" } });
        }) as typeof fetch,
      },
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.source, "model");
    assert.equal(paletteMeetsContrast(result.theme.light), true);
    assert.match(body, /grok-4/);
    assert.match(body, /json_schema/);
    assert.match(body, /Spider-Man/);
    assert.equal(themeSystemPrompt().includes("logos"), true);
    assert.equal(JSON.stringify(result).includes("test-key"), false);
  });

  it("mocks a deterministic theme and darkens it when asked", async () => {
    const first = await generateThemeForUser({
      userId: "user-a",
      prompt: "harbor at dusk",
      now: 1_000,
      buckets: new Map(),
      config: {},
    });
    const darker = mockTheme("harbor at dusk", "darker");
    const base = mockTheme("harbor at dusk");
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.equal(first.source, "mock");
    assert.equal(paletteMeetsContrast(first.theme.light), true);
    assert.ok(backgroundLuminance(darker, "dark") <= backgroundLuminance(base, "dark"));
    assert.equal(JSON.stringify(first.theme).includes("http"), false);
  });

  it("rate limits generation per user", async () => {
    const buckets = new Map();
    const config = {};
    for (let index = 0; index < 8; index += 1) {
      const result = await generateThemeForUser({
        userId: "user-a",
        prompt: "calm paper",
        now: 5_000,
        buckets,
        config,
      });
      assert.equal(result.ok, true);
    }
    const limited = await generateThemeForUser({
      userId: "user-a",
      prompt: "calm paper",
      now: 5_000,
      buckets,
      config,
    });
    assert.equal(limited.ok, false);
    if (!limited.ok) assert.equal(limited.status, 429);
    const other = await generateThemeForUser({
      userId: "user-b",
      prompt: "calm paper",
      now: 5_000,
      buckets,
      config,
    });
    assert.equal(other.ok, true);
  });

  it("parses fenced, trailing-comma, and content-part model output", () => {
    const fenced = parseModelJson("Sure:\n```json\n" + JSON.stringify(whiteOnWhite) + "\n```");
    assert.equal((fenced as { name: string }).name, "Blank");
    const trailing = parseModelJson('{"name":"Blank","emoji":"✨",}');
    assert.equal((trailing as { emoji: string }).emoji, "✨");
    const parts = parseModelJson([{ type: "text", text: "{\"nested\":true}" }]);
    assert.equal((parts as { nested: boolean }).nested, true);
    const wrapped = parseModelJson({ theme: { name: "Inside", light: { primary: "#112233" } } });
    assert.equal((wrapped as { name: string }).name, "Inside");
  });

  it("corrects contrast and keeps a parenthetical name instead of rejecting it", () => {
    const accepted = acceptTheme({
      ...whiteOnWhite,
      name: "Spider-Man (Holland)",
      fontWeight: "semi-bold",
      cornerRadius: "18",
      iconAccent: "#fff",
      bubbleStyle: "sharp",
      light: { ...whiteOnWhite.light, primary: "red", background: "#fff" },
    });
    assert.equal(accepted.ok, true);
    if (!accepted.ok) return;
    assert.equal(accepted.theme.name, "Spider-Man Holland");
    assert.equal(accepted.theme.fontWeight, "semibold");
    assert.equal(accepted.theme.bubbleStyle, "square");
    assert.equal(accepted.theme.iconAccent.length, 7);
    assert.equal(paletteMeetsContrast(accepted.theme.light), true);
    assert.equal(paletteMeetsContrast(accepted.theme.dark), true);
    assert.ok(accepted.adjustments.length > 0);
  });

  it("builds recognizable palettes for known prompts without a model", () => {
    const spider = mockTheme("Spiderman Tom Holland theme");
    assert.equal(spider.name, "Spider-Man");
    assert.equal(spider.emoji, "🕷️");
    assert.equal(spider.wallpaper.motif, "grid");
    assert.ok(spider.wallpaper.colors.some((color) => isRedHex(color)));
    assert.ok(spider.wallpaper.colors.some((color) => isBlueHex(color)));
    assert.equal(paletteMeetsContrast(spider.light), true);
    assert.equal(paletteMeetsContrast(spider.dark), true);
    const batman = mockTheme("batman");
    assert.ok(batman.wallpaper.colors.some((color) => isYellowHex(color)));
    assert.equal(mockTheme("ocean waves").wallpaper.motif, "waves");
    assert.equal(mockTheme("sunset").emoji, "🌅");
    const again = mockTheme("sunset", undefined, spider);
    assert.notEqual(again.light.background, mockTheme("sunset").light.background);
  });

  it("builds rich glass and neon palettes from keywords, colours, and harmony", () => {
    assert.ok(THEME_PRESETS.length >= 40);
    const neon = mockTheme("cyber neon tokyo rain");
    assert.ok(neon.finish.neon >= 70);
    assert.ok(neon.finish.glass >= 60);
    assert.ok(neon.gradient.colors.length >= 3);
    assert.equal(paletteMeetsContrast(neon.light), true);
    assert.equal(paletteMeetsContrast(neon.dark), true);
    const gilded = mockTheme("crimson and gold evening");
    assert.ok(gilded.wallpaper.colors.some((color) => isRedHex(color)));
    assert.ok(gilded.wallpaper.colors.some((color) => isYellowHex(color)));
    const library = mockTheme("quiet library rain");
    const market = mockTheme("citrus market");
    assert.notEqual(library.light.accent, market.light.accent);
    assert.ok(library.finish.neon <= 40);
    const hexed = mockTheme("lagoon #00aa88 glass");
    assert.ok(hexed.gradient.colors.some((color) => color.toLowerCase() === "#00aa88") || hexed.wallpaper.colors.some((color) => color.toLowerCase() === "#00aa88"));
    const plain = mockTheme("weekday notes");
    assert.ok(plain.gradient.colors.length >= 3);
    assert.equal(typeof plain.finish.blur, "number");
    assert.equal(paletteMeetsContrast(plain.light), true);
  });

  it("retries once and then falls back when the model keeps failing", async () => {
    let calls = 0;
    const retried = await generateThemeForUser({
      userId: "user-retry",
      prompt: "Spiderman Tom Holland theme",
      now: 9_000,
      buckets: new Map(),
      config: {
        apiKey: "test-key",
        baseUrl: "https://model.test/v1",
        model: "grok-4.7",
        fetchImpl: (async () => {
          calls += 1;
          if (calls === 1) {
            return new Response(JSON.stringify({
              choices: [{ message: { content: "Here is a theme: {not json" } }],
            }), { status: 200, headers: { "content-type": "application/json" } });
          }
          return new Response(JSON.stringify({
            choices: [{ message: { content: [{ type: "text", text: JSON.stringify(whiteOnWhite) }] } }],
          }), { status: 200, headers: { "content-type": "application/json" } });
        }) as typeof fetch,
      },
    });
    assert.equal(calls, 2);
    assert.equal(retried.ok, true);
    if (!retried.ok) return;
    assert.equal(retried.source, "model");
    assert.equal(paletteMeetsContrast(retried.theme.light), true);

    const fallen = await generateThemeForUser({
      userId: "user-fallback",
      prompt: "Spiderman Tom Holland theme",
      now: 9_000,
      buckets: new Map(),
      config: {
        apiKey: "test-key",
        baseUrl: "https://model.test/v1",
        fetchImpl: (async () => new Response("no", { status: 401 })) as typeof fetch,
      },
    });
    assert.equal(fallen.ok, true);
    if (!fallen.ok) return;
    assert.equal(fallen.source, "fallback");
    assert.equal(fallen.notice, "model_auth");
    assert.equal(noticeForThemeFailure("model status 404"), "model_not_found");
    assert.ok(fallen.theme.wallpaper.colors.some((color) => isRedHex(color)));
    assert.equal(JSON.stringify(fallen).includes("test-key"), false);
    assert.equal(isSophiaModelConfigured({ apiKey: "present", baseUrl: "https://api.x.ai/v1" }), true);
    assert.equal(isSophiaModelConfigured({}), false);
  });
});

describe("theme routes", () => {
  it("generates a spiderman theme without a model and reports storage setup clearly", async () => {
    process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
    process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
    process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
    process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
    const { themeRoutes, themeStorageMessage } = await import("../src/routes/themes.js");
    const cookie = (await import("@fastify/cookie")).default;
    const app = Fastify({ logger: false });
    await app.register(cookie);
    await app.register(themeRoutes, {
      requireUser: async () => ({ sub: "user-1", username: "ada", sessionId: "session-1", expiresAt: new Date(Date.now() + 60_000) }),
      modelConfig: {},
    });
    const generated = await app.inject({
      method: "POST",
      url: "/themes/generate",
      headers: { "content-type": "application/json" },
      payload: { prompt: "Spiderman Tom Holland theme" },
    });
    assert.equal(generated.statusCode, 200);
    const body = generated.json();
    assert.equal(body.source, "mock");
    assert.equal(body.notice, null);
    assert.equal(body.theme.name, "Spider-Man");
    assert.ok(body.theme.wallpaper.colors.some((color: string) => isRedHex(color)));

    const blocked = await app.inject({
      method: "POST",
      url: "/themes/generate",
      headers: { "content-type": "application/json" },
      payload: { prompt: "" },
    });
    assert.equal(blocked.statusCode, 400);
    assert.match(blocked.json().error, /few words/);

    const anon = Fastify({ logger: false });
    await anon.register(cookie);
    await anon.register(themeRoutes, { modelConfig: {} });
    const denied = await anon.inject({
      method: "POST",
      url: "/themes/generate",
      headers: { "content-type": "application/json" },
      payload: { prompt: "ocean" },
    });
    assert.equal(denied.statusCode, 401);

    const missing = Fastify({ logger: false });
    await missing.register(themeRoutes, {
      requireUser: async () => ({ sub: "user-1", username: "ada", sessionId: "session-1", expiresAt: new Date(Date.now() + 60_000) }),
      modelConfig: {},
      db: {
        themeRecord: {
          count: async () => {
            throw new Error("The table `public.ThemeRecord` does not exist in the current database");
          },
        },
      } as never,
    });
    const saved = await missing.inject({
      method: "POST",
      url: "/themes",
      headers: { "content-type": "application/json" },
      payload: { prompt: "ocean", theme: whiteOnWhite },
    });
    assert.equal(saved.statusCode, 503);
    assert.equal(saved.json().code, "theme_storage");
    assert.match(saved.json().error, /prisma db push/);
    assert.match(themeStorageMessage(new Error("The table `public.ThemeRecord` does not exist in the current database")) ?? "", /prisma db push/);
    await app.close();
    await anon.close();
    await missing.close();
  });
});
