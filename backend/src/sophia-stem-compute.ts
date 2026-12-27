/**
 * Sophia's server-side computation engine for math, physics and statistics.
 *
 * - Symbolic algebra and calculus run in a worker thread (sophia-stem-worker.ts)
 *   that is hard-killed on timeout or memory blow-up.
 * - Numeric work (root finding, quadrature, ODEs, linear algebra) and statistics
 *   (descriptive stats, distributions, hypothesis tests, regression, Bayes) run
 *   here with bounded iteration counts.
 * - Units and dimensional checks use mathjs units.
 *
 * Every result is either a real computed value or an honest error. Nothing is
 * guessed.
 */

import { Worker } from "node:worker_threads";
import { existsSync } from "node:fs";
import * as math from "mathjs";
import { checkExpression, type SymbolicOp, type SymbolicRequest, type SymbolicResult } from "./sophia-stem-worker.js";

export const SYMBOLIC_TIMEOUT_MS = 6_000;

function workerTarget(): { url: URL; execArgv?: string[] } {
  const js = new URL("./sophia-stem-worker.js", import.meta.url);
  if (existsSync(js)) return { url: js };
  return { url: new URL("./sophia-stem-worker.ts", import.meta.url), execArgv: ["--import", "tsx"] };
}

export function runSymbolicSandboxed(req: SymbolicRequest, timeoutMs = SYMBOLIC_TIMEOUT_MS): Promise<SymbolicResult> {
  return new Promise((resolve) => {
    let settled = false;
    const target = workerTarget();
    let worker: Worker;
    try {
      worker = new Worker(target.url, {
        ...(target.execArgv ? { execArgv: target.execArgv } : {}),
        resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 64 },
      });
    } catch (error) {
      resolve({ ok: false, error: "The computation sandbox could not start: " + (error instanceof Error ? error.message : String(error)) });
      return;
    }
    const finish = (result: SymbolicResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, error: "The computation took too long and was stopped after " + timeoutMs / 1000 + " s." }), timeoutMs);
    worker.on("message", (msg: SymbolicResult) => finish(msg));
    worker.on("error", (error) => finish({ ok: false, error: "The computation failed: " + error.message.slice(0, 200) }));
    worker.on("exit", (code) => {
      if (!settled) finish({ ok: false, error: "The computation stopped unexpectedly (exit " + code + ")." });
    });
    worker.postMessage(req);
  });
}

// ---------------------------------------------------------------- expressions

type Fn = (scope: Record<string, number>) => number;

const compiledCache = new Map<string, math.EvalFunction>();

/** Compile a numeric expression safely (mathjs parser, no eval of JS). */
export function compileNumeric(expression: string): Fn {
  const problem = checkExpression(expression);
  if (problem) throw new Error(problem);
  let compiled = compiledCache.get(expression);
  if (!compiled) {
    compiled = math.parse(expression.replace(/\bln\(/g, "log(")).compile();
    if (compiledCache.size > 500) compiledCache.clear();
    compiledCache.set(expression, compiled);
  }
  return (scope) => {
    const value = compiled!.evaluate({ ...scope });
    if (typeof value === "number") return value;
    if (value && typeof value === "object" && "re" in (value as Record<string, unknown>)) {
      const c = value as { re: number; im: number };
      return Math.abs(c.im) < 1e-12 ? c.re : Number.NaN;
    }
    const n = Number(value);
    return n;
  };
}

function finiteNumbers(values: unknown, label: string, min = 1, max = 5000): number[] {
  if (!Array.isArray(values)) throw new Error(label + " must be a list of numbers.");
  if (values.length < min) throw new Error(label + " needs at least " + min + " values.");
  if (values.length > max) throw new Error(label + " is too long (max " + max + " values).");
  return values.map((v) => {
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) throw new Error(label + " contains a value that is not a finite number.");
    return n;
  });
}

// ---------------------------------------------------------------- numeric methods

export function numericIntegrate(f: (x: number) => number, a: number, b: number, panels = 2000): number {
  // Composite Simpson with a fixed, bounded panel count.
  const n = Math.max(2, Math.min(200_000, panels % 2 === 0 ? panels : panels + 1));
  const h = (b - a) / n;
  let sum = f(a) + f(b);
  for (let i = 1; i < n; i += 1) {
    const y = f(a + i * h);
    if (!Number.isFinite(y)) continue; // skip singularities at isolated points
    sum += (i % 2 === 0 ? 2 : 4) * y;
  }
  return (h / 3) * sum;
}

export function findRoots(f: (x: number) => number, a: number, b: number, samples = 2000): number[] {
  const roots: number[] = [];
  const push = (r: number) => {
    if (!roots.some((x) => Math.abs(x - r) < 1e-7 * Math.max(1, Math.abs(r)))) roots.push(r);
  };
  let x0 = a;
  let y0 = f(a);
  for (let i = 1; i <= samples; i += 1) {
    const x1 = a + ((b - a) * i) / samples;
    const y1 = f(x1);
    if (y0 === 0) push(x0);
    if (Number.isFinite(y0) && Number.isFinite(y1) && y0 * y1 < 0) {
      let lo = x0;
      let hi = x1;
      let flo = y0;
      for (let k = 0; k < 200; k += 1) {
        const mid = (lo + hi) / 2;
        const fm = f(mid);
        if (fm === 0 || hi - lo < 1e-14 * Math.max(1, Math.abs(mid))) { lo = hi = mid; break; }
        if (flo * fm < 0) hi = mid;
        else { lo = mid; flo = fm; }
      }
      push((lo + hi) / 2);
    }
    x0 = x1;
    y0 = y1;
  }
  if (y0 === 0) push(x0);
  return roots;
}

