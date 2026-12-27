process.env.DATABASE_URL ??= "postgresql://user:pass@localhost:5432/test";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-that-is-long-enough-123456";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import {
  applyDocxRtlFixes,
  ensureArabicParagraphRtl,
  fixRtlSlideXml,
  isolateNumericRanges,
  mirrorChartXmlForRtl,
  setTablesRtl,
} from "../src/sophia-docs-rtl.js";
import { renderPresentationPptx } from "../src/sophia-docs-pptx.js";
import { renderDocumentDocx } from "../src/sophia-docs-docx.js";
import { presentationSpecSchema, documentSpecSchema } from "../src/sophia-docs-spec.js";

const LRI = "\u2066";
const PDI = "\u2069";

test("numeric ranges are wrapped in LTR isolates", () => {
  assert.equal(isolateNumericRanges("100–150 ملم"), LRI + "100–150" + PDI + " ملم");
  assert.equal(isolateNumericRanges("20–30 ألفاً"), LRI + "20–30" + PDI + " ألفاً");
  assert.equal(isolateNumericRanges("خطوط بطول 7–25 كم، انحدار ~4°"), "خطوط بطول " + LRI + "7–25" + PDI + " كم، انحدار ~4°");
  assert.equal(isolateNumericRanges("7-25"), LRI + "7-25" + PDI);
  assert.equal(isolateNumericRanges("2 / 9"), LRI + "2 / 9" + PDI);
  assert.equal(isolateNumericRanges("استوديو صوفيا  ·  2026-12-27"), "استوديو صوفيا  ·  " + LRI + "2026-12-27" + PDI);
  assert.equal(isolateNumericRanges("١–٥"), LRI + "١–٥" + PDI);
});

test("single numbers and ~ / + prefixes are left untouched", () => {
  for (const s of ["~36 سم", "~4°", "+200", "+2,000 عام", "100 ملم", "30,000 نسمة", "1.2 كم", "15(1)", "88 م", "363 م", "4 أنظمة"]) {
    assert.equal(isolateNumericRanges(s), s, s);
  }
});

test("range isolation is idempotent and skips mixed Arabic dates", () => {
  const once = isolateNumericRanges("100–150 ملم");
  assert.equal(isolateNumericRanges(once), once);
  // "9 ق.م–40 م" is fixed by paragraph rtl, not by isolating.
  assert.equal(isolateNumericRanges("9 ق.م–40 م"), "9 ق.م–40 م");
});

test("Arabic paragraphs missing rtl get rtl=1; Latin paragraphs do not", () => {
  const bullet = '<a:p><a:pPr algn="r" marL="177800" indent="-177800"><a:buChar char="•"/></a:pPr><a:r><a:t>نص عربي</a:t></a:r></a:p>';
  assert.match(ensureArabicParagraphRtl(bullet), /<a:pPr rtl="1" algn="r"/);
  const centered = '<a:p><a:pPr algn="ctr" indent="0" marL="0"><a:buNone/></a:pPr><a:r><a:t>9 ق.م–40 م</a:t></a:r></a:p>';
  assert.match(ensureArabicParagraphRtl(centered), /<a:pPr rtl="1" algn="ctr"/);
  const pageNo = '<a:p><a:pPr algn="l" indent="0" marL="0"><a:buNone/></a:pPr><a:r><a:t>2 / 9</a:t></a:r></a:p>';
  assert.equal(ensureArabicParagraphRtl(pageNo), pageNo);
  const already = '<a:p><a:pPr rtl="1"  algn="r" indent="0" marL="0"><a:buNone/></a:pPr><a:r><a:t>عربي</a:t></a:r></a:p>';
  assert.equal(ensureArabicParagraphRtl(already), already);
  const bare = '<a:p><a:r><a:t>عربي</a:t></a:r></a:p>';
  assert.equal(ensureArabicParagraphRtl(bare), '<a:p><a:pPr rtl="1"/><a:r><a:t>عربي</a:t></a:r></a:p>');
});

