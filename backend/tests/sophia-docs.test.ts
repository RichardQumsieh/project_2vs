import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";
import JSZip from "jszip";
import { evaluateMathExpression, renderLatexToPng, renderLatexToSvg, renderMathGraphSvg } from "../src/sophia-docs-math.js";
import { renderDataChartPng } from "../src/sophia-docs-charts.js";
import { applyPptxAnimations, extractAnimatableShapeIds } from "../src/sophia-docs-ooxml.js";
import { buildFallbackDocument, buildFallbackPresentation } from "../src/sophia-docs-planner.js";
import { renderPresentationPptx } from "../src/sophia-docs-pptx.js";
import { renderDocumentDocx } from "../src/sophia-docs-docx.js";
import { createDocumentArtifact, createPresentationArtifact } from "../src/sophia-docs-service.js";
import { getDocTheme } from "../src/sophia-docs-spec.js";
import { sophiaDocsRoutes } from "../src/routes/sophia-docs.js";
import { setUsageSinkForTests, type UsageRecord } from "../src/usage-meter.js";
import { TOOL_SPECS } from "../src/sophia-tools.js";
import { unbackedClaim } from "../src/sophia-agent-loop.js";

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
  // PNG magic header: 89 50 4E 47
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

test("PPTX generator produces a valid animated deck with OOXML transitions, timing, charts and speaker notes", async () => {
  const spec = buildFallbackPresentation({
    topic: "Projectile Motion & Petra Engineering Physics",
    includeMath: true,
    theme: "obsidian_gold",
    language: "en",
  });
  const bytes = await renderPresentationPptx(spec);
  assert.ok(bytes.byteLength > 20_000, "pptx should have substantial content");

  const zip = await JSZip.loadAsync(bytes);
  const slideFiles = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
  assert.equal(slideFiles.length, spec.slides.length);

  // Verify OOXML transitions & timing injected on every slide
  for (const sf of slideFiles) {
    const xml = await zip.file(sf)!.async("string");
    assert.ok(xml.includes("<p:transition"), `${sf} missing <p:transition>`);
    assert.ok(xml.includes("<p:timing>"), `${sf} missing <p:timing>`);
    const ids = extractAnimatableShapeIds(xml);
    assert.ok(ids.length > 0, `${sf} should have animatable shape ids`);
  }

  // Verify native chart XML and speaker notes exist
  const chartFiles = Object.keys(zip.files).filter((f) => /^ppt\/charts\/chart\d+\.xml$/.test(f));
  assert.ok(chartFiles.length >= 1, "should include native editable PowerPoint chart");
  const noteFiles = Object.keys(zip.files).filter((f) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(f));
  assert.ok(noteFiles.length >= 1, "should include speaker notes");

  // Idempotency check on OOXML injector
  const reapplied = await applyPptxAnimations(bytes, spec.slides.map((s) => ({ transition: s.transition, animation: s.animation })));
  const zip2 = await JSZip.loadAsync(reapplied);
  const s1 = await zip2.file("ppt/slides/slide1.xml")!.async("string");
  assert.equal((s1.match(/<p:transition/g) ?? []).length, 1);
});

test("Arabic RTL presentation and DOCX worksheet with Answer Key render cleanly", async () => {
  const arDeck = buildFallbackPresentation({
    topic: "تاريخ البتراء والهندسة المائية النبطية",
    language: "ar",
    theme: "petra_sand",
  });
  assert.equal(arDeck.language, "ar");
  const pptxBytes = await renderPresentationPptx(arDeck);
  const zip = await JSZip.loadAsync(pptxBytes);
  const slide1 = await zip.file("ppt/slides/slide1.xml")!.async("string");
  assert.ok(slide1.includes('rtl="1"'), "Arabic slide should carry RTL text flag");

  const docSpec = buildFallbackDocument({
    topic: "Calculus Derivatives & Integrals Worksheet",
    docType: "worksheet",
    includeAnswerKey: true,
    theme: "emerald_scholar",
    language: "en",
  });
  const docxBytes = await renderDocumentDocx(docSpec);
  assert.ok(docxBytes.byteLength > 15_000);
  const docZip = await JSZip.loadAsync(docxBytes);
  const docXml = await docZip.file("word/document.xml")!.async("string");
  assert.ok(docXml.includes("Answer Key"));
  assert.ok(docXml.includes("Table of Contents"));
});

test("Sophia docs service & routes enforce owner access, meter usage, and serve downloadable files", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "sophia-docs-test-"));
  const recorded: UsageRecord[] = [];
  setUsageSinkForTests(async (rec) => {
    recorded.push(rec);
  });

  try {
    const deck = await createPresentationArtifact(
      { dir, modelConfig: null, mediaProvider: null, enablePdf: false },
      "user-alpha",
      { topic: "Renewable Energy Strategy 2027", theme: "midnight_cobalt" },
    );
    const doc = await createDocumentArtifact(
      { dir, modelConfig: null, mediaProvider: null, enablePdf: false },
      "user-alpha",
      { topic: "Physics Kinematics Study Guide", docType: "worksheet", includeAnswerKey: true },
    );

    assert.equal(deck.kind, "presentation");
    assert.ok(deck.formats.includes("pptx"));
    assert.equal(doc.kind, "document");
    assert.ok(doc.formats.includes("docx"));

    // Allow fire-and-forget usage metering microtasks to settle
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(recorded.some((r) => r.feature === "sophia:docs:pptx" && r.bytes > 0));
    assert.ok(recorded.some((r) => r.feature === "sophia:docs:docx" && r.bytes > 0));

    let currentUser = "user-alpha";
    const app = Fastify();
    await app.register(sophiaDocsRoutes, {
      docsDir: dir,
      requireUser: async () => ({ sub: currentUser, username: currentUser, sessionId: "s1", role: "USER" } as never),
    });

    const listRes = await app.inject({ method: "GET", url: "/sophia/docs" });
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.json().docs.length, 2);

    const dlRes = await app.inject({ method: "GET", url: `/sophia/docs/${deck.id}/file/pptx` });
    assert.equal(dlRes.statusCode, 200);
    assert.ok(dlRes.headers["content-type"]?.includes("presentationml"));
    assert.ok(dlRes.rawPayload.byteLength > 10_000);

    // Another user cannot access user-alpha's documents
    currentUser = "user-intruder";
    const deniedRes = await app.inject({ method: "GET", url: `/sophia/docs/${deck.id}/file/pptx` });
    assert.equal(deniedRes.statusCode, 404);

    await app.close();
  } finally {
    setUsageSinkForTests(null);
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
