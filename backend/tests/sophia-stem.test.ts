process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import Fastify from "fastify";
const { MemoryFigureStore, PrismaFigureStore, isStemQuestion, runComputeMathTool, runPlotFigureTool } = await import("../src/sophia-stem-tools.js");

const __m0 = await import("../src/sophia-stem-compute.js");
const { compute } = __m0;
const __m1 = await import("../src/sophia-stem-worker.js");
const { checkExpression } = __m1;
const __m2 = await import("../src/sophia-stem-figures.js");
const { prettyMath, renderFigureSvg } = __m2;
const __m3 = await import("../src/sophia-tools.js");
const { parseToolArguments, SERVER_TOOL_NAMES } = __m3;
const __m4 = await import("../src/cloud-sophia-policy.js");
const { CLOUD_SOPHIA_CONSENT_VERSION, CLOUD_SOPHIA_PURPOSE } = __m4;
const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

// ------------------------------------------------------------ engine

describe("STEM engine: Greek names and verification", () => {
  it("accepts Greek-letter and indexed variable names but keeps the safety check", () => {
    for (const name of ["lambda", "zeta", "omega", "theta1", "v0", "omega_0", "alpha", "psi"]) {
      assert.equal(checkExpression(name + "^2 + 1"), null, name);
    }
    for (const bad of ["require", "constructor", "process", "velocity", "importScripts", "__proto__"]) {
      assert.notEqual(checkExpression(bad + "(1)"), null, bad);
      assert.notEqual(checkExpression(bad), null, bad);
    }
    assert.notEqual(checkExpression("x; process.exit()"), null);
    assert.notEqual(checkExpression("x[0]"), null);
  });

  it("solves a Lagrange-multiplier style system with lambda", async () => {
    // Extremise f = x*y subject to x + y = 2: y = lambda, x = lambda, x + y = 2.
    const res = await compute({ operation: "solve_system", expressions: ["y - lambda = 0", "x - lambda = 0", "x + y - 2 = 0"] });
    assert.equal(res.ok, true, JSON.stringify(res));
    if (res.ok) {
      const sols = (res.solutions as string[]).join(", ");
      assert.match(sols, /lambda = 1/);
      assert.match(sols, /x = 1/);
      assert.match(sols, /y = 1/);
    }
    const d = await compute({ operation: "derivative", expression: "sin(omega*t)", variable: "t" });
    assert.equal(d.ok, true);
    if (d.ok) assert.match(String(d.result), /omega\*cos/);
  });

  it("computes Bayes' theorem posterior 0.1667", async () => {
    const res = await compute({
      operation: "bayes_discrete",
      hypotheses: [
        { name: "disease", prior: 0.01, likelihood: 0.99 },
        { name: "healthy", prior: 0.99, likelihood: 0.05 },
      ],
    });
    assert.equal(res.ok, true, JSON.stringify(res));
    if (res.ok) {
      const post = (res.posterior as Array<{ name: string; posterior: number }>).find((p) => p.name === "disease")!;
      assert.equal(post.posterior.toFixed(4), "0.1667");
    }
  });

  it("integrates the Gaussian to sqrt(pi)", async () => {
    const res = await compute({ operation: "numeric_integrate", expression: "exp(-x^2)", variable: "x", lower: "-inf", upper: "inf" });
    assert.equal(res.ok, true, JSON.stringify(res));
    if (res.ok) assert.ok(Math.abs(Number(res.result) - Math.sqrt(Math.PI)) < 1e-6, String(res.result));
  });

  it("simulates a harmonic oscillator", async () => {
    // x'' = -omega^2 x, omega = 2, x(0) = 1, v(0) = 0 -> x(t) = cos(2t)
    const res = await compute({
      operation: "ode_solve",
      equations: ["v", "-omega^2*x"],
      variables: ["x", "v"],
      initial: [1, 0],
      parameters: { omega: 2 },
      lower: 0,
      upper: Math.PI / 2,
    });
    assert.equal(res.ok, true, JSON.stringify(res));
    if (res.ok) {
      const final = res.final as { x: number; v: number };
      assert.ok(Math.abs(final.x - Math.cos(Math.PI)) < 1e-6, JSON.stringify(final));
      assert.ok(Math.abs(final.v - -2 * Math.sin(Math.PI)) < 1e-6, JSON.stringify(final));
    }
  });

  it("converts units and checks dimensions", async () => {
    const res = await compute({ operation: "convert_units", value: 72, from: "km/h", to: "m/s" });
    assert.equal(res.ok, true, JSON.stringify(res));
    if (res.ok) assert.ok(Math.abs(Number(res.result) - 20) < 1e-9, String(res.result));
    const bad = await compute({ operation: "convert_units", value: 1, from: "kg", to: "m/s" });
    assert.equal(bad.ok, false);
  });

  it("catches a false equivalence claim", async () => {
    const wrong = await compute({ operation: "equivalent", expression: "(x+1)^2", other: "x^2 + 1" });
    assert.equal(wrong.ok, true);
    if (wrong.ok) assert.equal(wrong.equivalent, false);
    const right = await compute({ operation: "equivalent", expression: "(theta1+1)^2", other: "theta1^2 + 2*theta1 + 1" });
    assert.equal(right.ok, true);
    if (right.ok) assert.equal(right.equivalent, true);
  });
});

