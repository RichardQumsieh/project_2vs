import { describe, expect, it } from "vitest";
import { SandboxError, SandboxInstance, parseMiniAppSource } from "../../frontend/lib/living/sandbox";
import { encodeMiniAppPayload, parseMiniAppPayload, validateAction, validateUiScreen, validateMiniAppDefinition } from "../../frontend/lib/living/ui-spec";
import { MiniAppSession } from "../../frontend/lib/living/mini-runtime";
import { BUILTIN_MINI_APPS, builtinMiniApp } from "../../frontend/lib/living/builtins";

const run = (src: string, fn = "main", args: unknown[] = []) => new SandboxInstance(src).call(fn, args as never);
const BT = String.fromCharCode(96);

describe("sandbox interpreter", () => {
  it("runs the supported language subset", () => {
    const src = [
      "const xs = [3, 1, 2];",
      "function main() {",
      "  let total = 0;",
      "  for (let i = 0; i < xs.length; i++) total += xs[i];",
      "  for (const x of xs) { if (x === 2) continue; total += x; }",
      "  const sorted = xs.slice().sort((a, b) => a - b);",
      "  const { a, b = 5 } = { a: 1 };",
      "  const [first, , third] = sorted;",
      "  const o = { total, sorted, sum: sorted.reduce((s, v) => s + v, 0), a, b, first, third, ...{ extra: true } };",
      "  o.label = 'n=' + o.sum + ' ' + (o.sum > 5 ? 'big' : 'small');",
      "  o.tpl = " + BT + "x$" + "{a + 1}y" + BT + ";",
      "  o.keys = Object.keys({ p: 1, q: 2 }).join('|');",
      "  o.fixed = (1 / 3).toFixed(2);",
      "  o.nullish = null ?? 'd';",
      "  o.opt = o.missing?.deep;",
      "  let w = 0; while (w < 3) w++;",
      "  o.w = w;",
      "  return o;",
      "}",
    ].join("\n");
    expect(run(src)).toEqual({ total: 10, sorted: [1, 2, 3], sum: 6, a: 1, b: 5, first: 1, third: 3, extra: true, label: "n=6 big", tpl: "x2y", keys: "p|q", fixed: "0.33", nullish: "d", w: 3 });
  });

  it("supports closures and recursion within limits", () => {
    expect(run("function fib(n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); } function main() { const add = x => y => x + y; return [fib(15), add(2)(3)]; }")).toEqual([610, 5]);
  });

  it("blocks escapes to the real JavaScript world", () => {
    const attempts = [
      "function main() { return [].constructor; }",
      "function main() { return ({}).__proto__; }",
      "function main() { const f = () => 1; return f.constructor('return process')(); }",
      "function main() { return globalThis; }",
      "function main() { return this; }",
      "function main() { return new Array(5); }",
      "function main() { return eval('1'); }",
      "function main() { return fetch('https://x.y'); }",
      "function main() { return require('fs'); }",
      "function main() { return ''['constructor']; }",
      "function main() { const k = 'const' + 'ructor'; return ''[k]; }",
      "function main() { const k = '__pro' + 'to__'; const o = {}; o[k] = 1; return o; }",
      "function main() { return Math.constructor; }",
      "function main() { Math.floor = 1; }",
      "function main() { return typeof process === 'undefined' ? process : 1; }",
    ];
    for (const src of attempts) {
      let failed = false;
      try { const out = run(src); failed = out === undefined || out === null; } catch (error) { failed = error instanceof SandboxError; }
      expect(failed, src).toBe(true);
    }
  });

  it("stops infinite loops, deep recursion and huge strings", () => {
    expect(() => run("function main() { while (true) {} }")).toThrow(/too long/);
    expect(() => run("function f() { return f(); } function main() { return f(); }")).toThrow(/recursion/);
    expect(() => run("function main() { let s = 'x'; for (let i = 0; i < 40; i++) s = s + s; return s; }")).toThrow(/too large/);
    expect(() => run("function main() { const a = []; for (let i = 0; i < 100000; i++) a.push(i); }")).toThrow(/too large|too long/);
  });

  it("reports syntax errors and unsupported features", () => {
    expect(() => parseMiniAppSource("function (")).toThrow(SandboxError);
    expect(() => parseMiniAppSource("class A {}")).toThrow(/not available/);
    expect(() => parseMiniAppSource("try { } catch (e) {}")).toThrow(/not supported/);
  });

  it("passes host functions JSON copies only", () => {
    let seen: unknown = null;
    const box = new SandboxInstance("function main() { return host.echo({ a: [1, 2], f: () => 1 }); }", { host: { host: { echo: (value) => { seen = value; return { back: true }; } } } });
    expect(box.call("main")).toEqual({ back: true });
    expect(seen).toEqual({ a: [1, 2] });
  });
});

