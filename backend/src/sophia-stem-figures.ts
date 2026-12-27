/**
 * Publication-quality figure renderer for Sophia's math/science answers.
 *
 * Produces SVG (and high-DPI PNG via resvg) for:
 *  - function plots (several curves, log axes, marked points, asymptotes)
 *  - parametric and polar curves, implicit curves F(x, y) = 0
 *  - data plots: scatter (+ regression line), line, bar, histogram, box plot
 *  - 3D surfaces z = f(x, y) and 3D parametric curves (xyz graphs)
 *  - 2D vector fields with optional streamlines
 *  - phase portraits of planar systems
 *  - physics diagrams: free-body diagrams, circuits, optics (ray) diagrams
 *
 * All curves are computed from the expressions with the safe numeric parser;
 * nothing is drawn from guessed data.
 */

import { Resvg } from "@resvg/resvg-js";
import { compileNumeric, findRoots, rk4 } from "./sophia-stem-compute.js";

export const FIGURE_KINDS = [
  "function", "parametric", "polar", "implicit", "scatter", "line", "bar", "histogram", "box",
  "surface3d", "curve3d", "vector_field", "phase_portrait", "free_body", "circuit", "optics",
] as const;
export type FigureKind = (typeof FIGURE_KINDS)[number];

export type FigureSpec = {
  kind: FigureKind;
  title?: string;
  xLabel?: string;
  yLabel?: string;
  zLabel?: string;
  /** Curves for function/parametric/polar plots. */
  curves?: Array<{ expression?: string; xExpression?: string; yExpression?: string; label?: string; dashed?: boolean }>;
  expression?: string;
  xRange?: [number, number];
  yRange?: [number, number];
  logX?: boolean;
  logY?: boolean;
  points?: Array<{ x: number; y: number; label?: string }>;
  vlines?: number[];
  hlines?: number[];
  /** Data for scatter/line/bar/histogram. */
  data?: number[];
  data2?: number[];
  series?: Array<{ name?: string; x?: number[]; y?: number[]; values?: number[] }>;
  labels?: string[];
  bins?: number;
  groups?: Array<{ name?: string; values: number[] }>;
  regression?: boolean;
  /** 3D. */
  azimuth?: number;
  elevation?: number;
  /** Vector fields / phase portraits: components as expressions in x and y. */
  u?: string;
  v?: string;
  streamlines?: boolean;
  /** Free-body diagram. */
  body?: "block" | "incline" | "hanging";
  angleDeg?: number;
  forces?: Array<{ label: string; angleDeg: number; magnitude?: number }>;
  /** Circuit diagram: series loop or parallel branches. */
  circuit?: { layout?: "series" | "parallel"; source?: string; components?: Array<{ type: "resistor" | "capacitor" | "inductor" | "lamp" | "switch" | "ammeter" | "voltmeter"; label?: string }> };
  /** Optics: thin lens or mirror. */
  optics?: { element?: "convex_lens" | "concave_lens" | "concave_mirror" | "convex_mirror"; focalLength: number; objectDistance: number; objectHeight?: number };
  caption?: string;
};

const W = 960;
/** Optics rays are clipped here so they never run into the caption strip. */
const OPTICS_RAY_MAX_Y = 540;
const H = 640;
const FONT = "DejaVu Sans, Noto Sans, Arial, sans-serif";

// Dark, calm palette that reads well on the chat's glass bubbles in both schemes.
const C = {
  bg: "#0F1420",
  panel: "#141B2B",
  grid: "#26304A",
  axis: "#8A96B3",
  text: "#E8ECF5",
  muted: "#A3AEC7",
  series: ["#7C9CFF", "#F5B971", "#5ED6B3", "#F27D9D", "#C39BFF", "#8ED1FC", "#F4E285"],
  accent: "#F5B971",
  force: "#FF8A65",
};

const SUPERSCRIPT: Record<string, string> = { "0": "\u2070", "1": "\u00b9", "2": "\u00b2", "3": "\u00b3", "4": "\u2074", "5": "\u2075", "6": "\u2076", "7": "\u2077", "8": "\u2078", "9": "\u2079", "+": "\u207a", "-": "\u207b", "n": "\u207f", "i": "\u2071" };
const SUBSCRIPT: Record<string, string> = { "0": "\u2080", "1": "\u2081", "2": "\u2082", "3": "\u2083", "4": "\u2084", "5": "\u2085", "6": "\u2086", "7": "\u2087", "8": "\u2088", "9": "\u2089", "+": "\u208a", "-": "\u208b" };
const GREEK_GLYPH: Record<string, string> = {
  alpha: "\u03b1", beta: "\u03b2", gamma: "\u03b3", delta: "\u03b4", epsilon: "\u03b5", zeta: "\u03b6", eta: "\u03b7", theta: "\u03b8",
  iota: "\u03b9", kappa: "\u03ba", lambda: "\u03bb", mu: "\u03bc", nu: "\u03bd", xi: "\u03be", omicron: "\u03bf", rho: "\u03c1",
  sigma: "\u03c3", tau: "\u03c4", upsilon: "\u03c5", phi: "\u03c6", chi: "\u03c7", psi: "\u03c8", omega: "\u03c9", pi: "\u03c0",
};

function mapChars(text: string, table: Record<string, string>): string | null {
  let out = "";
  for (const ch of text) {
    const mapped = table[ch];
    if (!mapped) return null;
    out += mapped;
  }
  return out;
}

/**
 * Turn plain math text into readable notation for titles, legends and labels:
 * x^2 -> x\u00b2, e^(-x) -> e\u207b\u02e3, x_0 -> x\u2080, theta -> \u03b8, sqrt(x) -> \u221a(x), a*b -> a\u00b7b, <= -> \u2264.
 * Anything that cannot be mapped cleanly is left as written.
 */
