/**
 * Premium .pptx presentation renderer using pptxgenjs + OOXML animation injection.
 */

import PptxGenJSImport from "pptxgenjs";
type PptxCtor = typeof PptxGenJSImport.default;
type PptxInstance = InstanceType<PptxCtor>;
type PptxSlide = ReturnType<PptxInstance["addSlide"]>;
type PptxTableRow = PptxGenJSImport.default.TableRow;
type PptxChartName = PptxGenJSImport.default.CHART_NAME;
const PptxGenJS: PptxCtor = (PptxGenJSImport as unknown as { default?: PptxCtor }).default ?? (PptxGenJSImport as unknown as PptxCtor);
import {
  getDocTheme,
  type DocThemePalette,
  type PresentationSpec,
  type SlideSpec,
} from "./sophia-docs-spec.js";
import { applyPptxAnimations } from "./sophia-docs-ooxml.js";
import { renderLatexToPng, renderMathGraphSvg, svgToPng } from "./sophia-docs-math.js";

export type SlideImageMap = Map<number, { dataUri: string; mime: string }>;

const W = 13.333;
const H = 7.5;

function toDataUri(bytes: Uint8Array, mime = "image/png"): string {
  return "data:" + mime + ";base64," + Buffer.from(bytes).toString("base64");
}

