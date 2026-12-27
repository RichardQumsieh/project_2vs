/**
 * Commercial-grade .pptx presentation renderer using pptxgenjs + OOXML animation injection.
 *
 * Layouts: title, section, bullets, two_column, chart, table, quote, image, timeline, summary, math.
 * Every text box uses computed font auto-fitting + OOXML shrink-on-overflow (normAutofit),
 * and every bullet list sets explicit breakLine: true so runs never glue together.
 */

import PptxGenJSImport from "pptxgenjs";
type PptxCtor = typeof PptxGenJSImport.default;
type PptxInstance = InstanceType<PptxCtor>;
type PptxSlide = ReturnType<PptxInstance["addSlide"]>;
type PptxTableRow = PptxGenJSImport.default.TableRow;
type PptxChartName = PptxGenJSImport.default.CHART_NAME;
type PptxTextProps = PptxGenJSImport.default.TextProps;
const PptxGenJS: PptxCtor =
  (PptxGenJSImport as unknown as { default?: PptxCtor }).default ??
  (PptxGenJSImport as unknown as PptxCtor);
import {
  getDocTheme,
  type DocThemePalette,
  type PresentationSpec,
  type SlideSpec,
} from "./sophia-docs-spec.js";
import { applyPptxAnimations } from "./sophia-docs-ooxml.js";
import { applyPptxRtlFixes } from "./sophia-docs-rtl.js";
import { renderLatexToPng, renderMathGraphSvg, svgToPng } from "./sophia-docs-math.js";

export type SlideImageMap = Map<number, { dataUri: string; mime: string }>;

const W = 13.333;
const H = 7.5;
const MARGIN_X = 0.65;
const FOOTER_Y = H - 0.54;
const CONTENT_MAX_Y = H - 0.86;

function toDataUri(bytes: Uint8Array, mime = "image/png"): string {
  return "data:" + mime + ";base64," + Buffer.from(bytes).toString("base64");
}

function cleanBullet(text: string): string {
  return text.replace(/^[\s•\-–—*]+/, "").trim();
}

/**
 * Estimate a comfortable font size (in pt) so text fits inside (boxW x boxH inches)
 * without overflowing, even before OOXML normAutofit kicks in.
 */
export function fitFontSize(
  text: string,
  boxW: number,
  boxH: number,
  maxPt: number,
  minPt: number,
  lineHeight = 1.32,
): number {
  const len = Math.max(1, text.trim().length);
  for (let pt = maxPt; pt >= minPt; pt -= 0.5) {
    // Average glyph width ~ 0.52 * pt (in points; 72 pt per inch)
    const charsPerLine = Math.max(8, Math.floor((boxW * 72) / (pt * 0.54)));
    const lines = Math.ceil(len / charsPerLine);
    const neededH = (lines * pt * lineHeight) / 72;
    if (neededH <= boxH * 0.94) return pt;
  }
  return minPt;
}

export function fitBulletsFontSize(
  items: string[],
  boxW: number,
  boxH: number,
  maxPt: number,
  minPt: number,
  paraSpacePt = 8,
): number {
  if (items.length === 0) return maxPt;
  for (let pt = maxPt; pt >= minPt; pt -= 0.5) {
    const charsPerLine = Math.max(10, Math.floor(((boxW - 0.35) * 72) / (pt * 0.55)));
    let totalLines = 0;
    for (const item of items) {
      totalLines += Math.max(1, Math.ceil(cleanBullet(item).length / charsPerLine));
    }
    const neededH = (totalLines * pt * 1.32 + Math.max(0, items.length - 1) * paraSpacePt) / 72;
    if (neededH <= boxH * 0.92) return pt;
  }
  return minPt;
}