export function prettyMath(input: string | undefined): string {
  if (!input) return "";
  let s = String(input);
  // Powers, innermost first: ^2, ^-1, ^(n+1), ^(-x^2).
  const power = /\^\s*(?:\(([-+0-9a-zA-Z\u2070-\u207f\u00b9\u00b2\u00b3\u207a\u207b]+)\)|([-+]?[0-9]+|[a-zA-Z]))/g;
  for (let pass = 0; pass < 4; pass += 1) {
    const before = s;
    s = s.replace(power, (whole, paren: string | undefined, plain: string | undefined) => {
      const body = paren ?? plain ?? "";
      let out = "";
      for (const ch of body) {
        if (/[\u2070-\u207f\u00b9\u00b2\u00b3]/.test(ch)) { out += ch; continue; }
        const mapped = SUPERSCRIPT[ch];
        if (!mapped) return whole;
        out += mapped;
      }
      return out;
    });
    if (s === before) break;
  }
  // Subscripts: x_0, v_1, d_o is left alone unless digits
  s = s.replace(/_\{?([0-9]+)\}?/g, (whole, digits: string) => mapChars(digits, SUBSCRIPT) ?? whole);
  s = s.replace(/\b(alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|omicron|rho|sigma|tau|upsilon|phi|chi|psi|omega|pi)\b(?!\s*\()/g, (name) => GREEK_GLYPH[name] ?? name);
  s = s.replace(/\bsqrt\(/g, "\u221a(");
  s = s.replace(/<=/g, "\u2264").replace(/>=/g, "\u2265").replace(/!=/g, "\u2260");
  s = s.replace(/([\p{L}\p{N}_)\u2070-\u207f\u00b9\u00b2\u00b3])\s*\*\s*(?=[\p{L}\p{N}_(\u221a])/gu, "$1\u00b7");
  s = s.replace(/(^|[\s(=,])-(?=\d)/g, "$1\u2212");
  return s;
}

export function escapeXml(text: string): string {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fmt(v: number): string {
  if (!Number.isFinite(v)) return "";
  if (v === 0) return "0";
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) {
    const [m, e] = v.toExponential(1).split("e");
    return m!.replace(/\.0$/, "") + "e" + String(Number(e));
  }
  return String(Number(v.toPrecision(4)));
}

function niceTicks(min: number, max: number, count = 7): number[] {
  if (!(max > min)) return [min];
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const ticks: number[] = [];
  for (let t = Math.ceil(min / step) * step; t <= max + step * 1e-9; t += step) ticks.push(Math.abs(t) < step * 1e-9 ? 0 : t);
  return ticks;
}

function logTicks(min: number, max: number): number[] {
  const ticks: number[] = [];
  for (let e = Math.floor(Math.log10(min)); e <= Math.ceil(Math.log10(max)); e += 1) {
    const t = 10 ** e;
    if (t >= min * (1 - 1e-9) && t <= max * (1 + 1e-9)) ticks.push(t);
  }
  return ticks;
}

type Frame = { left: number; right: number; top: number; bottom: number };

function header(title: string | undefined, parts: string[]) {
  parts.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">');
  parts.push('<rect width="' + W + '" height="' + H + '" rx="22" fill="' + C.bg + '"/>');
  if (title) parts.push('<text x="' + W / 2 + '" y="44" text-anchor="middle" font-family="' + FONT + '" font-size="26" font-weight="700" fill="' + C.text + '">' + escapeXml(prettyMath(title)) + "</text>");
}

function footer(caption: string | undefined, parts: string[]) {
  if (caption) parts.push('<text x="' + W / 2 + '" y="' + (H - 14) + '" text-anchor="middle" font-family="' + FONT + '" font-size="16" fill="' + C.muted + '">' + escapeXml(prettyMath(caption)) + "</text>");
  parts.push("</svg>");
}

type Scale = {
  x: (v: number) => number;
  y: (v: number) => number;
  xmin: number; xmax: number; ymin: number; ymax: number;
  frame: Frame;
};

function makeScale(frame: Frame, xmin: number, xmax: number, ymin: number, ymax: number, logX = false, logY = false): Scale {
  const tx = (v: number) => (logX ? Math.log10(v) : v);
  const ty = (v: number) => (logY ? Math.log10(v) : v);
  const x0 = tx(xmin);
  const x1 = tx(xmax);
  const y0 = ty(ymin);
  const y1 = ty(ymax);
  return {
    xmin, xmax, ymin, ymax, frame,
    x: (v) => frame.left + ((tx(v) - x0) / (x1 - x0)) * (frame.right - frame.left),
    y: (v) => frame.bottom - ((ty(v) - y0) / (y1 - y0)) * (frame.bottom - frame.top),
  };
}

function drawAxes(s: Scale, parts: string[], opts: { xLabel?: string; yLabel?: string; logX?: boolean; logY?: boolean; xTicks?: number[]; yTicks?: number[]; xTickLabels?: string[] }) {
  const { frame } = s;
  parts.push('<rect x="' + frame.left + '" y="' + frame.top + '" width="' + (frame.right - frame.left) + '" height="' + (frame.bottom - frame.top) + '" fill="' + C.panel + '" rx="8"/>');
  const xt = opts.xTicks ?? (opts.logX ? logTicks(s.xmin, s.xmax) : niceTicks(s.xmin, s.xmax, 8));
  const yt = opts.yTicks ?? (opts.logY ? logTicks(s.ymin, s.ymax) : niceTicks(s.ymin, s.ymax, 7));
  xt.forEach((t, i) => {
    if (t < s.xmin - 1e-12 || t > s.xmax + 1e-12) return;
    const px = s.x(t);
    parts.push('<line x1="' + px + '" y1="' + frame.top + '" x2="' + px + '" y2="' + frame.bottom + '" stroke="' + C.grid + '" stroke-width="1"/>');
    const label = opts.xTickLabels ? opts.xTickLabels[i] ?? "" : fmt(t);
    parts.push('<text x="' + px + '" y="' + (frame.bottom + 26) + '" text-anchor="middle" font-family="' + FONT + '" font-size="16" fill="' + C.muted + '">' + escapeXml(label) + "</text>");
  });
  for (const t of yt) {
    if (t < s.ymin - 1e-12 || t > s.ymax + 1e-12) continue;
    const py = s.y(t);
    parts.push('<line x1="' + frame.left + '" y1="' + py + '" x2="' + frame.right + '" y2="' + py + '" stroke="' + C.grid + '" stroke-width="1"/>');
    parts.push('<text x="' + (frame.left - 12) + '" y="' + (py + 5) + '" text-anchor="end" font-family="' + FONT + '" font-size="16" fill="' + C.muted + '">' + escapeXml(fmt(t)) + "</text>");
  }
  // Emphasise zero lines when visible.
  if (!opts.logX && s.xmin < 0 && s.xmax > 0) parts.push('<line x1="' + s.x(0) + '" y1="' + frame.top + '" x2="' + s.x(0) + '" y2="' + frame.bottom + '" stroke="' + C.axis + '" stroke-width="1.6"/>');
  if (!opts.logY && s.ymin < 0 && s.ymax > 0) parts.push('<line x1="' + frame.left + '" y1="' + s.y(0) + '" x2="' + frame.right + '" y2="' + s.y(0) + '" stroke="' + C.axis + '" stroke-width="1.6"/>');
  parts.push('<rect x="' + frame.left + '" y="' + frame.top + '" width="' + (frame.right - frame.left) + '" height="' + (frame.bottom - frame.top) + '" fill="none" stroke="' + C.axis + '" stroke-width="1.4" rx="8"/>');
  if (opts.xLabel) parts.push('<text x="' + ((frame.left + frame.right) / 2) + '" y="' + (frame.bottom + 56) + '" text-anchor="middle" font-family="' + FONT + '" font-size="19" fill="' + C.text + '">' + escapeXml(prettyMath(opts.xLabel)) + "</text>");
  if (opts.yLabel) parts.push('<text transform="translate(' + (frame.left - 62) + ' ' + ((frame.top + frame.bottom) / 2) + ') rotate(-90)" text-anchor="middle" font-family="' + FONT + '" font-size="19" fill="' + C.text + '">' + escapeXml(prettyMath(opts.yLabel)) + "</text>");
}

function legend(items: Array<{ label: string; color: string; dashed?: boolean }>, frame: Frame, parts: string[]) {
  const shown = items.filter((i) => i.label);
  if (shown.length === 0) return;
  const pretty = shown.map((i) => ({ ...i, label: prettyMath(i.label) }));
  const width = Math.max(...pretty.map((i) => i.label.length)) * 9 + 58;
  const height = shown.length * 26 + 14;
  const x = frame.right - width - 14;
  const y = frame.top + 14;
  parts.push('<rect x="' + x + '" y="' + y + '" width="' + width + '" height="' + height + '" rx="10" fill="' + C.bg + '" fill-opacity="0.82" stroke="' + C.grid + '"/>');
  pretty.forEach((item, i) => {
    const yy = y + 24 + i * 26;
    parts.push('<line x1="' + (x + 12) + '" y1="' + yy + '" x2="' + (x + 42) + '" y2="' + yy + '" stroke="' + item.color + '" stroke-width="3.5"' + (item.dashed ? ' stroke-dasharray="7 5"' : "") + ' stroke-linecap="round"/>');
    parts.push('<text x="' + (x + 50) + '" y="' + (yy + 5) + '" font-family="' + FONT + '" font-size="16" fill="' + C.text + '">' + escapeXml(item.label) + "</text>");
  });
}

function clip(id: string, frame: Frame, parts: string[]) {
  parts.push('<clipPath id="' + id + '"><rect x="' + frame.left + '" y="' + frame.top + '" width="' + (frame.right - frame.left) + '" height="' + (frame.bottom - frame.top) + '"/></clipPath>');
}

function polyline(points: Array<[number, number] | null>, color: string, parts: string[], clipId: string, dashed = false, width = 3) {
  let d = "";
  let pen = false;
  for (const p of points) {
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) { pen = false; continue; }
    d += (pen ? " L " : " M ") + p[0].toFixed(2) + " " + p[1].toFixed(2);
    pen = true;
  }
  if (d) parts.push('<path d="' + d.trim() + '" fill="none" stroke="' + color + '" stroke-width="' + width + '" stroke-linejoin="round" stroke-linecap="round" clip-path="url(#' + clipId + ')"' + (dashed ? ' stroke-dasharray="9 6"' : "") + "/>");
}

function range(r: [number, number] | undefined, fallback: [number, number]): [number, number] {
  if (r && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[1] > r[0]) return r;
  return fallback;
}

function pad(min: number, max: number, frac = 0.06): [number, number] {
  if (!(max > min)) return [min - 1, max + 1];
  const p = (max - min) * frac;
  return [min - p, max + p];
}

const PLOT_FRAME: Frame = { left: 100, right: 920, top: 76, bottom: 540 };

// ------------------------------------------------------------ function plots

function renderFunction(spec: FigureSpec): string {
  const curves = spec.curves && spec.curves.length ? spec.curves : spec.expression ? [{ expression: spec.expression }] : [];
  if (curves.length === 0) throw new Error("A function plot needs at least one curve expression.");
  if (curves.length > 7) throw new Error("At most 7 curves per plot.");
  const [xmin, xmax] = range(spec.xRange, [-10, 10]);
  if (spec.logX && xmin <= 0) throw new Error("A logarithmic x axis needs xRange above 0.");
  const fns = curves.map((c) => {
    if (!c.expression) throw new Error("Each curve needs an expression in x.");
    return compileNumeric(c.expression);
  });
  const N = 900;
  const xs: number[] = [];
  for (let i = 0; i <= N; i += 1) {
    xs.push(spec.logX ? 10 ** (Math.log10(xmin) + (i / N) * (Math.log10(xmax) - Math.log10(xmin))) : xmin + (i / N) * (xmax - xmin));
  }
  const ys = fns.map((f) => xs.map((x) => { try { return f({ x, t: x }); } catch { return Number.NaN; } }));
  let ymin: number;
  let ymax: number;
  if (spec.yRange) [ymin, ymax] = spec.yRange;
  else {
    const finite = ys.flat().filter((y) => Number.isFinite(y) && (!spec.logY || y > 0)).sort((a, b) => a - b);
    if (finite.length === 0) throw new Error("The curves have no finite values in this range.");
    // Robust range: ignore extreme tails near asymptotes.
    const lo = finite[Math.floor(finite.length * 0.01)]!;
    const hi = finite[Math.ceil(finite.length * 0.99) - 1]!;
    if (spec.logY) { ymin = lo; ymax = hi; }
    else [ymin, ymax] = pad(lo, hi, 0.08);
    for (const p of spec.points ?? []) { ymin = Math.min(ymin, p.y); ymax = Math.max(ymax, p.y); }
  }
  if (spec.logY && ymin <= 0) throw new Error("A logarithmic y axis needs positive y values.");
  const s = makeScale(PLOT_FRAME, xmin, xmax, ymin, ymax, spec.logX, spec.logY);
  const parts: string[] = [];
  header(spec.title, parts);
  drawAxes(s, parts, { xLabel: spec.xLabel ?? "x", yLabel: spec.yLabel ?? "y", logX: spec.logX, logY: spec.logY });
  clip("clipF", PLOT_FRAME, parts);
  for (const xv of spec.vlines ?? []) if (xv >= xmin && xv <= xmax) parts.push('<line x1="' + s.x(xv) + '" y1="' + PLOT_FRAME.top + '" x2="' + s.x(xv) + '" y2="' + PLOT_FRAME.bottom + '" stroke="' + C.muted + '" stroke-dasharray="5 6" stroke-width="1.5"/>');
  for (const yv of spec.hlines ?? []) if (yv >= ymin && yv <= ymax) parts.push('<line x1="' + PLOT_FRAME.left + '" y1="' + s.y(yv) + '" x2="' + PLOT_FRAME.right + '" y2="' + s.y(yv) + '" stroke="' + C.muted + '" stroke-dasharray="5 6" stroke-width="1.5"/>');
  const span = ymax - ymin;
  ys.forEach((row, ci) => {
    const pts: Array<[number, number] | null> = row.map((y, i) => {
      if (!Number.isFinite(y) || (spec.logY && y <= 0)) return null;
      // Break the line at jumps across asymptotes.
      const prev = row[i - 1];
      if (!spec.logY && prev !== undefined && Number.isFinite(prev) && Math.abs(y - prev) > span * 1.5) return null;
      return [s.x(xs[i]!), s.y(y)];
    });
    polyline(pts, C.series[ci % C.series.length]!, parts, "clipF", curves[ci]!.dashed);
  });
  for (const p of spec.points ?? []) {
    parts.push('<circle cx="' + s.x(p.x) + '" cy="' + s.y(p.y) + '" r="6" fill="' + C.accent + '" stroke="' + C.bg + '" stroke-width="2" clip-path="url(#clipF)"/>');
    if (p.label) parts.push('<text x="' + (s.x(p.x) + 10) + '" y="' + (s.y(p.y) - 10) + '" font-family="' + FONT + '" font-size="16" fill="' + C.text + '" clip-path="url(#clipF)">' + escapeXml(prettyMath(p.label)) + "</text>");
  }
  legend(curves.map((c, i) => ({ label: c.label ?? (curves.length > 1 || c.expression ? "y = " + (c.expression ?? "") : ""), color: C.series[i % C.series.length]!, dashed: c.dashed })), PLOT_FRAME, parts);
  footer(spec.caption, parts);
  return parts.join("\n");
}

function renderParametric(spec: FigureSpec, polar: boolean): string {
  const curves = spec.curves && spec.curves.length ? spec.curves : [{ xExpression: spec.expression, expression: spec.expression }];
  const [tmin, tmax] = range(spec.xRange, polar ? [0, Math.PI * 2] : [0, Math.PI * 2]);
  const sampled = curves.map((c) => {
    const pts: Array<{ x: number; y: number }> = [];
    const N = 1200;
    if (polar) {
      const r = compileNumeric(c.expression ?? "");
      for (let i = 0; i <= N; i += 1) {
        const th = tmin + (i / N) * (tmax - tmin);
        const rr = r({ t: th, theta: th });
        pts.push({ x: rr * Math.cos(th), y: rr * Math.sin(th) });
      }
    } else {
      if (!c.xExpression || !c.yExpression) throw new Error("Parametric curves need xExpression and yExpression in t.");
      const fx = compileNumeric(c.xExpression);
      const fy = compileNumeric(c.yExpression);
      for (let i = 0; i <= N; i += 1) {
        const t = tmin + (i / N) * (tmax - tmin);
        pts.push({ x: fx({ t }), y: fy({ t }) });
      }
    }
    return pts;
  });
  const all = sampled.flat().filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (!all.length) throw new Error("The curve has no finite points.");
  // xRange is the parameter range here, so the axes are fitted to the sampled points.
  let [xmin, xmax]: [number, number] = pad(Math.min(...all.map((p) => p.x)), Math.max(...all.map((p) => p.x)));
  let [ymin, ymax]: [number, number] = range(spec.yRange, pad(Math.min(...all.map((p) => p.y)), Math.max(...all.map((p) => p.y))));
  // Equal aspect ratio so circles look like circles.
  const fw = PLOT_FRAME.right - PLOT_FRAME.left;
  const fh = PLOT_FRAME.bottom - PLOT_FRAME.top;
  const sx = (xmax - xmin) / fw;
  const sy = (ymax - ymin) / fh;
  if (sx > sy) { const c = (ymin + ymax) / 2; const half = (sx * fh) / 2; ymin = c - half; ymax = c + half; }
  else { const c = (xmin + xmax) / 2; const half = (sy * fw) / 2; xmin = c - half; xmax = c + half; }
  const s = makeScale(PLOT_FRAME, xmin, xmax, ymin, ymax);
  const parts: string[] = [];
  header(spec.title, parts);
  drawAxes(s, parts, { xLabel: spec.xLabel ?? "x", yLabel: spec.yLabel ?? "y" });
  clip("clipP", PLOT_FRAME, parts);
  sampled.forEach((pts, i) => polyline(pts.map((p) => (Number.isFinite(p.x) && Number.isFinite(p.y) ? [s.x(p.x), s.y(p.y)] : null)), C.series[i % C.series.length]!, parts, "clipP"));
  legend(curves.map((c, i) => ({ label: c.label ?? "", color: C.series[i % C.series.length]! })), PLOT_FRAME, parts);
  footer(spec.caption, parts);
  return parts.join("\n");
}

function renderImplicit(spec: FigureSpec): string {
  if (!spec.expression) throw new Error("An implicit plot needs expression F(x, y), drawn where F = 0.");
  const F = compileNumeric(spec.expression);
  const [xmin, xmax] = range(spec.xRange, [-5, 5]);
  const [ymin, ymax] = range(spec.yRange, [-5, 5]);
  const s = makeScale(PLOT_FRAME, xmin, xmax, ymin, ymax);
  const parts: string[] = [];
  header(spec.title, parts);
  drawAxes(s, parts, { xLabel: spec.xLabel ?? "x", yLabel: spec.yLabel ?? "y" });
  clip("clipI", PLOT_FRAME, parts);
  const N = 260;
  const grid: number[][] = [];
  for (let i = 0; i <= N; i += 1) {
    grid.push([]);
    for (let j = 0; j <= N; j += 1) {
      const x = xmin + (i / N) * (xmax - xmin);
      const y = ymin + (j / N) * (ymax - ymin);
      let val = Number.NaN;
      try { val = F({ x, y }); } catch { /* undefined */ }
      grid[i]!.push(val);
    }
  }
  let d = "";
  const interp = (a: number, b: number, va: number, vb: number) => a + ((0 - va) / (vb - va)) * (b - a);
  for (let i = 0; i < N; i += 1) {
    for (let j = 0; j < N; j += 1) {
      const x0 = xmin + (i / N) * (xmax - xmin);
      const x1 = xmin + ((i + 1) / N) * (xmax - xmin);
      const y0 = ymin + (j / N) * (ymax - ymin);
      const y1 = ymin + ((j + 1) / N) * (ymax - ymin);
      const v = [grid[i]![j]!, grid[i + 1]![j]!, grid[i + 1]![j + 1]!, grid[i]![j + 1]!];
      if (v.some((q) => !Number.isFinite(q))) continue;
      const corners: Array<[number, number]> = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
      const cross: Array<[number, number]> = [];
      for (let e = 0; e < 4; e += 1) {
        const a = v[e]!;
        const b = v[(e + 1) % 4]!;
        if ((a < 0 && b >= 0) || (a >= 0 && b < 0)) {
          const [ax, ay] = corners[e]!;
          const [bx, by] = corners[(e + 1) % 4]!;
          cross.push([interp(ax, bx, a, b), interp(ay, by, a, b)]);
        }
      }
      for (let k = 0; k + 1 < cross.length; k += 2) {
        d += " M " + s.x(cross[k]![0]).toFixed(2) + " " + s.y(cross[k]![1]).toFixed(2) + " L " + s.x(cross[k + 1]![0]).toFixed(2) + " " + s.y(cross[k + 1]![1]).toFixed(2);
      }
    }
  }
  if (!d) throw new Error("No points satisfy F(x, y) = 0 in this range.");
  parts.push('<path d="' + d.trim() + '" fill="none" stroke="' + C.series[0] + '" stroke-width="3" clip-path="url(#clipI)"/>');
  legend([{ label: spec.curves?.[0]?.label ?? spec.expression + " = 0", color: C.series[0]! }], PLOT_FRAME, parts);
  footer(spec.caption, parts);
  return parts.join("\n");
}

// ------------------------------------------------------------ data plots

function renderScatterOrLine(spec: FigureSpec, line: boolean): string {
  const series = spec.series && spec.series.length
    ? spec.series
    : [{ x: spec.data, y: spec.data2, name: undefined }];
  const norm = series.map((sr) => {
    const y = sr.y ?? sr.values ?? [];
    const x = sr.x ?? y.map((_, i) => i + 1);
    if (y.length === 0 || x.length !== y.length) throw new Error("Each series needs y values (and matching x values).");
    return { name: sr.name, x, y };
  });
  const xs = norm.flatMap((s) => s.x);
  const ys = norm.flatMap((s) => s.y);
  const [xmin, xmax] = spec.xRange ?? pad(Math.min(...xs), Math.max(...xs));
  const [ymin, ymax] = spec.yRange ?? pad(Math.min(...ys), Math.max(...ys));
  const s = makeScale(PLOT_FRAME, xmin, xmax, ymin, ymax);
  const parts: string[] = [];
  header(spec.title, parts);
  drawAxes(s, parts, { xLabel: spec.xLabel ?? "x", yLabel: spec.yLabel ?? "y" });
  clip("clipS", PLOT_FRAME, parts);
  const legendItems: Array<{ label: string; color: string; dashed?: boolean }> = [];
  norm.forEach((sr, i) => {
    const color = C.series[i % C.series.length]!;
    if (line) {
      const order = sr.x.map((x, k) => [x, sr.y[k]!] as [number, number]).sort((a, b) => a[0] - b[0]);
      polyline(order.map(([x, y]) => [s.x(x), s.y(y)]), color, parts, "clipS");
    }
    if (!line || sr.x.length <= 40) sr.x.forEach((x, k) => {
      parts.push('<circle cx="' + s.x(x) + '" cy="' + s.y(sr.y[k]!) + '" r="' + (line ? 4 : 6) + '" fill="' + color + '" fill-opacity="0.9" stroke="' + C.bg + '" stroke-width="1.5" clip-path="url(#clipS)"/>');
    });
    legendItems.push({ label: sr.name ?? "", color });
    if (spec.regression && sr.x.length >= 2) {
      const mx = sr.x.reduce((a, b) => a + b, 0) / sr.x.length;
      const my = sr.y.reduce((a, b) => a + b, 0) / sr.y.length;
      const slope = sr.x.reduce((a, x, k) => a + (x - mx) * (sr.y[k]! - my), 0) / sr.x.reduce((a, x) => a + (x - mx) ** 2, 0);
      const intercept = my - slope * mx;
      const sst = sr.y.reduce((a, y) => a + (y - my) ** 2, 0);
      const sse = sr.x.reduce((a, x, k) => a + (sr.y[k]! - (intercept + slope * x)) ** 2, 0);
      const r2 = sst > 0 ? 1 - sse / sst : 1;
      polyline([[s.x(xmin), s.y(intercept + slope * xmin)], [s.x(xmax), s.y(intercept + slope * xmax)]], color, parts, "clipS", true, 2.5);
      legendItems.push({ label: "fit: y = " + fmt(slope) + "x " + (intercept < 0 ? "- " : "+ ") + fmt(Math.abs(intercept)) + ", R\u00b2 = " + r2.toFixed(3), color, dashed: true });
    }
  });
  legend(legendItems, PLOT_FRAME, parts);
  footer(spec.caption, parts);
  return parts.join("\n");
}

function renderBar(spec: FigureSpec): string {
  const labels = spec.labels ?? [];
  const series = spec.series && spec.series.length ? spec.series.map((s) => ({ name: s.name, values: s.values ?? s.y ?? [] })) : [{ name: undefined, values: spec.data ?? [] }];
  const n = Math.max(...series.map((s) => s.values.length));
  if (!Number.isFinite(n) || n === 0) throw new Error("A bar chart needs values.");
  if (n > 40) throw new Error("At most 40 bars.");
  const all = series.flatMap((s) => s.values);
  const ymax = Math.max(0, ...all) * 1.1 || 1;
  const ymin = Math.min(0, ...all) * 1.1;
  const frame = PLOT_FRAME;
  const s = makeScale(frame, 0, n, ymin, ymax);
  const parts: string[] = [];
  header(spec.title, parts);
  const tickLabels = Array.from({ length: n }, (_, i) => labels[i] ?? String(i + 1));
  drawAxes(s, parts, { xLabel: spec.xLabel, yLabel: spec.yLabel, xTicks: Array.from({ length: n }, (_, i) => i + 0.5), xTickLabels: tickLabels });
  const groupW = (frame.right - frame.left) / n;
  const barW = (groupW * 0.72) / series.length;
  series.forEach((sr, si) => {
    sr.values.forEach((v, i) => {
      const x = frame.left + i * groupW + groupW * 0.14 + si * barW;
      const y0 = s.y(0);
      const y1 = s.y(v);
      parts.push('<rect x="' + x + '" y="' + Math.min(y0, y1) + '" width="' + (barW * 0.9) + '" height="' + Math.abs(y1 - y0) + '" rx="4" fill="' + C.series[si % C.series.length] + '" fill-opacity="0.9"/>');
      if (n * series.length <= 16) parts.push('<text x="' + (x + barW * 0.45) + '" y="' + (v >= 0 ? y1 - 8 : y1 + 18) + '" text-anchor="middle" font-family="' + FONT + '" font-size="15" fill="' + C.text + '">' + escapeXml(fmt(v)) + "</text>");
    });
  });
  legend(series.map((sr, i) => ({ label: sr.name ?? "", color: C.series[i % C.series.length]! })), frame, parts);
  footer(spec.caption, parts);
  return parts.join("\n");
}

function renderHistogram(spec: FigureSpec): string {
  const data = spec.data ?? [];
  if (data.length < 2) throw new Error("A histogram needs at least 2 data values.");
  const min = Math.min(...data);
  const max = Math.max(...data);
  const bins = Math.max(1, Math.min(60, Math.round(spec.bins ?? Math.ceil(Math.log2(data.length) + 1))));
  const width = (max - min) / bins || 1;
  const counts = new Array<number>(bins).fill(0);
  for (const v of data) counts[Math.min(bins - 1, Math.floor((v - min) / width))]! += 1;
  const frame = PLOT_FRAME;
  const ymax = Math.max(...counts) * 1.12;
  const s = makeScale(frame, min, min + width * bins, 0, ymax);
  const parts: string[] = [];
  header(spec.title, parts);
  drawAxes(s, parts, { xLabel: spec.xLabel ?? "value", yLabel: spec.yLabel ?? "count" });
  counts.forEach((c, i) => {
    const x0 = s.x(min + i * width);
    const x1 = s.x(min + (i + 1) * width);
    parts.push('<rect x="' + (x0 + 1) + '" y="' + s.y(c) + '" width="' + Math.max(1, x1 - x0 - 2) + '" height="' + (s.y(0) - s.y(c)) + '" fill="' + C.series[0] + '" fill-opacity="0.85" stroke="' + C.bg + '"/>');
  });
  const mean = data.reduce((a, b) => a + b, 0) / data.length;
  parts.push('<line x1="' + s.x(mean) + '" y1="' + frame.top + '" x2="' + s.x(mean) + '" y2="' + frame.bottom + '" stroke="' + C.accent + '" stroke-width="2.5" stroke-dasharray="8 6"/>');
  legend([{ label: "mean = " + fmt(mean) + " (n = " + data.length + ")", color: C.accent, dashed: true }], frame, parts);
  footer(spec.caption, parts);
  return parts.join("\n");
}

function quantile(sorted: number[], p: number) {
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

function renderBox(spec: FigureSpec): string {
  const groups = spec.groups && spec.groups.length ? spec.groups : [{ name: spec.labels?.[0], values: spec.data ?? [] }];
  if (groups.some((g) => g.values.length < 2)) throw new Error("Each box plot group needs at least 2 values.");
  const stats = groups.map((g) => {
    const sorted = [...g.values].sort((a, b) => a - b);
    const q1 = quantile(sorted, 0.25);
    const q3 = quantile(sorted, 0.75);
    const iqr = q3 - q1;
    const lowFence = q1 - 1.5 * iqr;
    const highFence = q3 + 1.5 * iqr;
    const inside = sorted.filter((v) => v >= lowFence && v <= highFence);
    return { name: g.name, q1, q3, median: quantile(sorted, 0.5), low: inside[0]!, high: inside[inside.length - 1]!, outliers: sorted.filter((v) => v < lowFence || v > highFence), min: sorted[0]!, max: sorted[sorted.length - 1]! };
  });
  const ymin = Math.min(...stats.map((s) => s.min));
  const ymax = Math.max(...stats.map((s) => s.max));
  const [lo, hi] = pad(ymin, ymax, 0.08);
  const frame = PLOT_FRAME;
  const s = makeScale(frame, 0, groups.length, lo, hi);
  const parts: string[] = [];
  header(spec.title, parts);
  drawAxes(s, parts, { xLabel: spec.xLabel, yLabel: spec.yLabel ?? "value", xTicks: groups.map((_, i) => i + 0.5), xTickLabels: groups.map((g, i) => g.name ?? "Group " + (i + 1)) });
  const gw = (frame.right - frame.left) / groups.length;
  stats.forEach((st, i) => {
    const cx = frame.left + (i + 0.5) * gw;
    const bw = Math.min(120, gw * 0.5);
    const color = C.series[i % C.series.length]!;
    parts.push('<line x1="' + cx + '" y1="' + s.y(st.low) + '" x2="' + cx + '" y2="' + s.y(st.q1) + '" stroke="' + color + '" stroke-width="2"/>');
    parts.push('<line x1="' + cx + '" y1="' + s.y(st.q3) + '" x2="' + cx + '" y2="' + s.y(st.high) + '" stroke="' + color + '" stroke-width="2"/>');
    parts.push('<line x1="' + (cx - bw / 3) + '" y1="' + s.y(st.low) + '" x2="' + (cx + bw / 3) + '" y2="' + s.y(st.low) + '" stroke="' + color + '" stroke-width="2"/>');
    parts.push('<line x1="' + (cx - bw / 3) + '" y1="' + s.y(st.high) + '" x2="' + (cx + bw / 3) + '" y2="' + s.y(st.high) + '" stroke="' + color + '" stroke-width="2"/>');
    parts.push('<rect x="' + (cx - bw / 2) + '" y="' + s.y(st.q3) + '" width="' + bw + '" height="' + (s.y(st.q1) - s.y(st.q3)) + '" fill="' + color + '" fill-opacity="0.35" stroke="' + color + '" stroke-width="2.5" rx="4"/>');
    parts.push('<line x1="' + (cx - bw / 2) + '" y1="' + s.y(st.median) + '" x2="' + (cx + bw / 2) + '" y2="' + s.y(st.median) + '" stroke="' + C.text + '" stroke-width="3"/>');
    for (const o of st.outliers) parts.push('<circle cx="' + cx + '" cy="' + s.y(o) + '" r="5" fill="none" stroke="' + C.accent + '" stroke-width="2"/>');
  });
  footer(spec.caption, parts);
  return parts.join("\n");
}

// ------------------------------------------------------------ 3D

type P3 = { x: number; y: number; z: number };

function projector(azDeg: number, elDeg: number, cx: number, cy: number, scale: number) {
  const az = (azDeg * Math.PI) / 180;
  const el = (elDeg * Math.PI) / 180;
  return (p: P3) => {
    const xr = p.x * Math.cos(az) - p.y * Math.sin(az);
    const yr = p.x * Math.sin(az) + p.y * Math.cos(az);
    const sx = cx + xr * scale;
    const sy = cy - (p.z * Math.cos(el) - yr * Math.sin(el)) * scale * 0.9 - 0; 
    const depth = yr * Math.cos(el) + p.z * Math.sin(el);
    return { sx, sy, depth };
  };
}

function viridis(t: number): string {
  const stops = [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]];
  const u = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(u));
  const f = u - i;
  const a = stops[i]!;
  const b = stops[i + 1]!;
  const ch = (k: number) => Math.round(a[k]! + (b[k]! - a[k]!) * f).toString(16).padStart(2, "0");
  return "#" + ch(0) + ch(1) + ch(2);
}

function renderSurface3d(spec: FigureSpec): string {
  if (!spec.expression) throw new Error("A 3D surface needs expression z = f(x, y).");
  const f = compileNumeric(spec.expression);
  const [xmin, xmax] = range(spec.xRange, [-3, 3]);
  const [ymin, ymax] = range(spec.yRange, [-3, 3]);
  const N = 44;
  const zs: number[][] = [];
  const finite: number[] = [];
  for (let i = 0; i <= N; i += 1) {
    zs.push([]);
    for (let j = 0; j <= N; j += 1) {
      const x = xmin + (i / N) * (xmax - xmin);
      const y = ymin + (j / N) * (ymax - ymin);
      let z = Number.NaN;
      try { z = f({ x, y }); } catch { /* undefined */ }
      zs[i]!.push(z);
      if (Number.isFinite(z)) finite.push(z);
    }
  }
  if (finite.length === 0) throw new Error("The surface has no finite values in this range.");
  finite.sort((a, b) => a - b);
  let zmin = spec.yRange && false ? 0 : finite[Math.floor(finite.length * 0.005)]!;
  let zmax = finite[Math.ceil(finite.length * 0.995) - 1]!;
  if (!(zmax > zmin)) { zmin -= 1; zmax += 1; }
  const norm = (x: number, a: number, b: number) => ((x - a) / (b - a)) * 2 - 1;
  const proj = projector(spec.azimuth ?? -52, spec.elevation ?? 28, W / 2 - 20, H / 2 + 40, 190);
  const parts: string[] = [];
  header(spec.title, parts);
  // Base grid and axes.
  const corners: P3[] = [{ x: -1, y: -1, z: -1.15 }, { x: 1, y: -1, z: -1.15 }, { x: 1, y: 1, z: -1.15 }, { x: -1, y: 1, z: -1.15 }];
  for (let k = 0; k <= 8; k += 1) {
    const t = -1 + k / 4;
    const a = proj({ x: t, y: -1, z: -1.15 });
    const b = proj({ x: t, y: 1, z: -1.15 });
    const c = proj({ x: -1, y: t, z: -1.15 });
    const d = proj({ x: 1, y: t, z: -1.15 });
    parts.push('<line x1="' + a.sx + '" y1="' + a.sy + '" x2="' + b.sx + '" y2="' + b.sy + '" stroke="' + C.grid + '"/>');
    parts.push('<line x1="' + c.sx + '" y1="' + c.sy + '" x2="' + d.sx + '" y2="' + d.sy + '" stroke="' + C.grid + '"/>');
  }
  parts.push('<polygon points="' + corners.map((p) => { const q = proj(p); return q.sx + "," + q.sy; }).join(" ") + '" fill="none" stroke="' + C.axis + '" stroke-width="1.2"/>');
  type Face = { pts: string; depth: number; color: string };
  const faces: Face[] = [];
  for (let i = 0; i < N; i += 1) {
    for (let j = 0; j < N; j += 1) {
      const idx: Array<[number, number]> = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      const vals = idx.map(([a, b]) => zs[a]![b]!);
      if (vals.some((z) => !Number.isFinite(z))) continue;
      const pts3 = idx.map(([a, b], k) => ({
        x: norm(xmin + (a / N) * (xmax - xmin), xmin, xmax),
        y: norm(ymin + (b / N) * (ymax - ymin), ymin, ymax),
        z: norm(Math.max(zmin, Math.min(zmax, vals[k]!)), zmin, zmax),
      }));
      const pr = pts3.map(proj);
      const avg = vals.reduce((s, z) => s + z, 0) / 4;
      faces.push({ pts: pr.map((p) => p.sx.toFixed(1) + "," + p.sy.toFixed(1)).join(" "), depth: pr.reduce((s, p) => s + p.depth, 0) / 4, color: viridis((avg - zmin) / (zmax - zmin)) });
    }
  }
  faces.sort((a, b) => a.depth - b.depth);
  for (const face of faces) parts.push('<polygon points="' + face.pts + '" fill="' + face.color + '" stroke="' + face.color + '" stroke-width="0.6" stroke-opacity="0.9"/>');
  // Axis ranges go in a caption strip under the plot, so labels never sit on the surface.
  const zBase = proj({ x: -1, y: -1, z: -1.15 });
  const zTop = proj({ x: -1, y: -1, z: 1.05 });
  parts.push('<line x1="' + zBase.sx + '" y1="' + zBase.sy + '" x2="' + zTop.sx + '" y2="' + zTop.sy + '" stroke="' + C.axis + '"/>');
  axisRangeStrip([
    [spec.xLabel ?? "x", xmin, xmax],
    [spec.yLabel ?? "y", ymin, ymax],
    [spec.zLabel ?? "z", zmin, zmax],
  ], parts);
  // Colour bar.
  const bx = W - 62;
  for (let k = 0; k < 80; k += 1) parts.push('<rect x="' + bx + '" y="' + (140 + k * 4.2) + '" width="18" height="4.4" fill="' + viridis(1 - k / 79) + '"/>');
  parts.push('<text x="' + (bx + 24) + '" y="146" font-family="' + FONT + '" font-size="14" fill="' + C.muted + '">' + escapeXml(fmt(zmax)) + "</text>");
  parts.push('<text x="' + (bx + 24) + '" y="480" font-family="' + FONT + '" font-size="14" fill="' + C.muted + '">' + escapeXml(fmt(zmin)) + "</text>");
  footer(spec.caption, parts);
  return parts.join("\n");
}

function renderCurve3d(spec: FigureSpec): string {
  const c = spec.curves?.[0];
  const xe = c?.xExpression;
  const ye = c?.yExpression;
  const ze = c?.expression ?? spec.expression;
  if (!xe || !ye || !ze) throw new Error("A 3D curve needs xExpression, yExpression and expression (z) in t.");
  const fx = compileNumeric(xe);
  const fy = compileNumeric(ye);
  const fz = compileNumeric(ze);
  const [tmin, tmax] = range(spec.xRange, [0, 6 * Math.PI]);
  const pts: P3[] = [];
  for (let i = 0; i <= 1500; i += 1) {
    const t = tmin + (i / 1500) * (tmax - tmin);
    pts.push({ x: fx({ t }), y: fy({ t }), z: fz({ t }) });
  }
  const ok = pts.filter((p) => [p.x, p.y, p.z].every(Number.isFinite));
  if (!ok.length) throw new Error("The 3D curve has no finite points.");
  const bounds = (k: keyof P3): [number, number] => [Math.min(...ok.map((p) => p[k])), Math.max(...ok.map((p) => p[k]))];
  const [x0, x1] = bounds("x");
  const [y0, y1] = bounds("y");
  const [z0, z1] = bounds("z");
  const n = (v: number, a: number, b: number) => (b > a ? ((v - a) / (b - a)) * 2 - 1 : 0);
  const proj = projector(spec.azimuth ?? -50, spec.elevation ?? 24, W / 2, H / 2 + 30, 200);
  const parts: string[] = [];
  header(spec.title, parts);
  const box: P3[] = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) box.push({ x, y, z });
  const edges: Array<[number, number]> = [[0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 6], [5, 7], [6, 7]];
  for (const [a, b] of edges) {
    const p = proj(box[a]!);
    const q = proj(box[b]!);
    parts.push('<line x1="' + p.sx + '" y1="' + p.sy + '" x2="' + q.sx + '" y2="' + q.sy + '" stroke="' + C.grid + '" stroke-width="1.2"/>');
  }
  let d = "";
  pts.forEach((p, i) => {
    if (![p.x, p.y, p.z].every(Number.isFinite)) return;
    const q = proj({ x: n(p.x, x0, x1), y: n(p.y, y0, y1), z: n(p.z, z0, z1) });
    const t = i / (pts.length - 1);
    const q2 = q;
    d += "";
    parts.push("");
    void t; void q2;
  });
  // Draw coloured segments along the parameter.
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (![a.x, a.y, a.z, b.x, b.y, b.z].every(Number.isFinite)) continue;
    const pa = proj({ x: n(a.x, x0, x1), y: n(a.y, y0, y1), z: n(a.z, z0, z1) });
    const pb = proj({ x: n(b.x, x0, x1), y: n(b.y, y0, y1), z: n(b.z, z0, z1) });
    parts.push('<line x1="' + pa.sx.toFixed(1) + '" y1="' + pa.sy.toFixed(1) + '" x2="' + pb.sx.toFixed(1) + '" y2="' + pb.sy.toFixed(1) + '" stroke="' + viridis(i / pts.length) + '" stroke-width="3" stroke-linecap="round"/>');
  }
  axisRangeStrip([
    [spec.xLabel ?? "x", x0, x1],
    [spec.yLabel ?? "y", y0, y1],
    [spec.zLabel ?? "z", z0, z1],
  ], parts);
  footer(spec.caption ?? "colour shows the parameter t from " + fmt(tmin) + " to " + fmt(tmax), parts);
  return parts.filter((p) => p !== "").join("\n");
}

