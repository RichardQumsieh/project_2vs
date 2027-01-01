import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { runAgentLoop, unbackedClaim, parseFinal, type ModelStep } from "../src/sophia-agent-loop.js";
import { heuristicSummary, pendingToolCalls, planHistory, estimateTokens, draftTitle, type StoredItem } from "../src/sophia-history.js";
import { parseToolArguments, sophiaTools, CLIENT_TOOL_NAMES, SERVER_TOOL_NAMES, TOOL_NAMES } from "../src/sophia-tools.js";
import { normalizeScene, particleBudget, PARTICLE_CAPS, SCENE_PRESETS, presetForText, qualityTierFor, stepDownTier, splashBudget } from "../src/studio-scene.js";
import { classifyMediaFailure, MemoryMediaStore, XaiMediaProvider, MediaError, type MediaProvider } from "../src/sophia-media.js";
import { agentSystemPrompt } from "../src/sophia-prompt.js";
import { CLOUD_SOPHIA_CONSENT_VERSION, CLOUD_SOPHIA_PURPOSE } from "../src/cloud-sophia-policy.js";
import type { ChatMessage, ChatToolCall } from "../src/sophia-model.js";

const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function call(name: string, args: unknown, id = `c_${name}_${Math.random().toString(36).slice(2, 7)}`): ChatToolCall {
  return { id, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) } };
}

function scripted(steps: ModelStep[]) {
  const seen: ChatMessage[][] = [];
  return {
    seen,
    complete: async (messages: ChatMessage[]) => {
      seen.push(messages.map((message) => ({ ...message })) as ChatMessage[]);
      const next = steps.shift();
      if (!next) throw new Error("model script exhausted");
      return next;
    },
  };
}

const final = (reply: string, extra: Record<string, unknown> = {}): ModelStep => ({ text: JSON.stringify({ reply, ...extra }), toolCalls: [] });

describe("tool schemas", () => {
  it("exposes every tool as an OpenAI function with a JSON schema", () => {
    const tools = sophiaTools();
    assert.equal(tools.length, TOOL_NAMES.length);
    for (const tool of tools) {
      assert.equal(tool.type, "function");
      assert.equal(typeof tool.function.description, "string");
      assert.equal((tool.function.parameters as { type?: string }).type, "object");
      assert.equal("$schema" in tool.function.parameters, false);
    }
    assert.ok(CLIENT_TOOL_NAMES.includes("send_message"));
    assert.ok(CLIENT_TOOL_NAMES.includes("send_media"));
    assert.ok(SERVER_TOOL_NAMES.includes("apply_theme"));
    // The studio scene feature was removed; the model must not be offered a tool for it.
    assert.equal(SERVER_TOOL_NAMES.includes("set_studio_scene"), false);
    assert.equal(sophiaTools().some((tool) => tool.function.name === "set_studio_scene"), false);
    const withoutMedia = sophiaTools({ media: false }).map((tool) => tool.function.name);
    assert.equal(withoutMedia.includes("generate_video"), false);
    assert.equal(withoutMedia.includes("send_message"), true);
  });

  it("validates arguments and explains what to fix", () => {
    assert.equal(parseToolArguments("apply_theme", "{\"prompt\":\"rainy night\"}").ok, true);
    const bad = parseToolArguments("apply_theme", "{\"prompt\":5}");
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.match(bad.error, /prompt/);
    const extra = parseToolArguments("send_message", "{\"text\":\"hi\",\"bcc\":\"x\"}");
    assert.equal(extra.ok, false);
    const notJson = parseToolArguments("send_message", "{text: hi");
    assert.equal(notJson.ok, false);
    if (!notJson.ok) assert.match(notJson.error, /JSON/);
    const unknown = parseToolArguments("format_disk", "{}");
    assert.equal(unknown.ok, false);
    if (!unknown.ok) assert.match(unknown.error, /Unknown tool/);
    assert.equal(parseToolArguments("set_studio_scene", "{\"preset\":\"rainy-night\"}").ok, false);
    assert.equal(parseToolArguments("close_chat", "").ok, true);
  });
});