function buildBulletRuns(items: string[], paraSpaceAfter = 9): PptxTextProps[] {
  return items.map((raw, idx) => ({
    text: cleanBullet(raw),
    options: {
      bullet: { indent: 14 },
      paraSpaceAfter: idx < items.length - 1 ? paraSpaceAfter : 0,
      breakLine: idx < items.length - 1,
    },
  }));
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

  // Top hairline accent
  slide.addShape("rect", {
    x: 0,
    y: 0,
    w: W,
    h: 0.055,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  // Footer divider
  slide.addShape("rect", {
    x: MARGIN_X,
    y: FOOTER_Y,
    w: W - MARGIN_X * 2,
    h: 0.012,
    fill: { color: theme.border },
    line: { color: theme.border, pt: 0 },
  });

  const font = rtl ? "Arial" : "Calibri";
  slide.addText(deckTitle, {
    x: rtl ? W - 6.65 : MARGIN_X,
    y: FOOTER_Y + 0.08,
    w: 6,
    h: 0.3,
    fontSize: 9.5,
    color: theme.muted,
    fontFace: font,
    align: rtl ? "right" : "left",
    rtlMode: rtl,
    margin: 0,
  });

  slide.addText(String(slideIndex + 1) + " / " + String(totalSlides), {
    x: rtl ? MARGIN_X : W - 1.95,
    y: FOOTER_Y + 0.08,
    w: 1.3,
    h: 0.3,
    fontSize: 9.5,
    bold: true,
    color: theme.accent,
    fontFace: font,
    align: rtl ? "left" : "right",
    margin: 0,
  });
}

function addSourceLine(slide: PptxSlide, source: string | undefined, theme: DocThemePalette, rtl: boolean) {
  if (!source?.trim()) return;
  const font = rtl ? "Arial" : "Calibri";
  const prefix = rtl ? "المصدر: " : "Source: ";
  slide.addText(prefix + source.trim(), {
    x: MARGIN_X,
    y: FOOTER_Y - 0.3,
    w: W - MARGIN_X * 2,
    h: 0.24,
    fontSize: 9,
    italic: true,
    color: theme.muted,
    fontFace: font,
    align: rtl ? "right" : "left",
    rtlMode: rtl,
    fit: "shrink",
    margin: 0,
  });
}

function addHeader(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
): number {
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  let y = 0.32;

  if (spec.kicker) {
    slide.addText(spec.kicker.toUpperCase(), {
      x: MARGIN_X,
      y,
      w: W - MARGIN_X * 2,
      h: 0.26,
      fontSize: 10,
      bold: true,
      color: theme.accent,
      fontFace: font,
      charSpacing: rtl ? 0 : 2.2,
      align,
      rtlMode: rtl,
      margin: 0,
    });
    y += 0.28;
  }

  const titlePt = fitFontSize(spec.title, W - MARGIN_X * 2, 0.72, 26, 19, 1.18);
  slide.addText(spec.title, {
    x: MARGIN_X,
    y,
    w: W - MARGIN_X * 2,
    h: 0.64,
    fontSize: titlePt,
    bold: true,
    color: theme.text,
    fontFace: font,
    align,
    rtlMode: rtl,
    fit: "shrink",
    margin: 0,
  });
  y += 0.66;

  if (spec.subtitle) {
    const subPt = fitFontSize(spec.subtitle, W - MARGIN_X * 2, 0.42, 13.5, 11, 1.25);
    slide.addText(spec.subtitle, {
      x: MARGIN_X,
      y,
      w: W - MARGIN_X * 2,
      h: 0.38,
      fontSize: subPt,
      color: theme.muted,
      fontFace: font,
      align,
      rtlMode: rtl,
      fit: "shrink",
      margin: 0,
    });
    y += 0.44;
  }

  return y + 0.1;
}

function renderTitleSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  deck: PresentationSpec,
  theme: DocThemePalette,
  rtl: boolean,
  image?: { dataUri: string; mime: string },
) {
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";

  // Right-edge architectural accent rail
  slide.addShape("rect", {
    x: rtl ? 0 : W - 0.34,
    y: 0,
    w: 0.34,
    h: H,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  const hasImg = Boolean(image);
  const textW = hasImg ? 6.65 : 10.4;
  const textX = rtl ? (hasImg ? W - 0.7 - textW : W - 1.1 - textW) : 0.85;

  if (hasImg && image) {
    const imgW = 4.65;
    const imgH = 5.4;
    const imgX = rtl ? 0.8 : W - 0.82 - imgW;
    slide.addShape("roundRect", {
      x: imgX - 0.08,
      y: 1.02,
      w: imgW + 0.16,
      h: imgH + 0.16,
      rectRadius: 0.14,
      fill: { color: theme.surface },
      line: { color: theme.border, pt: 1.2 },
    });
    slide.addImage({
      data: image.dataUri,
      x: imgX,
      y: 1.1,
      w: imgW,
      h: imgH,
      sizing: { type: "cover", w: imgW, h: imgH },
    });
  } else {
    // Clean subtle geometric architectural motif when no image is attached
    const motifX = rtl ? 0.85 : W - 2.25;
    slide.addShape("rect", {
      x: motifX,
      y: 1.1,
      w: 0.04,
      h: 5.2,
      fill: { color: theme.border },
      line: { color: theme.border, pt: 0 },
    });
    slide.addShape("rect", {
      x: motifX + 0.28,
      y: 1.8,
      w: 0.12,
      h: 3.6,
      fill: { color: theme.surfaceAlt },
      line: { color: theme.surfaceAlt, pt: 0 },
    });
    slide.addShape("rect", {
      x: motifX + 0.54,
      y: 2.5,
      w: 0.08,
      h: 2.2,
      fill: { color: theme.accentAlt },
      line: { color: theme.accentAlt, pt: 0 },
    });
  }

  if (spec.kicker) {
    slide.addText(spec.kicker.toUpperCase(), {
      x: textX,
      y: 1.4,
      w: textW,
      h: 0.34,
      fontSize: 11,
      bold: true,
      color: theme.accent,
      fontFace: font,
      charSpacing: rtl ? 0 : 2.8,
      align,
      rtlMode: rtl,
      margin: 0,
    });
  }

  const titlePt = fitFontSize(spec.title, textW, 2.15, 42, 28, 1.16);
  slide.addText(spec.title, {
    x: textX,
    y: 1.88,
    w: textW,
    h: 2.15,
    fontSize: titlePt,
    bold: true,
    color: theme.text,
    fontFace: font,
    align,
    rtlMode: rtl,
    valign: "top",
    fit: "shrink",
    margin: 0,
  });

  // Crisp accent bar
  slide.addShape("rect", {
    x: rtl ? textX + textW - 1.55 : textX,
    y: 4.18,
    w: 1.55,
    h: 0.075,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  const subText = spec.subtitle || deck.subtitle;
  if (subText) {
    const subPt = fitFontSize(subText, textW, 1.15, 16.5, 12.5, 1.32);
    slide.addText(subText, {
      x: textX,
      y: 4.48,
      w: textW,
      h: 1.15,
      fontSize: subPt,
      color: theme.muted,
      fontFace: rtl ? "Arial" : "Georgia",
      align,
      rtlMode: rtl,
      fit: "shrink",
      margin: 0,
    });
  }

  const dateStr = new Date().toISOString().slice(0, 10);
  slide.addText(deck.author + "  ·  " + dateStr, {
    x: textX,
    y: H - 0.92,
    w: textW,
    h: 0.34,
    fontSize: 10.5,
    color: theme.muted,
    fontFace: font,
    align,
    rtlMode: rtl,
    margin: 0,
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

  // Subtle right-side chapter architectural panel
  const decoX = rtl ? 0.65 : W - 2.6;
  slide.addShape("rect", {
    x: decoX,
    y: 0.85,
    w: 1.95,
    h: H - 1.7,
    fill: { color: theme.surface },
    line: { color: theme.border, pt: 0.8 },
  });
  slide.addShape("rect", {
    x: decoX,
    y: 0.85,
    w: 1.95,
    h: 0.08,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  const textX = rtl ? 3.1 : 0.95;
  const textW = W - 4.05;

  slide.addText(String(index).padStart(2, "0"), {
    x: textX,
    y: 1.45,
    w: 2.2,
    h: 1.1,
    fontSize: 64,
    bold: true,
    color: theme.accent,
    fontFace: font,
    align,
    margin: 0,
  });

  slide.addShape("rect", {
    x: rtl ? textX + textW - 1.8 : textX,
    y: 2.68,
    w: 1.8,
    h: 0.075,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  const titlePt = fitFontSize(spec.title, textW, 1.35, 36, 24, 1.18);
  slide.addText(spec.title, {
    x: textX,
    y: 3.05,
    w: textW,
    h: 1.35,
    fontSize: titlePt,
    bold: true,
    color: theme.text,
    fontFace: font,
    align,
    rtlMode: rtl,
    fit: "shrink",
    margin: 0,
  });

  if (spec.subtitle) {
    const subPt = fitFontSize(spec.subtitle, textW, 1.1, 16, 12.5, 1.32);
    slide.addText(spec.subtitle, {
      x: textX,
      y: 4.58,
      w: textW,
      h: 1.1,
      fontSize: subPt,
      color: theme.muted,
      fontFace: font,
      align,
      rtlMode: rtl,
      fit: "shrink",
      margin: 0,
    });
  }
}

function renderBulletsSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  const topY = addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  const bottomLimit = spec.source ? CONTENT_MAX_Y - 0.16 : CONTENT_MAX_Y;
  const availH = Math.max(2.6, bottomLimit - topY);

  const metrics = spec.metrics ?? [];
  const hasRightRail = metrics.length > 0 || Boolean(spec.callout);
  const leftW = hasRightRail ? 7.55 : W - MARGIN_X * 2;
  const leftX = rtl && hasRightRail ? W - MARGIN_X - leftW : MARGIN_X;

  const bullets = (spec.bullets ?? []).slice(0, 6);
  if (bullets.length > 0) {
    const rowGap = 0.16;
    const rowH = Math.min(1.02, (availH - rowGap * Math.max(0, bullets.length - 1)) / bullets.length);
    bullets.forEach((b, idx) => {
      const ry = topY + idx * (rowH + rowGap);
      // Numbered accent pill (editorial, not a heavy box around every bullet)
      const badgeSize = 0.36;
      const badgeX = rtl ? leftX + leftW - badgeSize : leftX;
      slide.addShape("roundRect", {
        x: badgeX,
        y: ry + Math.max(0.04, (rowH - badgeSize) / 2 - 0.04),
        w: badgeSize,
        h: badgeSize,
        rectRadius: 0.08,
        fill: { color: theme.surfaceAlt },
        line: { color: theme.accent, pt: 1 },
      });
      slide.addText(String(idx + 1), {
        x: badgeX,
        y: ry + Math.max(0.04, (rowH - badgeSize) / 2 - 0.04),
        w: badgeSize,
        h: badgeSize,
        fontSize: 11,
        bold: true,
        color: theme.accent,
        fontFace: font,
        align: "center",
        valign: "middle",
        margin: 0,
      });

      const txtX = rtl ? leftX : leftX + badgeSize + 0.22;
      const txtW = leftW - badgeSize - 0.22;
      const pt = fitFontSize(cleanBullet(b), txtW, rowH, 15, 11.5, 1.28);
      slide.addText(cleanBullet(b), {
        x: txtX,
        y: ry,
        w: txtW,
        h: rowH,
        fontSize: pt,
        color: theme.text,
        fontFace: font,
        align,
        rtlMode: rtl,
        valign: "middle",
        fit: "shrink",
        margin: 0,
      });

      // Subtle hairline divider between rows
      if (idx < bullets.length - 1) {
        slide.addShape("rect", {
          x: leftX,
          y: ry + rowH + rowGap / 2,
          w: leftW,
          h: 0.01,
          fill: { color: theme.border },
          line: { color: theme.border, pt: 0 },
        });
      }
    });
  }

  if (hasRightRail) {
    const rightW = W - MARGIN_X * 2 - leftW - 0.42;
    const rightX = rtl ? MARGIN_X : leftX + leftW + 0.42;
    let curY = topY;

    const shownMetrics = metrics.slice(0, 3);
    const calloutReserve = spec.callout ? 1.55 : 0;
    const metricsAvail = Math.max(0, availH - calloutReserve - (spec.callout && shownMetrics.length > 0 ? 0.2 : 0));

    if (shownMetrics.length > 0) {
      const mGap = 0.16;
      const mH = Math.min(1.22, (metricsAvail - mGap * (shownMetrics.length - 1)) / shownMetrics.length);
      shownMetrics.forEach((m, idx) => {
        const my = curY + idx * (mH + mGap);
        slide.addShape("roundRect", {
          x: rightX,
          y: my,
          w: rightW,
          h: mH,
          rectRadius: 0.1,
          fill: { color: theme.surface },
          line: { color: theme.border, pt: 1 },
        });
        slide.addShape("rect", {
          x: rtl ? rightX + rightW - 0.07 : rightX,
          y: my + 0.16,
          w: 0.07,
          h: mH - 0.32,
          fill: { color: idx % 2 === 0 ? theme.accent : theme.accentAlt },
          line: { color: idx % 2 === 0 ? theme.accent : theme.accentAlt, pt: 0 },
        });
        const valH = Math.max(0.32, mH * 0.42);
        const valPt = fitFontSize(m.value, rightW - 0.45, valH, 23, 15, 1.1);
        slide.addText(m.value, {
          x: rightX + 0.24,
          y: my + 0.1,
          w: rightW - 0.42,
          h: valH,
          fontSize: valPt,
          bold: true,
          color: idx % 2 === 0 ? theme.accent : theme.accentAlt,
          fontFace: font,
          align,
          rtlMode: rtl,
          fit: "shrink",
          margin: 0,
        });
        slide.addText(m.label, {
          x: rightX + 0.24,
          y: my + 0.12 + valH + 0.04,
          w: rightW - 0.42,
          h: Math.max(0.26, mH - valH - 0.24),
          fontSize: 11,
          color: theme.muted,
          fontFace: font,
          align,
          rtlMode: rtl,
          fit: "shrink",
          margin: 0,
        });
      });
      curY += shownMetrics.length * mH + Math.max(0, shownMetrics.length - 1) * mGap + 0.2;
    }

    if (spec.callout) {
      const cH = Math.max(1.1, Math.min(1.8, bottomLimit - curY));
      slide.addShape("roundRect", {
        x: rightX,
        y: curY,
        w: rightW,
        h: cH,
        rectRadius: 0.1,
        fill: { color: theme.surfaceAlt },
        line: { color: theme.accent, pt: 1 },
      });
      const cPt = fitFontSize(spec.callout, rightW - 0.38, cH - 0.24, 13.5, 10.5, 1.28);
      slide.addText(spec.callout, {
        x: rightX + 0.19,
        y: curY + 0.12,
        w: rightW - 0.38,
        h: cH - 0.24,
        fontSize: cPt,
        bold: true,
        color: theme.text,
        fontFace: font,
        align,
        rtlMode: rtl,
        valign: "middle",
        fit: "shrink",
        margin: 0,
      });
    }
  }

  addSourceLine(slide, spec.source, theme, rtl);
}

function renderTwoColumnSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  const topY = addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  const bottomLimit = spec.source ? CONTENT_MAX_Y - 0.16 : CONTENT_MAX_Y;

  const hasMetrics = Boolean(spec.metrics && spec.metrics.length > 0);
  const metricsH = hasMetrics ? 1.12 : 0;
  const colH = Math.max(2.6, bottomLimit - topY - (hasMetrics ? metricsH + 0.24 : 0));
  const colW = (W - MARGIN_X * 2 - 0.4) / 2;

  const leftCol = {
    x: rtl ? MARGIN_X + colW + 0.4 : MARGIN_X,
    heading: spec.leftTitle ?? (rtl ? "المحور الأول" : "Key Dimension"),
    bullets: spec.leftBullets ?? spec.bullets?.slice(0, Math.ceil((spec.bullets?.length ?? 0) / 2)) ?? [],
    accent: theme.accent,
  };
  const rightCol = {
    x: rtl ? MARGIN_X : MARGIN_X + colW + 0.4,
    heading: spec.rightTitle ?? (rtl ? "المحور الثاني" : "Engineering Impact"),
    bullets: spec.rightBullets ?? spec.bullets?.slice(Math.ceil((spec.bullets?.length ?? 0) / 2)) ?? [],
    accent: theme.accentAlt,
  };

  for (const col of [leftCol, rightCol]) {
    slide.addShape("roundRect", {
      x: col.x,
      y: topY,
      w: colW,
      h: colH,
      rectRadius: 0.12,
      fill: { color: theme.surface },
      line: { color: theme.border, pt: 1 },
    });
    slide.addShape("rect", {
      x: rtl ? col.x + colW - 1.0 : col.x + 0.28,
      y: topY + 0.24,
      w: 0.72,
      h: 0.065,
      fill: { color: col.accent },
      line: { color: col.accent, pt: 0 },
    });
    const headPt = fitFontSize(col.heading, colW - 0.56, 0.42, 17, 13.5, 1.2);
    slide.addText(col.heading, {
      x: col.x + 0.28,
      y: topY + 0.4,
      w: colW - 0.56,
      h: 0.42,
      fontSize: headPt,
      bold: true,
      color: theme.text,
      fontFace: font,
      align,
      rtlMode: rtl,
      fit: "shrink",
      margin: 0,
    });
    if (col.bullets.length > 0) {
      const bH = colH - 1.08;
      const bPt = fitBulletsFontSize(col.bullets, colW - 0.56, bH, 14, 11, 10);
      slide.addText(buildBulletRuns(col.bullets, 10), {
        x: col.x + 0.28,
        y: topY + 0.92,
        w: colW - 0.56,
        h: bH,
        fontSize: bPt,
        color: theme.text,
        fontFace: font,
        align,
        rtlMode: rtl,
        valign: "top",
        fit: "shrink",
      });
    }
  }

  if (hasMetrics && spec.metrics) {
    const metrics = spec.metrics.slice(0, 4);
    const gap = 0.24;
    const cardW = (W - MARGIN_X * 2 - gap * (metrics.length - 1)) / metrics.length;
    const cardY = topY + colH + 0.24;
    metrics.forEach((m, idx) => {
      const cx = MARGIN_X + idx * (cardW + gap);
      slide.addShape("roundRect", {
        x: cx,
        y: cardY,
        w: cardW,
        h: metricsH,
        rectRadius: 0.1,
        fill: { color: theme.surfaceAlt },
        line: { color: theme.border, pt: 1 },
      });
      const valPt = fitFontSize(m.value, cardW - 0.4, 0.52, 24, 16, 1.1);
      slide.addText(m.value, {
        x: cx + 0.2,
        y: cardY + 0.12,
        w: cardW - 0.4,
        h: 0.5,
        fontSize: valPt,
        bold: true,
        color: idx % 2 === 0 ? theme.accent : theme.accentAlt,
        fontFace: font,
        align,
        rtlMode: rtl,
        fit: "shrink",
        margin: 0,
      });
      slide.addText(m.label, {
        x: cx + 0.2,
        y: cardY + 0.64,
        w: cardW - 0.4,
        h: 0.36,
        fontSize: 11,
        color: theme.muted,
        fontFace: font,
        align,
        rtlMode: rtl,
        fit: "shrink",
        margin: 0,
      });
    });
  }

  addSourceLine(slide, spec.source, theme, rtl);
}

function renderChartSlide(
  pptx: PptxInstance,
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  const topY = addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  const chart = spec.chart;
  const bottomLimit = spec.source ? CONTENT_MAX_Y - 0.18 : CONTENT_MAX_Y;
  const boxH = Math.max(3.6, bottomLimit - topY);

  const chartW = 7.85;
  const chartX = rtl ? W - MARGIN_X - chartW : MARGIN_X;
  const sideW = W - MARGIN_X * 2 - chartW - 0.35;
  const sideX = rtl ? MARGIN_X : chartX + chartW + 0.35;

  slide.addShape("roundRect", {
    x: chartX,
    y: topY,
    w: chartW,
    h: boxH,
    rectRadius: 0.12,
    fill: { color: theme.surface },
    line: { color: theme.border, pt: 1 },
  });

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
      values: s.values,
    }));
    const isPie = chart.type === "pie" || chart.type === "doughnut";
    const isBar = chart.type === "bar";
    const showLegend = isPie || chart.series.length > 1;

    slide.addChart(typeMap[chart.type] ?? pptx.ChartType.bar, chartData, {
      x: chartX + 0.22,
      y: topY + 0.2,
      w: chartW - 0.44,
      h: boxH - 0.36,
      chartColors: [...theme.chartSeries],
      showLegend,
      legendPos: "b",
      legendColor: theme.muted,
      legendFontSize: 10,
      showTitle: Boolean(chart.title),
      title: chart.title ? chart.title + (chart.unit ? " (" + chart.unit + ")" : "") : "",
      titleColor: theme.text,
      titleFontSize: 12.5,
      barDir: "col",
      barGapWidthPct: 45,
      showValue: true,
      dataLabelPosition: isBar ? "outEnd" : undefined,
      dataLabelColor: theme.text,
      dataLabelFontSize: 9.5,
      catAxisLabelColor: theme.muted,
      catAxisLabelFontSize: 10,
      valAxisLabelColor: theme.muted,
      valAxisLabelFontSize: 10,
      valAxisMinVal: isBar ? 0 : undefined,
      valGridLine: { color: theme.border, style: "dash", size: 0.5 },
      catGridLine: { style: "none" },
      lineSmooth: true,
    });
  }

  // Right editorial insight panel
  slide.addShape("roundRect", {
    x: sideX,
    y: topY,
    w: sideW,
    h: boxH,
    rectRadius: 0.12,
    fill: { color: theme.surfaceAlt },
    line: { color: theme.border, pt: 1 },
  });
  slide.addShape("rect", {
    x: sideX,
    y: topY,
    w: sideW,
    h: 0.065,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  let sideCurY = topY + 0.28;
  if (spec.callout) {
    const cPt = fitFontSize(spec.callout, sideW - 0.44, 1.35, 16, 12.5, 1.24);
    slide.addText(spec.callout, {
      x: sideX + 0.22,
      y: sideCurY,
      w: sideW - 0.44,
      h: 1.35,
      fontSize: cPt,
      bold: true,
      color: theme.accent,
      fontFace: font,
      align,
      rtlMode: rtl,
      valign: "top",
      fit: "shrink",
      margin: 0,
    });
    sideCurY += 1.46;
    slide.addShape("rect", {
      x: sideX + 0.22,
      y: sideCurY - 0.08,
      w: sideW - 0.44,
      h: 0.012,
      fill: { color: theme.border },
      line: { color: theme.border, pt: 0 },
    });
  }

  if (spec.bullets && spec.bullets.length > 0) {
    const remH = Math.max(1.4, topY + boxH - sideCurY - 0.2);
    const bPt = fitBulletsFontSize(spec.bullets, sideW - 0.44, remH, 13, 10.5, 9);
    slide.addText(buildBulletRuns(spec.bullets, 9), {
      x: sideX + 0.22,
      y: sideCurY + 0.06,
      w: sideW - 0.44,
      h: remH,
      fontSize: bPt,
      color: theme.text,
      fontFace: font,
      align,
      rtlMode: rtl,
      valign: "top",
      fit: "shrink",
    });
  }

  addSourceLine(slide, spec.source, theme, rtl);
}

function renderTableSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  const topY = addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const table = spec.table;
  if (!table) return;

  const cols = rtl ? [...table.headers].reverse() : table.headers;
  const headerRow: PptxTableRow = cols.map((h) => ({
    text: h,
    options: {
      bold: true,
      color: theme.dark ? "0B0F17" : "FFFFFF",
      fill: { color: theme.accent },
      fontFace: font,
      fontSize: 12,
      align: rtl ? "right" : "left",
      valign: "middle",
    },
  }));

  const cellPt = table.rows.length > 5 || cols.length > 5 ? 10.5 : 11.5;
  const bodyRows: PptxTableRow[] = table.rows.map((row, rIdx) => {
    const ordered = rtl ? [...row].reverse() : row;
    return ordered.map((cell, cIdx) => ({
      text: cell,
      options: {
        bold: cIdx === (rtl ? ordered.length - 1 : 0),
        color: theme.text,
        fill: { color: rIdx % 2 === 0 ? theme.surface : theme.surfaceAlt },
        fontFace: font,
        fontSize: cellPt,
        align: rtl ? "right" : "left",
        valign: "middle",
      },
    }));
  });

  const colW = (W - MARGIN_X * 2) / Math.max(1, cols.length);
  const rowH = Math.min(0.62, Math.max(0.44, (CONTENT_MAX_Y - topY - 0.85) / (bodyRows.length + 1)));

  slide.addTable([headerRow, ...bodyRows], {
    x: MARGIN_X,
    y: topY,
    w: W - MARGIN_X * 2,
    colW: cols.map(() => colW),
    rowH,
    border: { type: "solid", color: theme.border, pt: 0.75 },
    margin: [7, 10, 7, 10],
  });

  const noteText = spec.callout ?? table.caption;
  if (noteText) {
    slide.addText(noteText, {
      x: MARGIN_X,
      y: FOOTER_Y - (spec.source ? 0.62 : 0.42),
      w: W - MARGIN_X * 2,
      h: 0.3,
      fontSize: 11,
      italic: true,
      color: theme.muted,
      fontFace: font,
      align: rtl ? "right" : "left",
      rtlMode: rtl,
      fit: "shrink",
      margin: 0,
    });
  }

  addSourceLine(slide, spec.source, theme, rtl);
}

function renderQuoteSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  const font = rtl ? "Arial" : "Georgia";
  const sans = rtl ? "Arial" : "Calibri";
  const quoteText = spec.quote?.text ?? spec.title;
  const author = spec.quote?.author ?? "";
  const role = spec.quote?.role ?? "";

  slide.addShape("roundRect", {
    x: 0.9,
    y: 0.95,
    w: W - 1.8,
    h: H - 2.05,
    rectRadius: 0.16,
    fill: { color: theme.surface },
    line: { color: theme.border, pt: 1 },
  });

  slide.addText("“", {
    x: rtl ? W - 2.2 : 1.35,
    y: 1.15,
    w: 0.9,
    h: 0.9,
    fontSize: 68,
    bold: true,
    color: theme.accent,
    fontFace: "Georgia",
    align: rtl ? "right" : "left",
    margin: 0,
  });

  const qPt = fitFontSize(quoteText, W - 3.2, 2.55, 25, 16, 1.34);
  slide.addText(quoteText, {
    x: 1.6,
    y: 2.15,
    w: W - 3.2,
    h: 2.55,
    fontSize: qPt,
    italic: true,
    color: theme.text,
    fontFace: font,
    align: rtl ? "right" : "left",
    rtlMode: rtl,
    valign: "middle",
    fit: "shrink",
    margin: 0,
  });

  slide.addShape("rect", {
    x: rtl ? W - 3.1 : 1.6,
    y: 4.92,
    w: 1.5,
    h: 0.065,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  if (author) {
    slide.addText(role ? author + " — " + role : author, {
      x: 1.6,
      y: 5.16,
      w: W - 3.2,
      h: 0.44,
      fontSize: 13.5,
      bold: true,
      color: theme.accent,
      fontFace: sans,
      align: rtl ? "right" : "left",
      rtlMode: rtl,
      fit: "shrink",
      margin: 0,
    });
  }

  addSourceLine(slide, spec.source, theme, rtl);
}

function renderImageSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
  image?: { dataUri: string; mime: string },
) {
  const topY = addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  const bottomLimit = spec.source ? CONTENT_MAX_Y - 0.16 : CONTENT_MAX_Y;
  const imgH = Math.max(3.6, bottomLimit - topY - (spec.imageCaption ? 0.38 : 0));

  const imgW = 6.55;
  const imgX = rtl ? W - MARGIN_X - imgW : MARGIN_X;
  const sideW = W - MARGIN_X * 2 - imgW - 0.42;
  const sideX = rtl ? MARGIN_X : imgX + imgW + 0.42;

  slide.addShape("roundRect", {
    x: imgX,
    y: topY,
    w: imgW,
    h: imgH,
    rectRadius: 0.12,
    fill: { color: theme.surface },
    line: { color: theme.border, pt: 1 },
  });

  if (image) {
    slide.addImage({
      data: image.dataUri,
      x: imgX + 0.08,
      y: topY + 0.08,
      w: imgW - 0.16,
      h: imgH - 0.16,
      sizing: { type: "cover", w: imgW - 0.16, h: imgH - 0.16 },
    });
  } else {
    // Editorial architectural placeholder panel (no grey well)
    slide.addShape("rect", {
      x: imgX + 0.35,
      y: topY + 0.45,
      w: 0.08,
      h: imgH - 0.9,
      fill: { color: theme.accent },
      line: { color: theme.accent, pt: 0 },
    });
    const capText = spec.imageCaption || spec.title;
    slide.addText(capText, {
      x: imgX + 0.65,
      y: topY + 0.6,
      w: imgW - 1.0,
      h: imgH - 1.2,
      fontSize: 16,
      italic: true,
      color: theme.muted,
      fontFace: rtl ? "Arial" : "Georgia",
      align,
      valign: "middle",
      fit: "shrink",
    });
  }

  if (spec.imageCaption) {
    slide.addText(spec.imageCaption, {
      x: imgX,
      y: topY + imgH + 0.08,
      w: imgW,
      h: 0.28,
      fontSize: 10,
      italic: true,
      color: theme.muted,
      fontFace: font,
      align,
      rtlMode: rtl,
      fit: "shrink",
      margin: 0,
    });
  }

  let sideY = topY;
  if (spec.callout) {
    slide.addShape("roundRect", {
      x: sideX,
      y: sideY,
      w: sideW,
      h: 1.05,
      rectRadius: 0.1,
      fill: { color: theme.surfaceAlt },
      line: { color: theme.accent, pt: 1 },
    });
    const cPt = fitFontSize(spec.callout, sideW - 0.36, 0.85, 13.5, 11, 1.24);
    slide.addText(spec.callout, {
      x: sideX + 0.18,
      y: sideY + 0.1,
      w: sideW - 0.36,
      h: 0.85,
      fontSize: cPt,
      bold: true,
      color: theme.accent,
      fontFace: font,
      align,
      rtlMode: rtl,
      valign: "middle",
      fit: "shrink",
      margin: 0,
    });
    sideY += 1.22;
  }

  const bullets = spec.bullets ?? [];
  if (bullets.length > 0) {
    const bH = Math.max(1.8, bottomLimit - sideY);
    const bPt = fitBulletsFontSize(bullets, sideW, bH, 14.5, 11.5, 11);
    slide.addText(buildBulletRuns(bullets, 11), {
      x: sideX,
      y: sideY,
      w: sideW,
      h: bH,
      fontSize: bPt,
      color: theme.text,
      fontFace: font,
      align,
      rtlMode: rtl,
      valign: "top",
      fit: "shrink",
    });
  }

  addSourceLine(slide, spec.source, theme, rtl);
}

function renderTimelineSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  const topY = addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  const items = (spec.timeline ?? []).slice(0, 6);
  if (items.length === 0) return;

  const ordered = rtl ? [...items].reverse() : items;
  const n = ordered.length;
  const gap = n >= 5 ? 0.18 : 0.26;
  const totalW = W - MARGIN_X * 2;
  const cardW = (totalW - gap * (n - 1)) / n;

  const dateY = Math.max(topY + 0.12, 1.85);
  const trackY = dateY + 0.72;
  const nodeD = 0.46;
  const stemTop = trackY + nodeD / 2;
  const cardY = stemTop + 0.32;
  const bottomLimit = spec.source ? CONTENT_MAX_Y - 0.18 : CONTENT_MAX_Y;
  const cardH = Math.min(3.15, Math.max(2.2, bottomLimit - cardY));

  // Continuous horizontal timeline track between first and last node centers
  const firstCenter = MARGIN_X + cardW / 2;
  const lastCenter = MARGIN_X + (n - 1) * (cardW + gap) + cardW / 2;
  slide.addShape("rect", {
    x: firstCenter,
    y: trackY - 0.03,
    w: Math.max(0.2, lastCenter - firstCenter),
    h: 0.06,
    fill: { color: theme.accent },
    line: { color: theme.accent, pt: 0 },
  });

  ordered.forEach((item, idx) => {
    const cx = MARGIN_X + idx * (cardW + gap);
    const centerX = cx + cardW / 2;
    const stepNum = rtl ? n - idx : idx + 1;
    const nodeColor = idx % 2 === 0 ? theme.accent : theme.accentAlt;

    // Date pill above track
    const pillW = Math.min(cardW - 0.08, 1.85);
    slide.addShape("roundRect", {
      x: centerX - pillW / 2,
      y: dateY,
      w: pillW,
      h: 0.36,
      rectRadius: 0.16,
      fill: { color: theme.surfaceAlt },
      line: { color: nodeColor, pt: 0.9 },
    });
    const dPt = fitFontSize(item.date, pillW - 0.14, 0.32, 10.5, 8.5, 1.15);
    slide.addText(item.date, {
      x: centerX - pillW / 2 + 0.06,
      y: dateY + 0.02,
      w: pillW - 0.12,
      h: 0.32,
      fontSize: dPt,
      bold: true,
      color: nodeColor,
      fontFace: font,
      align: "center",
      valign: "middle",
      fit: "shrink",
      margin: 0,
    });

    // Circular milestone node on the track
    slide.addShape("ellipse", {
      x: centerX - nodeD / 2,
      y: trackY - nodeD / 2,
      w: nodeD,
      h: nodeD,
      fill: { color: nodeColor },
      line: { color: theme.bg, pt: 2.2 },
    });
    slide.addText(String(stepNum), {
      x: centerX - nodeD / 2,
      y: trackY - nodeD / 2,
      w: nodeD,
      h: nodeD,
      fontSize: 12,
      bold: true,
      color: theme.dark ? "0B0F17" : "FFFFFF",
      fontFace: font,
      align: "center",
      valign: "middle",
      margin: 0,
    });

    // Vertical connector stem
    slide.addShape("rect", {
      x: centerX - 0.015,
      y: stemTop,
      w: 0.03,
      h: cardY - stemTop,
      fill: { color: theme.border },
      line: { color: theme.border, pt: 0 },
    });

    // Milestone card
    slide.addShape("roundRect", {
      x: cx,
      y: cardY,
      w: cardW,
      h: cardH,
      rectRadius: 0.11,
      fill: { color: theme.surface },
      line: { color: theme.border, pt: 1 },
    });
    // Top accent bar inside card
    slide.addShape("rect", {
      x: cx + 0.16,
      y: cardY + 0.14,
      w: Math.min(0.65, cardW - 0.32),
      h: 0.055,
      fill: { color: nodeColor },
      line: { color: nodeColor, pt: 0 },
    });

    const titleH = 0.62;
    const tPt = fitFontSize(item.title, cardW - 0.32, titleH, 13.5, 10.5, 1.2);
    slide.addText(item.title, {
      x: cx + 0.16,
      y: cardY + 0.28,
      w: cardW - 0.32,
      h: titleH,
      fontSize: tPt,
      bold: true,
      color: theme.text,
      fontFace: font,
      align,
      rtlMode: rtl,
      valign: "top",
      fit: "shrink",
      margin: 0,
    });

    const detailH = Math.max(0.9, cardH - 1.06);
    const detPt = fitFontSize(item.detail, cardW - 0.32, detailH, 11.5, 9.5, 1.28);
    slide.addText(item.detail, {
      x: cx + 0.16,
      y: cardY + 0.94,
      w: cardW - 0.32,
      h: detailH,
      fontSize: detPt,
      color: theme.muted,
      fontFace: font,
      align,
      rtlMode: rtl,
      valign: "top",
      fit: "shrink",
      margin: 0,
    });
  });

  addSourceLine(slide, spec.source, theme, rtl);
}

function renderSummarySlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  const topY = addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  const bottomLimit = spec.source ? CONTENT_MAX_Y - 0.16 : CONTENT_MAX_Y;

  let curY = topY;
  const metrics = (spec.metrics ?? []).slice(0, 3);
  if (metrics.length > 0) {
    const gap = 0.24;
    const mW = (W - MARGIN_X * 2 - gap * (metrics.length - 1)) / metrics.length;
    const mH = 1.08;
    metrics.forEach((m, idx) => {
      const mx = MARGIN_X + idx * (mW + gap);
      slide.addShape("roundRect", {
        x: mx,
        y: curY,
        w: mW,
        h: mH,
        rectRadius: 0.1,
        fill: { color: theme.surfaceAlt },
        line: { color: theme.border, pt: 1 },
      });
      const vPt = fitFontSize(m.value, mW - 0.4, 0.5, 24, 16, 1.1);
      slide.addText(m.value, {
        x: mx + 0.2,
        y: curY + 0.1,
        w: mW - 0.4,
        h: 0.48,
        fontSize: vPt,
        bold: true,
        color: idx % 2 === 0 ? theme.accent : theme.accentAlt,
        fontFace: font,
        align,
        rtlMode: rtl,
        fit: "shrink",
        margin: 0,
      });
      slide.addText(m.label, {
        x: mx + 0.2,
        y: curY + 0.62,
        w: mW - 0.4,
        h: 0.36,
        fontSize: 11,
        color: theme.muted,
        fontFace: font,
        align,
        rtlMode: rtl,
        fit: "shrink",
        margin: 0,
      });
    });
    curY += mH + 0.26;
  }

  const calloutH = spec.callout ? 0.92 : 0;
  const pillars = (spec.bullets ?? []).slice(0, 4);
  const pillarsH = Math.max(1.8, bottomLimit - curY - (spec.callout ? calloutH + 0.22 : 0));

  if (pillars.length > 0) {
    const gap = 0.24;
    const pW = (W - MARGIN_X * 2 - gap * (pillars.length - 1)) / pillars.length;
    pillars.forEach((p, idx) => {
      const px = MARGIN_X + idx * (pW + gap);
      const accent = idx % 2 === 0 ? theme.accent : theme.accentAlt;
      slide.addShape("roundRect", {
        x: px,
        y: curY,
        w: pW,
        h: pillarsH,
        rectRadius: 0.11,
        fill: { color: theme.surface },
        line: { color: theme.border, pt: 1 },
      });
      slide.addText("0" + String(idx + 1), {
        x: px + 0.2,
        y: curY + 0.16,
        w: 0.8,
        h: 0.38,
        fontSize: 18,
        bold: true,
        color: accent,
        fontFace: font,
        align,
        margin: 0,
      });
      const pPt = fitFontSize(cleanBullet(p), pW - 0.4, pillarsH - 0.72, 13.5, 10.5, 1.3);
      slide.addText(cleanBullet(p), {
        x: px + 0.2,
        y: curY + 0.58,
        w: pW - 0.4,
        h: pillarsH - 0.72,
        fontSize: pPt,
        color: theme.text,
        fontFace: font,
        align,
        rtlMode: rtl,
        valign: "top",
        fit: "shrink",
        margin: 0,
      });
    });
    curY += pillarsH + 0.22;
  }

  if (spec.callout) {
    slide.addShape("roundRect", {
      x: MARGIN_X,
      y: curY,
      w: W - MARGIN_X * 2,
      h: calloutH,
      rectRadius: 0.1,
      fill: { color: theme.surfaceAlt },
      line: { color: theme.accent, pt: 1.2 },
    });
    const cPt = fitFontSize(spec.callout, W - MARGIN_X * 2 - 0.5, calloutH - 0.2, 14, 11, 1.25);
    slide.addText(spec.callout, {
      x: MARGIN_X + 0.25,
      y: curY + 0.1,
      w: W - MARGIN_X * 2 - 0.5,
      h: calloutH - 0.2,
      fontSize: cPt,
      bold: true,
      color: theme.text,
      fontFace: font,
      align,
      rtlMode: rtl,
      valign: "middle",
      fit: "shrink",
      margin: 0,
    });
  }

  addSourceLine(slide, spec.source, theme, rtl);
}

function renderMathSlide(
  slide: PptxSlide,
  spec: SlideSpec,
  theme: DocThemePalette,
  rtl: boolean,
) {
  const topY = addHeader(slide, spec, theme, rtl);
  const font = rtl ? "Arial" : "Calibri";
  const align = rtl ? "right" : "left";
  const math = spec.math;
  if (!math) return;

  const hasGraph = Boolean(math.graph);
  const leftW = hasGraph ? 6.15 : W - MARGIN_X * 2;
  const leftX = rtl && hasGraph ? W - MARGIN_X - leftW : MARGIN_X;

  slide.addShape("roundRect", {
    x: leftX,
    y: topY,
    w: leftW,
    h: 1.14,
    rectRadius: 0.12,
    fill: { color: theme.surface },
    line: { color: theme.accent, pt: 1.2 },
  });

  try {
    const formulaPng = renderLatexToPng(math.formulaLatex, theme.text, 780);
    slide.addImage({
      data: toDataUri(formulaPng),
      x: leftX + 0.25,
      y: topY + 0.14,
      w: leftW - 0.5,
      h: 0.86,
      sizing: { type: "contain", w: leftW - 0.5, h: 0.86 },
    });
  } catch {
    slide.addText(math.formulaLatex, {
      x: leftX + 0.25,
      y: topY + 0.18,
      w: leftW - 0.5,
      h: 0.78,
      fontSize: 17,
      bold: true,
      color: theme.accent,
      fontFace: "Cambria Math",
      align: "center",
      fit: "shrink",
    });
  }

  const stepsY = topY + 1.28;
  const availH = CONTENT_MAX_Y - stepsY;
  const steps = math.steps.slice(0, 5);
  const stepH = Math.min(0.84, (availH - 0.09 * Math.max(0, steps.length - 1)) / Math.max(1, steps.length));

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
      fit: "shrink",
    });
  });

  if (hasGraph && math.graph) {
    const graphW = W - MARGIN_X * 2 - leftW - 0.35;
    const graphX = rtl ? MARGIN_X : leftX + leftW + 0.35;
    try {
      const svg = renderMathGraphSvg(math.graph, theme, 860, 560);
      const png = svgToPng(svg, 1080);
      slide.addImage({
        data: toDataUri(png),
        x: graphX,
        y: topY,
        w: graphW,
        h: 4.05,
        sizing: { type: "contain", w: graphW, h: 4.05 },
      });
    } catch {
      // ignore graph render failure
    }

    if (math.finalAnswerLatex) {
      slide.addShape("roundRect", {
        x: graphX,
        y: topY + 4.2,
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
          y: topY + 4.28,
          w: graphW - 0.4,
          h: 0.62,
          sizing: { type: "contain", w: graphW - 0.4, h: 0.62 },
        });
      } catch {
        slide.addText(math.finalAnswerLatex, {
          x: graphX + 0.2,
          y: topY + 4.28,
          w: graphW - 0.4,
          h: 0.62,
          fontSize: 13,
          bold: true,
          color: theme.accent,
          fontFace: "Cambria Math",
          align: "center",
          valign: "middle",
          fit: "shrink",
        });
      }
    }
  }

  addSourceLine(slide, spec.source, theme, rtl);
}