// ------------------------------------------------------------ vector fields

function arrow(x1: number, y1: number, x2: number, y2: number, color: string, width: number, parts: string[]) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const len = Math.hypot(x2 - x1, y2 - y1);
  const head = Math.min(12, Math.max(5, len * 0.35));
  parts.push('<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '" stroke="' + color + '" stroke-width="' + width + '" stroke-linecap="round"/>');
  const a1 = ang + Math.PI * 0.85;
  const a2 = ang - Math.PI * 0.85;
  parts.push('<polygon points="' + x2.toFixed(1) + "," + y2.toFixed(1) + " " + (x2 + head * Math.cos(a1)).toFixed(1) + "," + (y2 + head * Math.sin(a1)).toFixed(1) + " " + (x2 + head * Math.cos(a2)).toFixed(1) + "," + (y2 + head * Math.sin(a2)).toFixed(1) + '" fill="' + color + '"/>');
}

function renderVectorField(spec: FigureSpec, phase: boolean): string {
  if (!spec.u || !spec.v) throw new Error("A " + (phase ? "phase portrait" : "vector field") + " needs u and v expressions in x and y.");
  const fu = compileNumeric(spec.u);
  const fv = compileNumeric(spec.v);
  const [xmin, xmax] = range(spec.xRange, [-3, 3]);
  const [ymin, ymax] = range(spec.yRange, [-3, 3]);
  const s = makeScale(PLOT_FRAME, xmin, xmax, ymin, ymax);
  const parts: string[] = [];
  header(spec.title, parts);
  drawAxes(s, parts, { xLabel: spec.xLabel ?? "x", yLabel: spec.yLabel ?? (phase ? "y" : "y") });
  clip("clipV", PLOT_FRAME, parts);
  const G = 19;
  const cell = Math.min((PLOT_FRAME.right - PLOT_FRAME.left) / G, (PLOT_FRAME.bottom - PLOT_FRAME.top) / G);
  const samples: Array<{ x: number; y: number; u: number; v: number; m: number }> = [];
  for (let i = 0; i < G; i += 1) {
    for (let j = 0; j < G; j += 1) {
      const x = xmin + ((i + 0.5) / G) * (xmax - xmin);
      const y = ymin + ((j + 0.5) / G) * (ymax - ymin);
      let u = Number.NaN;
      let v = Number.NaN;
      try { u = fu({ x, y }); v = fv({ x, y }); } catch { /* undefined */ }
      samples.push({ x, y, u, v, m: Math.hypot(u, v) });
    }
  }
  const mags = samples.map((p) => p.m).filter(Number.isFinite).sort((a, b) => a - b);
  const ref = mags[Math.floor(mags.length * 0.9)] || 1;
  for (const p of samples) {
    if (!Number.isFinite(p.m) || p.m === 0) continue;
    const len = cell * 0.8 * Math.min(1, 0.35 + 0.65 * Math.sqrt(p.m / ref));
    const dx = (p.u / p.m) * len;
    const dy = -(p.v / p.m) * len;
    const cx = s.x(p.x);
    const cy = s.y(p.y);
    arrow(cx - dx / 2, cy - dy / 2, cx + dx / 2, cy + dy / 2, viridis(Math.min(1, p.m / ref) * 0.9 + 0.05), 2, parts);
  }
  if (phase || spec.streamlines) {
    const seeds: Array<[number, number]> = [];
    for (let i = 0; i < 6; i += 1) for (let j = 0; j < 6; j += 1) seeds.push([xmin + ((i + 0.5) / 6) * (xmax - xmin), ymin + ((j + 0.5) / 6) * (ymax - ymin)]);
    const field = (sign: number) => (_t: number, q: number[]) => {
      const u = fu({ x: q[0]!, y: q[1]! });
      const v = fv({ x: q[0]!, y: q[1]! });
      const m = Math.hypot(u, v) || 1;
      return [(sign * u) / m, (sign * v) / m];
    };
    const span = Math.hypot(xmax - xmin, ymax - ymin);
    for (const seed of seeds) {
      for (const sign of [1, -1]) {
        try {
          const tr = rk4(field(sign), [seed[0], seed[1]], 0, span * 0.6, 600, 300);
          const pts = tr.y.map((q) => {
            if (q[0]! < xmin || q[0]! > xmax || q[1]! < ymin || q[1]! > ymax) return null;
            return [s.x(q[0]!), s.y(q[1]!)] as [number, number];
          });
          polyline(pts, "#FFFFFF", parts, "clipV", false, 1.3);
        } catch { /* skip bad seed */ }
      }
    }
    parts.push('<g opacity="0.0"/>');
  }
  legend([{ label: (phase ? "ẋ = " : "u = ") + spec.u, color: viridis(0.3) }, { label: (phase ? "ẏ = " : "v = ") + spec.v, color: viridis(0.8) }], PLOT_FRAME, parts);
  footer(spec.caption ?? "arrow colour shows relative magnitude", parts);
  return parts.join("\n");
}