function addChrome(
  slide: PptxSlide,
  theme: DocThemePalette,
  slideIndex: number,
  totalSlides: number,
  deckTitle: string,
  rtl: boolean,
  isHero: boolean,
) {
  slide.background = { color: theme.bg };
  if (isHero) return;

  slide.addShape("rect", {
    x: 0,
    y: 0,
    w: W,
    h: 0.06,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  slide.addShape("rect", {
    x: 0.65,
    y: H - 0.52,
    w: W - 1.3,
    h: 0.015,
    fill: { color: theme.border },
    line: { color: theme.border, pt: 0 },
  });

  slide.addText(deckTitle, {
    x: rtl ? W - 6.65 : 0.65,
    y: H - 0.44,
    w: 6.0,
    h: 0.3,
    fontSize: 9.5,
    color: theme.muted,
    fontFace: rtl ? "Arial" : "Calibri",
    align: rtl ? "right" : "left",
    rtlMode: rtl,
  });

  slide.addText(String(slideIndex + 1) + " / " + String(totalSlides), {
    x: rtl ? 0.65 : W - 2.15,
    y: H - 0.44,
    w: 1.5,
    h: 0.3,
    fontSize: 9.5,
    bold: true,
    color: theme.accent,
    fontFace: "Calibri",
    align: rtl ? "left" : "right",
  });
}

function addHeader(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  if (spec.kicker) {
    slide.addText(spec.kicker.toUpperCase(), {
      x: 0.65,
      y: 0.34,
      w: W - 1.3,
      h: 0.3,
      fontSize: 10.5,
      bold: true,
      color: theme.accent,
      fontFace: font,
      align,
      rtlMode: rtl,
      charSpacing: rtl ? 0 : 2,
    });
  }
  slide.addText(spec.title, {
    x: 0.65,
    y: spec.kicker ? 0.62 : 0.42,
    w: W - 1.3,
    h: 0.68,
    fontSize: 28,
    bold: true,
    color: theme.text,
    fontFace: font,
    align,
    rtlMode: rtl,
    valign: "top",
  });
  if (spec.subtitle) {
    slide.addText(spec.subtitle, {
      x: 0.65,
      y: spec.kicker ? 1.28 : 1.1,
      w: W - 1.3,
      h: 0.42,
      fontSize: 13.5,
      color: theme.muted,
      fontFace: font,
      align,
      rtlMode: rtl,
    });
  }
}

function renderTitleSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  deck: PresentationSpec,
  theme: DocThemePalette,
  rtl: boolean,
  image?: { dataUri: string },
) {
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";

  slide.addShape("rect", {
    x: rtl ? 0 : W - 0.35,
    y: 0,
    w: 0.35,
    h: H,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  const hasImage = Boolean(image);
  const textW = hasImage ? 7.1 : 11.2;
  const textX = rtl ? (hasImage ? W - 0.85 - textW : 1.1) : 0.9;

  if (image) {
    const imgX = rtl ? 0.8 : W - 5.1;
    slide.addShape("roundRect", {
      x: imgX - 0.08,
      y: 1.05,
      w: 4.36,
      h: 5.4,
      rectRadius: 0.14,
      fill: { color: theme.surface },
      line: { color: theme.border, pt: 1 },
    });
    slide.addImage({
      data: image.dataUri,
      x: imgX,
      y: 1.13,
      w: 4.2,
      h: 5.24,
      sizing: { type: "cover", w: 4.2, h: 5.24 },
    });
  }

  if (spec.kicker) {
    slide.addText(spec.kicker.toUpperCase(), {
      x: textX,
      y: 1.45,
      w: textW,
      h: 0.36,
      fontSize: 11.5,
      bold: true,
      color: theme.accent,
      fontFace: font,
      align,
      rtlMode: rtl,
      charSpacing: rtl ? 0 : 2.5,
    });
  }

  slide.addText(spec.title, {
    x: textX,
    y: 1.9,
    w: textW,
    h: 2.1,
    fontSize: 42,
    bold: true,
    color: theme.text,
    fontFace: font,
    align,
    rtlMode: rtl,
    valign: "top",
  });

  slide.addShape("rect", {
    x: rtl ? textX + textW - 1.6 : textX,
    y: 4.12,
    w: 1.6,
    h: 0.07,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  if (spec.subtitle || deck.subtitle) {
    slide.addText(spec.subtitle || deck.subtitle, {
      x: textX,
      y: 4.38,
      w: textW,
      h: 1.2,
      fontSize: 17,
      color: theme.muted,
      fontFace: font,
      align,
      rtlMode: rtl,
    });
  }

  const dateStr = new Date().toISOString().slice(0, 10);
  slide.addText(deck.author + "  ·  " + dateStr, {
    x: textX,
    y: 6.35,
    w: textW,
    h: 0.4,
    fontSize: 12,
    color: theme.muted,
    fontFace: font,
    align,
    rtlMode: rtl,
  });
}

function renderSectionSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
  index: number,
) {
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";

  slide.addShape("rect", {
    x: 0,
    y: 0,
    w: W,
    h: H,
    fill: { color: theme.surface },
    line: { color: theme.surface, pt: 0 },
  });

  slide.addText(String(index).padStart(2, "0"), {
    x: rtl ? W - 3.6 : 0.85,
    y: 1.15,
    w: 2.8,
    h: 1.4,
    fontSize: 78,
    bold: true,
    color: theme.accent,
    fontFace: "Calibri",
    align,
  });

  slide.addShape("rect", {
    x: rtl ? W - 2.65 : 0.85,
    y: 2.75,
    w: 1.8,
    h: 0.08,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  slide.addText(spec.title, {
    x: 0.85,
    y: 3.1,
    w: W - 1.7,
    h: 1.5,
    fontSize: 38,
    bold: true,
    color: theme.text,
    fontFace: font,
    align,
    rtlMode: rtl,
  });

  if (spec.subtitle) {
    slide.addText(spec.subtitle, {
      x: 0.85,
      y: 4.7,
      w: W - 1.7,
      h: 1.1,
      fontSize: 17,
      color: theme.muted,
      fontFace: font,
      align,
      rtlMode: rtl,
    });
  }
}

function renderTwoColumnSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";

  const hasMetrics = (spec.metrics?.length ?? 0) > 0;
  const colY = spec.subtitle ? 1.82 : 1.52;
  const colH = hasMetrics ? 3.55 : 4.85;
  const colW = 5.75;
  const leftX = rtl ? W - 0.65 - colW : 0.65;
  const rightX = rtl ? 0.65 : 0.65 + colW + 0.53;

  const leftItems = spec.leftBullets ?? spec.bullets?.slice(0, Math.ceil((spec.bullets?.length ?? 0) / 2)) ?? [];
  const rightItems = spec.rightBullets ?? spec.bullets?.slice(Math.ceil((spec.bullets?.length ?? 0) / 2)) ?? [];

  const drawColumn = (x: number, heading: string | undefined, items: string[], accentBar: string) => {
    slide.addShape("roundRect", {
      x,
      y: colY,
      w: colW,
      h: colH,
      rectRadius: 0.12,
      fill: { color: theme.surface },
      line: { color: theme.border, pt: 1 },
    });
    slide.addShape("rect", {
      x: x + 0.25,
      y: colY + 0.24,
      w: 0.7,
      h: 0.06,
      fill: { color: accentBar },
      line: { color: accentBar, pt: 0 },
    });
    if (heading) {
      slide.addText(heading, {
        x: x + 0.25,
        y: colY + 0.4,
        w: colW - 0.5,
        h: 0.46,
        fontSize: 16.5,
        bold: true,
        color: theme.text,
        fontFace: font,
        align,
        rtlMode: rtl,
      });
    }
    if (items.length > 0) {
      slide.addText(
        items.map((item) => ({
          text: item,
          options: { bullet: { indent: 14 }, paraSpaceAfter: 9 },
        })),
        {
          x: x + 0.25,
          y: colY + (heading ? 0.94 : 0.48),
          w: colW - 0.5,
          h: colH - (heading ? 1.15 : 0.7),
          fontSize: 13.5,
          color: theme.text,
          fontFace: font,
          align,
          rtlMode: rtl,
          valign: "top",
        },
      );
    }
  };

  drawColumn(leftX, spec.leftTitle, leftItems, theme.accent);
  drawColumn(rightX, spec.rightTitle, rightItems, theme.accentAlt);

  if (hasMetrics && spec.metrics) {
    const kpiCount = spec.metrics.length;
    const gap = 0.25;
    const cardW = (W - 1.3 - gap * (kpiCount - 1)) / kpiCount;
    const kpiY = colY + colH + 0.25;
    spec.metrics.forEach((m, idx) => {
      const kx = 0.65 + idx * (cardW + gap);
      slide.addShape("roundRect", {
        x: kx,
        y: kpiY,
        w: cardW,
        h: 1.05,
        rectRadius: 0.1,
        fill: { color: theme.surfaceAlt },
        line: { color: theme.border, pt: 1 },
      });
      slide.addText(m.value, {
        x: kx + 0.18,
        y: kpiY + 0.12,
        w: cardW - 0.36,
        h: 0.46,
        fontSize: 22,
        bold: true,
        color: theme.accent,
        fontFace: "Calibri",
        align,
      });
      slide.addText(m.label, {
        x: kx + 0.18,
        y: kpiY + 0.6,
        w: cardW - 0.36,
        h: 0.34,
        fontSize: 11,
        color: theme.muted,
        fontFace: font,
        align,
        rtlMode: rtl,
      });
    });
  }
}

function renderChartSlide(
  pptx: PptxInstance,
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  const chart = spec.chart;
  const topY = spec.subtitle ? 1.8 : 1.52;
  const chartH = 4.9;
  const hasAside = Boolean(spec.callout || (spec.bullets && spec.bullets.length > 0));
  const chartW = hasAside ? 7.9 : W - 1.3;
  const chartX = rtl && hasAside ? W - 0.65 - chartW : 0.65;

  if (chart) {
    const typeMap: Record<string, PptxChartName> = {
      bar: pptx.ChartType.bar,
      line: pptx.ChartType.line,
      area: pptx.ChartType.area,
      pie: pptx.ChartType.pie,
      doughnut: pptx.ChartType.doughnut,
    };
    const chartData = chart.series.map((s) => ({
      name: s.name,
      labels: chart.labels,
      values: s.values.slice(0, chart.labels.length),
    }));

    slide.addShape("roundRect", {
      x: chartX,
      y: topY,
      w: chartW,
      h: chartH,
      rectRadius: 0.12,
      fill: { color: theme.surface },
      line: { color: theme.border, pt: 1 },
    });

    slide.addChart(typeMap[chart.type] ?? pptx.ChartType.bar, chartData, {
      x: chartX + 0.2,
      y: topY + 0.15,
      w: chartW - 0.4,
      h: chartH - 0.3,
      chartColors: [...theme.chartSeries],
      showLegend: true,
      legendPos: "b",
      legendColor: theme.muted,
      legendFontSize: 10,
      showTitle: Boolean(chart.title),
      title: chart.title ?? "",
      titleColor: theme.text,
      titleFontSize: 13,
      catAxisLabelColor: theme.muted,
      valAxisLabelColor: theme.muted,
      valGridLine: { color: theme.border, style: "dash", size: 0.5 },
      catGridLine: { style: "none" },
      dataLabelColor: theme.text,
      showValue: chart.labels.length <= 8 && chart.series.length === 1,
    });
  }

  if (hasAside) {
    const asideX = rtl ? 0.65 : chartX + chartW + 0.35;
    const asideW = W - 1.3 - chartW - 0.35;
    slide.addShape("roundRect", {
      x: asideX,
      y: topY,
      w: asideW,
      h: chartH,
      rectRadius: 0.12,
      fill: { color: theme.surfaceAlt },
      line: { color: theme.border, pt: 1 },
    });
    if (spec.callout) {
      slide.addText(spec.callout, {
        x: asideX + 0.24,
        y: topY + 0.28,
        w: asideW - 0.48,
        h: 1.5,
        fontSize: 14,
        bold: true,
        color: theme.accent,
        fontFace: font,
        align,
        rtlMode: rtl,
        valign: "top",
      });
    }
    if (spec.bullets && spec.bullets.length > 0) {
      slide.addText(
        spec.bullets.map((b) => ({ text: b, options: { bullet: { indent: 12 }, paraSpaceAfter: 8 } })),
        {
          x: asideX + 0.24,
          y: topY + (spec.callout ? 1.85 : 0.32),
          w: asideW - 0.48,
          h: chartH - (spec.callout ? 2.1 : 0.6),
          fontSize: 12.5,
          color: theme.text,
          fontFace: font,
          align,
          rtlMode: rtl,
          valign: "top",
        },
      );
    }
  }
}

function renderTableSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  const table = spec.table;
  const topY = spec.subtitle ? 1.82 : 1.52;
  if (!table) return;

  const headers = rtl ? [...table.headers].reverse() : table.headers;
  const headerRow: PptxTableRow = headers.map((h) => ({
    text: h,
    options: {
      bold: true,
      color: theme.dark ? theme.bg : "FFFFFF",
      fill: { color: theme.accent },
      fontFace: font,
      fontSize: 12.5,
      align,
      valign: "middle",
      margin: [8, 10, 8, 10],
    },
  }));

  const bodyRows: PptxTableRow[] = table.rows.map((row, rIdx) => {
    const ordered = rtl ? [...row].reverse() : row;
    const fill = rIdx % 2 === 0 ? theme.surface : theme.surfaceAlt;
    return headers.map((_, cIdx) => ({
      text: ordered[cIdx] ?? "",
      options: {
        color: theme.text,
        fill: { color: fill },
        fontFace: font,
        fontSize: 11.5,
        align,
        valign: "middle",
        margin: [7, 10, 7, 10],
      },
    }));
  });

  slide.addTable([headerRow, ...bodyRows], {
    x: 0.65,
    y: topY,
    w: W - 1.3,
    border: { type: "solid", color: theme.border, pt: 0.75 },
    autoPage: false,
  });

  if (spec.callout || table.caption) {
    slide.addText(spec.callout ?? table.caption ?? "", {
      x: 0.65,
      y: H - 1.12,
      w: W - 1.3,
      h: 0.45,
      fontSize: 12,
      italic: true,
      color: theme.muted,
      fontFace: font,
      align,
      rtlMode: rtl,
    });
  }
}

function renderQuoteSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  const quoteText = spec.quote?.text ?? spec.subtitle ?? spec.title;
  const author = spec.quote?.author ?? "";
  const role = spec.quote?.role ?? "";

  slide.addShape("roundRect", {
    x: 0.9,
    y: 1.05,
    w: W - 1.8,
    h: 5.3,
    rectRadius: 0.16,
    fill: { color: theme.surface },
    line: { color: theme.border, pt: 1 },
  });

  slide.addText("“", {
    x: rtl ? W - 2.3 : 1.3,
    y: 1.15,
    w: 1.0,
    h: 1.1,
    fontSize: 84,
    bold: true,
    color: theme.accent,
    fontFace: "Georgia",
    align,
  });

  slide.addText(quoteText, {
    x: 1.5,
    y: 2.15,
    w: W - 3.0,
    h: 2.6,
    fontSize: 25,
    italic: true,
    color: theme.text,
    fontFace: rtl ? "Arial" : "Georgia",
    align,
    rtlMode: rtl,
    valign: "middle",
  });

  slide.addShape("rect", {
    x: rtl ? W - 3.1 : 1.5,
    y: 4.95,
    w: 1.6,
    h: 0.05,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  if (author) {
    slide.addText(role ? author + " — " + role : author, {
      x: 1.5,
      y: 5.18,
      w: W - 3.0,
      h: 0.5,
      fontSize: 14,
      bold: true,
      color: theme.accent,
      fontFace: font,
      align,
      rtlMode: rtl,
    });
  }
}

function renderImageSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
  image?: { dataUri: string },
) {
  addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  const topY = spec.subtitle ? 1.82 : 1.52;
  const panelH = 4.9;
  const imgW = 6.2;
  const textW = W - 1.3 - imgW - 0.4;
  const imgX = rtl ? W - 0.65 - imgW : 0.65;
  const textX = rtl ? 0.65 : imgX + imgW + 0.4;

  slide.addShape("roundRect", {
    x: imgX,
    y: topY,
    w: imgW,
    h: panelH,
    rectRadius: 0.14,
    fill: { color: theme.surface },
    line: { color: theme.border, pt: 1 },
  });

  if (image) {
    slide.addImage({
      data: image.dataUri,
      x: imgX + 0.1,
      y: topY + 0.1,
      w: imgW - 0.2,
      h: panelH - (spec.imageCaption ? 0.6 : 0.2),
      sizing: { type: "cover", w: imgW - 0.2, h: panelH - (spec.imageCaption ? 0.6 : 0.2) },
    });
  } else {
    slide.addText(spec.imageCaption || spec.title, {
      x: imgX + 0.4,
      y: topY + 1.8,
      w: imgW - 0.8,
      h: 1.2,
      fontSize: 16,
      italic: true,
      color: theme.muted,
      fontFace: font,
      align: "center",
      rtlMode: rtl,
    });
  }

  if (spec.imageCaption) {
    slide.addText(spec.imageCaption, {
      x: imgX + 0.18,
      y: topY + panelH - 0.44,
      w: imgW - 0.36,
      h: 0.34,
      fontSize: 10.5,
      color: theme.muted,
      fontFace: font,
      align,
      rtlMode: rtl,
    });
  }

  slide.addShape("roundRect", {
    x: textX,
    y: topY,
    w: textW,
    h: panelH,
    rectRadius: 0.14,
    fill: { color: theme.surfaceAlt },
    line: { color: theme.border, pt: 1 },
  });

  const bullets = spec.bullets ?? [];
  if (bullets.length > 0) {
    slide.addText(
      bullets.map((b) => ({ text: b, options: { bullet: { indent: 14 }, paraSpaceAfter: 11 } })),
      {
        x: textX + 0.28,
        y: topY + 0.35,
        w: textW - 0.56,
        h: panelH - 0.7,
        fontSize: 14,
        color: theme.text,
        fontFace: font,
        align,
        rtlMode: rtl,
        valign: "top",
      },
    );
  }
}

function renderTimelineSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  const items = spec.timeline ?? [];
  if (items.length === 0) return;

  const ordered = rtl ? [...items].reverse() : items;
  const count = ordered.length;
  const trackY = 3.25;

  slide.addShape("rect", {
    x: 0.85,
    y: trackY,
    w: W - 1.7,
    h: 0.05,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  const gap = 0.22;
  const cardW = (W - 1.3 - gap * (count - 1)) / count;

  ordered.forEach((item, idx) => {
    const cx = 0.65 + idx * (cardW + gap);
    const nodeX = cx + cardW / 2 - 0.22;

    slide.addText(item.date, {
      x: cx,
      y: 2.38,
      w: cardW,
      h: 0.42,
      fontSize: 13,
      bold: true,
      color: theme.accent,
      fontFace: font,
      align: "center",
      rtlMode: rtl,
    });

    slide.addShape("ellipse", {
      x: nodeX,
      y: trackY - 0.2,
      w: 0.44,
      h: 0.44,
      fill: { color: theme.accent },
      line: { color: theme.bg, pt: 2 },
    });
    const stepNum = rtl ? count - idx : idx + 1;
    slide.addText(String(stepNum), {
      x: nodeX,
      y: trackY - 0.2,
      w: 0.44,
      h: 0.44,
      fontSize: 11.5,
      bold: true,
      color: theme.dark ? theme.bg : "FFFFFF",
      fontFace: "Calibri",
      align: "center",
      valign: "middle",
    });

    slide.addShape("roundRect", {
      x: cx,
      y: trackY + 0.46,
      w: cardW,
      h: 2.85,
      rectRadius: 0.12,
      fill: { color: theme.surface },
      line: { color: theme.border, pt: 1 },
    });

    slide.addText(item.title, {
      x: cx + 0.16,
      y: trackY + 0.62,
      w: cardW - 0.32,
      h: 0.56,
      fontSize: 13.5,
      bold: true,
      color: theme.text,
      fontFace: font,
      align,
      rtlMode: rtl,
    });

    slide.addText(item.detail, {
      x: cx + 0.16,
      y: trackY + 1.24,
      w: cardW - 0.32,
      h: 1.9,
      fontSize: 11.5,
      color: theme.muted,
      fontFace: font,
      align,
      rtlMode: rtl,
      valign: "top",
    });
  });
}

function renderMathSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  const math = spec.math;
  if (!math) return;

  const topY = spec.subtitle ? 1.78 : 1.5;
  const hasGraph = Boolean(math.graph);
  const leftW = hasGraph ? 6.15 : W - 1.3;
  const leftX = rtl && hasGraph ? W - 0.65 - leftW : 0.65;

  slide.addShape("roundRect", {
    x: leftX,
    y: topY,
    w: leftW,
    h: 1.18,
    rectRadius: 0.12,
    fill: { color: theme.surface },
    line: { color: theme.accent, pt: 1.2 },
  });

  try {
    const formulaPng = renderLatexToPng(math.formulaLatex, theme.text, 780);
    slide.addImage({
      data: toDataUri(formulaPng),
      x: leftX + 0.25,
      y: topY + 0.16,
      w: leftW - 0.5,
      h: 0.86,
      sizing: { type: "contain", w: leftW - 0.5, h: 0.86 },
    });
  } catch {
    slide.addText(math.formulaLatex, {
      x: leftX + 0.25,
      y: topY + 0.2,
      w: leftW - 0.5,
      h: 0.8,
      fontSize: 18,
      bold: true,
      color: theme.accent,
      fontFace: "Cambria Math",
      align: "center",
    });
  }

  const stepsY = topY + 1.34;
  const availH = H - 0.65 - stepsY;
  const steps = math.steps.slice(0, 5);
  const stepH = Math.min(0.86, (availH - 0.1 * (steps.length - 1)) / Math.max(1, steps.length));

  steps.forEach((st, idx) => {
    const sy = stepsY + idx * (stepH + 0.09);
    slide.addShape("roundRect", {
      x: leftX,
      y: sy,
      w: leftW,
      h: stepH,
      rectRadius: 0.09,
      fill: { color: theme.surfaceAlt },
      line: { color: theme.border, pt: 0.75 },
    });
    const text = String(idx + 1) + ". " + st.title + ": " + st.explanation;
    slide.addText(text, {
      x: leftX + 0.18,
      y: sy + 0.06,
      w: leftW - 0.36,
      h: stepH - 0.12,
      fontSize: 11.5,
      color: theme.text,
      fontFace: font,
      align,
      rtlMode: rtl,
      valign: "middle",
    });
  });

  if (hasGraph && math.graph) {
    const graphW = W - 1.3 - leftW - 0.35;
    const graphX = rtl ? 0.65 : leftX + leftW + 0.35;
    try {
      const svg = renderMathGraphSvg(math.graph, theme, 860, 560);
      const png = svgToPng(svg, 1080);
      slide.addImage({
        data: toDataUri(png),
        x: graphX,
        y: topY,
        w: graphW,
        h: 4.15,
        sizing: { type: "contain", w: graphW, h: 4.15 },
      });
    } catch {
      // ignore graph render failure
    }

    if (math.finalAnswerLatex) {
      slide.addShape("roundRect", {
        x: graphX,
        y: topY + 4.3,
        w: graphW,
        h: 0.78,
        rectRadius: 0.1,
        fill: { color: theme.surface },
        line: { color: theme.accent, pt: 1.2 },
      });
      try {
        const ansPng = renderLatexToPng(math.finalAnswerLatex, theme.accent, 600);
        slide.addImage({
          data: toDataUri(ansPng),
          x: graphX + 0.2,
          y: topY + 4.38,
          w: graphW - 0.4,
          h: 0.62,
          sizing: { type: "contain", w: graphW - 0.4, h: 0.62 },
        });
      } catch {
        slide.addText(math.finalAnswerLatex, {
          x: graphX + 0.2,
          y: topY + 4.4,
          w: graphW - 0.4,
          h: 0.56,
          fontSize: 15,
          bold: true,
          color: theme.accent,
          align: "center",
        });
      }
    }
  }
}

export async function renderPresentationPptx(
  spec: PresentationSpec,
  images: SlideImageMap = new Map(),
): Promise<Uint8Array> {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.title = spec.title;
  pptx.subject = spec.subtitle || spec.title;
  pptx.author = spec.author;
  pptx.company = "Sophia Studio";

  const theme = getDocTheme(spec.theme);
  const rtl = spec.language === "ar";
  let sectionCounter = 0;

  spec.slides.forEach((slideSpec, idx) => {
    const slide = pptx.addSlide();
    const isHero = slideSpec.layout === "title" || slideSpec.layout === "section";
    addChrome(slide, theme, idx, spec.slides.length, spec.title, rtl, isHero);

    switch (slideSpec.layout) {
      case "title":
        renderTitleSlide(slide, slideSpec, spec, theme, rtl, images.get(idx));
        break;
      case "section":
        sectionCounter += 1;
        renderSectionSlide(slide, slideSpec, theme, rtl, sectionCounter);
        break;
      case "two_column":
        renderTwoColumnSlide(slide, slideSpec, theme, rtl);
        break;
      case "chart":
        renderChartSlide(pptx, slide, slideSpec, theme, rtl);
        break;
      case "table":
        renderTableSlide(slide, slideSpec, theme, rtl);
        break;
      case "quote":
        renderQuoteSlide(slide, slideSpec, theme, rtl);
        break;
      case "image":
        renderImageSlide(slide, slideSpec, theme, rtl, images.get(idx));
        break;
      case "timeline":
        renderTimelineSlide(slide, slideSpec, theme, rtl);
        break;
      case "math":
        renderMathSlide(slide, slideSpec, theme, rtl);
        break;
    }

    if (slideSpec.speakerNotes) {
      slide.addNotes(slideSpec.speakerNotes);
    }
  });

  const raw = await pptx.write({ outputType: "uint8array" });
  const rawBytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer);

  return applyPptxAnimations(
    rawBytes,
    spec.slides.map((s) => ({
      transition: s.transition ?? "fade",
      animation: s.animation ?? "fly_up",
    })),
  );
}
