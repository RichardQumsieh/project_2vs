/**
 * Sandboxed symbolic worker for Sophia's math/science engine.
 *
 * Runs nerdamer (symbolic algebra, calculus, equation solving) inside a worker
 * thread so the caller can hard-kill a computation that runs too long or uses
 * too much memory. The expression language is nerdamer's own parser, never
 * JavaScript eval, and every input is checked against a strict character and
 * name allowlist before it is parsed.
 */

import { parentPort } from "node:worker_threads";
import nerdamer from "nerdamer";
import "nerdamer/calculus";
import "nerdamer/algebra";
import "nerdamer/solve";
import "nerdamer/advanced";
import "nerdamer/statistics";

/**
 * nerdamer's public types describe the return value as ParserEntity | Vector,
 * but every call here yields an Expression, which has toTeX, sub, evaluate and
 * expand. This narrow view names exactly the methods the worker uses.
 */
type NerdamerExpression = {
  toString(): string;
  toTeX(): string;
  text(option?: "decimals" | "fractions"): string;
  evaluate(scope?: Record<string, string>): NerdamerExpression;
  sub(variable: string, value: string): NerdamerExpression;
  expand(): NerdamerExpression;
};
function nd(expression: string): NerdamerExpression {
  return nerdamer(expression) as unknown as NerdamerExpression;
}

export type SymbolicOp =
  | "simplify" | "expand" | "factor" | "derivative" | "integrate" | "definite_integral"
  | "limit" | "solve" | "solve_system" | "series" | "sum" | "evaluate" | "equivalent" | "substitute" | "latex";

export type SymbolicRequest = {
  op: SymbolicOp;
  expression?: string;
  expressions?: string[];
  variable?: string;
  order?: number;
  lower?: string;
  upper?: string;
  point?: string;
  direction?: "+" | "-";
  substitutions?: Record<string, string>;
  other?: string;
};

export type SymbolicOk = {
  ok: true;
  result: string;
  latex: string | null;
  numeric: number | null;
  solutions?: string[];
  equivalent?: boolean;
  note?: string;
};
export type SymbolicResult = SymbolicOk | { ok: false; error: string };

const ALLOWED_NAMES = new Set([
  "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh",
  "sec", "csc", "cot", "asec", "acsc", "acot", "sqrt", "exp", "log", "ln", "abs", "sign",
  "factorial", "floor", "ceil", "round", "erf", "gamma", "sinc", "min", "max",
  "pi", "e", "i", "inf", "infinity",
]);

const ALLOWED_CHARS = /^[0-9a-zA-Z_+\-*/^().,=!<>\s]*$/;

/**
 * Variable names: one letter (x, t, X, v0, x_1) or a Greek letter name
 * (alpha ... omega), optionally followed by up to 3 digits or underscores
 * (theta1, omega_0). Function and constant names stay reserved.
 */
export const GREEK_NAMES = [
  "alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda",
  "mu", "nu", "xi", "omicron", "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega",
] as const;
const GREEK_ALT = GREEK_NAMES.join("|");
export const VARIABLE_NAME = new RegExp("^(?:(?:" + GREEK_ALT + ")(?:[0-9_]{0,3})|[a-zA-Z][0-9_]{0,3})$");

/** True when an identifier may be used as a variable (and is not a reserved function/constant). */
export function isAllowedVariableName(id: string): boolean {
  if (ALLOWED_NAMES.has(id.toLowerCase()) && id === id.toLowerCase()) return false;
  return VARIABLE_NAME.test(id);
}

/** Every identifier in an expression that is a variable rather than a function or constant. */
export function variablesIn(text: string): string[] {
  const ids = text.match(/[a-zA-Z_][a-zA-Z_0-9]*/g) ?? [];
  return [...new Set(ids.filter((id) => isAllowedVariableName(id)))];
}