// ------------------------------------------------------------ physics diagrams

function renderFreeBody(spec: FigureSpec): string {
  const forces = spec.forces ?? [];
  if (forces.length === 0) throw new Error("A free-body diagram needs at least one force with a label and angleDeg.");
  if (forces.length > 10) throw new Error("At most 10 forces.");
  const parts: string[] = [];
  header(spec.title ?? "Free-body diagram", parts);
  const cx = W / 2;
  const cy = H / 2 + 20;
  const body = spec.body ?? "block";
  const incline = body === "incline" ? Math.max(0, Math.min(75, spec.angleDeg ?? 30)) : 0;
  if (body === "incline") {
    const th = (incline * Math.PI) / 180;
    const base = 640;
    const x0 = cx - base / 2;
    const y0 = cy + 170;
    parts.push('<polygon points="' + x0 + "," + y0 + " " + (x0 + base) + "," + y0 + " " + (x0 + base) + "," + (y0 - base * Math.tan(th)) + '" fill="#1D2740" stroke="' + C.axis + '" stroke-width="2"/>');
    parts.push('<path d="M ' + (x0 + 90) + " " + y0 + " A 90 90 0 0 0 " + (x0 + 90 * Math.cos(th)) + " " + (y0 - 90 * Math.sin(th)) + '" fill="none" stroke="' + C.muted + '" stroke-width="1.6"/>');
    parts.push('<text x="' + (x0 + 104) + '" y="' + (y0 - 12) + '" font-family="' + FONT + '" font-size="20" fill="' + C.muted + '">' + fmt(incline) + "\u00b0</text>");
    // block on the incline
    const bx = x0 + base * 0.5;
    const by = y0 - base * 0.5 * Math.tan(th);
    parts.push('<g transform="rotate(' + -incline + " " + bx + " " + by + ')"><rect x="' + (bx - 55) + '" y="' + (by - 70) + '" width="110" height="70" rx="6" fill="#2C3A5E" stroke="' + C.series[0] + '" stroke-width="2.5"/></g>');
    const bcx = bx + 35 * Math.sin(th);
    const bcy = by - 35 * Math.cos(th);
    drawForces(forces, bcx, bcy, parts);
  } else if (body === "hanging") {
    parts.push('<line x1="' + (cx - 180) + '" y1="90" x2="' + (cx + 180) + '" y2="90" stroke="' + C.axis + '" stroke-width="4"/>');
    for (let x = cx - 170; x < cx + 180; x += 20) parts.push('<line x1="' + x + '" y1="90" x2="' + (x - 12) + '" y2="76" stroke="' + C.grid + '" stroke-width="2"/>');
    parts.push('<line x1="' + cx + '" y1="90" x2="' + cx + '" y2="' + (cy - 60) + '" stroke="' + C.muted + '" stroke-width="3"/>');
    parts.push('<circle cx="' + cx + '" cy="' + cy + '" r="60" fill="#2C3A5E" stroke="' + C.series[0] + '" stroke-width="2.5"/>');
    drawForces(forces, cx, cy, parts);
  } else {
    parts.push('<rect x="' + (cx - 70) + '" y="' + (cy - 50) + '" width="140" height="100" rx="8" fill="#2C3A5E" stroke="' + C.series[0] + '" stroke-width="2.5"/>');
    drawForces(forces, cx, cy, parts);
  }
  parts.push('<circle cx="' + cx + '" cy="' + cy + '" r="3.5" fill="' + C.text + '" opacity="0"/>');
  footer(spec.caption, parts);
  return parts.join("\n");
}