export async function renderPresentationPptx(
  deck: PresentationSpec,
  images?: SlideImageMap,
): Promise<Uint8Array> {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = deck.author;
  pptx.title = deck.title;
  pptx.subject = deck.subtitle;
  pptx.rtlMode = deck.language === "ar";

  const theme = getDocTheme(deck.theme);
  const rtl = deck.language === "ar";
  const total = deck.slides.length;
  let sectionCounter = 0;

  deck.slides.forEach((spec, idx) => {
    const slide = pptx.addSlide();
    const isHero = spec.layout === "title" || spec.layout === "section";
    addChrome(slide, theme, idx, total, deck.title, rtl, isHero);

    switch (spec.layout) {
      case "title":
        renderTitleSlide(slide, spec, deck, theme, rtl, images?.get(idx));
        break;
      case "section":
        sectionCounter += 1;
        renderSectionSlide(slide, spec, theme, rtl, sectionCounter);
        break;
      case "bullets":
        renderBulletsSlide(slide, spec, theme, rtl);
        break;
      case "two_column":
        renderTwoColumnSlide(slide, spec, theme, rtl);
        break;
      case "chart":
        renderChartSlide(pptx, slide, spec, theme, rtl);
        break;
      case "table":
        renderTableSlide(slide, spec, theme, rtl);
        break;
      case "quote":
        renderQuoteSlide(slide, spec, theme, rtl);
        break;
      case "image":
        renderImageSlide(slide, spec, theme, rtl, images?.get(idx));
        break;
      case "timeline":
        renderTimelineSlide(slide, spec, theme, rtl);
        break;
      case "summary":
        renderSummarySlide(slide, spec, theme, rtl);
        break;
      case "math":
        renderMathSlide(slide, spec, theme, rtl);
        break;
      default:
        renderBulletsSlide(slide, spec, theme, rtl);
        break;
    }

    if (spec.speakerNotes) {
      slide.addNotes(spec.speakerNotes);
    }
  });

  const rawBuffer = (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
  const animated = await applyPptxAnimations(
    new Uint8Array(rawBuffer),
    deck.slides.map((s) => ({
      transition: s.transition ?? "fade",
      animation: s.animation ?? "fly_up",
    })),
  );
  // Arabic decks: keep numeric ranges in order, restore rtl on bullets/centered
  // text/table cells, right-to-left tables, and mirror charts.
  return rtl ? applyPptxRtlFixes(animated) : animated;
}