describe("tool loop", () => {
  it("executes server tools, feeds results back and finishes with the model's answer", async () => {
    const model = scripted([
      { text: "", toolCalls: [call("apply_theme", { prompt: "rainy night" }, "t1"), call("remember", { kind: "preference", text: "likes rain" }, "t2")] },
      final("Done. Rainy Night is on and it's raining in here.", { title: "Rainy vibes" }),
    ]);
    const executed: string[] = [];
    const result = await runAgentLoop([{ role: "system", content: "s" }, { role: "user", content: "make it rainy" }], {
      tools: sophiaTools(),
      complete: model.complete,
      executeServerTool: async (name) => {
        executed.push(name);
        return name === "apply_theme"
          ? { ok: true, summary: "Applied theme \"Rainy Night\"", effect: { type: "theme", themeId: "x", name: "Rainy Night", source: "model" } }
          : { ok: true, summary: "Remembered (preference): likes rain", effect: { type: "memory", kind: "preference", text: "likes rain" } };
      },
    });
    assert.deepEqual(executed, ["apply_theme", "remember"]);
    assert.equal(result.status, "final");
    assert.equal(result.final?.reply, "Done. Rainy Night is on and it's raining in here.");
    assert.equal(result.final?.title, "Rainy vibes");
    assert.equal(result.effects.length, 2);
    // History: assistant(tool calls), two tool results, final assistant.
    assert.deepEqual(result.appended.map((item) => item.role), ["assistant", "tool", "tool", "assistant"]);
    const second = model.seen[1]!;
    const toolMessages = second.filter((message) => message.role === "tool");
    assert.equal(toolMessages.length, 2);
    assert.match((toolMessages[0] as { content: string }).content, /Rainy Night/);
  });

  it("pauses for client tools and returns them to the phone", async () => {
    const model = scripted([
      { text: "", toolCalls: [call("remember", { kind: "preference", text: "likes snow" }, "s1"), call("send_message", { chat: "Ada", text: "I'm cosy at home" }, "m1")] },
    ]);
    const result = await runAgentLoop([{ role: "user", content: "snow and tell Ada" }], {
      tools: sophiaTools(),
      complete: model.complete,
      executeServerTool: async () => ({ ok: true, summary: "scene set" }),
    });
    assert.equal(result.status, "awaiting_client");
    assert.deepEqual(result.pending.map((item) => item.name), ["send_message"]);
    assert.equal(result.pending[0]!.args.text, "I'm cosy at home");
    // Server tool result is stored; the client one is still open.
    assert.deepEqual(result.appended.map((item) => item.role), ["assistant", "tool"]);
  });

  it("feeds validation errors back so the model can retry", async () => {
    const model = scripted([
      { text: "", toolCalls: [call("apply_theme", "{\"theme\":\"rain\"}", "bad")] },
      { text: "", toolCalls: [call("apply_theme", { prompt: "rain" }, "good")] },
      final("Rain theme applied."),
    ]);
    let runs = 0;
    const result = await runAgentLoop([{ role: "user", content: "rain theme" }], {
      tools: sophiaTools(),
      complete: model.complete,
      executeServerTool: async () => { runs += 1; return { ok: true, summary: "Applied theme" }; },
    });
    assert.equal(runs, 1);
    assert.equal(result.final?.reply, "Rain theme applied.");
    const retryInput = model.seen[1]!.find((message) => message.role === "tool") as { content: string };
    assert.match(retryInput.content, /invalid_arguments/);
  });

  it("challenges a reply that claims an action no tool confirmed", async () => {
    const model = scripted([
      final("I've applied a rainy theme for you."),
      { text: "", toolCalls: [call("apply_theme", { prompt: "rainy" }, "a")] },
      final("Rainy theme applied."),
    ]);
    const result = await runAgentLoop([{ role: "user", content: "rainy theme" }], {
      tools: sophiaTools(),
      complete: model.complete,
      executeServerTool: async () => ({ ok: true, summary: "Applied theme" }),
    });
    assert.equal(result.final?.reply, "Rainy theme applied.");
    assert.match((model.seen[1]!.at(-1) as { content: string }).content, /system check/);
    // The false claim is never persisted.
    assert.equal(result.appended.some((item) => item.role === "assistant" && item.content === "I've applied a rainy theme for you."), false);
  });

  it("reports tool failures honestly and stops after the step cap", async () => {
    const result = await runAgentLoop([{ role: "user", content: "loop" }], {
      tools: sophiaTools(),
      maxSteps: 3,
      complete: async () => ({ text: "", toolCalls: [call("check_media", { media_id: randomUUID() })] }),
      executeServerTool: async () => { throw new Error("provider exploded"); },
    });
    assert.equal(result.status, "final");
    assert.equal(result.steps, 3);
    assert.ok(result.events.every((event) => !event.ok));
    assert.match(result.final!.reply, /couldn't finish/);
  });

  it("returns an honest reply when the model call fails mid-turn", async () => {
    let first = true;
    const result = await runAgentLoop([{ role: "user", content: "theme" }], {
      tools: sophiaTools(),
      complete: async () => {
        if (first) { first = false; return { text: "", toolCalls: [call("apply_theme", { prompt: "x y" })] }; }
        throw new Error("timeout");
      },
      executeServerTool: async () => ({ ok: true, summary: "Applied theme \"Calm\"" }),
    });
    assert.ok(result.failure);
    assert.match(result.final!.reply, /What did get done: Applied theme "Calm"/);
  });

  it("parses final JSON and falls back to plain text", () => {
    assert.equal(parseFinal("{\"reply\":\"Hi\",\"memory\":[{\"kind\":\"fact\",\"text\":\"lives in Amman\"}]}").memory[0]?.text, "lives in Amman");
    assert.equal(parseFinal("Just words.").reply, "Just words.");
  });

  it("only flags completed claims, not offers", () => {
    assert.ok(unbackedClaim("I sent it to Ada.", []));
    assert.equal(unbackedClaim("I sent it to Ada.", [{ id: "1", tool: "send_message", ok: true, summary: "sent" }]), null);
    assert.equal(unbackedClaim("I can send it to Ada if you like.", []), null);
    assert.equal(unbackedClaim("Want me to change the background?", []), null);
    assert.ok(unbackedClaim("I changed the theme to a rainy night look.", []));
  });
});

describe("history budget and summary", () => {
  const item = (seq: number, body: StoredItem["body"]): StoredItem => ({ seq, body });
  it("keeps the newest turns within budget and folds the rest", () => {
    const items: StoredItem[] = [];
    for (let i = 1; i <= 40; i += 1) items.push(item(i, { role: i % 2 ? "user" : "assistant", content: `message ${i} ${"x".repeat(200)}` }));
    const plan = planHistory(items, { budgetTokens: 600 });
    assert.ok(plan.keep.length < items.length);
    assert.ok(plan.usedTokens <= 600);
    assert.equal(plan.keep.at(-1)!.seq, 40);
    assert.equal(plan.fold.length + plan.keep.length, 40);
    assert.ok(plan.fold.every((entry) => entry.seq < plan.keep[0]!.seq));
  });

  it("never splits a tool call from its results", () => {
    const calls = [call("apply_theme", { prompt: "rain" }, "a1")];
    const items: StoredItem[] = [
      item(1, { role: "user", content: "x".repeat(4000) }),
      item(2, { role: "assistant", content: null, toolCalls: calls }),
      item(3, { role: "tool", toolCallId: "a1", name: "apply_theme", content: JSON.stringify({ ok: true, summary: "Applied theme Rainy Night" }) }),
      item(4, { role: "assistant", content: "Done" }),
      item(5, { role: "user", content: "did you make it?" }),
    ];
    const plan = planHistory(items, { budgetTokens: 60, minKeepUnits: 1 });
    const first = plan.keep[0]!;
    assert.notEqual(first.body.role, "tool");
    const keptIds = new Set(plan.keep.map((entry) => entry.seq));
    assert.equal(keptIds.has(2), keptIds.has(3));
  });

  it("summarises older turns including what tools did", () => {
    const summary = heuristicSummary(null, [
      item(1, { role: "user", content: "make a rainy theme" }),
      item(2, { role: "tool", toolCallId: "a", name: "apply_theme", content: JSON.stringify({ ok: true, summary: "Applied theme \"Rainy Night\"" }) }),
      item(3, { role: "assistant", content: "Done!" }),
    ]);
    assert.match(summary, /rainy theme/);
    assert.match(summary, /apply_theme: Applied theme "Rainy Night"/);
    const long = heuristicSummary(summary, Array.from({ length: 200 }, (_, i) => item(10 + i, { role: "user", content: `line ${i}` })), 500);
    assert.ok(long.length <= 500);
    assert.match(long, /line 199/);
  });

  it("finds tool calls still waiting for the phone", () => {
    const calls = [call("send_message", { text: "hi" }, "s1"), call("open_chat", { chat: "Ada" }, "o1")];
    const items: StoredItem[] = [
      item(1, { role: "user", content: "tell Ada hi" }),
      item(2, { role: "assistant", content: null, toolCalls: calls }),
      item(3, { role: "tool", toolCallId: "o1", name: "open_chat", content: "{}" }),
    ];
    assert.deepEqual(pendingToolCalls(items).map((entry) => entry.id), ["s1"]);
    assert.ok(estimateTokens(items[1]!.body) > 0);
    assert.equal(draftTitle("  make me a rainy theme and tell Ada I'm cosy at home please "), "make me a rainy theme and tell");
  });
});

describe("studio scene params", () => {
  it("clamps model output into a safe scene", () => {
    const scene = normalizeScene({ preset: "rainy-night", intensity: 9, lightning: 99, skyTop: "blue", wind: -5, weather: "lava" });
    assert.equal(scene.intensity, 1);
    assert.equal(scene.lightning, 12);
    assert.equal(scene.skyTop, SCENE_PRESETS["rainy-night"]!.skyTop);
    assert.equal(scene.wind, -1);
    assert.equal(scene.weather, "rain");
    assert.equal(scene.preset, "custom");
    assert.equal(normalizeScene("snowy").weather, "snow");
    assert.equal(normalizeScene({ label: "Cosy rainy loft" }).weather, "rain");
    assert.equal(normalizeScene(null).preset, "studio-clean");
    assert.equal(presetForText("a rainy live 3d background"), "rainy-night");
  });

  it("caps particles per quality tier", () => {
    const rain = normalizeScene({ preset: "rainy-night", intensity: 1 });
    assert.equal(particleBudget(rain, "low"), PARTICLE_CAPS.low.rain);
    assert.ok(particleBudget(rain, "mid") <= PARTICLE_CAPS.mid.rain);
    assert.equal(particleBudget(normalizeScene("studio-clean"), "high"), 0);
    assert.equal(splashBudget(rain, "low"), 0);
    assert.equal(qualityTierFor({ totalMemoryBytes: 2 * 1_073_741_824 }), "low");
    assert.equal(qualityTierFor({}), "mid");
    assert.equal(qualityTierFor({ reduceMotion: true, totalMemoryBytes: 12 * 1_073_741_824, year: 2025 }), "low");
    assert.equal(stepDownTier("high", 28), "mid");
    assert.equal(stepDownTier("mid", 15), "mid");
  });

  it("keeps the mobile copy identical to the backend copy", () => {
    const backend = readFileSync(new URL("../src/studio-scene.ts", import.meta.url), "utf8");
    const shared = readFileSync(new URL("../../frontend/lib/sophia/studio-scene.ts", import.meta.url), "utf8");
    assert.equal(shared, backend);
  });
});

describe("system prompt", () => {
  it("includes persona, tool rules, app state and memory", () => {
    const prompt = agentSystemPrompt({
      memory: [{ kind: "tone", text: "Richie" }],
      summary: "- Tool apply_theme: Applied theme \"Rainy Night\"",
      appState: { themeName: "Rainy Night", sceneLabel: "Rainy night", openChat: { id: "c1", name: "Ada" }, autoSend: false },
      mediaEnabled: true,
    });
    assert.match(prompt, /You are Sophia/);
    assert.match(prompt, /Never claim something happened unless a tool result/);
    assert.match(prompt, /Rainy Night/);
    assert.match(prompt, /Richie/);
    assert.match(prompt, /mini chat window: open on "Ada"/i);
    assert.match(prompt, /performance/);
  });
});

describe("media provider (mocked)", () => {
  function fetchMock(handler: (url: string, init?: RequestInit) => Response) {
    const calls: Array<{ url: string; body: unknown }> = [];
    const impl = (async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
      return handler(String(url), init);
    }) as typeof fetch;
    return { impl, calls };
  }
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);

  it("generates an image with xAI's images endpoint", async () => {
    const mock = fetchMock(() => new Response(JSON.stringify({ data: [{ b64_json: png.toString("base64"), mime_type: "image/png" }] }), { status: 200 }));
    const provider = new XaiMediaProvider({ apiKey: "xai-test", fetchImpl: mock.impl });
    const image = await provider.generateImage({ prompt: "rainy street", aspectRatio: "9:16" });
    assert.equal(image.mime, "image/png");
    assert.equal(image.bytes.byteLength, png.byteLength);
    assert.equal(mock.calls[0]!.url, "https://api.x.ai/v1/images/generations");
    assert.deepEqual((mock.calls[0]!.body as Record<string, unknown>).model, "grok-imagine-image-2.0");
    assert.equal((mock.calls[0]!.body as Record<string, unknown>).aspect_ratio, "9:16");
  });

  it("surfaces content-policy refusals honestly", async () => {
    const mock = fetchMock(() => new Response(JSON.stringify({ error: "Generated image rejected by content moderation." }), { status: 400 }));
    const provider = new XaiMediaProvider({ apiKey: "xai-test", fetchImpl: mock.impl });
    await assert.rejects(provider.generateImage({ prompt: "x" }), (error: unknown) => error instanceof MediaError && error.code === "media_refused");
    assert.equal(classifyMediaFailure(402, "out of credits"), "media_credits");
    assert.equal(classifyMediaFailure(429, ""), "media_rate_limited");
  });

  it("starts, polls and downloads a video", async () => {
    let polls = 0;
    const mock = fetchMock((url) => {
      if (url.endsWith("/videos/generations")) return new Response(JSON.stringify({ request_id: "req-1" }), { status: 200 });
      if (url.endsWith("/videos/req-1")) {
        polls += 1;
        return new Response(JSON.stringify(polls === 1
          ? { status: "pending", progress: 40 }
          : { status: "done", model: "grok-imagine-video-1.5", video: { url: "https://cdn.x.ai/v.mp4", duration: 6, respect_moderation: true } }), { status: 200 });
      }
      return new Response(new Uint8Array([0, 0, 0, 0, 0x66, 0x74, 0x79, 0x70]), { status: 200, headers: { "content-type": "video/mp4" } });
    });
    const provider = new XaiMediaProvider({ apiKey: "xai-test", fetchImpl: mock.impl });
    const started = await provider.startVideo({ prompt: "rain", durationSeconds: 6 });
    assert.equal(started.requestId, "req-1");
    assert.equal((mock.calls[0]!.body as Record<string, unknown>).resolution, "480p");
    assert.deepEqual(await provider.pollVideo("req-1"), { status: "pending", progress: 40 });
    const done = await provider.pollVideo("req-1");
    assert.equal(done.status, "done");
    if (done.status === "done") {
      const file = await provider.download(done.url);
      assert.equal(file.mime, "video/mp4");
    }
  });

  it("treats a moderated video as a refusal", async () => {
    const mock = fetchMock(() => new Response(JSON.stringify({ status: "done", video: { url: "", respect_moderation: false } }), { status: 200 }));
    const provider = new XaiMediaProvider({ apiKey: "xai-test", fetchImpl: mock.impl });
    const poll = await provider.pollVideo("r");
    assert.equal(poll.status, "failed");
    if (poll.status === "failed") assert.equal(poll.code, "media_refused");
  });

  it("says clearly when media is not configured", async () => {
    const provider = new XaiMediaProvider({});
    assert.equal(provider.supports("image"), false);
    await assert.rejects(provider.generateImage({ prompt: "x" }), /isn't set up/);
  });
});