function drawForces(forces: Array<{ label: string; angleDeg: number; magnitude?: number }>, cx: number, cy: number, parts: string[]) {
  const mags = forces.map((f) => (typeof f.magnitude === "number" && f.magnitude > 0 ? f.magnitude : 1));
  const maxM = Math.max(...mags);
  forces.forEach((f, i) => {
    const a = (f.angleDeg * Math.PI) / 180;
    const len = 110 + 110 * (mags[i]! / maxM);
    const x2 = cx + len * Math.cos(a);
    const y2 = cy - len * Math.sin(a);
    arrow(cx, cy, x2, y2, C.force, 4, parts);
    const lx = cx + (len + 26) * Math.cos(a);
    const ly = cy - (len + 26) * Math.sin(a);
    const anchor = Math.cos(a) > 0.3 ? "start" : Math.cos(a) < -0.3 ? "end" : "middle";
    parts.push('<text x="' + lx + '" y="' + (ly + 6) + '" text-anchor="' + anchor + '" font-family="' + FONT + '" font-size="22" font-style="italic" fill="' + C.text + '">' + escapeXml(prettyMath(f.label)) + "</text>");
  });
  parts.push('<circle cx="' + cx + '" cy="' + cy + '" r="5" fill="' + C.text + '"/>');
}