describe("STEM figures polish", () => {
  it("renders titles and legends in pretty notation", () => {
    assert.equal(prettyMath("y = x^2 + 3*x"), "y = x² + 3·x");
    assert.equal(prettyMath("theta_0 + omega*t"), "θ₀ + ω·t");
    const svg = renderFigureSvg({ kind: "function", title: "y = x^2", curves: [{ expression: "x^2" }], xRange: [-2, 2] });
    assert.ok(svg.includes("y = x²"), "title pretty");
    assert.equal(svg.includes("x^2"), false);
  });

  it("clips optics rays above y = 540", () => {
    for (const optics of [
      { element: "convex_lens", focalLength: 10, objectDistance: 30, objectHeight: 5 },
      { element: "convex_lens", focalLength: 10, objectDistance: 5, objectHeight: 5 },
    ] as const) {
      const svg = renderFigureSvg({ kind: "optics", optics: optics as never });
      const clip = svg.match(/<clipPath id="clipO"><rect[^>]*y="([\d.]+)"[^>]*height="([\d.]+)"/);
      assert.ok(clip, "clip present");
      assert.ok(Number(clip![1]) + Number(clip![2]) <= 540.001, "clip bottom " + clip![2]);
    }
  });
});

describe("STEM detection", () => {
  it("detects math, statistics and physics questions without flagging small talk", () => {
    for (const q of [
      "Solve the differential equation for a damped harmonic oscillator",
      "What is the integral of exp(-x^2) from -inf to inf?",
      "Use Bayes theorem: prior 1%, sensitivity 99%, false positive 5%",
      "A 2 kg block slides down a 30 degree incline with friction",
      "Convert 72 km/h to m/s",
      "Find the eigenvalues of this matrix",
    ]) assert.equal(isStemQuestion(q), true, q);
    for (const q of ["Hi Sophia, how are you?", "Tell me a joke", "What's the weather in Amman today?", "Play some music"]) {
      assert.equal(isStemQuestion(q), false, q);
    }
  });
});

// ------------------------------------------------------------ tools

