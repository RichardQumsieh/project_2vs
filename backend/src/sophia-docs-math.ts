/**
 * Teacher-grade math and physics engine:
 *  - Safe recursive-descent math expression evaluator (no eval / Function).
 *  - Publication-grade LaTeX -> standalone SVG via mathjax-full.
 *  - Function & physics curve graph renderer -> SVG.
 *  - High-DPI SVG -> PNG rasterizer via @resvg/resvg-js for embedding in .pptx/.docx.
 */

import { mathjax } from "mathjax-full/js/mathjax.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import { AllPackages } from "mathjax-full/js/input/tex/AllPackages.js";
import { Resvg } from "@resvg/resvg-js";
import type { DocThemePalette, MathGraphSpec } from "./sophia-docs-spec.js";

// ---- Safe mathematical expression evaluator --------------------------------

type Token =
  | { kind: "num"; value: number }
  | { kind: "ident"; value: string }
  | { kind: "op"; value: string }
  | { kind: "lparen" }
  | { kind: "rparen" }
  | { kind: "comma" };

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  ln: Math.log,
  log: Math.log10,
  log10: Math.log10,
  log2: Math.log2,
  exp: Math.exp,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  min: Math.min,
  max: Math.max,
  pow: Math.pow,
};

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  g: 9.81,
};

function tokenize(raw: string): Token[] {
  const input = raw
    .replace(/^[a-zA-Z]s*(s*[a-zA-Z]s*)s*=s*/, "")
    .replace(/^[yY]\s*=\s*/, "")
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/−/g, "-")
    .replace(/π/g, "pi");

  const rawTokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let end = i;
      let dots = 0;
      while (end < input.length && /[0-9.]/.test(input[end]!)) {
        if (input[end] === ".") dots += 1;
        if (dots > 1) break;
        end += 1;
      }
      const num = Number(input.slice(i, end));
      if (!Number.isFinite(num)) throw new Error(`Invalid number near "${input.slice(i, end)}"`);
      rawTokens.push({ kind: "num", value: num });
      i = end;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let end = i;
      while (end < input.length && /[a-zA-Z0-9_]/.test(input[end]!)) end += 1;
      rawTokens.push({ kind: "ident", value: input.slice(i, end) });
      i = end;
      continue;
    }
    if ("+-*/^".includes(ch)) {
      rawTokens.push({ kind: "op", value: ch });
      i += 1;
      continue;
    }
    if (ch === "(") { rawTokens.push({ kind: "lparen" }); i += 1; continue; }
    if (ch === ")") { rawTokens.push({ kind: "rparen" }); i += 1; continue; }
    if (ch === ",") { rawTokens.push({ kind: "comma" }); i += 1; continue; }
    throw new Error(`Unsupported character "${ch}" in math expression`);
  }

  // Insert implicit multiplication: 2x -> 2*x, 2(x+1) -> 2*(x+1), (x+1)(x-1) -> (x+1)*(x-1), x sin(x) -> x*sin(x)
  const out: Token[] = [];
  for (let idx = 0; idx < rawTokens.length; idx += 1) {
    const cur = rawTokens[idx]!;
    const prev = out[out.length - 1];
    if (prev) {
      const prevIsVal = prev.kind === "num" || prev.kind === "rparen" || (prev.kind === "ident" && !(prev.value.toLowerCase() in FUNCTIONS));
      const curStartsVal = cur.kind === "num" || cur.kind === "lparen" || cur.kind === "ident";
      if (prevIsVal && curStartsVal) {
        out.push({ kind: "op", value: "*" });
      }
    }
    out.push(cur);
  }
  return out;
}