test("tables are marked right-to-left", () => {
  assert.equal(setTablesRtl("<a:tbl><a:tblPr/><a:tblGrid/></a:tbl>"), '<a:tbl><a:tblPr rtl="1"/><a:tblGrid/></a:tbl>');
  assert.equal(setTablesRtl('<a:tblPr rtl="1"/>'), '<a:tblPr rtl="1"/>');
  assert.equal(setTablesRtl('<a:tblPr bandRow="1"></a:tblPr>'), '<a:tblPr rtl="1" bandRow="1"></a:tblPr>');
});

test("charts are mirrored: categories reversed and value axis on the right", () => {
  const chart =
    '<c:catAx><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:tickLblPos val="low"/><c:crosses val="autoZero"/></c:catAx>' +
    '<c:valAx><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:tickLblPos val="nextTo"/><c:crossAx val="1"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>';
  const out = mirrorChartXmlForRtl(chart);
  assert.match(out, /<c:catAx><c:scaling><c:orientation val="maxMin"\/>/);
  assert.match(out, /<c:valAx>[\s\S]*<c:axPos val="r"\/>/);
  assert.match(out, /<c:valAx>[\s\S]*<c:crosses val="min"\/>/);
  assert.match(out, /<c:valAx><c:scaling><c:orientation val="minMax"\/>/);
  assert.equal(mirrorChartXmlForRtl(out), out);
});

test("slide fix combines ranges, rtl flags and tables", () => {
  const xml = '<a:tblPr/><a:p><a:pPr algn="r" indent="0" marL="0"/><a:r><a:t>خطوط ينابيع بطول 7–25 كم</a:t></a:r></a:p>';
  const out = fixRtlSlideXml(xml);
  assert.ok(out.includes('<a:tblPr rtl="1"/>'));
  assert.ok(out.includes('<a:pPr rtl="1" algn="r"'));
  assert.ok(out.includes(LRI + "7–25" + PDI));
});

function arDeck() {
  return presentationSpecSchema.parse({
    title: "الهندسة النبطية في البتراء",
    subtitle: "معدل الأمطار 100–150 ملم",
    author: "استوديو صوفيا",
    language: "ar",
    theme: "petra_sand",
    outline: ["العنوان", "المياه", "الرسم", "الجدول"],
    slides: [
      { layout: "title", title: "الهندسة النبطية في البتراء", subtitle: "معدل الأمطار 100–150 ملم", transition: "fade", animation: "fly_up" },
      {
        layout: "bullets",
        title: "حصاد المياه",
        bullets: ["خطوط بطول 7–25 كم.", "صهاريج كثيرة."],
        metrics: [{ value: "100–150 ملم", label: "الأمطار" }, { value: "+200", label: "صهريج" }, { value: "~36 سم", label: "الطول" }],
        transition: "fade",
        animation: "fly_up",
      },
      {
        layout: "chart",
        title: "القدرات",
        chart: { type: "bar", title: "التدفق", labels: ["أ", "ب", "ج"], series: [{ name: "التدفق", values: [600, 360, 190] }] },
        transition: "fade",
        animation: "fly_up",
      },
      {
        layout: "table",
        title: "الأنظمة",
        table: { headers: ["النظام", "الحجم"], rows: [["قنوات", "خطوط بطول 7–25 كم"]] },
        transition: "fade",
        animation: "fly_up",
      },
      {
        layout: "timeline",
        title: "التسلسل",
        timeline: [
          { date: "القرن 4 ق.م", title: "الاستيطان", detail: "الصهاريج الأولى." },
          { date: "9 ق.م–40 م", title: "الحارث الرابع", detail: "ذروة البناء." },
          { date: "106 م", title: "الضم الروماني", detail: "الولاية العربية." },
        ],
        transition: "fade",
        animation: "fly_up",
      },
    ],
  });
}