describe("compute_math and plot_figure tools", () => {
  it("registers both as server tools with validated arguments", () => {
    assert.ok(SERVER_TOOL_NAMES.includes("compute_math" as never));
    assert.ok(SERVER_TOOL_NAMES.includes("plot_figure" as never));
    assert.equal(parseToolArguments("compute_math", JSON.stringify({ operation: "solve", expression: "lambda^2-4", variable: "lambda" })).ok, true);
    assert.equal(parseToolArguments("compute_math", JSON.stringify({ operation: "nope" })).ok, false);
    assert.equal(parseToolArguments("plot_figure", JSON.stringify({ kind: "function", curves: [{ expression: "x^2" }] })).ok, true);
    assert.equal(parseToolArguments("plot_figure", JSON.stringify({ kind: "hologram" })).ok, false);
  });

  it("compute_math returns honest errors", async () => {
    const bad = await runComputeMathTool({ operation: "simplify", expression: "require(1)" });
    assert.equal(bad.ok, false);
    const good = await runComputeMathTool({ operation: "solve", expression: "lambda^2 - 4", variable: "lambda" });
    assert.equal(good.ok, true);
  });

  it("plot_figure stores a figure and fails honestly when storage fails", async () => {
    const store = new MemoryFigureStore();
    const ok = await runPlotFigureTool("user-1", { kind: "function", title: "y = x^2", curves: [{ expression: "x^2" }] }, store);
    assert.equal(ok.ok, true, JSON.stringify(ok));
    const fig = (ok.data!.figure as { id: string; url: string; width: number; height: number });
    assert.equal(fig.url, "/sophia/figures/" + fig.id);
    assert.equal(fig.width, 1440);
    assert.equal(store.figures.size, 1);
    const stored = store.figures.get(fig.id)!;
    assert.equal(stored.png[0], 0x89);
    assert.ok(stored.svg.startsWith("<svg"));

    store.failWrites = true;
    const failed = await runPlotFigureTool("user-1", { kind: "function", curves: [{ expression: "x^2" }] }, store);
    assert.equal(failed.ok, false);
    assert.match(failed.error ?? "", /not stored/);

    const invalid = await runPlotFigureTool("user-1", { kind: "free_body", forces: [] }, store);
    assert.equal(invalid.ok, false);
  });

  it("PrismaFigureStore verifies the row was written", async () => {
    const rows: Array<Record<string, unknown>> = [];
    const silent = { sophiaArtifact: { create: async () => ({ id: "x" }) as never, findFirst: async () => null } };
    await assert.rejects(() => new PrismaFigureStore({ db: silent as never }).save({ userId: "u", alt: "a", width: 1, height: 1, svg: "<svg/>", png: new Uint8Array([1]) }), /not recorded/);
    const broken = { sophiaArtifact: { create: async () => { throw new Error("relation does not exist"); }, findFirst: async () => null } };
    await assert.rejects(() => new PrismaFigureStore({ db: broken as never }).save({ userId: "u", alt: "a", width: 1, height: 1, svg: "<svg/>", png: new Uint8Array([1]) }), /could not be saved/);
    const good = {
      sophiaArtifact: {
        create: async (args: { data: Record<string, unknown> }) => { rows.push(args.data); return args.data as never; },
        findFirst: async (args: { where: Record<string, unknown> }) => (rows.find((r) => r.id === args.where.id && r.userId === args.where.userId && r.kind === args.where.kind) ?? null) as never,
      },
    };
    const store = new PrismaFigureStore({ db: good as never });
    const { id } = await store.save({ userId: "u", alt: "parabola", width: 1440, height: 960, svg: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"960\" height=\"640\"></svg>", png: new Uint8Array([0x89]) });
    assert.equal(rows[0]!.kind, "figure");
    const loaded = await store.load(id, "u");
    assert.equal(loaded?.alt, "parabola");
    assert.equal(await store.load(id, "other"), null);
  });
});

// ------------------------------------------------------------ routes

type Row = Record<string, unknown>;

function matches(row: Row, where: Record<string, unknown> = {}): boolean {
  return Object.entries(where).every(([k, value]) => {
    const actual = row[k];
    if (value && typeof value === "object" && !(value instanceof Date)) {
      const c = value as Record<string, unknown>;
      if ("gt" in c) return typeof actual === "number" && actual > (c.gt as number);
    }
    return actual === value;
  });
}