export function checkExpression(expr: unknown, label = "expression"): string | null {
  if (typeof expr !== "string") return label + " must be text.";
  const text = expr.trim();
  if (!text) return label + " is empty.";
  if (text.length > 400) return label + " is too long (max 400 characters).";
  if (!ALLOWED_CHARS.test(text)) return label + " contains characters that are not allowed.";
  if (/\*\*/.test(text)) return "Use ^ for powers, not **.";
  const ids = text.match(/[a-zA-Z_][a-zA-Z_0-9]*/g) ?? [];
  for (const id of ids) {
    const lower = id.toLowerCase();
    if (ALLOWED_NAMES.has(lower) && id === lower) continue;
    if (VARIABLE_NAME.test(id)) continue;
    return 'Unknown name "' + id + '" in ' + label + ". Use variable names such as x, y, t, n, x1, v0 or Greek names (alpha ... omega, theta1) and standard functions.";
  }
  let depth = 0;
  for (const ch of text) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (depth < 0) return "Unbalanced parentheses in " + label + ".";
  }
  if (depth !== 0) return "Unbalanced parentheses in " + label + ".";
  return null;
}

function checkVar(v: string | undefined, fallback = "x"): string {
  const name = (v ?? fallback).trim();
  if (!VARIABLE_NAME.test(name)) throw new Error('"' + name + '" is not a valid variable name.');
  return name;
}



function tex(expr: string): string | null {
  try {
    const out = nd(expr).toTeX();
    return out && out.length < 4000 ? out : null;
  } catch {
    return null;
  }
}