/** Classic RK4 for systems y' = f(t, y). Returns sampled trajectory. */
export function rk4(
  f: (t: number, y: number[]) => number[],
  y0: number[],
  t0: number,
  t1: number,
  steps: number,
  samples: number,
): { t: number[]; y: number[][] } {
  const n = Math.max(10, Math.min(200_000, Math.round(steps)));
  const h = (t1 - t0) / n;
  const every = Math.max(1, Math.floor(n / Math.max(1, samples)));
  let t = t0;
  let y = [...y0];
  const ts = [t];
  const ys = [[...y]];
  const add = (a: number[], b: number[], s: number) => a.map((v, i) => v + s * b[i]!);
  for (let i = 1; i <= n; i += 1) {
    const k1 = f(t, y);
    const k2 = f(t + h / 2, add(y, k1, h / 2));
    const k3 = f(t + h / 2, add(y, k2, h / 2));
    const k4 = f(t + h, add(y, k3, h));
    y = y.map((v, j) => v + (h / 6) * (k1[j]! + 2 * k2[j]! + 2 * k3[j]! + k4[j]!));
    t = t0 + i * h;
    if (!y.every(Number.isFinite)) throw new Error("The ODE integration diverged (non-finite values). Check the equations and initial conditions.");
    if (i % every === 0 || i === n) {
      ts.push(t);
      ys.push([...y]);
    }
  }
  return { t: ts, y: ys };
}

// ---------------------------------------------------------------- special functions

export function logGamma(x: number): number {
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const z = x - 1;
  let a = c[0]!;
  const t = z + 7.5;
  for (let i = 1; i < 9; i += 1) a += c[i]! / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

function betacf(a: number, b: number, x: number): number {
  const MAXIT = 300;
  const EPS = 3e-14;
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** Regularized incomplete beta I_x(a, b). */
export function regIncBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

function gammaPSeries(a: number, x: number): number {
  let ap = a;
  let sum = 1 / a;
  let del = sum;
  for (let n = 0; n < 1000; n += 1) {
    ap += 1;
    del *= x / ap;
    sum += del;
    if (Math.abs(del) < Math.abs(sum) * 3e-15) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
}

function gammaQContinued(a: number, x: number): number {
  const FPMIN = 1e-300;
  let b = x + 1 - a;
  let c = 1 / FPMIN;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-15) break;
  }
  return Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
}

/** Regularized lower incomplete gamma P(a, x). */
export function regGammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  return x < a + 1 ? gammaPSeries(a, x) : 1 - gammaQContinued(a, x);
}

export const distributions = {
  normalCdf(x: number, mu = 0, sigma = 1) {
    if (!(sigma > 0)) throw new Error("sigma must be positive.");
    return 0.5 * (1 + math.erf((x - mu) / (sigma * Math.SQRT2)) as number);
  },
  normalPdf(x: number, mu = 0, sigma = 1) {
    if (!(sigma > 0)) throw new Error("sigma must be positive.");
    return Math.exp(-0.5 * ((x - mu) / sigma) ** 2) / (sigma * Math.sqrt(2 * Math.PI));
  },
  normalQuantile(p: number, mu = 0, sigma = 1) {
    if (!(p > 0 && p < 1)) throw new Error("p must be between 0 and 1.");
    // Acklam's approximation refined by one Halley step.
    const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
    const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
    const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
    const pl = 0.02425;
    let q: number;
    let r: number;
    if (p < pl) {
      q = Math.sqrt(-2 * Math.log(p));
      q = (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
    } else if (p <= 1 - pl) {
      q = p - 0.5;
      r = q * q;
      q = ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
    } else {
      q = Math.sqrt(-2 * Math.log(1 - p));
      q = -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
    }
    const e = this.normalCdf(q) - p;
    const u = e * Math.sqrt(2 * Math.PI) * Math.exp((q * q) / 2);
    q = q - u / (1 + (q * u) / 2);
    return mu + sigma * q;
  },
  tCdf(t: number, df: number) {
    if (!(df > 0)) throw new Error("Degrees of freedom must be positive.");
    const x = df / (df + t * t);
    const ib = 0.5 * regIncBeta(x, df / 2, 0.5);
    return t >= 0 ? 1 - ib : ib;
  },
  chi2Cdf(x: number, df: number) {
    if (!(df > 0)) throw new Error("Degrees of freedom must be positive.");
    return x <= 0 ? 0 : regGammaP(df / 2, x / 2);
  },
  fCdf(x: number, d1: number, d2: number) {
    if (!(d1 > 0 && d2 > 0)) throw new Error("Degrees of freedom must be positive.");
    if (x <= 0) return 0;
    return regIncBeta((d1 * x) / (d1 * x + d2), d1 / 2, d2 / 2);
  },
  binomialPmf(k: number, n: number, p: number) {
    if (k < 0 || k > n) return 0;
    return Math.exp(logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1) + k * Math.log(p) + (n - k) * Math.log(1 - p));
  },
  binomialCdf(k: number, n: number, p: number) {
    if (p <= 0) return 1;
    if (p >= 1) return k >= n ? 1 : 0;
    if (k < 0) return 0;
    if (k >= n) return 1;
    return regIncBeta(1 - p, n - Math.floor(k), Math.floor(k) + 1);
  },
  poissonPmf(k: number, lambda: number) {
    if (k < 0 || !(lambda > 0)) return 0;
    return Math.exp(k * Math.log(lambda) - lambda - logGamma(k + 1));
  },
  poissonCdf(k: number, lambda: number) {
    if (k < 0) return 0;
    if (!(lambda > 0)) throw new Error("lambda must be positive.");
    return 1 - regGammaP(Math.floor(k) + 1, lambda);
  },
};