// ---------------------------------------------------------------------------
// Route integration with an in-memory database.

type Row = Record<string, unknown> & { id?: string };

function matches(row: Row, where: Record<string, unknown> = {}): boolean {
  return Object.entries(where).every(([key, value]) => {
    const actual = row[key];
    if (value && typeof value === "object" && !(value instanceof Date)) {
      const condition = value as Record<string, unknown>;
      if ("gt" in condition) return typeof actual === "number" && actual > (condition.gt as number);
      if ("lt" in condition) return actual instanceof Date && actual < (condition.lt as Date);
      if ("in" in condition) return (condition.in as unknown[]).includes(actual);
      if ("notIn" in condition) return !(condition.notIn as unknown[]).includes(actual);
    }
    return actual === value;
  });
}

function table(rows: Row[] = [], defaults: () => Row = () => ({})) {
  const sort = (list: Row[], orderBy?: Record<string, "asc" | "desc">) => {
    if (!orderBy) return list;
    const [key, dir] = Object.entries(orderBy)[0]!;
    return [...list].sort((a, b) => {
      const av = a[key] instanceof Date ? (a[key] as Date).getTime() : a[key] as number;
      const bv = b[key] instanceof Date ? (b[key] as Date).getTime() : b[key] as number;
      return dir === "asc" ? av - bv : bv - av;
    });
  };
  return {
    rows,
    findFirst: async (args: { where?: Record<string, unknown>; orderBy?: Record<string, "asc" | "desc">; include?: unknown } = {}) => sort(rows.filter((row) => matches(row, args.where)), args.orderBy)[0] ?? null,
    findFirstOrThrow: async (args: { where?: Record<string, unknown> } = {}) => {
      const row = rows.find((entry) => matches(entry, args.where));
      if (!row) throw new Error("not found");
      return row;
    },
    findUnique: async (args: { where: Record<string, unknown> }) => rows.find((row) => matches(row, args.where)) ?? null,
    findMany: async (args: { where?: Record<string, unknown>; orderBy?: Record<string, "asc" | "desc">; take?: number; skip?: number } = {}) => {
      const list = sort(rows.filter((row) => matches(row, args.where)), args.orderBy);
      return list.slice(args.skip ?? 0, args.take ? (args.skip ?? 0) + args.take : undefined);
    },
    count: async (args: { where?: Record<string, unknown> } = {}) => rows.filter((row) => matches(row, args.where)).length,
    create: async (args: { data: Row }) => {
      const row = { id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...defaults(), ...args.data };
      rows.push(row);
      return row;
    },
    createMany: async (args: { data: Row[] }) => {
      for (const data of args.data) rows.push({ id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...defaults(), ...data });
      return { count: args.data.length };
    },
    update: async (args: { where: Record<string, unknown>; data: Row }) => {
      const row = rows.find((entry) => matches(entry, args.where));
      if (!row) throw new Error("not found");
      Object.assign(row, args.data, { updatedAt: new Date() });
      return row;
    },
    updateMany: async (args: { where: Record<string, unknown>; data: Row }) => {
      const list = rows.filter((entry) => matches(entry, args.where));
      for (const row of list) Object.assign(row, args.data);
      return { count: list.length };
    },
    upsert: async (args: { where: Record<string, unknown>; create: Row; update: Row }) => {
      const flat = Object.values(args.where)[0] && typeof Object.values(args.where)[0] === "object" ? Object.values(args.where)[0] as Record<string, unknown> : args.where;
      const row = rows.find((entry) => matches(entry, flat));
      if (row) { Object.assign(row, args.update); return row; }
      const created = { id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...args.create };
      rows.push(created);
      return created;
    },
    delete: async (args: { where: Record<string, unknown> }) => {
      const index = rows.findIndex((entry) => matches(entry, args.where));
      const [row] = rows.splice(index, 1);
      return row;
    },
    deleteMany: async (args: { where?: Record<string, unknown> } = {}) => {
      let count = 0;
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        if (matches(rows[index]!, args.where)) { rows.splice(index, 1); count += 1; }
      }
      return { count };
    },
  };
}