function numericOf(expr: string): number | null {
  try {
    const value = nd(expr).evaluate().text("decimals");
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function ok(result: string, extra: Partial<SymbolicOk> = {}): SymbolicResult {
  return { ok: true, result, latex: tex(result), numeric: numericOf(result), ...extra };
}

function need(req: SymbolicRequest, key: "expression" | "lower" | "upper" | "point" | "other"): string {
  const value = req[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(key + " is required for " + req.op + ".");
  const problem = checkExpression(value, key);
  if (problem) throw new Error(problem);
  return value.trim();
}

/** Numerically test whether two expressions agree at many sample points. */
function numericallyEqual(a: string, b: string, samples = 60): { equal: boolean; checked: number; worst: number } {
  const vars = variablesIn(a + " " + b);
  let seed = 12345;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  let checked = 0;
  let worst = 0;
  for (let i = 0; i < samples; i += 1) {
    const scope: Record<string, string> = {};
    for (const v of vars) scope[v] = String(rand() * 6 - 3 + 0.137);
    try {
      const av = Number(nd(a).evaluate(scope as never).text("decimals"));
      const bv = Number(nd(b).evaluate(scope as never).text("decimals"));
      if (!Number.isFinite(av) || !Number.isFinite(bv)) continue;
      checked += 1;
      const diff = Math.abs(av - bv) / Math.max(1, Math.abs(av), Math.abs(bv));
      worst = Math.max(worst, diff);
    } catch {
      // skip points outside the domain
    }
  }
  return { equal: checked >= 5 && worst < 1e-9, checked, worst };
}

function solutionsToList(sols: unknown): string[] {
  const text = String(sols).trim();
  const inner = text.replace(/^[[{]/, "").replace(/[\]}]$/, "");
  if (!inner.trim()) return [];
  return inner.split(",").map((s) => s.trim()).filter(Boolean);
}

export function runSymbolic(req: SymbolicRequest): SymbolicResult {
  try {
    const expr = req.op === "solve_system" ? "" : need(req, "expression");
    const v = checkVar(req.variable);
    switch (req.op) {
      case "simplify": return ok(nd("simplify(" + expr + ")").toString());
      case "expand": return ok(nd("expand(" + expr + ")").toString());
      case "factor": return ok(nd("factor(" + expr + ")").toString());
      case "latex": return { ok: true, result: expr, latex: tex(expr), numeric: numericOf(expr) };
      case "derivative": {
        const order = Math.max(1, Math.min(6, Math.round(req.order ?? 1)));
        return ok(nd("diff(" + expr + ", " + v + ", " + order + ")").toString());
      }
      case "integrate": {
        const out = nd("integrate(" + expr + ", " + v + ")").toString();
        if (/^integrate\(/.test(out)) return { ok: false, error: "No closed-form antiderivative was found. Use numeric_integrate for a definite numeric value." };
        return ok(out, { note: "Indefinite integral: remember the constant of integration C." });
      }
      case "definite_integral": {
        const lo = need(req, "lower");
        const hi = need(req, "upper");
        const out = nd("defint(" + expr + ", " + v + ", " + lo + ", " + hi + ")").evaluate().toString();
        if (/defint\(/.test(out)) return { ok: false, error: "The definite integral could not be evaluated symbolically. Use numeric_integrate." };
        return ok(out);
      }
      case "limit": {
        const point = need(req, "point");
        const dir = req.direction === "+" || req.direction === "-" ? req.direction : "";
        const out = nd("limit(" + expr + ", " + v + ", " + point + dir + ")").toString();
        if (/limit\(/.test(out) || /inf\^-1/.test(out)) return { ok: false, error: "The limit could not be determined symbolically. Check numerically with evaluate at nearby points." };
        return ok(out);
      }
      case "solve": {
        const equation = expr.includes("=") ? expr : expr + "=0";
        const list = solutionsToList(nerdamer.solve(equation, v));
        if (list.length === 0) return { ok: false, error: "No solutions were found symbolically (there may be none, or no closed form)." };
        return { ok: true, result: list.join(", "), latex: list.map((s) => tex(s) ?? s).join(",\\; "), numeric: list.length === 1 ? numericOf(list[0]!) : null, solutions: list };
      }
      case "solve_system": {
        const eqs = req.expressions ?? [];
        if (eqs.length < 2 || eqs.length > 6) return { ok: false, error: "solve_system needs 2 to 6 equations." };
        for (const e of eqs) {
          const p = checkExpression(e, "equation");
          if (p) return { ok: false, error: p };
        }
        const sols = nerdamer.solveEquations(eqs.map((e) => e.trim())) as unknown;
        const text = String(sols);
        const pairs: string[] = [];
        const re = /([a-zA-Z][a-zA-Z_0-9]*)\s*=>\s*([^,}]+)/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text))) pairs.push(m[1] + " = " + m[2]!.trim());
        if (pairs.length === 0) return { ok: false, error: "The system could not be solved symbolically." };
        return { ok: true, result: pairs.join(", "), latex: null, numeric: null, solutions: pairs };
      }
      case "series": {
        const order = Math.max(1, Math.min(12, Math.round(req.order ?? 5)));
        const point = req.point ? need(req, "point") : "0";
        return ok(nd("taylor(" + expr + ", " + v + ", " + point + ", " + order + ")").toString());
      }
      case "sum": {
        const lo = need(req, "lower");
        const hi = need(req, "upper");
        const out = nd("sum(" + expr + ", " + v + ", " + lo + ", " + hi + ")").toString();
        if (/^sum\(/.test(out)) return { ok: false, error: "No closed form for this sum was found." };
        return ok(out);
      }
      case "evaluate":
      case "substitute": {
        let node = nd(expr);
        for (const [name, value] of Object.entries(req.substitutions ?? {})) {
          checkVar(name);
          const p = checkExpression(value, "substitution for " + name);
          if (p) return { ok: false, error: p };
          node = node.sub(name, value);
        }
        if (req.op === "substitute") return ok(nd("simplify(" + node.toString() + ")").toString());
        const evaluated = node.evaluate().text("decimals");
        const n = Number(evaluated);
        return { ok: true, result: evaluated, latex: tex(node.toString()), numeric: Number.isFinite(n) ? n : null };
      }
      case "equivalent": {
        const other = need(req, "other");
        let symbolic = false;
        try {
          symbolic = nd("simplify((" + expr + ")-(" + other + "))").toString() === "0";
          if (!symbolic) symbolic = nd("(" + expr + ")-(" + other + ")").expand().toString() === "0";
        } catch {
          symbolic = false;
        }
        const num = numericallyEqual(expr, other);
        const equivalent = symbolic || num.equal;
        return {
          ok: true,
          result: equivalent ? "equivalent" : "not equivalent",
          latex: null,
          numeric: null,
          equivalent,
          note: symbolic
            ? "Proven symbolically: the simplified difference is 0."
            : num.equal
              ? "Not proven symbolically, but they agree numerically at " + num.checked + " sample points (max relative difference " + num.worst.toExponential(2) + ")."
              : "They differ: checked " + num.checked + " sample points, max relative difference " + (Number.isFinite(num.worst) ? num.worst.toExponential(2) : "n/a") + ".",
        };
      }
      default:
        return { ok: false, error: 'Unknown symbolic operation "' + String(req.op) + '".' };
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message.slice(0, 300) : "The computation failed." };
  }
}

if (parentPort) {
  parentPort.on("message", (req: SymbolicRequest) => {
    parentPort!.postMessage(runSymbolic(req));
  });
}
