/**
 * Server-side data chart renderer (SVG -> PNG) for .docx documents and previews.
 * Supports bar, line, area, pie, and doughnut charts styled in the active theme pack.
 */

import type { ChartSpec, DocThemePalette } from "./sophia-docs-spec.js";
import { svgToPng } from "./sophia-docs-math.js";

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatVal(v: number, unit?: string): string {
  const num = Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : Number(v.toFixed(1)).toString();
  return unit ? `${num}${unit}` : num;
}

export function renderDataChartSvg(
  chart: ChartSpec,
  theme: DocThemePalette,
  width = 860,
  height = 440,
): string {
  const lines: string[] = [];
  lines.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  lines.push(`<rect x="0" y="0" width="${width}" height="${height}" rx="18" fill="#${theme.surface}" stroke="#${theme.border}" stroke-width="1.5" />`);

  if (chart.title) {
    lines.push(`<text x="36" y="38" fill="#${theme.text}" font-family="DejaVu Sans, Arial, sans-serif" font-size="19" font-weight="700">${escapeXml(chart.title)}</text>`);
  }

  if (chart.type === "pie" || chart.type === "doughnut") {
    const values = chart.series[0]?.values ?? [];
    const total = values.reduce((acc, v) => acc + Math.max(0, v), 0) || 1;
    const cx = 250;
    const cy = 240;
    const r = 142;
    const innerR = chart.type === "doughnut" ? 76 : 0;
    let angle = -Math.PI / 2;

    for (let i = 0; i < chart.labels.length; i += 1) {
      const val = Math.max(0, values[i] ?? 0);
      const frac = val / total;
      const next = angle + frac * Math.PI * 2;
      const color = theme.chartSeries[i % theme.chartSeries.length]!;
      const large = frac > 0.5 ? 1 : 0;
      const x1 = cx + r * Math.cos(angle);
      const y1 = cy + r * Math.sin(angle);
      const x2 = cx + r * Math.cos(next);
      const y2 = cy + r * Math.sin(next);
      if (innerR > 0) {
        const ix1 = cx + innerR * Math.cos(next);
        const iy1 = cy + innerR * Math.sin(next);
        const ix2 = cx + innerR * Math.cos(angle);
        const iy2 = cy + innerR * Math.sin(angle);
        lines.push(`<path d="M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} L ${ix1.toFixed(1)} ${iy1.toFixed(1)} A ${innerR} ${innerR} 0 ${large} 0 ${ix2.toFixed(1)} ${iy2.toFixed(1)} Z" fill="#${color}" stroke="#${theme.surface}" stroke-width="2" />`);
      } else {
        lines.push(`<path d="M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z" fill="#${color}" stroke="#${theme.surface}" stroke-width="2" />`);
      }
      const ly = 112 + i * 34;
      lines.push(`<rect x="460" y="${ly}" width="14" height="14" rx="4" fill="#${color}" />`);
      lines.push(`<text x="484" y="${ly + 12}" fill="#${theme.text}" font-family="DejaVu Sans, Arial, sans-serif" font-size="14">${escapeXml(chart.labels[i]!)} — ${Math.round(frac * 100)}% (${formatVal(val, chart.unit)})</text>`);
      angle = next;
    }
    lines.push("</svg>");
    return lines.join("\n");
  }

  // Bar / Line / Area
  const padL = 72;
  const padR = 36;
  const padT = 68;
  const padB = 64;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const allVals = chart.series.flatMap((s) => s.values);
  const rawMax = Math.max(...allVals, 1);
  const rawMin = Math.min(0, ...allVals);
  const span = Math.max(1, rawMax - rawMin);
  const yMax = rawMax + span * 0.1;
  const yMin = rawMin < 0 ? rawMin - span * 0.1 : 0;

  const sy = (v: number) => padT + (1 - (v - yMin) / (yMax - yMin)) * plotH;

  // Horizontal grid
  for (let i = 0; i <= 4; i += 1) {
    const val = yMin + ((yMax - yMin) * i) / 4;
    const py = sy(val);
    lines.push(`<line x1="${padL}" y1="${py.toFixed(1)}" x2="${padL + plotW}" y2="${py.toFixed(1)}" stroke="#${theme.border}" stroke-opacity="0.6" stroke-width="1" />`);
    lines.push(`<text x="${padL - 10}" y="${(py + 4).toFixed(1)}" text-anchor="end" fill="#${theme.muted}" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">${formatVal(val, chart.unit)}</text>`);
  }

  const n = chart.labels.length;
  const groupW = plotW / Math.max(1, n);

  if (chart.type === "bar") {
    const sCount = chart.series.length;
    const barGap = 6;
    const barW = Math.max(10, Math.min(44, (groupW * 0.72 - barGap * (sCount - 1)) / sCount));
    const zeroY = sy(0);

    for (let i = 0; i < n; i += 1) {
      const gx = padL + i * groupW + groupW / 2;
      const totalBarsW = sCount * barW + (sCount - 1) * barGap;
      const startX = gx - totalBarsW / 2;
      for (let s = 0; s < sCount; s += 1) {
        const val = chart.series[s]!.values[i] ?? 0;
        const bx = startX + s * (barW + barGap);
        const by = Math.min(zeroY, sy(val));
        const bh = Math.max(2, Math.abs(sy(val) - zeroY));
        const color = theme.chartSeries[s % theme.chartSeries.length]!;
        lines.push(`<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="5" fill="#${color}" />`);
        if (n <= 8 && sCount <= 2) {
          lines.push(`<text x="${(bx + barW / 2).toFixed(1)}" y="${(by - 6).toFixed(1)}" text-anchor="middle" fill="#${theme.muted}" font-family="DejaVu Sans, Arial, sans-serif" font-size="11">${formatVal(val, chart.unit)}</text>`);
        }
      }
      lines.push(`<text x="${gx.toFixed(1)}" y="${padT + plotH + 24}" text-anchor="middle" fill="#${theme.muted}" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">${escapeXml(chart.labels[i]!.slice(0, 14))}</text>`);
    }
  } else {
    // line or area
    const stepX = n > 1 ? plotW / (n - 1) : plotW;
    const baseY = sy(Math.max(yMin, 0));
    for (let s = 0; s < chart.series.length; s += 1) {
      const ser = chart.series[s]!;
      const color = theme.chartSeries[s % theme.chartSeries.length]!;
      const pts = ser.values.slice(0, n).map((v, i) => ({ x: padL + i * stepX, y: sy(v), v }));
      if (pts.length === 0) continue;
      if (chart.type === "area") {
        const areaD = [
          `M ${pts[0]!.x.toFixed(1)} ${baseY.toFixed(1)}`,
          ...pts.map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`),
          `L ${pts[pts.length - 1]!.x.toFixed(1)} ${baseY.toFixed(1)} Z`,
        ].join(" ");
        lines.push(`<path d="${areaD}" fill="#${color}" fill-opacity="0.18" />`);
      }
      const lineD = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
      lines.push(`<path d="${lineD}" fill="none" stroke="#${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />`);
      for (const p of pts) {
        lines.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="#${color}" stroke="#${theme.surface}" stroke-width="2" />`);
      }
    }
    for (let i = 0; i < n; i += 1) {
      const lx = padL + i * stepX;
      lines.push(`<text x="${lx.toFixed(1)}" y="${padT + plotH + 24}" text-anchor="middle" fill="#${theme.muted}" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">${escapeXml(chart.labels[i]!.slice(0, 14))}</text>`);
    }
  }

  // Legend
  let lx = width - padR;
  for (let s = chart.series.length - 1; s >= 0; s -= 1) {
    const ser = chart.series[s]!;
    const color = theme.chartSeries[s % theme.chartSeries.length]!;
    const w = Math.min(180, ser.name.length * 7.5 + 32);
    lx -= w;
    lines.push(`<rect x="${lx.toFixed(1)}" y="24" width="12" height="12" rx="3" fill="#${color}" />`);
    lines.push(`<text x="${(lx + 18).toFixed(1)}" y="35" fill="#${theme.text}" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">${escapeXml(ser.name)}</text>`);
  }

  lines.push("</svg>");
  return lines.join("\n");
}

export function renderDataChartPng(chart: ChartSpec, theme: DocThemePalette, width = 1080): Uint8Array {
  const svg = renderDataChartSvg(chart, theme);
  return svgToPng(svg, width);
}