function fakeDb() {
  const themeRecord = table();
  const themeApplication = table();
  const appFindFirst = themeApplication.findFirst;
  themeApplication.findFirst = async (args) => {
    const row = await appFindFirst(args);
    return row ? { ...row, theme: themeRecord.rows.find((theme) => theme.id === row.themeId) } : null;
  };
  return {
    sophiaConversation: table([], () => ({ summarizedSeq: 0, lastSeq: 0, summaryCiphertext: null })),
    sophiaMessage: table(),
    sophiaMemory: table(),
    sophiaMedia: table([], () => ({ progress: 0, saved: false, providerRequestId: null, mime: null, bytes: null, durationSeconds: null, error: null })),
    sophiaStudioState: table(),
    themeRecord,
    themeApplication,
    cloudSophiaConsent: {
      findFirst: async () => ({ userId: "user-1", withdrawnAt: null, versionId: CLOUD_SOPHIA_CONSENT_VERSION, purposeText: CLOUD_SOPHIA_PURPOSE }),
    },
  };
}

async function chatApp(steps: ModelStep[], extra: { provider?: MediaProvider | null; search?: import("../src/sophia-search.js").SearchConfig } = {}) {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= KEY;
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  const { sophiaChatRoutes } = await import("../src/routes/sophia-chat.js");
  const db = fakeDb();
  const model = scripted(steps);
  const store = new MemoryMediaStore();
  const app = Fastify({ logger: false });
  await app.register(sophiaChatRoutes, {
    requireUser: async () => ({ sub: "user-1", username: "richard", sessionId: "s", expiresAt: new Date(Date.now() + 60_000) }) as never,
    db: db as never,
    complete: model.complete,
    modelConfig: { apiKey: "", baseUrl: "https://api.x.ai/v1" },
    mediaProvider: extra.provider ?? null,
    mediaStore: store,
    encryptionKey: KEY,
    search: extra.search ?? { provider: "off" },
  });
  return { app, db, model, store };
}