function circuitSymbol(type: string, cx: number, cy: number, horizontal: boolean, label: string | undefined, parts: string[]) {
  const g: string[] = [];
  const stroke = 'stroke="' + C.text + '" stroke-width="3" fill="none" stroke-linecap="round"';
  const thick = 'stroke="' + C.text + '" stroke-width="6" fill="none" stroke-linecap="round"';
  switch (type) {
    case "resistor":
      g.push('<polyline points="-40,0 -30,0 -25,-12 -15,12 -5,-12 5,12 15,-12 25,12 30,0 40,0" ' + stroke + "/>");
      break;
    case "capacitor":
      g.push('<line x1="-40" y1="0" x2="-6" y2="0" ' + stroke + '/><line x1="-6" y1="-20" x2="-6" y2="20" ' + stroke + '/><line x1="6" y1="-20" x2="6" y2="20" ' + stroke + '/><line x1="6" y1="0" x2="40" y2="0" ' + stroke + "/>");
      break;
    case "inductor":
      g.push('<path d="M -40 0 L -30 0 A 7.5 7.5 0 0 1 -15 0 A 7.5 7.5 0 0 1 0 0 A 7.5 7.5 0 0 1 15 0 A 7.5 7.5 0 0 1 30 0 L 40 0" ' + stroke + "/>");
      break;
    case "lamp":
      g.push('<line x1="-40" y1="0" x2="-18" y2="0" ' + stroke + '/><circle cx="0" cy="0" r="18" ' + stroke + '/><line x1="-12.7" y1="-12.7" x2="12.7" y2="12.7" ' + stroke + '/><line x1="-12.7" y1="12.7" x2="12.7" y2="-12.7" ' + stroke + '/><line x1="18" y1="0" x2="40" y2="0" ' + stroke + "/>");
      break;
    case "switch":
      g.push('<line x1="-40" y1="0" x2="-15" y2="0" ' + stroke + '/><circle cx="-15" cy="0" r="3.5" fill="' + C.text + '"/><line x1="-15" y1="0" x2="12" y2="-16" ' + stroke + '/><circle cx="15" cy="0" r="3.5" fill="' + C.text + '"/><line x1="15" y1="0" x2="40" y2="0" ' + stroke + "/>");
      break;
    case "ammeter":
    case "voltmeter":
      g.push('<line x1="-40" y1="0" x2="-20" y2="0" ' + stroke + '/><circle cx="0" cy="0" r="20" ' + stroke + '/><line x1="20" y1="0" x2="40" y2="0" ' + stroke + '/><text x="0" y="7" text-anchor="middle" font-family="' + FONT + '" font-size="20" fill="' + C.text + '">' + (type === "ammeter" ? "A" : "V") + "</text>");
      break;
    default:
      throw new Error("Unknown circuit component: " + type);
  }
  parts.push('<g transform="translate(' + cx + " " + cy + ")" + (horizontal ? "" : " rotate(90)") + '">' + g.join("") + "</g>");
  if (label) {
    const lx = horizontal ? cx : cx + 34;
    const ly = horizontal ? cy - 30 : cy + 7;
    parts.push('<text x="' + lx + '" y="' + ly + '" text-anchor="middle" font-family="' + FONT + '" font-size="20" fill="' + C.accent + '">' + escapeXml(prettyMath(label)) + "</text>");
  }
}