test("rendered Arabic pptx isolates ranges, sets rtl on every Arabic paragraph, RTL tables and mirrored charts", async () => {
  const bytes = await renderPresentationPptx(arDeck());
  const zip = await JSZip.loadAsync(bytes);
  const slides: string[] = [];
  for (const name of Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))) {
    slides.push(await zip.file(name)!.async("string"));
  }
  const all = slides.join("\n");
  assert.ok(all.includes(LRI + "100–150" + PDI), "range 100–150 isolated");
  assert.ok(all.includes(LRI + "7–25" + PDI), "range 7–25 isolated");
  assert.ok(!all.includes(LRI + "+200"), "+200 not isolated");
  assert.ok(!all.includes(LRI + "~36"), "~36 not isolated");
  for (const slide of slides) {
    for (const m of slide.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)) {
      const inner = m[1]!;
      const text = [...inner.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((x) => x[1]).join("");
      if (/[\u0600-\u06FF]/.test(text)) {
        assert.match(inner, /<a:pPr[^>]*rtl="1"/, "Arabic paragraph lacks rtl: " + text);
      }
    }
  }
  const tableSlide = slides.find((s) => s.includes("<a:tbl>"));
  assert.ok(tableSlide, "table slide exists");
  assert.match(tableSlide!, /<a:tblPr rtl="1"/);
  const chartName = Object.keys(zip.files).find((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n));
  assert.ok(chartName, "chart exists");
  const chart = await zip.file(chartName!)!.async("string");
  assert.match(chart, /<c:catAx>[\s\S]*?<c:orientation val="maxMin"\/>/);
  assert.match(chart, /<c:valAx>[\s\S]*?<c:axPos val="r"\/>[\s\S]*?<c:crosses val="min"\/>/);
});

test("rendered English pptx is not given RTL isolates or mirrored charts", async () => {
  const deck = presentationSpecSchema.parse({
    ...arDeck(),
    language: "en",
    title: "Petra",
    subtitle: "Rainfall 100–150 mm",
    slides: [
      { layout: "title", title: "Petra", subtitle: "Rainfall 100–150 mm", transition: "fade", animation: "fly_up" },
      {
        layout: "chart",
        title: "Flow",
        chart: { type: "bar", title: "Flow", labels: ["A", "B"], series: [{ name: "Flow", values: [3, 2] }] },
        transition: "fade",
        animation: "fly_up",
      },
    ],
  });
  const zip = await JSZip.loadAsync(await renderPresentationPptx(deck));
  const s1 = await zip.file("ppt/slides/slide1.xml")!.async("string");
  assert.ok(!s1.includes(LRI));
  const chartName = Object.keys(zip.files).find((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n))!;
  const chart = await zip.file(chartName)!.async("string");
  assert.match(chart, /<c:orientation val="minMax"\/>/);
  assert.doesNotMatch(chart, /maxMin/);
});

test("rendered Arabic docx isolates numeric ranges; English docx does not", async () => {
  const base = {
    title: "الهندسة النبطية في البتراء",
    subtitle: "معدل الأمطار 100–150 ملم سنوياً",
    author: "استوديو صوفيا",
    theme: "petra_sand",
    sections: [{ heading: "المياه", paragraphs: ["خطوط بطول 7–25 كم وانحدار ~4° وأكثر من +200 صهريج."] }],
  };
  const ar = documentSpecSchema.parse({ ...base, language: "ar" });
  const zip = await JSZip.loadAsync(await renderDocumentDocx(ar));
  const xml = await zip.file("word/document.xml")!.async("string");
  assert.ok(xml.includes(LRI + "100–150" + PDI));
  assert.ok(xml.includes(LRI + "7–25" + PDI));
  assert.ok(xml.includes("~4°"));
  assert.ok(!xml.includes(LRI + "~4"));
  assert.ok(xml.includes("<w:bidi/>"));

  const en = documentSpecSchema.parse({ ...base, title: "Petra", subtitle: "Rainfall 100–150 mm", language: "en", sections: [{ heading: "Water", paragraphs: ["Lines 7–25 km long."] }] });
  const zipEn = await JSZip.loadAsync(await renderDocumentDocx(en));
  const xmlEn = await zipEn.file("word/document.xml")!.async("string");
  assert.ok(!xmlEn.includes(LRI));

  // Direct helper stays idempotent on a docx.
  const again = await applyDocxRtlFixes(await renderDocumentDocx(ar));
  const xml2 = await (await JSZip.loadAsync(again)).file("word/document.xml")!.async("string");
  assert.equal((xml2.match(/\u2066/g) ?? []).length, (xml.match(/\u2066/g) ?? []).length);
});
