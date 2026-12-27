/**
 * Right-to-left (Arabic) fixes applied to generated Office files.
 *
 * PowerPoint/LibreOffice lay out a numeric range such as "100–150" inside an
 * Arabic paragraph as "150–100" because the dash is treated as a neutral
 * character between two European-number runs in an RTL paragraph. Wrapping
 * only the range in a left-to-right isolate (U+2066 … U+2069) keeps the
 * numbers in reading order. Single numbers, and numbers prefixed with "~" or
 * "+", are deliberately left alone: they already render correctly, and adding
 * marks around them breaks them.
 *
 * pptxgenjs also drops rtl="1" on bullet paragraphs (the bullet run comes
 * first and carries no rtlMode), on centered paragraphs and on table cells,
 * which puts bullets on the wrong side and scrambles mixed dates such as
 * "9 ق.م–40 م". Paragraphs that contain Arabic get rtl="1" restored here.
 */

import JSZip from "jszip";

const LRI = "\u2066";
const PDI = "\u2069";
const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

const DIGIT = "[0-9\u0660-\u0669\u06F0-\u06F9]";
const NUMBER = `${DIGIT}+(?:[.,]${DIGIT}+)*`;
// Two or more numbers joined by "-", "–", "—" or "/".
const RANGE_RE = new RegExp(
  `(?<![\\d\\u2066.,])${NUMBER}(?:\\s*[-\u2013\u2014/]\\s*${NUMBER})+(?![\\d.,]?\\d)`,
  "g",
);

export function containsArabic(text: string): boolean {
  return ARABIC_RE.test(text);
}

/** Wrap numeric ranges (e.g. "100–150", "7-25", "2026-12-27", "2 / 9") in LTR isolates. */
export function isolateNumericRanges(text: string): string {
  if (!text || text.includes(LRI)) {
    // Still handle partially isolated strings conservatively: skip if any isolate exists.
    if (text.includes(LRI)) return text;
  }
  return text.replace(RANGE_RE, (m) => LRI + m + PDI);
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function encodeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Isolate numeric ranges inside every text node of the given tag (a:t or w:t). */
export function isolateRangesInXml(xml: string, tag: "a:t" | "w:t"): string {
  const re = new RegExp(`(<${tag}(?:\\s[^>]*)?>)([^<]*)(</${tag}>)`, "g");
  return xml.replace(re, (_m, open: string, body: string, close: string) => {
    const fixed = isolateNumericRanges(decodeXml(body));
    return open + encodeXml(fixed) + close;
  });
}

/** Ensure every DrawingML paragraph that contains Arabic text has rtl="1". */
export function ensureArabicParagraphRtl(xml: string): string {
  return xml.replace(/<a:p>([\s\S]*?)<\/a:p>/g, (whole, inner: string) => {
    const text = [...inner.matchAll(/<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>/g)].map((m) => m[1]).join("");
    if (!containsArabic(decodeXml(text))) return whole;
    let fixed = inner;
    if (/<a:pPr\b[^>]*\brtl="1"/.test(inner)) return whole;
    if (/<a:pPr\b/.test(inner)) {
      fixed = inner.replace(/<a:pPr\b([^>]*?)(\s*\/?)>/, (_m, attrs: string, end: string) => {
        const cleaned = attrs.replace(/\s*\brtl="[01]"/, "");
        return `<a:pPr rtl="1"${cleaned}${end}>`;
      });
    } else {
      fixed = '<a:pPr rtl="1"/>' + inner;
    }
    return `<a:p>${fixed}</a:p>`;
  });
}

/** Mark tables right-to-left so the first column sits on the right. */
export function setTablesRtl(xml: string): string {
  return xml.replace(/<a:tblPr\b([^>]*?)(\s*)\/>/g, (_m, attrs: string) => {
    if (/\brtl="1"/.test(attrs)) return `<a:tblPr${attrs}/>`;
    return `<a:tblPr rtl="1"${attrs}/>`;
  }).replace(/<a:tblPr\b([^>]*)>/g, (m, attrs: string) => {
    if (m.endsWith("/>") || /\brtl="1"/.test(attrs)) return m;
    return `<a:tblPr rtl="1"${attrs}>`;
  });
}

/**
 * Mirror a chart for RTL readers: categories run right-to-left (category axis
 * orientation maxMin) and the value axis moves to the right (it crosses the
 * category axis at its minimum, which after reversal is the right edge).
 */
export function mirrorChartXmlForRtl(xml: string): string {
  let out = xml.replace(/<c:(catAx|dateAx)>([\s\S]*?)<\/c:\1>/g, (whole, tag: string, body: string) => {
    let b = body;
    if (/<c:orientation\b/.test(b)) {
      b = b.replace(/<c:orientation\b[^>]*\/>/, '<c:orientation val="maxMin"/>');
    } else if (/<c:scaling>/.test(b)) {
      b = b.replace("<c:scaling>", '<c:scaling><c:orientation val="maxMin"/>');
    }
    // Keep category labels next to the axis line after the reversal.
    b = b.replace(/<c:tickLblPos val="low"\/>/, '<c:tickLblPos val="nextTo"/>');
    return `<c:${tag}>${b}</c:${tag}>`;
  });
  out = out.replace(/<c:valAx>([\s\S]*?)<\/c:valAx>/g, (whole, body: string) => {
    let b = body;
    // Only the vertical value axis of a column/line chart moves to the right.
    const vertical = /<c:axPos val="[lr]"\/>/.test(b);
    if (!vertical) return whole;
    b = b.replace(/<c:axPos val="l"\/>/, '<c:axPos val="r"/>');
    if (/<c:crosses(?:At)?\b[^>]*\/>/.test(b)) {
      // "min"/"max" refer to the category axis values, not screen sides. With the
    // category axis reversed (maxMin) the first category is on the right, so the
    // value axis lands on the right when it crosses at the minimum.
    b = b.replace(/<c:crosses(?:At)?\b[^>]*\/>/, '<c:crosses val="min"/>');
    } else {
      b = b.replace("</c:valAx>", "");
      b = b + '<c:crosses val="min"/>';
    }
    return `<c:valAx>${b}</c:valAx>`;
  });
  return out;
}

export function fixRtlSlideXml(xml: string): string {
  let out = isolateRangesInXml(xml, "a:t");
  out = ensureArabicParagraphRtl(out);
  out = setTablesRtl(out);
  return out;
}

export function fixRtlChartXml(xml: string): string {
  return mirrorChartXmlForRtl(isolateRangesInXml(xml, "a:t"));
}

/** Apply RTL fixes to a generated .pptx (slides, notes, charts). */
export async function applyPptxRtlFixes(pptxBytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(pptxBytes);
  const names = Object.keys(zip.files);
  for (const name of names) {
    const file = zip.file(name);
    if (!file) continue;
    if (/^ppt\/(slides\/slide|notesSlides\/notesSlide|slideLayouts\/slideLayout|slideMasters\/slideMaster)\d+\.xml$/.test(name)) {
      zip.file(name, fixRtlSlideXml(await file.async("string")));
    } else if (/^ppt\/charts\/chart\d+\.xml$/.test(name)) {
      zip.file(name, fixRtlChartXml(await file.async("string")));
    }
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

/** Apply RTL range fixes to a generated .docx (document, headers, footers). */
export async function applyDocxRtlFixes(docxBytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(docxBytes);
  for (const name of Object.keys(zip.files)) {
    if (!/^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(name)) continue;
    const file = zip.file(name);
    if (!file) continue;
    zip.file(name, isolateRangesInXml(await file.async("string"), "w:t"));
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