function renderCircuit(spec: FigureSpec): string {
  const comps = spec.circuit?.components ?? [];
  if (comps.length === 0) throw new Error("A circuit diagram needs components.");
  if (comps.length > 6) throw new Error("At most 6 components.");
  const layout = spec.circuit?.layout ?? "series";
  const parts: string[] = [];
  header(spec.title ?? "Circuit diagram", parts);
  const L = 170;
  const R = 800;
  const T = 150;
  const B = 500;
  const wire = 'stroke="' + C.text + '" stroke-width="3" fill="none"';
  const thick = 'stroke="' + C.text + '" stroke-width="6" fill="none"';
  const midY = (T + B) / 2;
  // Battery on the left side.
  parts.push('<line x1="' + L + '" y1="' + T + '" x2="' + L + '" y2="' + (midY - 22) + '" ' + wire + "/>");
  parts.push('<line x1="' + L + '" y1="' + (midY + 22) + '" x2="' + L + '" y2="' + B + '" ' + wire + "/>");
  parts.push('<line x1="' + (L - 26) + '" y1="' + (midY - 22) + '" x2="' + (L + 26) + '" y2="' + (midY - 22) + '" ' + wire + "/>");
  parts.push('<line x1="' + (L - 12) + '" y1="' + (midY - 8) + '" x2="' + (L + 12) + '" y2="' + (midY - 8) + '" ' + thick + "/>");
  parts.push('<line x1="' + (L - 26) + '" y1="' + (midY + 8) + '" x2="' + (L + 26) + '" y2="' + (midY + 8) + '" ' + wire + "/>");
  parts.push('<line x1="' + (L - 12) + '" y1="' + (midY + 22) + '" x2="' + (L + 12) + '" y2="' + (midY + 22) + '" ' + thick + "/>");
  parts.push('<text x="' + (L - 40) + '" y="' + (midY - 18) + '" text-anchor="end" font-family="' + FONT + '" font-size="20" fill="' + C.muted + '">+</text>');
  parts.push('<text x="' + (L - 40) + '" y="' + (midY + 30) + '" text-anchor="end" font-family="' + FONT + '" font-size="20" fill="' + C.muted + '">\u2212</text>');
  if (spec.circuit?.source) parts.push('<text x="' + (L - 40) + '" y="' + (midY + 6) + '" text-anchor="end" font-family="' + FONT + '" font-size="20" fill="' + C.accent + '">' + escapeXml(spec.circuit.source) + "</text>");
  if (layout === "series") {
    parts.push('<line x1="' + L + '" y1="' + T + '" x2="' + R + '" y2="' + T + '" ' + wire + "/>");
    parts.push('<line x1="' + R + '" y1="' + T + '" x2="' + R + '" y2="' + B + '" ' + wire + "/>");
    parts.push('<line x1="' + R + '" y1="' + B + '" x2="' + L + '" y2="' + B + '" ' + wire + "/>");
    const span = R - L;
    comps.forEach((c, i) => {
      const x = L + ((i + 1) / (comps.length + 1)) * span;
      parts.push('<rect x="' + (x - 40) + '" y="' + (T - 4) + '" width="80" height="8" fill="' + C.bg + '"/>');
      circuitSymbol(c.type, x, T, true, c.label, parts);
    });
  } else {
    const lastX = L + (comps.length / (comps.length + 1)) * (R - L);
    parts.push('<line x1="' + L + '" y1="' + T + '" x2="' + lastX + '" y2="' + T + '" ' + wire + "/>");
    parts.push('<line x1="' + L + '" y1="' + B + '" x2="' + lastX + '" y2="' + B + '" ' + wire + "/>");
    comps.forEach((c, i) => {
      const x = L + ((i + 1) / (comps.length + 1)) * (R - L);
      parts.push('<line x1="' + x + '" y1="' + T + '" x2="' + x + '" y2="' + B + '" ' + wire + "/>");
      parts.push('<rect x="' + (x - 4) + '" y="' + (midY - 40) + '" width="8" height="80" fill="' + C.bg + '"/>');
      circuitSymbol(c.type, x, midY, false, c.label, parts);
      parts.push('<circle cx="' + x + '" cy="' + T + '" r="4" fill="' + C.text + '"/><circle cx="' + x + '" cy="' + B + '" r="4" fill="' + C.text + '"/>');
    });
  }
  footer(spec.caption, parts);
  return parts.join("\n");
}

