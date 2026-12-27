process.env.DATABASE_URL ??= "postgresql://user:pass@localhost:5432/test";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-that-is-long-enough-123456";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

import assert from "node:assert/strict";
import { mkdtemp, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";
import JSZip from "jszip";
import { evaluateMathExpression, renderLatexToPng, renderLatexToSvg, renderMathGraphSvg } from "../src/sophia-docs-math.js";
import { renderDataChartPng } from "../src/sophia-docs-charts.js";
import { applyPptxAnimations, extractAnimatableShapeIds } from "../src/sophia-docs-ooxml.js";
import {
  DocGenerationError,
  normalizeRawPresentationSpec,
  planDocumentSpec,
  planPresentationSpec,
  validatePresentationQuality,
} from "../src/sophia-docs-planner.js";
import { renderPresentationPptx } from "../src/sophia-docs-pptx.js";
import { renderDocumentDocx } from "../src/sophia-docs-docx.js";
import {
  documentSpecSchema,
  getDocTheme,
  presentationSpecSchema,
  type DocumentSpec,
  type PresentationSpec,
} from "../src/sophia-docs-spec.js";
import { setUsageSinkForTests, type UsageRecord } from "../src/usage-meter.js";
import { TOOL_SPECS } from "../src/sophia-tools.js";
import { unbackedClaim } from "../src/sophia-agent-loop.js";

const { SophiaDocsStore, createDocumentArtifact, createPresentationArtifact } = await import("../src/sophia-docs-service.js");
const { MemoryMediaVault } = await import("../src/media-vault.js");
const { sophiaDocsRoutes } = await import("../src/routes/sophia-docs.js");

function samplePetraDeck(): PresentationSpec {
  return presentationSpecSchema.parse({
    title: "Petra's Nabataean Engineering",
    subtitle: "Hydraulic mastery and rock-cut architecture in an arid desert canyon",
    author: "Sophia Studio",
    language: "en",
    theme: "petra_sand",
    outline: [
      "Petra's Nabataean Engineering",
      "Desert Water Harvesting",
      "Spring-Fed Aqueduct Flow",
      "Pressurized Pipes & Flood Control",
      "Chronology of Nabataean Engineering",
      "Enduring Lessons",
    ],
    slides: [
      {
        layout: "title",
        kicker: "ARCHITECTURAL HERITAGE",
        title: "Petra's Nabataean Engineering",
        subtitle: "Transforming a 100 mm/year canyon into a 30,000-resident caravan city",
        imagePrompt: "4K photograph of Al-Khazneh in Petra through the Siq canyon, no text",
        transition: "fade",
        animation: "fly_up",
        speakerNotes: "Introduce Petra's hydraulic engineering.",
      },
      {
        layout: "bullets",
        kicker: "ARID URBANISM",
        title: "Petra Thrived Through Integrated Desert Water Harvesting",
        bullets: [
          "Annual rainfall averages 100–150 mm in winter flash-flood storms.",
          "Over 200 rock-cut cisterns buffered seasonal droughts.",
          "Settling basins filtered silt before potable distribution.",
        ],
        metrics: [
          { value: "100–150 mm", label: "Annual rainfall" },
          { value: "200+", label: "Rock-cut cisterns" },
        ],
        source: "UNESCO World Heritage Centre; Ortloff (2005)",
        transition: "fade",
        animation: "fly_up",
        speakerNotes: "Discuss arid water storage.",
      },
      {
        layout: "chart",
        kicker: "HYDRAULIC DATA",
        title: "Spring-Fed Conduits Delivered Reliable Flow",
        chart: {
          type: "bar",
          title: "Conduit Discharge Capacity",
          unit: "m³/day",
          labels: ["Siq Open Channel", "Wadi Mataha", "Siq Clay Pipeline", "Ain Braq"],
          series: [{ name: "Flow (m³/day)", values: [600, 360, 290, 240] }],
        },
        callout: "Multi-spring redundancy delivered ~1,490+ m³/day.",
        bullets: [
          "Pressurized clay pipes carried clean potable water at a ~4° slope.",
          "Open channels handled high-volume agricultural flow.",
        ],
        source: "Ortloff (2005); Bellwald (2008)",
        transition: "push",
        animation: "fly_up",
        speakerNotes: "Compare conduit capacities.",
      },
      {
        layout: "two_column",
        kicker: "DUAL-MODE HYDRAULICS",
        title: "Pressurized Pipelines Paired With Flash-Flood Diversion",
        leftTitle: "Potable Pipelines",
        leftBullets: [
          "36 cm terracotta pipes sealed with hydraulic lime.",
          "Recessed into canyon walls for flood protection.",
        ],
        rightTitle: "Flood Diversion",
        rightBullets: [
          "Siq entrance dam blocked winter canyon surges.",
          "88 m Wadi Mudhlim tunnel rerouted storm runoff.",
        ],
        metrics: [
          { value: "88 m", label: "Mudhlim tunnel" },
          { value: "~4°", label: "Pipeline grade" },
        ],
        source: "Bellwald (2008)",
        transition: "fade",
        animation: "fly_up",
      },
      {
        layout: "timeline",
        kicker: "CHRONOLOGY",
        title: "Seven Centuries of Nabataean Engineering at Petra",
        timeline: [
          { date: "4th c. BCE", title: "Nomadic Cisterns", detail: "Hidden sandstone cisterns establish Petra." },
          { date: "1st c. BCE", title: "Siq Dam & Tunnel", detail: "88 m Wadi Mudhlim flood bypass excavated." },
          { date: "9 BCE–40 CE", title: "Golden Age of Aretas IV", detail: "Al-Khazneh, Theater, and Siq pipeline built." },
          { date: "106 CE", title: "Roman Annexation", detail: "Colonnaded street integrated with Nabataean hydraulics." },
        ],
        source: "Markoe (2003); UNESCO",
        transition: "push",
        animation: "fly_up",
      },
      {
        layout: "summary",
        kicker: "TAKEAWAYS",
        title: "Timeless Lessons From Petra's Nabataean Engineering",
        bullets: [
          "Harvest flash floods via check dams and bypass tunnels.",
          "Decentralize arid storage across 200+ rock-cut cisterns.",
          "Align passive gravity hydraulics with local terrain physics.",
        ],
        callout: "Precision passive engineering sustained Petra for centuries without pumps.",
        source: "Ortloff (2005); UNESCO",
        transition: "fade",
        animation: "fly_up",
      },
    ],
  });
}

function sampleWorksheetDoc(): DocumentSpec {
  return documentSpecSchema.parse({
    title: "Calculus Derivatives & Integrals Worksheet",
    subtitle: "Worked examples, function graphs, and practice problems",
    docType: "worksheet",
    author: "Sophia Studio",
    language: "en",
    theme: "emerald_scholar",
    includeToc: true,
    abstract: "A structured calculus worksheet covering quadratic optimization and definite integrals.",
    sections: [
      {
        heading: "Optimization and Area Under a Curve",
        kicker: "WORKED EXAMPLE",
        paragraphs: ["We analyze f(x) = -x^2 + 4x on [0, 4] to locate its vertex and definite integral."],
        math: {
          problemTitle: "Analysis of f(x) = -x^2 + 4x",
          formulaLatex: "\\int_{0}^{4} (-x^2 + 4x)\\,dx = \\frac{32}{3}",
          steps: [
            { title: "Find Roots", explanation: "Factoring gives x = 0 and x = 4." },
            { title: "Evaluate Integral", explanation: "The area on [0, 4] equals 32/3." },
          ],
          finalAnswerLatex: "\\frac{32}{3}",
          graph: {
            title: "f(x) = -x^2 + 4x",
            xLabel: "x",
            yLabel: "f(x)",
            xMin: -1,
            xMax: 5,
            curves: [{ label: "f(x)", expression: "-x^2 + 4*x" }],
          },
        },
        problems: [{ number: 1, prompt: "Find the maximum of g(x) = -2x^2 + 12x - 5.", points: 10, workspaceLines: 3 }],
      },
      {
        heading: "Practice Summary",
        paragraphs: ["Check your work against the Answer Key below."],
        bullets: ["Verify critical points with the second derivative test."],
      },
    ],
    answerKey: [{ number: 1, answer: "Maximum is 13 at x = 3", steps: ["g'(x) = -4x + 12 = 0 => x = 3"] }],
  });
}

test("math expression evaluator handles arithmetic, implicit multiplication, trig and constants safely", () => {
  assert.equal(evaluateMathExpression("2x^2 + 3x - 5", { x: 2 }), 9);
  assert.ok(Math.abs(evaluateMathExpression("sin(pi / 2)") - 1) < 1e-9);
  assert.ok(Math.abs(evaluateMathExpression("y = -x^2 + 4x", { x: 2 }) - 4) < 1e-9);
  assert.throws(() => evaluateMathExpression("process.exit(1)"));
});

test("LaTeX renders to standalone SVG and high-DPI PNG, and graphs render cleanly", () => {
  const svg = renderLatexToSvg("\\int_0^4 (-x^2 + 4x)\\,dx = \\frac{32}{3}");
  assert.ok(svg.includes("<svg"));
  const png = renderLatexToPng("E = mc^2", "181A1F", 400);
  assert.equal(png[0], 0x89);
  assert.equal(png[1], 0x50);
  assert.equal(png[2], 0x4e);
  assert.equal(png[3], 0x47);

  const theme = getDocTheme("emerald_scholar");
  const graphSvg = renderMathGraphSvg(
    {
      title: "Parabola",
      xLabel: "x",
      yLabel: "y",
      xMin: -2,
      xMax: 5,
      curves: [{ label: "f(x)", expression: "-x^2 + 4x" }],
      shade: { curveIndex: 0, from: 0, to: 4 },
      points: [{ x: 2, y: 4, label: "Vertex" }],
    },
    theme,
  );
  assert.ok(graphSvg.includes("<svg") && graphSvg.includes("Vertex") && graphSvg.includes("<path"));

  const chartPng = renderDataChartPng(
    {
      type: "bar",
      title: "Growth",
      labels: ["Q1", "Q2", "Q3"],
      series: [{ name: "Revenue", values: [12, 25, 38] }],
    },
    theme,
  );
  assert.equal(chartPng[0], 0x89);
});

test("PPTX generator produces a valid animated deck with OOXML transitions, timing, charts, timeline, and properly separated bullets", async () => {
  const spec = samplePetraDeck();
  const bytes = await renderPresentationPptx(spec);
  assert.ok(bytes.byteLength > 20_000, "pptx should have substantial content");

  const zip = await JSZip.loadAsync(bytes);
  const slideFiles = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
  assert.equal(slideFiles.length, spec.slides.length);

  for (const sf of slideFiles) {
    const xml = await zip.file(sf)!.async("string");
    assert.ok(xml.includes("<p:transition"), `${sf} missing <p:transition>`);
    assert.ok(xml.includes("<p:timing>"), `${sf} missing <p:timing>`);
    assert.ok(extractAnimatableShapeIds(xml).length > 0, `${sf} should have animatable shape ids`);
  }

  // Verify bullets are separate paragraphs (not glued into one run)
  const slide4Xml = await zip.file("ppt/slides/slide4.xml")!.async("string");
  assert.ok(!slide4Xml.includes("lime.Recessed"), "bullets must not glue together without line breaks");

  // Verify native chart XML and speaker notes exist
  const chartFiles = Object.keys(zip.files).filter((f) => /^ppt\/charts\/chart\d+\.xml$/.test(f));
  assert.ok(chartFiles.length >= 1, "should include native editable PowerPoint chart");
  const noteFiles = Object.keys(zip.files).filter((f) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(f));
  assert.ok(noteFiles.length >= 1, "should include speaker notes");

  // Idempotency check on OOXML injector
  const reapplied = await applyPptxAnimations(
    bytes,
    spec.slides.map((s) => ({ transition: s.transition, animation: s.animation })),
  );
  const zip2 = await JSZip.loadAsync(reapplied);
  const s1 = await zip2.file("ppt/slides/slide1.xml")!.async("string");
  assert.equal((s1.match(/<p:transition/g) ?? []).length, 1);
});

test("Arabic RTL presentation and DOCX worksheet with Answer Key render cleanly", async () => {
  const arDeck = presentationSpecSchema.parse({
    title: "الهندسة المائية النبطية في البتراء",
    subtitle: "كيف أدار الأنباط المياه في قلب الصحراء",
    author: "Sophia Studio",
    language: "ar",
    theme: "petra_sand",
    outline: ["العنوان", "المياه", "الخط الزمني", "الخلاصة"],
    slides: [
      { layout: "title", title: "الهندسة المائية النبطية في البتراء", subtitle: "إبداع هندسي عمره ألفا عام", transition: "fade", animation: "fly_up" },
      { layout: "bullets", title: "حصاد المياه في البتراء", bullets: ["أكثر من ٢٠٠ صهريج محفور في الصخر.", "أنابيب فخارية مضغوطة بميل ٤ درجات."], transition: "fade", animation: "fly_up" },
      { layout: "timeline", title: "الخط الزمني للبتراء", timeline: [
        { date: "القرن ٤ ق.م", title: "الاستيطان النبطي", detail: "حفر الصهاريج الأولى في الصخر الرملي." },
        { date: "القرن ١ ق.م", title: "سد السيق والنفق", detail: "تحويل السيول عبر نفق وادي المظلم." },
        { date: "٩ ق.م - ٤٠ م", title: "عصر الحارث الرابع", detail: "ذروة العمارة والهندسة المائية في البتراء." },
      ], transition: "push", animation: "fly_up" },
      { layout: "summary", title: "الخلاصة", bullets: ["هندسة مستدامة بلا مضخات.", "توافق كامل مع التضاريس والمناخ."], transition: "fade", animation: "fly_up" },
    ],
  });
  const pptxBytes = await renderPresentationPptx(arDeck);
  const zip = await JSZip.loadAsync(pptxBytes);
  const slide1 = await zip.file("ppt/slides/slide1.xml")!.async("string");
  assert.ok(slide1.includes('rtl="1"'), "Arabic slide should carry RTL text flag");

  const docSpec = sampleWorksheetDoc();
  const docxBytes = await renderDocumentDocx(docSpec);
  assert.ok(docxBytes.byteLength > 15_000);
  const docZip = await JSZip.loadAsync(docxBytes);
  const docXml = await docZip.file("word/document.xml")!.async("string");
  assert.ok(docXml.includes("Answer Key"));
  assert.ok(docXml.includes("Table of Contents"));
});

test("zero fallback: planPresentationSpec and planDocumentSpec throw honest retryable error with zero credits metered when model is unavailable or returns boilerplate", async () => {
  const recorded: UsageRecord[] = [];
  setUsageSinkForTests(async (rec) => {
    recorded.push(rec);
  });
  try {
    await assert.rejects(
      () => planPresentationSpec({ topic: "Petra's Nabataean engineering with charts and a timeline" }, null, "u1"),
      (err: unknown) => err instanceof DocGenerationError && err.code === "MODEL_UNAVAILABLE" && err.retryable === true,
    );
    await assert.rejects(
      () => planDocumentSpec({ topic: "Petra Hydraulic Engineering Report" }, null, "u1"),
      (err: unknown) => err instanceof DocGenerationError && err.code === "MODEL_UNAVAILABLE" && err.retryable === true,
    );
    await assert.rejects(
      () =>
        createPresentationArtifact(
          { modelConfig: null, mediaProvider: null, enablePdf: false },
          "u1",
          { topic: "Petra's Nabataean engineering" },
        ),
      (err: unknown) => err instanceof DocGenerationError && err.retryable === true,
    );

    // Boilerplate LLM output must be rejected after retries, never shipped, and zero usage metered
    const fakeConfig = { baseUrl: "http://mock", apiKey: "mock", model: "mock" } as never;
    const boilerplateMock = async () => ({
      text: JSON.stringify({
        title: "Petra",
        subtitle: "Executive deck with native charts, structured visuals",
        slides: [
          { layout: "title", title: "Petra", subtitle: "Executive deck with native charts, structured visuals" },
          { layout: "section", title: "Context & Strategic Framing", subtitle: "Why this matters" },
          { layout: "two_column", title: "Current Landscape vs. Opportunity", leftBullets: ["Fragmented workflows slow down decisions"], rightBullets: ["Faster delivery"] },
          { layout: "chart", title: "Performance Trajectory by Quarter", chart: { type: "bar", labels: ["Q1", "Q2"], series: [{ name: "Baseline", values: [10, 20] }] } },
        ],
      }),
      toolCalls: [],
    });
    await assert.rejects(
      () =>
        planPresentationSpec(
          { topic: "Create an animated presentation on Petra's Nabataean engineering with charts and a timeline." },
          fakeConfig,
          "u1",
          boilerplateMock as never,
        ),
      (err: unknown) => err instanceof DocGenerationError && err.code === "GENERATION_FAILED" && err.retryable === true,
    );

    await new Promise((r) => setTimeout(r, 20));
    assert.equal(recorded.length, 0, "failed generations must not meter any usage/credits");
  } finally {
    setUsageSinkForTests(null);
  }
});

test("2-stage planner normalizes null fields, repairs a failing slide, and enforces chart + timeline + topic relevance", async () => {
  const validDeck = samplePetraDeck();
  const promptInput = {
    topic: "Create an animated presentation on Petra's Nabataean engineering with charts and a timeline.",
  };

  // Normalization strips nulls and coerces numeric strings
  const messy = {
    ...validDeck,
    slides: validDeck.slides.map((s, idx) =>
      idx === 2
        ? { ...s, kicker: null, chart: { ...s.chart!, series: [{ name: "Flow", values: ["600", "360", "290", "240"] }] } }
        : { ...s, callout: null },
    ),
  };
  const normalized = normalizeRawPresentationSpec(messy, promptInput);
  const parsed = presentationSpecSchema.parse(normalized);
  assert.deepEqual(validatePresentationQuality(parsed, promptInput), []);

  // Targeted per-slide repair: slide 1 (bullets) initially has empty bullets -> repaired via targeted patch call
  const brokenSlides = validDeck.slides.map((s, idx) =>
    idx === 1 ? { ...s, bullets: [], metrics: undefined } : s,
  );
  let callNum = 0;
  const mockComplete = async () => {
    callNum += 1;
    if (callNum === 1) {
      // Stage 1 outline
      return {
        text: JSON.stringify({
          title: validDeck.title,
          subtitle: validDeck.subtitle,
          author: "Sophia Studio",
          language: "en",
          theme: "petra_sand",
          slides: validDeck.slides.map((s) => ({ layout: s.layout, kicker: s.kicker, title: s.title, focus: s.title })),
        }),
        toolCalls: [],
      };
    }
    if (callNum === 2) {
      // Stage 2 slides (with broken timeline on slide index 4)
      return { text: JSON.stringify({ ...validDeck, slides: brokenSlides }), toolCalls: [] };
    }
    // Stage 3 targeted per-slide repair patch for index 1
    return {
      text: JSON.stringify({ patches: [{ index: 1, slide: validDeck.slides[1] }] }),
      toolCalls: [],
    };
  };

  const planned = await planPresentationSpec(promptInput, { baseUrl: "http://mock", apiKey: "mock", model: "mock" } as never, "u1", mockComplete as never);
  assert.equal(callNum, 3, "should run outline + slides + 1 targeted slide repair");
  assert.equal(planned.slides[1]?.bullets?.length, 3);
});

test("SophiaDocsStore & routes persist pptx + slide images to MediaVault (Backblaze/S3), serve images for preview, and recover files from vault when disk is cleared", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "sophia-docs-vault-test-"));
  const vault = new MemoryMediaVault();
  const store = new SophiaDocsStore(dir, vault);
  const spec = samplePetraDeck();
  const pptxBytes = await renderPresentationPptx(spec);
  const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const docId = "doc_11111111-2222-3333-4444-555555555555";

  try {
    await store.save(
      {
        id: docId,
        userId: "user-alpha",
        kind: "presentation",
        title: spec.title,
        subtitle: spec.subtitle,
        language: "en",
        theme: "petra_sand",
        itemCount: spec.slides.length,
        files: { pptx: { bytes: pptxBytes.byteLength, filename: "Petra.pptx" } },
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        spec,
      },
      { pptx: pptxBytes },
      { "slide-0": { bytes: fakePng, mime: "image/png" } },
    );

    // Both pptx and slide-0 image are persisted in MediaVault
    assert.ok(vault.objects.size >= 2, "vault should store both pptx artifact and slide-0 image");

    let currentUser = "user-alpha";
    const app = Fastify();
    await app.register(sophiaDocsRoutes, {
      docsDir: dir,
      vault,
      requireUser: async () => ({ sub: currentUser, username: currentUser, sessionId: "s1", role: "USER" } as never),
    });

    // GET /sophia/docs/:id returns slide-0 imageUrl for in-app preview
    const detailRes = await app.inject({ method: "GET", url: `/sophia/docs/${docId}` });
    assert.equal(detailRes.statusCode, 200);
    const detailSpec = detailRes.json().doc.spec as PresentationSpec;
    assert.equal(detailSpec.slides[0]?.imageUrl, `/sophia/docs/${docId}/image/slide-0`);

    // GET /sophia/docs/:id/image/slide-0 serves the persisted slide photo
    const imgRes = await app.inject({ method: "GET", url: `/sophia/docs/${docId}/image/slide-0` });
    assert.equal(imgRes.statusCode, 200);
    assert.equal(imgRes.headers["content-type"], "image/png");
    assert.equal(imgRes.rawPayload.byteLength, fakePng.byteLength);

    // Delete local pptx file from disk -> route still recovers bytes from MediaVault!
    await unlink(path.join(dir, docId, "artifact.pptx"));
    const dlRes = await app.inject({ method: "GET", url: `/sophia/docs/${docId}/file/pptx` });
    assert.equal(dlRes.statusCode, 200);
    assert.equal(dlRes.rawPayload.byteLength, pptxBytes.byteLength);

    // Another user cannot access user-alpha's presentation or images
    currentUser = "user-intruder";
    assert.equal((await app.inject({ method: "GET", url: `/sophia/docs/${docId}/file/pptx` })).statusCode, 404);
    assert.equal((await app.inject({ method: "GET", url: `/sophia/docs/${docId}/image/slide-0` })).statusCode, 404);

    await app.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("create_presentation and create_document are registered server tools with claim guards", () => {
  assert.equal(TOOL_SPECS.create_presentation.where, "server");
  assert.equal(TOOL_SPECS.create_document.where, "server");
  assert.deepEqual(unbackedClaim("I created your presentation right now.", []), ["create_presentation", "create_document"]);
  assert.equal(
    unbackedClaim("I created your presentation right now.", [{ id: "1", tool: "create_presentation", ok: true, summary: "ok" }]),
    null,
  );
});