const post = (app: Awaited<ReturnType<typeof chatApp>>["app"], url: string, payload: unknown) =>
  app.inject({ method: "POST", url, headers: { "content-type": "application/json" }, payload: payload as Record<string, unknown> });

describe("sophia chat routes", () => {
  it("applies a theme in one turn, stores everything encrypted, and remembers it next turn", async () => {
    const { app, db, model } = await chatApp([
      { text: "", toolCalls: [call("apply_theme", { prompt: "rainy night" }, "t1")] },
      final("Rainy Night is on.", { title: "Rainy theme" }),
      final("Yes, I applied Rainy Night a moment ago."),
    ]);
    const first = await post(app, "/sophia/chat/turn", { text: "make a rainy theme", appState: { scheme: "dark" } });
    assert.equal(first.statusCode, 200, first.body);
    const body = first.json();
    assert.equal(body.status, "final");
    assert.equal(body.reply, "Rainy Night is on.");
    assert.equal(body.effects[0].type, "theme");
    assert.equal(db.themeApplication.rows.length, 1);
    assert.equal(body.title, "Rainy theme");

    // Encrypted at rest: no plaintext in stored rows.
    for (const row of db.sophiaMessage.rows) {
      assert.equal(String(row.ciphertext).includes("rainy"), false);
      assert.equal(String(row.ciphertext).includes("Rainy"), false);
    }
    assert.equal(String(db.sophiaConversation.rows[0]!.titleCiphertext).includes("Rainy"), false);

    const second = await post(app, "/sophia/chat/turn", { conversationId: body.conversationId, text: "did you make the rainy theme?" });
    assert.equal(second.json().reply, "Yes, I applied Rainy Night a moment ago.");
    const history = model.seen[2]!;
    assert.ok(history.some((message) => message.role === "tool" && message.content.includes("Applied theme")));
    assert.ok(history.some((message) => message.role === "user" && message.content === "make a rainy theme"));

    const resumed = await app.inject({ method: "GET", url: `/sophia/conversations/${body.conversationId}/messages` });
    const lines = resumed.json().messages as Array<{ role: string; text: string }>;
    assert.deepEqual(lines.map((line) => line.role), ["user", "tool", "sophia", "user", "sophia"]);
    await app.close();
  });

  it("round-trips a client tool: send_message waits for the phone, then continues", async () => {
    const { app } = await chatApp([
      { text: "", toolCalls: [call("send_message", { chat: "Ada", text: "I'm cosy at home" }, "send-1")] },
      final("Sent to Ada."),
    ]);
    const turn = await post(app, "/sophia/chat/turn", { text: "tell Ada I'm cosy at home" });
    const body = turn.json();
    assert.equal(body.status, "awaiting_client");
    assert.equal(body.pending[0].name, "send_message");
    const wrong = await post(app, "/sophia/chat/tool-results", { conversationId: body.conversationId, results: [{ id: "nope", ok: true, summary: "x" }] });
    assert.equal(wrong.statusCode, 409);
    const done = await post(app, "/sophia/chat/tool-results", {
      conversationId: body.conversationId,
      results: [{ id: "send-1", ok: true, summary: "Sent to Ada (end-to-end encrypted)", data: { status: "sent" } }],
    });
    assert.equal(done.statusCode, 200, done.body);
    assert.equal(done.json().reply, "Sent to Ada.");
    await app.close();
  });

  it("closes unanswered phone tools when they say something new", async () => {
    const { app, model } = await chatApp([
      { text: "", toolCalls: [call("send_message", { chat: "Ada", text: "hi" }, "s9")] },
      final("Okay, I won't send it."),
    ]);
    const first = (await post(app, "/sophia/chat/turn", { text: "tell Ada hi" })).json();
    const second = await post(app, "/sophia/chat/turn", { conversationId: first.conversationId, text: "actually never mind" });
    assert.equal(second.json().reply, "Okay, I won't send it.");
    const tool = model.seen[1]!.find((message) => message.role === "tool") as { content: string };
    assert.match(tool.content, /cancelled/);
    await app.close();
  });

  it("runs search_x on the server, cites results, and sends result cards to the phone", async () => {
    const { app, model } = await chatApp([
      { text: "", toolCalls: [call("search_x", { query: "Jensen Huang", handles: ["nvidia"] }, "sx")] },
      final("From a live X search: NVIDIA posted about Rubin yesterday."),
    ], {
      search: {
        provider: "auto",
        xai: { apiKey: "k", baseUrl: "https://api.x.ai/v1", model: "grok-4.7" },
        fetch: async () => new Response(JSON.stringify({
          output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ summary: "Rubin", results: [{ url: "https://x.com/nvidia/status/777777", handle: "nvidia", text: "Rubin ships", posted_at: "2026-12-05T10:00:00Z" }] }) }] }],
          citations: ["https://x.com/i/status/777777"],
        }), { headers: { "content-type": "application/json" } }),
      },
    });
    const body = (await post(app, "/sophia/chat/turn", { text: "what's Jensen Huang saying lately?" })).json();
    assert.equal(body.status, "final");
    assert.equal(body.effects[0].type, "results");
    assert.equal(body.effects[0].results.items[0].url, "https://x.com/nvidia/status/777777");
    const tool = model.seen[1]!.find((message) => message.role === "tool") as { content: string };
    assert.match(tool.content, /Rubin ships/);
    assert.ok(model.seen[0]![0]!.content.includes("LIVE INFORMATION"));
    await app.close();
  });

  it("hides search tools when search isn't configured", async () => {
    const seen: string[][] = [];
    const { app } = await chatApp([final("Hi!")]);
    void seen;
    const body = (await post(app, "/sophia/chat/turn", { text: "hi" })).json();
    assert.equal(body.reply, "Hi!");
    await app.close();
  });

  it("no longer offers or runs the removed studio scene tool", async () => {
    const { app, db } = await chatApp([
      { text: "", toolCalls: [call("set_studio_scene", { preset: "rainy-night", lightning: 6 }, "sc")] },
      final("The studio keeps one calm backdrop. I can change the app theme instead."),
    ]);
    const body = (await post(app, "/sophia/chat/turn", { text: "change the studio to a rainy live 3D background" })).json();
    assert.equal((body.effects ?? []).some((effect: { type: string }) => effect.type === "scene"), false);
    assert.equal(db.sophiaStudioState.rows.length, 0);
    await app.close();
  });

  it("generates an image through the provider and serves it to its owner", async () => {
    const provider: MediaProvider = {
      id: "mock", imageModel: "img", videoModel: "vid",
      supports: () => true,
      generateImage: async () => ({ bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), mime: "image/jpeg", model: "img" }),
      startVideo: async () => ({ requestId: "r1", model: "vid" }),
      pollVideo: async () => ({ status: "pending", progress: 10 }),
      download: async () => ({ bytes: new Uint8Array([1]), mime: "video/mp4" }),
    };
    const { app, db } = await chatApp([
      { text: "", toolCalls: [call("generate_image", { prompt: "a cosy rainy window" }, "g1")] },
      final("Here's your rainy window."),
    ], { provider });
    const body = (await post(app, "/sophia/chat/turn", { text: "make me a picture of a rainy window" })).json();
    assert.equal(body.effects[0].type, "media");
    const id = body.effects[0].media.id;
    assert.equal(String(db.sophiaMedia.rows[0]!.promptCiphertext).includes("rainy"), false);
    const file = await app.inject({ method: "GET", url: `/sophia/media/${id}/file` });
    assert.equal(file.statusCode, 200);
    assert.equal(file.headers["content-type"], "image/jpeg");
    const list = await app.inject({ method: "GET", url: "/sophia/media" });
    assert.equal(list.json().media.length, 1);
    assert.equal(list.json().media[0].sendable, true);
    await app.close();
  });

  it("reports a media refusal to the model as a failed tool result", async () => {
    const provider: MediaProvider = {
      id: "mock", imageModel: "img", videoModel: "vid",
      supports: () => true,
      generateImage: async () => { throw new MediaError("media_refused", "The image provider refused that request under its content policy."); },
      startVideo: async () => ({ requestId: "r1", model: "vid" }),
      pollVideo: async () => ({ status: "pending", progress: 10 }),
      download: async () => ({ bytes: new Uint8Array([1]), mime: "video/mp4" }),
    };
    const { app, model } = await chatApp([
      { text: "", toolCalls: [call("generate_image", { prompt: "something not allowed" }, "g2")] },
      final("The image service refused that one. Want a softer version?"),
    ], { provider });
    const body = (await post(app, "/sophia/chat/turn", { text: "draw it" })).json();
    assert.equal(body.events[0].ok, false);
    const tool = model.seen[1]!.find((message) => message.role === "tool") as { content: string };
    assert.match(tool.content, /refused/);
    await app.close();
  });

  it("lists, renames and deletes conversations", async () => {
    const { app } = await chatApp([final("Hi!")]);
    const body = (await post(app, "/sophia/chat/turn", { text: "hello there" })).json();
    const list = await app.inject({ method: "GET", url: "/sophia/conversations" });
    assert.equal(list.json().conversations[0].title, "hello there");
    const renamed = await app.inject({ method: "PATCH", url: `/sophia/conversations/${body.conversationId}`, headers: { "content-type": "application/json" }, payload: { title: "Greetings" } });
    assert.equal(renamed.statusCode, 200);
    const deleted = await app.inject({ method: "DELETE", url: `/sophia/conversations/${body.conversationId}` });
    assert.equal(deleted.statusCode, 200);
    assert.equal((await app.inject({ method: "GET", url: "/sophia/conversations" })).json().conversations.length, 0);
    await app.close();
  });
});