function renderOptics(spec: FigureSpec): string {
  const o = spec.optics;
  if (!o) throw new Error("An optics diagram needs optics.focalLength and optics.objectDistance.");
  const element = o.element ?? "convex_lens";
  const fSigned = element === "convex_lens" || element === "concave_mirror" ? Math.abs(o.focalLength) : -Math.abs(o.focalLength);
  const dObj = Math.abs(o.objectDistance);
  const hObj = o.objectHeight ?? 1;
  if (dObj === 0) throw new Error("objectDistance must be non-zero.");
  const isMirror = element.endsWith("mirror");
  // Thin lens / mirror equation: 1/v - 1/u = 1/f with u = -dObj (Cartesian sign convention, light travels +x).
  const invV = 1 / fSigned + 1 / -dObj;
  const v = Math.abs(invV) < 1e-12 ? Number.POSITIVE_INFINITY : 1 / invV;
  const m = Number.isFinite(v) ? (isMirror ? -v / -dObj : v / -dObj) : Number.NaN;
  const hImg = m * hObj;
  const extent = Math.max(dObj, Number.isFinite(v) ? Math.abs(v) : 0, Math.abs(fSigned) * 2) * 1.25;
  const frame: Frame = { left: 60, right: 900, top: 80, bottom: 560 };
  const cx = (frame.left + frame.right) / 2;
  const cy = (frame.top + frame.bottom) / 2;
  const scale = (frame.right - frame.left) / 2 / extent;
  // Ray diagrams are conventionally drawn with a larger vertical scale so the
  // object and image arrows are readable; ratios between heights are preserved.
  const tallest = Math.max(Math.abs(hObj), Number.isFinite(hImg) ? Math.abs(hImg) : 0, 1e-9);
  const hScale = Math.max(scale, Math.min(150 / tallest, scale * 12));
  const X = (x: number) => cx + x * scale;
  const Y = (h: number) => cy - h * hScale;
  const parts: string[] = [];
  header(spec.title ?? "Ray diagram", parts);
  clip("clipO", { left: 8, right: W - 8, top: 64, bottom: OPTICS_RAY_MAX_Y }, parts);
  parts.push('<g clip-path="url(#clipO)">');
  parts.push('<line x1="' + frame.left + '" y1="' + cy + '" x2="' + frame.right + '" y2="' + cy + '" stroke="' + C.axis + '" stroke-width="1.6"/>');
  // Element
  if (isMirror) {
    const curve = element === "concave_mirror" ? 40 : -40;
    parts.push('<path d="M ' + (cx + curve) + " " + (cy - 200) + " Q " + (cx - curve) + " " + cy + " " + (cx + curve) + " " + (cy + 200) + '" fill="none" stroke="' + C.series[5] + '" stroke-width="5"/>');
  } else {
    parts.push('<line x1="' + cx + '" y1="' + (cy - 210) + '" x2="' + cx + '" y2="' + (cy + 210) + '" stroke="' + C.series[5] + '" stroke-width="4"/>');
    const dir = element === "convex_lens" ? 1 : -1;
    for (const s of [-1, 1]) {
      const yTip = cy + s * 210;
      parts.push('<polygon points="' + cx + "," + (yTip + s * 16 * dir) + " " + (cx - 10) + "," + yTip + " " + (cx + 10) + "," + yTip + '" fill="' + C.series[5] + '"/>');
    }
  }
  for (const [x, label] of [[fSigned, "F"], [-fSigned, isMirror ? "" : "F'"]] as Array<[number, string]>) {
    if (!label) continue;
    parts.push('<circle cx="' + X(x) + '" cy="' + cy + '" r="4" fill="' + C.muted + '"/><text x="' + X(x) + '" y="' + (cy + 24) + '" text-anchor="middle" font-family="' + FONT + '" font-size="18" fill="' + C.muted + '">' + label + "</text>");
  }
  // Object arrow
  arrow(X(-dObj), cy, X(-dObj), Y(hObj), C.series[2]!, 4, parts);
  parts.push('<text x="' + X(-dObj) + '" y="' + (Y(hObj) - 12) + '" text-anchor="middle" font-family="' + FONT + '" font-size="18" fill="' + C.series[2] + '">object</text>');
  if (Number.isFinite(v)) {
    const dashed = isMirror ? v > 0 : v < 0;
    const ix = X(v);
    const iy = Y(hImg);
    parts.push('<line x1="' + ix + '" y1="' + cy + '" x2="' + ix + '" y2="' + iy + '" stroke="' + C.accent + '" stroke-width="4"' + (dashed ? ' stroke-dasharray="8 6"' : "") + "/>");
    const s = hImg >= 0 ? -1 : 1;
    parts.push('<polygon points="' + ix + "," + (iy + s * -12) + " " + (ix - 8) + "," + (iy + s * 0) + " " + (ix + 8) + "," + iy + '" fill="' + C.accent + '"/>');
    parts.push('<text x="' + ix + '" y="' + (iy + (hImg >= 0 ? -12 : 26)) + '" text-anchor="middle" font-family="' + FONT + '" font-size="18" fill="' + C.accent + '">image' + (dashed ? " (virtual)" : "") + "</text>");
    // Principal rays from object tip: parallel ray, and ray through centre (lens) .
    const tipX = X(-dObj);
    const tipY = Y(hObj);
    const rayColor = "#F4E285";
    if (!isMirror) {
      // parallel to axis, then through F on the far side (convex) or diverging as if from F (concave)
      parts.push('<line x1="' + tipX + '" y1="' + tipY + '" x2="' + cx + '" y2="' + tipY + '" stroke="' + rayColor + '" stroke-width="2"/>');
      const after = element === "convex_lens" ? fSigned : fSigned;
      const slope = (cy - tipY) / (X(after) - cx) * (element === "convex_lens" ? 1 : 1);
      const endX = frame.right;
      const endY = tipY + slope * (endX - cx);
      parts.push('<line x1="' + cx + '" y1="' + tipY + '" x2="' + endX + '" y2="' + endY + '" stroke="' + rayColor + '" stroke-width="2"/>');
      if (element === "concave_lens") {
        // backward extension to the focal point
        parts.push('<line x1="' + cx + '" y1="' + tipY + '" x2="' + X(fSigned) + '" y2="' + cy + '" stroke="' + rayColor + '" stroke-width="1.5" stroke-dasharray="6 5"/>');
      }
      // central ray, undeviated
      const slopeC = (cy - tipY) / (cx - tipX);
      parts.push('<line x1="' + tipX + '" y1="' + tipY + '" x2="' + frame.right + '" y2="' + (tipY + slopeC * (frame.right - tipX)) + '" stroke="' + rayColor + '" stroke-width="2"/>');
      if (v < 0) {
        parts.push('<line x1="' + cx + '" y1="' + tipY + '" x2="' + ix + '" y2="' + iy + '" stroke="' + rayColor + '" stroke-width="1.5" stroke-dasharray="6 5"/>');
        parts.push('<line x1="' + cx + '" y1="' + cy + '" x2="' + ix + '" y2="' + iy + '" stroke="' + rayColor + '" stroke-width="1.5" stroke-dasharray="6 5"/>');
      }
    }
  }
  const summary = Number.isFinite(v)
    ? "f = " + fmt(fSigned) + ", d_o = " + fmt(dObj) + ", d_i = " + fmt(v) + ", m = " + fmt(m) + " (" + (m < 0 ? "inverted" : "upright") + ", " + (Math.abs(m) > 1 ? "magnified" : "reduced") + ")"
    : "f = " + fmt(fSigned) + ", d_o = " + fmt(dObj) + ": image at infinity";
  parts.push("</g>");
  footer(spec.caption ?? summary, parts);
  return parts.join("\n");
}

/** Axis ranges for 3D figures, written on one line above the caption. */
function axisRangeStrip(axes: Array<[string, number, number]>, parts: string[]) {
  const text = axes.map(([name, a, b]) => prettyMath(name) + " from " + fmt(a) + " to " + fmt(b)).join("      ");
  parts.push('<text x="' + W / 2 + '" y="68" text-anchor="middle" font-family="' + FONT + '" font-size="16" fill="' + C.muted + '">' + escapeXml(text) + "</text>");
}

// ------------------------------------------------------------ entry points

export function renderFigureSvg(spec: FigureSpec): string {
  switch (spec.kind) {
    case "function": return renderFunction(spec);
    case "parametric": return renderParametric(spec, false);
    case "polar": return renderParametric(spec, true);
    case "implicit": return renderImplicit(spec);
    case "scatter": return renderScatterOrLine(spec, false);
    case "line": return renderScatterOrLine(spec, true);
    case "bar": return renderBar(spec);
    case "histogram": return renderHistogram(spec);
    case "box": return renderBox(spec);
    case "surface3d": return renderSurface3d(spec);
    case "curve3d": return renderCurve3d(spec);
    case "vector_field": return renderVectorField(spec, false);
    case "phase_portrait": return renderVectorField(spec, true);
    case "free_body": return renderFreeBody(spec);
    case "circuit": return renderCircuit(spec);
    case "optics": return renderOptics(spec);
    default: throw new Error("Unknown figure kind: " + String(spec.kind));
  }
}

export function renderFigurePng(svg: string, width = 1440): Uint8Array {
  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: width }, font: { loadSystemFonts: true } });
  return resvg.render().asPng();
}

export { findRoots };