function invertCdf(cdf: (x: number) => number, p: number, lo: number, hi: number): number {
  if (!(p > 0 && p < 1)) throw new Error("p must be between 0 and 1.");
  let a = lo;
  let b = hi;
  for (let i = 0; i < 200 && cdf(b) < p; i += 1) b *= 2;
  for (let i = 0; i < 300; i += 1) {
    const mid = (a + b) / 2;
    if (cdf(mid) < p) a = mid;
    else b = mid;
  }
  return (a + b) / 2;
}

// ---------------------------------------------------------------- statistics

const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
const variance = (xs: number[], ddof = 1) => {
  const m = mean(xs);
  return xs.reduce((s, v) => s + (v - m) ** 2, 0) / (xs.length - ddof);
};

export function describeData(xs: number[]) {
  const sorted = [...xs].sort((a, b) => a - b);
  const q = (p: number) => {
    const idx = (sorted.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
  };
  const m = mean(xs);
  const sd = xs.length > 1 ? Math.sqrt(variance(xs)) : 0;
  const skew = xs.length > 2 && sd > 0 ? xs.reduce((s, v) => s + ((v - m) / sd) ** 3, 0) * xs.length / ((xs.length - 1) * (xs.length - 2)) : null;
  return {
    n: xs.length, mean: m, median: q(0.5), sd, variance: xs.length > 1 ? variance(xs) : 0,
    min: sorted[0]!, q1: q(0.25), q3: q(0.75), max: sorted[sorted.length - 1]!,
    iqr: q(0.75) - q(0.25), skewness: skew,
    sem: xs.length > 1 ? sd / Math.sqrt(xs.length) : null,
  };
}

function tQuantile(p: number, df: number) {
  // symmetric; p > 0.5
  return invertCdf((x) => distributions.tCdf(x, df), p, 0, 10);
}

export function tTestOneSample(xs: number[], mu0: number, alpha = 0.05) {
  if (xs.length < 2) throw new Error("A t-test needs at least 2 observations.");
  const m = mean(xs);
  const se = Math.sqrt(variance(xs) / xs.length);
  const t = (m - mu0) / se;
  const df = xs.length - 1;
  const p = 2 * (1 - distributions.tCdf(Math.abs(t), df));
  const crit = tQuantile(1 - alpha / 2, df);
  return { test: "one-sample t-test", n: xs.length, mean: m, hypothesized_mean: mu0, t, df, p_value: p, alpha, reject_null: p < alpha, ci: [m - crit * se, m + crit * se], ci_level: 1 - alpha };
}

export function tTestTwoSample(a: number[], b: number[], welch = true, alpha = 0.05) {
  if (a.length < 2 || b.length < 2) throw new Error("A two-sample t-test needs at least 2 observations in each group.");
  const ma = mean(a);
  const mb = mean(b);
  const va = variance(a);
  const vb = variance(b);
  let t: number;
  let df: number;
  let se: number;
  if (welch) {
    se = Math.sqrt(va / a.length + vb / b.length);
    t = (ma - mb) / se;
    df = (va / a.length + vb / b.length) ** 2 / ((va / a.length) ** 2 / (a.length - 1) + (vb / b.length) ** 2 / (b.length - 1));
  } else {
    const sp = ((a.length - 1) * va + (b.length - 1) * vb) / (a.length + b.length - 2);
    se = Math.sqrt(sp * (1 / a.length + 1 / b.length));
    t = (ma - mb) / se;
    df = a.length + b.length - 2;
  }
  const p = 2 * (1 - distributions.tCdf(Math.abs(t), df));
  const crit = tQuantile(1 - alpha / 2, df);
  return { test: welch ? "Welch two-sample t-test" : "pooled two-sample t-test", mean_a: ma, mean_b: mb, difference: ma - mb, t, df, p_value: p, alpha, reject_null: p < alpha, ci_difference: [ma - mb - crit * se, ma - mb + crit * se], ci_level: 1 - alpha };
}

export function tTestPaired(a: number[], b: number[], alpha = 0.05) {
  if (a.length !== b.length) throw new Error("Paired samples must have the same length.");
  const res = tTestOneSample(a.map((v, i) => v - b[i]!), 0, alpha);
  return { ...res, test: "paired t-test" };
}

export function chiSquareGoodness(observed: number[], expected?: number[]) {
  if (observed.length < 2) throw new Error("Chi-square needs at least 2 categories.");
  const total = observed.reduce((s, v) => s + v, 0);
  const exp = expected ?? observed.map(() => total / observed.length);
  if (exp.length !== observed.length) throw new Error("observed and expected must have the same length.");
  if (exp.some((e) => e <= 0)) throw new Error("Expected counts must be positive.");
  const chi2 = observed.reduce((s, o, i) => s + (o - exp[i]!) ** 2 / exp[i]!, 0);
  const df = observed.length - 1;
  const p = 1 - distributions.chi2Cdf(chi2, df);
  return { test: "chi-square goodness of fit", chi2, df, p_value: p, expected: exp, warning: exp.some((e) => e < 5) ? "Some expected counts are below 5; the chi-square approximation may be poor." : null };
}

export function chiSquareIndependence(table: number[][]) {
  if (table.length < 2 || table.some((row) => row.length < 2)) throw new Error("A contingency table needs at least 2 rows and 2 columns.");
  const cols = table[0]!.length;
  if (table.some((row) => row.length !== cols)) throw new Error("All rows must have the same number of columns.");
  const rowSums = table.map((row) => row.reduce((s, v) => s + v, 0));
  const colSums = Array.from({ length: cols }, (_, j) => table.reduce((s, row) => s + row[j]!, 0));
  const total = rowSums.reduce((s, v) => s + v, 0);
  let chi2 = 0;
  let small = false;
  const expected: number[][] = [];
  for (let i = 0; i < table.length; i += 1) {
    expected.push([]);
    for (let j = 0; j < cols; j += 1) {
      const e = (rowSums[i]! * colSums[j]!) / total;
      expected[i]!.push(e);
      if (e < 5) small = true;
      chi2 += (table[i]![j]! - e) ** 2 / e;
    }
  }
  const df = (table.length - 1) * (cols - 1);
  return { test: "chi-square test of independence", chi2, df, p_value: 1 - distributions.chi2Cdf(chi2, df), expected, cramers_v: Math.sqrt(chi2 / (total * Math.min(table.length - 1, cols - 1))), warning: small ? "Some expected counts are below 5; the chi-square approximation may be poor." : null };
}

export function linearRegression(x: number[], y: number[], alpha = 0.05) {
  if (x.length !== y.length) throw new Error("x and y must have the same length.");
  if (x.length < 3) throw new Error("Regression needs at least 3 points.");
  const mx = mean(x);
  const my = mean(y);
  const sxx = x.reduce((s, v) => s + (v - mx) ** 2, 0);
  if (sxx === 0) throw new Error("All x values are identical; the slope is undefined.");
  const sxy = x.reduce((s, v, i) => s + (v - mx) * (y[i]! - my), 0);
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const fitted = x.map((v) => intercept + slope * v);
  const residuals = y.map((v, i) => v - fitted[i]!);
  const sse = residuals.reduce((s, r) => s + r * r, 0);
  const sst = y.reduce((s, v) => s + (v - my) ** 2, 0);
  const df = x.length - 2;
  const s = Math.sqrt(sse / df);
  const seSlope = s / Math.sqrt(sxx);
  const seIntercept = s * Math.sqrt(1 / x.length + (mx * mx) / sxx);
  const tSlope = slope / seSlope;
  const pSlope = 2 * (1 - distributions.tCdf(Math.abs(tSlope), df));
  const crit = tQuantile(1 - alpha / 2, df);
  const r = sxy / Math.sqrt(sxx * y.reduce((s, v) => s + (v - my) ** 2, 0));
  return {
    n: x.length, slope, intercept, r, r_squared: sst > 0 ? 1 - sse / sst : 1, adj_r_squared: sst > 0 ? 1 - ((sse / df) / (sst / (x.length - 1))) : 1,
    residual_sd: s, se_slope: seSlope, se_intercept: seIntercept, t_slope: tSlope, df, p_value_slope: pSlope,
    ci_slope: [slope - crit * seSlope, slope + crit * seSlope], ci_level: 1 - alpha,
    fitted, residuals,
  };
}

/** Ordinary least squares with several predictors (adds an intercept). */
export function multipleRegression(columns: number[][], y: number[]) {
  const n = y.length;
  const k = columns.length;
  if (k < 1 || k > 10) throw new Error("Use 1 to 10 predictors.");
  if (columns.some((c) => c.length !== n)) throw new Error("Each predictor must have the same length as y.");
  if (n < k + 2) throw new Error("Not enough observations for this many predictors.");
  const X = y.map((_, i) => [1, ...columns.map((c) => c[i]!)]);
  const Xt = math.transpose(X) as number[][];
  const XtX = math.multiply(Xt, X) as number[][];
  let inv: number[][];
  try {
    inv = math.inv(XtX) as number[][];
  } catch {
    throw new Error("The predictors are collinear; the regression is not identifiable.");
  }
  const beta = math.multiply(inv, math.multiply(Xt, y)) as number[];
  const fitted = X.map((row) => row.reduce((s, v, j) => s + v * beta[j]!, 0));
  const residuals = y.map((v, i) => v - fitted[i]!);
  const sse = residuals.reduce((s, r) => s + r * r, 0);
  const my = mean(y);
  const sst = y.reduce((s, v) => s + (v - my) ** 2, 0);
  const df = n - k - 1;
  const sigma2 = sse / df;
  const se = beta.map((_, j) => Math.sqrt(sigma2 * inv[j]![j]!));
  const pvals = beta.map((bcoef, j) => 2 * (1 - distributions.tCdf(Math.abs(bcoef / se[j]!), df)));
  return { n, coefficients: beta, labels: ["intercept", ...columns.map((_, i) => "x" + (i + 1))], std_errors: se, p_values: pvals, r_squared: sst > 0 ? 1 - sse / sst : 1, df, residual_sd: Math.sqrt(sigma2) };
}

export function correlation(x: number[], y: number[]) {
  if (x.length !== y.length || x.length < 3) throw new Error("Correlation needs two lists of the same length (at least 3).");
  const mx = mean(x);
  const my = mean(y);
  const sxy = x.reduce((s, v, i) => s + (v - mx) * (y[i]! - my), 0);
  const r = sxy / Math.sqrt(x.reduce((s, v) => s + (v - mx) ** 2, 0) * y.reduce((s, v) => s + (v - my) ** 2, 0));
  const df = x.length - 2;
  const t = r * Math.sqrt(df / Math.max(1e-300, 1 - r * r));
  const p = Math.abs(r) >= 1 ? 0 : 2 * (1 - distributions.tCdf(Math.abs(t), df));
  const z = Math.atanh(Math.max(-0.999999999, Math.min(0.999999999, r)));
  const zc = distributions.normalQuantile(0.975);
  const se = 1 / Math.sqrt(x.length - 3);
  return { n: x.length, pearson_r: r, t, df, p_value: p, ci_95: x.length > 3 ? [Math.tanh(z - zc * se), Math.tanh(z + zc * se)] : null };
}

export function proportionTest(successes: number, n: number, p0: number) {
  if (!(n > 0) || successes < 0 || successes > n) throw new Error("Need 0 <= successes <= n and n > 0.");
  if (!(p0 > 0 && p0 < 1)) throw new Error("p0 must be between 0 and 1.");
  const phat = successes / n;
  const z = (phat - p0) / Math.sqrt((p0 * (1 - p0)) / n);
  const p = 2 * (1 - distributions.normalCdf(Math.abs(z)));
  const zc = distributions.normalQuantile(0.975);
  const denom = 1 + (zc * zc) / n;
  const centre = (phat + (zc * zc) / (2 * n)) / denom;
  const half = (zc * Math.sqrt((phat * (1 - phat)) / n + (zc * zc) / (4 * n * n))) / denom;
  return { test: "one-proportion z-test", proportion: phat, z, p_value: p, wilson_ci_95: [centre - half, centre + half] };
}

// ---------------------------------------------------------------- Bayes

export type BayesHypothesis = { name: string; prior: number; likelihood: number };

export function bayesDiscrete(hypotheses: BayesHypothesis[]) {
  if (hypotheses.length < 2 || hypotheses.length > 50) throw new Error("Give 2 to 50 hypotheses.");
  for (const h of hypotheses) {
    if (!(h.prior >= 0) || !(h.likelihood >= 0) || !Number.isFinite(h.prior) || !Number.isFinite(h.likelihood)) throw new Error("Priors and likelihoods must be finite and non-negative.");
  }
  const priorSum = hypotheses.reduce((s, h) => s + h.prior, 0);
  if (!(priorSum > 0)) throw new Error("Priors must sum to more than 0.");
  const evidence = hypotheses.reduce((s, h) => s + (h.prior / priorSum) * h.likelihood, 0);
  if (!(evidence > 0)) throw new Error("The evidence has probability 0 under every hypothesis; the posterior is undefined.");
  return {
    evidence,
    posterior: hypotheses.map((h) => ({ name: h.name, prior: h.prior / priorSum, likelihood: h.likelihood, posterior: ((h.prior / priorSum) * h.likelihood) / evidence })),
  };
}

/** Conjugate Bayesian updates with exact posterior summaries and credible intervals. */
export function bayesConjugate(input: { model: "beta_binomial" | "normal_known_variance" | "gamma_poisson"; params: Record<string, number> }) {
  const p = input.params;
  const num = (k: string, fallback?: number) => {
    const v = p[k] ?? fallback;
    if (v === undefined || !Number.isFinite(v)) throw new Error("Missing parameter " + k + ".");
    return v;
  };
  if (input.model === "beta_binomial") {
    const a0 = num("prior_alpha", 1);
    const b0 = num("prior_beta", 1);
    const s = num("successes");
    const n = num("trials");
    if (!(a0 > 0 && b0 > 0) || s < 0 || n < s) throw new Error("Need prior_alpha > 0, prior_beta > 0 and 0 <= successes <= trials.");
    const a = a0 + s;
    const b = b0 + n - s;
    const cdf = (x: number) => regIncBeta(x, a, b);
    const q = (prob: number) => invertCdf(cdf, prob, 0, 1);
    return { model: "Beta-Binomial", posterior: "Beta(" + a + ", " + b + ")", posterior_alpha: a, posterior_beta: b, posterior_mean: a / (a + b), posterior_mode: a > 1 && b > 1 ? (a - 1) / (a + b - 2) : null, posterior_sd: Math.sqrt((a * b) / ((a + b) ** 2 * (a + b + 1))), credible_interval_95: [q(0.025), q(0.975)], map_note: a > 1 && b > 1 ? null : "The posterior mode is at a boundary." };
  }
  if (input.model === "normal_known_variance") {
    const mu0 = num("prior_mean");
    const s0 = num("prior_sd");
    const sigma = num("known_sd");
    const data = (input.params as Record<string, unknown>).data;
    const xs = finiteNumbers(data, "data");
    if (!(s0 > 0 && sigma > 0)) throw new Error("prior_sd and known_sd must be positive.");
    const n = xs.length;
    const prec = 1 / s0 ** 2 + n / sigma ** 2;
    const mu = (mu0 / s0 ** 2 + xs.reduce((s, v) => s + v, 0) / sigma ** 2) / prec;
    const sd = Math.sqrt(1 / prec);
    const z = distributions.normalQuantile(0.975);
    return { model: "Normal-Normal (known variance)", posterior_mean: mu, posterior_sd: sd, credible_interval_95: [mu - z * sd, mu + z * sd], n };
  }
  if (input.model === "gamma_poisson") {
    const a0 = num("prior_shape");
    const b0 = num("prior_rate");
    const xs = finiteNumbers((input.params as Record<string, unknown>).data, "data", 0);
    if (!(a0 > 0 && b0 > 0)) throw new Error("prior_shape and prior_rate must be positive.");
    const a = a0 + xs.reduce((s, v) => s + v, 0);
    const b = b0 + xs.length;
    // Equal-tailed interval by bisection on the gamma CDF.
    const cdf = (x: number) => regGammaP(a, b * x);
    return { model: "Gamma-Poisson", posterior: "Gamma(shape " + a + ", rate " + b + ")", posterior_mean: a / b, credible_interval_95: [invertCdf(cdf, 0.025, 0, Math.max(1, a / b)), invertCdf(cdf, 0.975, 0, Math.max(1, a / b))] };
  }
  throw new Error("Unknown Bayesian model.");
}

// ---------------------------------------------------------------- units

export function convertUnits(value: number, from: string, to: string) {
  if (!Number.isFinite(value)) throw new Error("value must be a finite number.");
  const clean = (u: string) => {
    if (typeof u !== "string" || !u.trim() || u.length > 60 || !/^[a-zA-Z0-9*/^()\s.\u00b5\u03bc-]+$/.test(u)) throw new Error("Invalid unit.");
    return u.trim();
  };
  try {
    const result = math.unit(value, clean(from)).toNumber(clean(to));
    return { value, from, to, result };
  } catch (error) {
    throw new Error("Cannot convert " + from + " to " + to + ": " + (error instanceof Error ? error.message.slice(0, 160) : "incompatible units"));
  }
}

export function checkDimensions(expression: string) {
  if (typeof expression !== "string" || expression.length > 300) throw new Error("Invalid expression.");
  try {
    const value = math.evaluate(expression) as unknown;
    if (value && typeof value === "object" && "units" in (value as Record<string, unknown>)) {
      const u = value as { toString(): string; formatUnits(): string; toSI(): { toString(): string } };
      const units = (value as { units: Array<{ unit: { dimensions: Record<string, number> } }> }).units;
      const dims: Record<string, number> = {};
      for (const entry of units) for (const [d, p] of Object.entries(entry.unit.dimensions)) dims[d] = (dims[d] ?? 0) + p;
      return { value: u.toString(), si: u.toSI().toString(), dimensions: dims };
    }
    return { value: String(value), si: String(value), dimensions: {} };
  } catch (error) {
    throw new Error("Unit check failed: " + (error instanceof Error ? error.message.slice(0, 200) : "invalid expression"));
  }
}

// ---------------------------------------------------------------- dispatcher

export const COMPUTE_OPERATIONS = [
  "simplify", "expand", "factor", "derivative", "integrate", "definite_integral", "limit", "solve", "solve_system",
  "series", "sum", "evaluate", "equivalent", "substitute", "latex",
  "numeric_integrate", "numeric_roots", "ode_solve",
  "describe", "t_test_one", "t_test_two", "t_test_paired", "chi_square_goodness", "chi_square_independence",
  "linear_regression", "multiple_regression", "correlation", "proportion_test",
  "distribution", "bayes_discrete", "bayes_conjugate",
  "convert_units", "check_dimensions",
] as const;
export type ComputeOperation = (typeof COMPUTE_OPERATIONS)[number];

export type ComputeRequest = Record<string, unknown> & { operation: string };
export type ComputeResponse = { ok: true; operation: string; engine: string; [key: string]: unknown } | { ok: false; operation: string; error: string };

const SYMBOLIC = new Set<string>(["simplify", "expand", "factor", "derivative", "integrate", "definite_integral", "limit", "solve", "solve_system", "series", "sum", "evaluate", "equivalent", "substitute", "latex"]);

const str = (v: unknown) => (typeof v === "number" ? String(v) : typeof v === "string" ? v : undefined);
const numOr = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && Number.isFinite(Number(v)) ? Number(v) : fallback);
const reqNum = (v: unknown, label: string) => {
  const n = numOr(v, Number.NaN);
  if (!Number.isFinite(n)) throw new Error(label + " must be a number.");
  return n;
};