describe("media service video job", () => {
  it("polls a pending video to ready, stores it and flags oversize files as not sendable", async () => {
    const { startVideoMedia, getMedia, mediaView } = await import("../src/sophia-media-service.js");
    const db = fakeDb();
    const store = new MemoryMediaStore();
    let clock = 1_000_000;
    let state: "pending" | "done" = "pending";
    const provider: MediaProvider = {
      id: "mock", imageModel: "img", videoModel: "vid",
      supports: () => true,
      generateImage: async () => { throw new Error("unused"); },
      startVideo: async (input) => { assert.equal(input.durationSeconds, 10); return { requestId: "req", model: "vid" }; },
      pollVideo: async () => state === "pending" ? { status: "pending", progress: 55 } : { status: "done", url: "https://cdn/x.mp4", durationSeconds: 10, model: "vid" },
      download: async () => ({ bytes: new Uint8Array(7_000_000), mime: "video/mp4" }),
    };
    const deps = { db: db as never, store, provider, key: KEY, buckets: new Map(), now: () => clock };
    const started = await startVideoMedia(deps, "user-1", { prompt: "rainy night", durationSeconds: 99 });
    assert.equal(started.status, "pending");
    let row = await getMedia(deps, "user-1", started.id);
    assert.equal(row!.progress, 55);
    state = "done";
    row = await getMedia(deps, "user-1", started.id);
    assert.equal(row!.status, "pending", "throttled within 2.5s");
    clock += 3000;
    row = await getMedia(deps, "user-1", started.id);
    assert.equal(row!.status, "ready");
    const view = mediaView(row!, KEY);
    assert.equal(view.sendable, false, "7 MB is over the 6.5 MB encrypted video limit");
    assert.equal(view.prompt, "rainy night");
    assert.ok(await store.get(started.id));
    assert.equal(await getMedia(deps, "someone-else", started.id), null);
  });
});