describe("UI spec validation", () => {
  it("accepts a rich screen and drops unsafe parts", () => {
    const result = validateUiScreen({ v: 1, title: "Hi", root: { type: "stack", children: [
      { type: "text", value: "Hello\u202e", variant: "title" },
      { type: "button", label: "Go", action: { type: "navigate", to: "inbox" } },
      { type: "button", label: "Bad", action: { type: "navigate", to: "javascript:alert(1)" } },
      { type: "image", uri: "http://insecure.example/x.png", alt: "x" },
      { type: "script", value: "x" },
      { type: "tabs", tabs: [{ label: "A", children: ["plain text"] }] },
      { type: "chart", kind: "ring", data: [{ label: "a", value: 2 }] },
    ] } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const root = result.screen.root;
    expect(root.type).toBe("stack");
    if (root.type !== "stack") return;
    expect(root.children.map((child) => child.type)).toEqual(["text", "button", "tabs", "chart"]);
    expect((root.children[0] as { value: string }).value).toBe("Hello");
    expect(result.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it("rejects screens without a root and caps size", () => {
    expect(validateUiScreen(null).ok).toBe(false);
    expect(validateUiScreen({ root: { type: "nope" } }).ok).toBe(false);
    const huge = { type: "stack", children: Array.from({ length: 60 }, () => ({ type: "stack", children: Array.from({ length: 20 }, () => ({ type: "text", value: "x" })) })) };
    const result = validateUiScreen(huge);
    expect(result.ok).toBe(true);
    if (result.ok) expect(JSON.stringify(result.screen).split("\"text\"").length - 1).toBeLessThanOrEqual(400);
  });

  it("validates actions strictly", () => {
    expect(validateAction({ type: "send", text: "  hi " })).toEqual({ type: "send", text: "hi" });
    expect(validateAction({ type: "command", name: "rm -rf" })).toBeNull();
    expect(validateAction({ type: "event", name: "1bad" })).toBeNull();
  });

  it("round-trips mini-app payloads", () => {
    const app = BUILTIN_MINI_APPS[0]!;
    expect(parseMiniAppPayload(encodeMiniAppPayload(app))).toEqual(app);
    expect(parseMiniAppPayload("PM1APP:{not json")).toBeNull();
    expect(validateMiniAppDefinition({ id: "x y", name: "a", source: "1" }).ok).toBe(false);
  });
});

describe("built-in mini-apps", () => {
  it("every built-in starts and renders a valid screen", () => {
    for (const app of BUILTIN_MINI_APPS) {
      const session = new MiniAppSession(app, {}, { random: () => 0.1, now: () => 1_765_000_000_000 });
      const out = session.render();
      expect(out.error, app.id).toBeNull();
      expect(out.screen, app.id).not.toBeNull();
    }
  });

  it("bill splitter computes shares and asks to send", () => {
    const session = new MiniAppSession(builtinMiniApp("builtin-bill-splitter")!);
    expect(session.dispatch("tip", 0, { total: "30", people: "3" })).toBeNull();
    expect(JSON.stringify(session.render().screen)).toContain("10.00 JD");
    session.dispatch("share", null, {});
    expect(session.takeOutbox()).toEqual(["🧾 Bill 30.00 JD split 3 ways: 10.00 JD each"]);
  });

  it("poll creates, votes and changes a vote", () => {
    const session = new MiniAppSession(builtinMiniApp("builtin-poll")!);
    session.dispatch("create", null, { question: "Dinner?", options: "Mansaf, Pizza" });
    session.dispatch("vote", 1, {});
    session.dispatch("vote", 0, {});
    const state = session.getState() as { options: { votes: number }[]; mine: number };
    expect(state.options.map((o) => o.votes)).toEqual([1, 0]);
    expect(state.mine).toBe(0);
    expect(session.takeOutbox()).toHaveLength(2);
  });

  it("tic-tac-toe blocks a winning line and keeps scores in scoped storage", () => {
    const session = new MiniAppSession(builtinMiniApp("builtin-tic-tac-toe")!, {}, { random: () => 0 });
    session.dispatch("play", 0, {});
    session.dispatch("play", 1, {});
    const board = (session.getState() as { board: string[] }).board;
    expect(board[2]).toBe("O");
    expect(session.store.__state).toBeDefined();
  });

  it("habit tracker toggles today and survives a restart from the store", () => {
    const now = () => 1_765_000_000_000;
    const session = new MiniAppSession(builtinMiniApp("builtin-habits")!, {}, { now });
    session.dispatch("toggle", 0, {});
    session.dispatch("add", null, { habit: "Stretch" });
    const again = new MiniAppSession(builtinMiniApp("builtin-habits")!, session.store, { now });
    const state = again.getState() as { habits: { name: string; done: number[] }[] };
    expect(state.habits.map((h) => h.name)).toEqual(["Drink water", "Read 10 pages", "Stretch"]);
    expect(state.habits[0]!.done).toHaveLength(1);
  });

  it("a failing handler leaves state untouched", () => {
    const app = { v: 1 as const, id: "boom", name: "Boom", emoji: "💥", source: "function render(s) { return { type: 'text', value: String(s.n) }; } function on() { while (true) {} }", seed: { n: 1 } };
    const session = new MiniAppSession(app);
    expect(session.dispatch("x", null, {})).toMatch(/too long/);
    expect(session.getState()).toEqual({ n: 1 });
  });
});