function table(defaults: () => Row = () => ({})) {
  const rows: Row[] = [];
  const sorted = (list: Row[], orderBy?: Record<string, "asc" | "desc">) => {
    if (!orderBy) return list;
    const [k, dir] = Object.entries(orderBy)[0]!;
    return [...list].sort((a, b) => ((a[k] as number) - (b[k] as number)) * (dir === "asc" ? 1 : -1));
  };
  return {
    rows,
    findFirst: async (a: { where?: Record<string, unknown>; orderBy?: Record<string, "asc" | "desc"> } = {}) => sorted(rows.filter((r) => matches(r, a.where)), a.orderBy)[0] ?? null,
    findFirstOrThrow: async (a: { where?: Record<string, unknown> } = {}) => {
      const r = rows.find((x) => matches(x, a.where));
      if (!r) throw new Error("not found");
      return r;
    },
    findUnique: async (a: { where: Record<string, unknown> }) => rows.find((r) => matches(r, a.where)) ?? null,
    findMany: async (a: { where?: Record<string, unknown>; orderBy?: Record<string, "asc" | "desc">; take?: number } = {}) => sorted(rows.filter((r) => matches(r, a.where)), a.orderBy).slice(0, a.take),
    count: async (a: { where?: Record<string, unknown> } = {}) => rows.filter((r) => matches(r, a.where)).length,
    create: async (a: { data: Row }) => { const r = { id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...defaults(), ...a.data }; rows.push(r); return r; },
    createMany: async (a: { data: Row[] }) => { for (const d of a.data) rows.push({ id: randomUUID(), createdAt: new Date(), ...d }); return { count: a.data.length }; },
    update: async (a: { where: Record<string, unknown>; data: Row }) => { const r = rows.find((x) => matches(x, a.where)); if (!r) throw new Error("not found"); Object.assign(r, a.data); return r; },
    updateMany: async (a: { where: Record<string, unknown>; data: Row }) => { const l = rows.filter((x) => matches(x, a.where)); l.forEach((r) => Object.assign(r, a.data)); return { count: l.length }; },
    deleteMany: async (a: { where?: Record<string, unknown> } = {}) => { let n = 0; for (let i = rows.length - 1; i >= 0; i -= 1) if (matches(rows[i]!, a.where)) { rows.splice(i, 1); n += 1; } return { count: n }; },
  };
}

function fakeDb(user: string) {
  return {
    sophiaConversation: table(() => ({ summarizedSeq: 0, lastSeq: 0, summaryCiphertext: null })),
    sophiaMessage: table(),
    sophiaMemory: table(),
    sophiaMedia: table(() => ({ progress: 0, saved: false })),
    sophiaStudioState: table(),
    themeRecord: table(),
    themeApplication: table(),
    cloudSophiaConsent: { findFirst: async () => ({ userId: user, withdrawnAt: null, versionId: CLOUD_SOPHIA_CONSENT_VERSION, purposeText: CLOUD_SOPHIA_PURPOSE }) },
  };
}

const call = (name: string, args: unknown, id = "c_" + Math.random().toString(36).slice(2, 7)): ChatToolCall => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
const final = (reply: string): ModelStep => ({ text: JSON.stringify({ reply }), toolCalls: [] });

async function chatApp(steps: Array<ModelStep | Error>, user = "user-1") {
  const { sophiaChatRoutes } = await import("../src/routes/sophia-chat.js");
  const db = fakeDb(user);
  const seen: ChatMessage[][] = [];
  const settles: Array<{ status: string; actualCredits: number }> = [];
  const ledger = {
    reserve: async () => ({ ok: true, reservation: { id: "res-1" } }),
    settle: async (input: { status: string; actualCredits: number }) => { settles.push({ status: input.status, actualCredits: input.actualCredits }); return { ok: true }; },
  };
  let currentUser: string | null = user;
  const figures = new MemoryFigureStore();
  const app = Fastify({ logger: false });
  await app.register(sophiaChatRoutes, {
    requireUser: (async (_req: unknown, reply: { code: (n: number) => { send: (b: unknown) => unknown } }) => {
      if (!currentUser) { reply.code(401).send({ error: "Unauthorized" }); return null; }
      return { sub: currentUser, username: currentUser, sessionId: "s", expiresAt: new Date(Date.now() + 60_000) };
    }) as never,
    db: db as never,
    complete: async (messages: ChatMessage[]) => {
      seen.push(messages.map((m) => ({ ...m })) as ChatMessage[]);
      const next = steps.shift();
      if (!next) throw new Error("model script exhausted");
      if (next instanceof Error) throw next;
      return next;
    },
    modelConfig: { apiKey: "", baseUrl: "https://api.x.ai/v1" },
    mediaProvider: null,
    encryptionKey: KEY,
    search: { provider: "off" } as never,
    ledger: ledger as never,
    figureStore: figures,
  });
  return { app, db, seen, settles, figures, setUser: (u: string | null) => { currentUser = u; } };
}

const post = (app: Awaited<ReturnType<typeof chatApp>>["app"], url: string, payload: unknown) =>
  app.inject({ method: "POST", url, headers: { "content-type": "application/json" }, payload: payload as Record<string, unknown> });