export function evaluateMathExpression(expression: string, vars: Record<string, number> = {}): number {
  const tokens = tokenize(expression);
  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpr(): number {
    let left = parseTerm();
    while (peek()?.kind === "op" && (peek() as { kind: "op"; value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { kind: "op"; value: string }).value;
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseUnary();
    while (peek()?.kind === "op" && (peek() as { kind: "op"; value: string }).value.match(/^[*/]$/)) {
      const op = (consume() as { kind: "op"; value: string }).value;
      const right = parseUnary();
      left = op === "*" ? left * right : left / right;
    }
    return left;
  }

  function parseUnary(): number {
    if (peek()?.kind === "op" && (peek() as { kind: "op"; value: string }).value === "-") {
      consume();
      return -parseUnary();
    }
    if (peek()?.kind === "op" && (peek() as { kind: "op"; value: string }).value === "+") {
      consume();
      return parseUnary();
    }
    return parsePower();
  }

  function parsePower(): number {
    const base = parsePrimary();
    if (peek()?.kind === "op" && (peek() as { kind: "op"; value: string }).value === "^") {
      consume();
      const exp = parseUnary();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new Error("Unexpected end of math expression");
    if (tok.kind === "num") {
      consume();
      return tok.value;
    }
    if (tok.kind === "ident") {
      consume();
      const lower = tok.value.toLowerCase();
      if (peek()?.kind === "lparen" && lower in FUNCTIONS) {
        consume(); // '('
        const args: number[] = [];
        if (peek()?.kind !== "rparen") {
          args.push(parseExpr());
          while (peek()?.kind === "comma") {
            consume();
            args.push(parseExpr());
          }
        }
        if (peek()?.kind !== "rparen") throw new Error("Missing closing parenthesis");
        consume();
        return FUNCTIONS[lower]!(...args);
      }
      if (tok.value in vars) return vars[tok.value]!;
      if (lower in vars) return vars[lower]!;
      if (lower in CONSTANTS) return CONSTANTS[lower]!;
      throw new Error(`Unknown identifier "${tok.value}"`);
    }
    if (tok.kind === "lparen") {
      consume();
      const val = parseExpr();
      if (peek()?.kind !== "rparen") throw new Error("Missing closing parenthesis");
      consume();
      return val;
    }
    throw new Error(`Unexpected token in math expression`);
  }

  const result = parseExpr();
  return Number.isFinite(result) ? result : Number.NaN;
}

// ---- MathJax LaTeX -> standalone SVG ---------------------------------------

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

const texInput = new TeX({ packages: AllPackages });
const svgOutput = new SVG({ fontCache: "none" });
const mjDocument = mathjax.document("", { InputJax: texInput, OutputJax: svgOutput });

/**
 * Render a LaTeX expression to a standalone SVG string with crisp vector paths.
 */
export function renderLatexToSvg(latex: string, hexColor = "F4F6FA", display = true): string {
  const color = hexColor.startsWith("#") ? hexColor : `#${hexColor}`;
  const node = mjDocument.convert(latex.trim() || "x", { display });
  const raw = adaptor.innerHTML(node);
  const svgMatch = raw.match(/<svg[\s\S]*<\/svg>/);
  const svg = svgMatch ? svgMatch[0] : `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="48"><text x="8" y="32" fill="${color}" font-size="22">${escapeXml(latex)}</text></svg>`;
  return svg
    .replace(/currentColor/g, color)
    ;
}

/**
 * Rasterize any SVG string into a crisp high-DPI PNG buffer.
 */
export function svgToPng(svg: string, width?: number): Uint8Array {
  const resvg = new Resvg(svg, {
    fitTo: width ? { mode: "width", value: width } : { mode: "zoom", value: 3 },
    font: { loadSystemFonts: true },
  });
  const rendered = resvg.render();
  return rendered.asPng();
}

export function renderLatexToPng(latex: string, hexColor = "F4F6FA", targetWidth = 720): Uint8Array {
  const svg = renderLatexToSvg(latex, hexColor, true);
  return svgToPng(svg, targetWidth);
}

// ---- Publication-grade Math & Physics Function Graph SVG -------------------

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function niceStep(range: number, targetTicks = 6): number {
  const rough = range / Math.max(2, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(rough, 1e-9))));
  const norm = rough / mag;
  const step = norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10;
  return step * mag;
}

function formatTick(v: number): string {
  if (Math.abs(v) < 1e-9) return "0";
  if (Math.abs(v) >= 1000 || Math.abs(v) < 0.01) return v.toExponential(1);
  return Number(v.toFixed(2)).toString();
}

export function renderMathGraphSvg(
  graph: MathGraphSpec,
  theme: DocThemePalette,
  width = 860,
  height = 480,
): string {
  const padL = 68;
  const padR = 32;
  const padT = graph.title ? 54 : 28;
  const padB = 64;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xMin = graph.xMin;
  const xMax = graph.xMax > xMin ? graph.xMax : xMin + 10;
  const samples = 240;

  const sampledCurves = graph.curves.map((curve, idx) => {
    const pts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i <= samples; i += 1) {
      const x = xMin + ((xMax - xMin) * i) / samples;
      let y = Number.NaN;
      try {
        y = evaluateMathExpression(curve.expression, { x, t: x });
      } catch {
        y = Number.NaN;
      }
      pts.push({ x, y });
    }
    const color = curve.color ?? theme.chartSeries[idx % theme.chartSeries.length]!;
    return { curve, pts, color };
  });

  // Determine y bounds
  const finiteYs: number[] = [];
  for (const sc of sampledCurves) {
    for (const p of sc.pts) {
      if (Number.isFinite(p.y) && Math.abs(p.y) < 1e6) finiteYs.push(p.y);
    }
  }
  if (graph.points) {
    for (const p of graph.points) finiteYs.push(p.y);
  }
  finiteYs.sort((a, b) => a - b);
  const p05 = finiteYs[Math.floor(finiteYs.length * 0.02)] ?? -5;
  const p95 = finiteYs[Math.floor(finiteYs.length * 0.98)] ?? 5;
  const autoSpan = Math.max(1, p95 - p05);
  let yMin = graph.yMin ?? Math.floor((p05 - autoSpan * 0.12) * 2) / 2;
  let yMax = graph.yMax ?? Math.ceil((p95 + autoSpan * 0.12) * 2) / 2;
  if (yMax <= yMin) {
    yMin -= 5;
    yMax += 5;
  }

  const sx = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
  const sy = (y: number) => padT + (1 - (y - yMin) / (yMax - yMin)) * plotH;

  const xStep = niceStep(xMax - xMin, 8);
  const yStep = niceStep(yMax - yMin, 6);

  const lines: string[] = [];
  lines.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  lines.push(`<defs><clipPath id="plotClip"><rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" /></clipPath></defs>`);
  lines.push(`<rect x="0" y="0" width="${width}" height="${height}" rx="18" fill="#${theme.surface}" stroke="#${theme.border}" stroke-width="1.5" />`);

  if (graph.title) {
    lines.push(`<text x="${padL}" y="34" fill="#${theme.text}" font-family="DejaVu Sans, Arial, sans-serif" font-size="19" font-weight="700">${escapeXml(graph.title)}</text>`);
  }

  // Gridlines + tick labels
  const xStart = Math.ceil(xMin / xStep) * xStep;
  for (let x = xStart; x <= xMax + 1e-9; x += xStep) {
    const px = sx(x);
    lines.push(`<line x1="${px.toFixed(1)}" y1="${padT}" x2="${px.toFixed(1)}" y2="${padT + plotH}" stroke="#${theme.border}" stroke-opacity="0.55" stroke-width="1" />`);
    lines.push(`<text x="${px.toFixed(1)}" y="${padT + plotH + 20}" text-anchor="middle" fill="#${theme.muted}" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">${formatTick(x)}</text>`);
  }
  const yStart = Math.ceil(yMin / yStep) * yStep;
  for (let y = yStart; y <= yMax + 1e-9; y += yStep) {
    const py = sy(y);
    lines.push(`<line x1="${padL}" y1="${py.toFixed(1)}" x2="${padL + plotW}" y2="${py.toFixed(1)}" stroke="#${theme.border}" stroke-opacity="0.55" stroke-width="1" />`);
    lines.push(`<text x="${padL - 10}" y="${(py + 4).toFixed(1)}" text-anchor="end" fill="#${theme.muted}" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">${formatTick(y)}</text>`);
  }

  // Primary axes (x=0, y=0) if in view
  if (xMin <= 0 && xMax >= 0) {
    const px0 = sx(0);
    lines.push(`<line x1="${px0.toFixed(1)}" y1="${padT}" x2="${px0.toFixed(1)}" y2="${padT + plotH}" stroke="#${theme.muted}" stroke-width="1.8" />`);
  }
  if (yMin <= 0 && yMax >= 0) {
    const py0 = sy(0);
    lines.push(`<line x1="${padL}" y1="${py0.toFixed(1)}" x2="${padL + plotW}" y2="${py0.toFixed(1)}" stroke="#${theme.muted}" stroke-width="1.8" />`);
  }

  // Shaded area under curve (e.g. definite integral)
  if (graph.shade) {
    const target = sampledCurves[graph.shade.curveIndex] ?? sampledCurves[0];
    if (target) {
      const from = Math.min(graph.shade.from, graph.shade.to);
      const to = Math.max(graph.shade.from, graph.shade.to);
      const baseY = sy(Math.max(yMin, Math.min(yMax, 0)));
      const region = target.pts.filter((p) => p.x >= from && p.x <= to && Number.isFinite(p.y));
      if (region.length >= 2) {
        const dParts = [
          `M ${sx(region[0]!.x).toFixed(1)} ${baseY.toFixed(1)}`,
          ...region.map((p) => `L ${sx(p.x).toFixed(1)} ${sy(p.y).toFixed(1)}`),
          `L ${sx(region[region.length - 1]!.x).toFixed(1)} ${baseY.toFixed(1)} Z`,
        ];
        lines.push(`<path d="${dParts.join(" ")}" fill="#${target.color}" fill-opacity="0.22" clip-path="url(#plotClip)" />`);
      }
    }
  }

  // Curves (split on NaN or huge vertical jumps / asymptotes)
  const yRange = yMax - yMin;
  for (const sc of sampledCurves) {
    let seg: string[] = [];
    let prevY: number | null = null;
    const flush = () => {
      if (seg.length >= 2) {
        lines.push(`<path d="${seg.join(" ")}" fill="none" stroke="#${sc.color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" clip-path="url(#plotClip)" />`);
      }
      seg = [];
    };
    for (const p of sc.pts) {
      if (!Number.isFinite(p.y) || Math.abs(p.y - yMin) > yRange * 4) {
        flush();
        prevY = null;
        continue;
      }
      if (prevY !== null && Math.abs(p.y - prevY) > yRange * 0.7) {
        flush();
      }
      const cmd = seg.length === 0 ? "M" : "L";
      seg.push(`${cmd} ${sx(p.x).toFixed(1)} ${sy(p.y).toFixed(1)}`);
      prevY = p.y;
    }
    flush();
  }

  // Annotated key points
  if (graph.points) {
    for (const pt of graph.points) {
      if (pt.x < xMin || pt.x > xMax || pt.y < yMin || pt.y > yMax) continue;
      const px = sx(pt.x);
      const py = sy(pt.y);
      lines.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="5.5" fill="#${theme.accent}" stroke="#${theme.bg}" stroke-width="2" />`);
      lines.push(`<text x="${(px + 9).toFixed(1)}" y="${(py - 8).toFixed(1)}" fill="#${theme.text}" font-family="DejaVu Sans, Arial, sans-serif" font-size="12" font-weight="600">${escapeXml(pt.label)}</text>`);
    }
  }

  // Axis labels
  lines.push(`<text x="${(padL + plotW / 2).toFixed(1)}" y="${height - 14}" text-anchor="middle" fill="#${theme.muted}" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" font-weight="600">${escapeXml(graph.xLabel)}</text>`);
  lines.push(`<text x="20" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 20 ${(padT + plotH / 2).toFixed(1)})" fill="#${theme.muted}" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" font-weight="600">${escapeXml(graph.yLabel)}</text>`);

  // Legend
  let lx = width - padR;
  for (let i = sampledCurves.length - 1; i >= 0; i -= 1) {
    const sc = sampledCurves[i]!;
    const labelW = Math.min(200, sc.curve.label.length * 7.5 + 32);
    lx -= labelW;
    lines.push(`<rect x="${lx.toFixed(1)}" y="18" width="12" height="12" rx="3" fill="#${sc.color}" />`);
    lines.push(`<text x="${(lx + 18).toFixed(1)}" y="29" fill="#${theme.text}" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">${escapeXml(sc.curve.label)}</text>`);
  }

  lines.push("</svg>");
  return lines.join("\n");
}