export async function compute(req: ComputeRequest): Promise<ComputeResponse> {
  const op = String(req.operation ?? "");
  try {
    if (SYMBOLIC.has(op)) {
      const sreq: SymbolicRequest = {
        op: op as SymbolicOp,
        expression: str(req.expression),
        expressions: Array.isArray(req.expressions) ? req.expressions.map(String) : undefined,
        variable: str(req.variable),
        order: typeof req.order === "number" ? req.order : undefined,
        lower: str(req.lower),
        upper: str(req.upper),
        point: str(req.point),
        direction: req.direction === "+" || req.direction === "-" ? req.direction : undefined,
        substitutions: req.substitutions && typeof req.substitutions === "object" ? Object.fromEntries(Object.entries(req.substitutions as Record<string, unknown>).map(([k, v]) => [k, String(v)])) : undefined,
        other: str(req.other),
      };
      const res = await runSymbolicSandboxed(sreq);
      return res.ok ? { ...res, operation: op, engine: "nerdamer (sandboxed worker)" } : { ok: false, operation: op, error: res.error };
    }
    switch (op) {
      case "numeric_integrate": {
        const f = compileNumeric(String(req.expression ?? ""));
        const v = str(req.variable) ?? "x";
        const a = boundValue(req.lower);
        const b = boundValue(req.upper);
        // Handle infinite bounds with a substitution x = t/(1-t^2)... use tanh mapping.
        let value: number;
        if (!Number.isFinite(a) || !Number.isFinite(b)) {
          const g = (u: number) => {
            // u in (-1, 1) mapped to the requested range
            let x: number;
            let dx: number;
            if (!Number.isFinite(a) && !Number.isFinite(b)) {
              x = u / (1 - u * u);
              dx = (1 + u * u) / (1 - u * u) ** 2;
            } else if (!Number.isFinite(b)) {
              x = a + u / (1 - u);
              dx = 1 / (1 - u) ** 2;
            } else {
              x = b - u / (1 - u);
              dx = 1 / (1 - u) ** 2;
            }
            const y = f({ [v]: x });
            return Number.isFinite(y) ? y * dx : 0;
          };
          value = numericIntegrate(g, -1 + 1e-12, 1 - 1e-12, 20000);
        } else {
          value = numericIntegrate((x) => f({ [v]: x }), a, b, 20000);
        }
        if (!Number.isFinite(value)) throw new Error("The numeric integral did not converge to a finite value.");
        return { ok: true, operation: op, engine: "composite Simpson", result: value };
      }
      case "numeric_roots": {
        const f = compileNumeric(String(req.expression ?? ""));
        const v = str(req.variable) ?? "x";
        const a = reqNum(numOr(req.lower, -50), "lower");
        const b = reqNum(numOr(req.upper, 50), "upper");
        const roots = findRoots((x) => f({ [v]: x }), a, b);
        return { ok: true, operation: op, engine: "bisection scan", roots, note: "Real roots in [" + a + ", " + b + "] where the function changes sign (tangential roots may be missed)." };
      }
      case "ode_solve": {
        const eqs = Array.isArray(req.equations) ? req.equations.map(String) : [String(req.expression ?? "")];
        const vars = Array.isArray(req.variables) ? req.variables.map(String) : ["y"];
        if (eqs.length !== vars.length || eqs.length > 6) throw new Error("Give one equation per state variable (max 6).");
        const fns = eqs.map((e) => compileNumeric(e));
        const y0 = finiteNumbers(req.initial, "initial", eqs.length, eqs.length);
        const t0 = numOr(req.lower, 0);
        const t1 = reqNum(req.upper, "upper");
        const params: Record<string, number> = {};
        if (req.parameters && typeof req.parameters === "object") for (const [k, val] of Object.entries(req.parameters as Record<string, unknown>)) params[k] = reqNum(val, "parameter " + k);
        const indep = str(req.variable) ?? "t";
        const traj = rk4((t, y) => {
          const scope: Record<string, number> = { ...params, [indep]: t };
          vars.forEach((name, i) => { scope[name] = y[i]!; });
          return fns.map((fn) => fn(scope));
        }, y0, t0, t1, numOr(req.steps, 4000), Math.min(400, numOr(req.samples, 200)));
        const last = traj.y[traj.y.length - 1]!;
        return { ok: true, operation: op, engine: "RK4", variables: vars, final: Object.fromEntries(vars.map((name, i) => [name, last[i]!])), t: traj.t, trajectory: traj.y };
      }
      case "describe": return { ok: true, operation: op, engine: "statistics", ...describeData(finiteNumbers(req.data, "data", 1)) };
      case "t_test_one": return { ok: true, operation: op, engine: "statistics", ...tTestOneSample(finiteNumbers(req.data, "data", 2), reqNum(req.mu0 ?? 0, "mu0"), numOr(req.alpha, 0.05)) };
      case "t_test_two": return { ok: true, operation: op, engine: "statistics", ...tTestTwoSample(finiteNumbers(req.data, "data", 2), finiteNumbers(req.data2, "data2", 2), req.welch !== false, numOr(req.alpha, 0.05)) };
      case "t_test_paired": return { ok: true, operation: op, engine: "statistics", ...tTestPaired(finiteNumbers(req.data, "data", 2), finiteNumbers(req.data2, "data2", 2), numOr(req.alpha, 0.05)) };
      case "chi_square_goodness": return { ok: true, operation: op, engine: "statistics", ...chiSquareGoodness(finiteNumbers(req.data, "data", 2), Array.isArray(req.expected) ? finiteNumbers(req.expected, "expected", 2) : undefined) };
      case "chi_square_independence": {
        if (!Array.isArray(req.table)) throw new Error("table must be a list of rows.");
        return { ok: true, operation: op, engine: "statistics", ...chiSquareIndependence((req.table as unknown[]).map((row, i) => finiteNumbers(row, "row " + i, 2))) };
      }
      case "linear_regression": return { ok: true, operation: op, engine: "statistics", ...linearRegression(finiteNumbers(req.data, "data (x)", 3), finiteNumbers(req.data2, "data2 (y)", 3), numOr(req.alpha, 0.05)) };
      case "multiple_regression": {
        if (!Array.isArray(req.predictors)) throw new Error("predictors must be a list of columns.");
        return { ok: true, operation: op, engine: "statistics", ...multipleRegression((req.predictors as unknown[]).map((c, i) => finiteNumbers(c, "predictor " + (i + 1), 3)), finiteNumbers(req.data2 ?? req.data, "y", 3)) };
      }
      case "correlation": return { ok: true, operation: op, engine: "statistics", ...correlation(finiteNumbers(req.data, "data", 3), finiteNumbers(req.data2, "data2", 3)) };
      case "proportion_test": return { ok: true, operation: op, engine: "statistics", ...proportionTest(reqNum(req.successes, "successes"), reqNum(req.trials, "trials"), reqNum(req.p0, "p0")) };
      case "distribution": {
        const name = String(req.distribution ?? "");
        const kind = String(req.kind ?? "cdf");
        const x = numOr(req.x, Number.NaN);
        const p = req.parameters && typeof req.parameters === "object" ? req.parameters as Record<string, unknown> : {};
        const g = (k: string, d?: number) => {
          const v = p[k] ?? d;
          return reqNum(v, "parameter " + k);
        };
        let value: number;
        switch (name + ":" + kind) {
          case "normal:cdf": value = distributions.normalCdf(x, g("mu", 0), g("sigma", 1)); break;
          case "normal:pdf": value = distributions.normalPdf(x, g("mu", 0), g("sigma", 1)); break;
          case "normal:quantile": value = distributions.normalQuantile(x, g("mu", 0), g("sigma", 1)); break;
          case "t:cdf": value = distributions.tCdf(x, g("df")); break;
          case "t:quantile": value = invertCdf((t) => distributions.tCdf(t, g("df")), x, -1e3, 1e3); break;
          case "chi2:cdf": value = distributions.chi2Cdf(x, g("df")); break;
          case "chi2:quantile": value = invertCdf((c) => distributions.chi2Cdf(c, g("df")), x, 0, 10); break;
          case "f:cdf": value = distributions.fCdf(x, g("df1"), g("df2")); break;
          case "binomial:pmf": value = distributions.binomialPmf(x, g("n"), g("p")); break;
          case "binomial:cdf": value = distributions.binomialCdf(x, g("n"), g("p")); break;
          case "poisson:pmf": value = distributions.poissonPmf(x, g("lambda")); break;
          case "poisson:cdf": value = distributions.poissonCdf(x, g("lambda")); break;
          default: throw new Error("Unsupported distribution/kind: " + name + "/" + kind + ". Use normal (pdf, cdf, quantile), t (cdf, quantile), chi2 (cdf, quantile), f (cdf), binomial (pmf, cdf), poisson (pmf, cdf).");
        }
        return { ok: true, operation: op, engine: "statistics", distribution: name, kind, x, result: value };
      }
      case "bayes_discrete": {
        if (!Array.isArray(req.hypotheses)) throw new Error("hypotheses must be a list of {name, prior, likelihood}.");
        const hs = (req.hypotheses as Array<Record<string, unknown>>).map((h, i) => ({ name: String(h.name ?? "H" + (i + 1)), prior: reqNum(h.prior, "prior"), likelihood: reqNum(h.likelihood, "likelihood") }));
        return { ok: true, operation: op, engine: "Bayes", ...bayesDiscrete(hs) };
      }
      case "bayes_conjugate": {
        const params = req.parameters && typeof req.parameters === "object" ? { ...(req.parameters as Record<string, number>) } : {};
        if (Array.isArray(req.data)) (params as Record<string, unknown>).data = req.data;
        return { ok: true, operation: op, engine: "Bayes", ...bayesConjugate({ model: String(req.model ?? "") as never, params }) };
      }
      case "convert_units": return { ok: true, operation: op, engine: "mathjs units", ...convertUnits(reqNum(req.value, "value"), String(req.from ?? ""), String(req.to ?? "")) };
      case "check_dimensions": return { ok: true, operation: op, engine: "mathjs units", ...checkDimensions(String(req.expression ?? "")) };
      default:
        return { ok: false, operation: op, error: 'Unknown operation "' + op + '". Available: ' + COMPUTE_OPERATIONS.join(", ") + "." };
    }
  } catch (error) {
    return { ok: false, operation: op, error: error instanceof Error ? error.message.slice(0, 300) : "The computation failed." };
  }
}

function boundValue(v: unknown): number {
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (s === "inf" || s === "+inf" || s === "infinity") return Number.POSITIVE_INFINITY;
    if (s === "-inf" || s === "-infinity") return Number.NEGATIVE_INFINITY;
    if (s === "pi") return Math.PI;
  }
  return reqNum(v, "bound");
}