describe("STEM chat integration", () => {
  it("adds the rigorous STEM block for math questions and keeps it out of small talk", async () => {
    const { app, seen } = await chatApp([final("Hello!"), final("The roots are $x = \\pm 2$.")]);
    await post(app, "/sophia/chat/turn", { text: "Hi Sophia" });
    assert.equal(String(seen[0]![0]!.content).includes("MATH, SCIENCE AND STATISTICS MODE"), false);
    await post(app, "/sophia/chat/turn", { text: "Solve the equation x^2 - 4 = 0 step by step" });
    const sys = String(seen[1]![0]!.content);
    assert.ok(sys.includes("MATH, SCIENCE AND STATISTICS MODE"));
    assert.ok(sys.includes("compute_math"));
    assert.ok(sys.includes("$$...$$"));
    await app.close();
  });

  it("runs compute_math and plot_figure in a turn, returns figures live, in history, and serves them per user", async () => {
    const { app, setUser } = await chatApp([
      { text: "", toolCalls: [call("compute_math", { operation: "solve", expression: "x^2 - 4", variable: "x" }, "m1")] },
      { text: "", toolCalls: [call("plot_figure", { kind: "function", title: "y = x^2 - 4", curves: [{ expression: "x^2 - 4" }], xRange: [-3, 3] }, "f1")] },
      final("The roots are $x = \\pm 2$; see the figure."),
    ]);
    const turn = await post(app, "/sophia/chat/turn", { text: "Solve x^2 - 4 = 0 and plot it" });
    assert.equal(turn.statusCode, 200, turn.body);
    const body = turn.json();
    assert.equal(body.reply, "The roots are $x = \\pm 2$; see the figure.");
    assert.equal(body.figures.length, 1, JSON.stringify(body.events));
    const fig = body.figures[0];
    assert.equal(fig.url, "/sophia/figures/" + fig.id);
    assert.equal(fig.width, 1440);
    assert.equal(fig.height, 960);
    assert.ok(body.events.some((e: { tool: string; ok: boolean }) => e.tool === "compute_math" && e.ok));

    const png = await app.inject({ method: "GET", url: fig.url });
    assert.equal(png.statusCode, 200, png.body.slice(0, 200));
    assert.equal(png.headers["content-type"], "image/png");
    assert.equal(png.rawPayload[0], 0x89);
    const svg = await app.inject({ method: "GET", url: fig.url + "?format=svg" });
    assert.equal(svg.statusCode, 200);
    assert.match(String(svg.headers["content-type"]), /image\/svg\+xml/);
    assert.ok(svg.body.startsWith("<svg"));

    const history = await app.inject({ method: "GET", url: "/sophia/conversations/" + body.conversationId + "/messages" });
    const lines = history.json().messages as Array<{ tool?: string; figures?: Array<{ id: string; url: string }> }>;
    const line = lines.find((l) => l.tool === "plot_figure");
    assert.ok(line, JSON.stringify(lines));
    assert.equal(line!.figures?.[0]?.id, fig.id);
    assert.equal(line!.figures?.[0]?.url, fig.url);

    // Another user cannot read the figure.
    setUser("user-2");
    assert.equal((await app.inject({ method: "GET", url: fig.url })).statusCode, 404);
    // Signed out: 401.
    setUser(null);
    assert.equal((await app.inject({ method: "GET", url: fig.url })).statusCode, 401);
    setUser("user-1");
    assert.equal((await app.inject({ method: "GET", url: "/sophia/figures/not-a-uuid" })).statusCode, 404);
    await app.close();
  });

  it("charges 0 credits when the turn fails", async () => {
    const failed = await chatApp([new Error("upstream down")]);
    const res = await post(failed.app, "/sophia/chat/turn", { text: "Solve the integral of x^2" });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(failed.settles.length, 1);
    assert.equal(failed.settles[0]!.status, "refunded");
    assert.equal(failed.settles[0]!.actualCredits, 0);
    await failed.app.close();

    const ok = await chatApp([final("Sure.")]);
    await post(ok.app, "/sophia/chat/turn", { text: "hello there" });
    assert.equal(ok.settles[0]!.status, "settled");
    assert.ok(ok.settles[0]!.actualCredits > 0);
    await ok.app.close();
  });
});
