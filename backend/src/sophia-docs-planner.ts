/**
 * LLM outline + structured spec planner for Sophia Presentations and Documents.
 *
 * Uses the configured Sophia model to plan a cohesive outline and generate a
 * rich, validated PresentationSpec or DocumentSpec JSON. Falls back to a
 * structured offline builder when no live model is configured (or for tests).
 */

import type { ModelClientConfig } from "./model-provider.js";
import { callSophiaCompletion } from "./sophia-model.js";
import { meterUsage } from "./usage-meter.js";
import {
  DOC_THEME_IDS,
  documentSpecSchema,
  presentationSpecSchema,
  type DocThemeId,
  type DocType,
  type DocumentSpec,
  type PresentationSpec,
} from "./sophia-docs-spec.js";

export type PlanPresentationInput = {
  topic: string;
  title?: string;
  slidesCount?: number;
  theme?: DocThemeId;
  language?: "en" | "ar";
  audience?: string;
  style?: "executive" | "keynote" | "academic" | "pitch" | "lesson";
  includeMath?: boolean;
  dataNotes?: string;
};

export type PlanDocumentInput = {
  topic: string;
  title?: string;
  docType?: DocType;
  theme?: DocThemeId;
  language?: "en" | "ar";
  includeToc?: boolean;
  includeAnswerKey?: boolean;
  dataNotes?: string;
};

function extractJsonObject(raw: string): unknown {
  const unfenced = raw
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/, "")
    .trim();
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Model did not return a JSON object");
  }
  return JSON.parse(unfenced.slice(start, end + 1));
}

function chooseDefaultTheme(topic: string, style?: string): DocThemeId {
  const lower = topic.toLowerCase();
  if (/petra|jordan|desert|archaeolog|history|heritage|البتراء|الأردن/.test(lower)) return "petra_sand";
  if (/math|physics|calculus|chemistry|biology|worksheet|lesson|رياضيات|فيزياء/.test(lower) || style === "academic" || style === "lesson") {
    return "emerald_scholar";
  }
  if (/finance|strategy|investor|pitch|luxury|architecture|executive/.test(lower) || style === "executive" || style === "pitch") {
    return "obsidian_gold";
  }
  if (/ai|tech|cloud|software|quantum|space|engineering/.test(lower)) return "midnight_cobalt";
  return "ivory_editorial";
}

export function buildFallbackPresentation(input: PlanPresentationInput): PresentationSpec {
  const lang = input.language ?? (/[\u0600-\u06FF]/.test(input.topic) ? "ar" : "en");
  const ar = lang === "ar";
  const theme = input.theme ?? chooseDefaultTheme(input.topic, input.style);
  const title = input.title?.trim() || input.topic.trim().slice(0, 96);
  const includeMath = Boolean(
    input.includeMath ||
      /math|physics|calculus|equation|projectile|kinematics|integral|derivative|فيزياء|رياضيات/i.test(input.topic),
  );

  const slides: PresentationSpec["slides"] = [
    {
      layout: "title",
      kicker: ar ? "استوديو صوفيا للعرض" : "SOPHIA PRESENTATION STUDIO",
      title,
      subtitle: ar
        ? "عرض تقديمي متكامل مع الرسوم البيانية والحركات السلسة"
        : "Executive deck with native charts, structured visuals, and smooth choreography",
      imagePrompt: `Editorial 4K cinematic photography representing ${input.topic}, calm lighting, architectural framing, no text`,
      transition: "fade",
      animation: "fly_up",
      speakerNotes: ar
        ? `افتتاحية العرض حول ${title}. رحّب بالحضور وقدّم الفكرة المحورية.`
        : `Open with the core thesis of ${title} and frame what the audience will walk away with.`,
    },
    {
      layout: "section",
      kicker: ar ? "القسم الأول" : "SECTION 01",
      title: ar ? "الرؤية والسياق العام" : "Context & Strategic Framing",
      subtitle: ar
        ? "لماذا يهم هذا الموضوع الآن وما هي المحاور الأساسية؟"
        : "Why this matters now and the structural pillars driving outcomes",
      transition: "push",
      animation: "fade",
      speakerNotes: ar ? "انتقل إلى المحاور الرئيسية للعرض." : "Transition from the cover into the core framing.",
    },
    {
      layout: "two_column",
      kicker: ar ? "المحاور الأساسية" : "CORE PILLARS",
      title: ar ? "المقارنة بين الوضع الحالي والفرصة المستقبلية" : "Current Landscape vs. Opportunity",
      subtitle: ar ? "تحليل متوازن لأهم التحديات والنتائج المتوقعة" : "Key constraints paired with high-leverage advantages",
      leftTitle: ar ? "التحديات الرئيسية" : "Key Challenges",
      leftBullets: ar
        ? [
            "تشتّت المعلومات وصعوبة تحويلها إلى قرارات واضحة",
            "ارتفاع تكلفة التنفيذ التقليدي وبطء دورة العمل",
            "الحاجة إلى تجربة موثوقة وعالية الجودة",
          ]
        : [
            "Fragmented workflows slow down high-stakes decisions",
            "Legacy tools trade visual quality for speed",
            "Teams need consistent, repeatable clarity across stakeholders",
          ],
      rightTitle: ar ? "المزايا والنتائج" : "Strategic Advantages",
      rightBullets: ar
        ? [
            "بنية منهجية واضحة مدعومة بالبيانات والرسوم",
            "تنفيذ أسرع مع الحفاظ على معايير احترافية عالية",
            "قابلية التوسع والتخصيص لمختلف الفئات",
          ]
        : [
            "Structured narrative backed by clear visual hierarchy",
            "Faster iteration without compromising editorial polish",
            "Reusable framework ready for executive or classroom delivery",
          ],
      metrics: [
        { value: "3.4×", label: ar ? "سرعة الإنجاز" : "Faster Delivery" },
        { value: "94%", label: ar ? "وضوح الرسالة" : "Clarity Score" },
        { value: "100%", label: ar ? "قابل للتعديل" : "Native Editable" },
      ],
      transition: "fade",
      animation: "fly_up",
      speakerNotes: ar ? "سلّط الضوء على الأرقام في أسفل الشريحة." : "Highlight the KPI row at the bottom to anchor the comparison.",
    },
    {
      layout: "chart",
      kicker: ar ? "البيانات والاتجاهات" : "DATA & TRAJECTORY",
      title: ar ? "تطور الأداء عبر المراحل" : "Performance Trajectory by Quarter",
      subtitle: ar ? "رسم بياني أصلي قابل للتعديل بالكامل داخل PowerPoint" : "Native editable chart comparing baseline vs. target momentum",
      chart: {
        type: "bar",
        title: ar ? "مؤشر التقدم (%)" : "Progress Index (%)",
        labels: ar ? ["الربع 1", "الربع 2", "الربع 3", "الربع 4"] : ["Q1", "Q2", "Q3", "Q4"],
        series: [
          { name: ar ? "الأساس" : "Baseline", values: [42, 48, 55, 61] },
          { name: ar ? "المستهدف" : "Target", values: [58, 71, 84, 96] },
        ],
        unit: "%",
      },
      callout: ar
        ? "نمو متسارع بنسبة +35 نقطة مئوية بحلول الربع الرابع."
        : "+35 percentage-point lift over baseline by Q4.",
      bullets: ar
        ? ["تحسن مستمر في الكفاءة كل ربع سنة", "انخفاض الفجوة التشغيلية بشكل ملموس"]
        : ["Compounding efficiency gains across each quarter", "Clear separation between baseline and target execution"],
      transition: "push",
      animation: "fly_up",
      speakerNotes: ar ? "اشرح سبب القفزة بين الربع الثاني والثالث." : "Walk through the inflection point between Q2 and Q3.",
    },
    {
      layout: "table",
      kicker: ar ? "المقارنة التفصيلية" : "COMPARATIVE MATRIX",
      title: ar ? "مصفوفة التنفيذ والمؤشرات" : "Execution Matrix & Benchmarks",
      table: {
        headers: ar
          ? ["المعيار", "المستوى الأساسي", "المستوى المتقدم", "الأثر"]
          : ["Dimension", "Baseline", "Target Standard", "Impact"],
        rows: ar
          ? [
              ["الجودة البصرية", "قوالب عامة", "تصميم تحريري متكامل", "ثقة أعلى"],
              ["البيانات", "نصوص ثابتة", "رسوم أصلية قابلة للتعديل", "قرارات أسرع"],
              ["الوقت", "عدة ساعات", "دقائق معدودة", "كفاءة 3×"],
              ["المرونة", "لغة واحدة", "عربي وإنجليزي RTL", "وصول أوسع"],
            ]
          : [
              ["Visual Design", "Generic templates", "Cohesive editorial themes", "Higher executive trust"],
              ["Data & Charts", "Static screenshots", "Native editable charts", "Instant live updates"],
              ["Turnaround", "Several hours", "Minutes from outline", "3× team velocity"],
              ["Reach", "Single format", "PPTX + PDF + Live Deck", "Seamless sharing"],
            ],
        caption: ar ? "المقارنة مبنية على معايير الجودة المعتمدة." : "Benchmarks reflect structured editorial delivery standards.",
      },
      transition: "fade",
      animation: "fade",
      speakerNotes: ar ? "ركز على العمود الأخير الذي يوضح الأثر المباشر." : "Point to the Impact column to tie operational metrics to outcomes.",
    },
    {
      layout: "timeline",
      kicker: ar ? "خارطة الطريق" : "ROADMAP",
      title: ar ? "مراحل التنفيذ الزمنية" : "Phased Execution Timeline",
      timeline: ar
        ? [
            { date: "المرحلة 1", title: "التخطيط والهيكلة", detail: "تحديد الأهداف وجمع البيانات الأساسية." },
            { date: "المرحلة 2", title: "التصميم والبناء", detail: "إنتاج المحتوى والرسوم البيانية المتكاملة." },
            { date: "المرحلة 3", title: "المراجعة والضبط", detail: "تدقيق التفاصيل وتحسين الإيقاع البصري." },
            { date: "المرحلة 4", title: "الإطلاق والمتابعة", detail: "النشر وقياس الأثر وتطوير النسخة التالية." },
          ]
        : [
            { date: "Phase 1", title: "Discovery & Outline", detail: "Align on core thesis, audience, and key evidence." },
            { date: "Phase 2", title: "Visual Architecture", detail: "Build themed slides, charts, and visual assets." },
            { date: "Phase 3", title: "Refinement & Polish", detail: "Verify data accuracy, pacing, and transitions." },
            { date: "Phase 4", title: "Delivery & Impact", detail: "Present live, share PPTX/PDF, and measure outcomes." },
          ],
      transition: "wipe",
      animation: "fly_in",
      speakerNotes: ar ? "اذكر الجدول الزمني المتوقع لكل مرحلة." : "Share target dates for each milestone.",
    },
  ];

  if (includeMath) {
    slides.push({
      layout: "math",
      kicker: ar ? "التحليل الرياضي والفيزيائي" : "MATHEMATICAL & PHYSICS MODEL",
      title: ar ? "حركة المقذوفات والمعادلة الحاكمة" : "Projectile Motion & Kinematic Analysis",
      subtitle: ar ? "اشتقاق خطوة بخطوة مع الرسم البياني للدالة" : "Step-by-step derivation with plotted trajectory curve",
      math: {
        problemTitle: ar ? "مسار مقذوف بزاوية 45° وسرعة ابتدائية 20 م/ث" : "Trajectory at 45° with v₀ = 20 m/s",
        formulaLatex: "y(x) = x \\tan(\\theta) - \\frac{g x^2}{2 v_0^2 \\cos^2(\\theta)}",
        steps: [
          {
            title: ar ? "التعويض بالمعطيات" : "Substitute Initial Conditions",
            explanation: ar ? "نضع θ = 45° و v₀ = 20 م/ث و g = 9.81 م/ث²" : "Set θ = 45°, v₀ = 20 m/s, and g = 9.81 m/s².",
          },
          {
            title: ar ? "تبسيط المعادلة" : "Simplify Trajectory Equation",
            explanation: ar ? "بما أن tan(45°)=1 و cos²(45°)=0.5 نحصل على y(x) = x - 0.0245x²" : "Since tan(45°) = 1 and cos²(45°) = 0.5, y(x) = x − 0.0245x².",
          },
          {
            title: ar ? "حساب أقصى ارتفاع والمدى" : "Compute Peak & Range",
            explanation: ar ? "أقصى ارتفاع 10.2 م عند x = 20.4 م، والمدى الأفقي الكلي 40.8 م." : "Peak height is 10.2 m at x = 20.4 m; total horizontal range is 40.8 m.",
          },
        ],
        finalAnswerLatex: "R = \\frac{v_0^2 \\sin(2\\theta)}{g} \\approx 40.77\\text{ m},\\quad H_{\\max} \\approx 10.19\\text{ m}",
        graph: {
          title: ar ? "منحنى المسار y(x)" : "Projectile Trajectory y(x)",
          xLabel: ar ? "المسافة الأفقية x (م)" : "Horizontal Distance x (m)",
          yLabel: ar ? "الارتفاع y (م)" : "Height y (m)",
          xMin: 0,
          xMax: 44,
          yMin: 0,
          yMax: 13,
          curves: [{ label: "y(x) = x - 0.0245x^2", expression: "x - 0.024525 * x^2" }],
          points: [
            { x: 20.39, y: 10.19, label: "Peak (20.4, 10.2)" },
            { x: 40.77, y: 0, label: "Range 40.8 m" },
          ],
        },
      },
      transition: "fade",
      animation: "fly_up",
      speakerNotes: ar ? "وضّح العلاقة التربيعية بين الارتفاع والمسافة الأفقية." : "Point out the parabolic symmetry and how peak height occurs at half the range.",
    });
  }

  slides.push({
    layout: "quote",
    kicker: ar ? "خلاصة ختامية" : "CLOSING PERSPECTIVE",
    title: ar ? "رسالة ختامية" : "Key Takeaway",
    quote: {
      text: ar
        ? "الوضوح ليس مجرد اختصار للمعلومات، بل هو تصميم يجعل القرار الصحيح بديهيًا."
        : "Clarity is not simplifying away the depth — it is structuring complexity until the right decision feels inevitable.",
      author: ar ? "استوديو صوفيا" : "Sophia Studio",
      role: title,
    },
    transition: "fade",
    animation: "fade",
    speakerNotes: ar ? "اختم بسؤال مفتوح للنقاش مع الحضور." : "Close by inviting questions and confirming next steps.",
  });

  return presentationSpecSchema.parse({
    title,
    subtitle: slides[0]?.subtitle ?? "",
    author: "Sophia Studio",
    language: lang,
    theme,
    outline: slides.map((s) => s.title),
    slides,
  });
}

export function buildFallbackDocument(input: PlanDocumentInput): DocumentSpec {
  const lang = input.language ?? (/[\u0600-\u06FF]/.test(input.topic) ? "ar" : "en");
  const ar = lang === "ar";
  const docType = input.docType ?? (/worksheet|quiz|practice|ورقة عمل/i.test(input.topic) ? "worksheet" : "report");
  const theme = input.theme ?? chooseDefaultTheme(input.topic, docType === "worksheet" ? "lesson" : "executive");
  const title = input.title?.trim() || input.topic.trim().slice(0, 96);
  const isMathOrWorksheet =
    docType === "worksheet" ||
    docType === "lesson_plan" ||
    docType === "study_guide" ||
    Boolean(input.includeAnswerKey) ||
    /math|physics|calculus|kinematics|algebra|فيزياء|رياضيات/i.test(input.topic);

  const sections: DocumentSpec["sections"] = [
    {
      kicker: ar ? "الملخص التنفيذي" : "OVERVIEW",
      heading: ar ? "المقدمة والأهداف" : "Introduction & Objectives",
      paragraphs: ar
        ? [
            `يقدّم هذا المستند معالجة منهجية وشاملة لموضوع "${title}"، مع دمج التحليل النظري والبيانات المنظمة والرسوم التوضيحية.`,
            "تم تصميم البنية لتكون جاهزة للطباعة والمشاركة الفورية بصيغتي DOCX و PDF، بالإضافة إلى العرض التفاعلي الحي داخل التطبيق.",
          ]
        : [
            `This document delivers a structured, publication-ready treatment of "${title}", combining clear analysis, quantitative visuals, and actionable takeaways.`,
            "It is formatted for both print-grade DOCX/PDF distribution and interactive in-app reading.",
          ],
      callout: {
        title: ar ? "الهدف المحوري" : "Core Objective",
        body: ar
          ? "تقديم مرجع عملي واضح يجمع بين الدقة العلمية والتنظيم البصري الهادئ."
          : "Provide an authoritative, scannable reference balancing analytical rigor with calm editorial hierarchy.",
      },
    },
    {
      kicker: ar ? "التحليل والبيانات" : "DATA & EVIDENCE",
      heading: ar ? "المقارنة الكمية والاتجاهات" : "Quantitative Breakdown & Benchmarks",
      paragraphs: ar
        ? ["يلخص الجدول والرسم البياني التاليان أهم المؤشرات المقارنة عبر المراحل المختلفة."]
        : ["The table and chart below summarize the primary benchmarks and trajectory across phases."],
      table: {
        headers: ar ? ["المؤشر", "القيمة الحالية", "المستهدف", "التغير"] : ["Metric", "Current", "Target", "Delta"],
        rows: ar
          ? [
              ["الكفاءة", "64%", "92%", "+28%"],
              ["الدقة", "88%", "99%", "+11%"],
              ["الوقت المستغرق", "4.5 ساعة", "1.2 ساعة", "-73%"],
            ]
          : [
              ["Efficiency", "64%", "92%", "+28%"],
              ["Accuracy", "88%", "99%", "+11%"],
              ["Cycle Time", "4.5 hrs", "1.2 hrs", "-73%"],
            ],
      },
      chart: {
        type: "line",
        title: ar ? "منحنى التحسن المرحلي" : "Quarterly Improvement Curve",
        labels: ar ? ["المرحلة 1", "المرحلة 2", "المرحلة 3", "المرحلة 4"] : ["Phase 1", "Phase 2", "Phase 3", "Phase 4"],
        series: [
          { name: ar ? "الأداء الفعلي" : "Actual", values: [64, 75, 85, 92] },
          { name: ar ? "المعيار" : "Benchmark", values: [60, 65, 70, 74] },
        ],
        unit: "%",
      },
    },
  ];

  let answerKey: DocumentSpec["answerKey"] = undefined;

  if (isMathOrWorksheet) {
    sections.push({
      kicker: ar ? "الرياضيات والفيزياء" : "WORKED EXAMPLE & GRAPH",
      heading: ar ? "مثال محلول خطوة بخطوة" : "Step-by-Step Worked Solution",
      paragraphs: ar
        ? ["ندرس دالة تربيعية وتمثيلها البياني مع حساب القيمة العظمى والمساحة تحت المنحنى."]
        : ["We analyze a quadratic function, determine its vertex and roots, and compute the definite integral over [0, 4]."],
      math: {
        problemTitle: ar ? "تحليل الدالة f(x) = -x² + 4x" : "Analysis of f(x) = −x² + 4x",
        given: ar ? "الدالة f(x) = -x² + 4x على الفترة [0, 4]" : "f(x) = −x² + 4x on the interval [0, 4]",
        formulaLatex: "\\int_{0}^{4} (-x^2 + 4x)\\,dx = \\left[-\\frac{x^3}{3} + 2x^2\\right]_{0}^{4} = \\frac{32}{3}",
        steps: [
          {
            title: ar ? "إيجاد الجذور" : "Find the Roots",
            latex: "-x(x - 4) = 0 \\implies x = 0,\\; x = 4",
            explanation: ar ? "بالتحليل إلى عوامل نجد أن المنحنى يقطع محور السينات عند 0 و 4." : "Factoring yields x-intercepts at x = 0 and x = 4.",
          },
          {
            title: ar ? "إيجاد الرأس (القيمة العظمى)" : "Locate the Vertex",
            latex: "f'(x) = -2x + 4 = 0 \\implies x = 2,\\; f(2) = 4",
            explanation: ar ? "المشتقة الأولى تساوي صفرًا عند x = 2، فتكون القيمة العظمى 4." : "Setting the derivative to zero gives the maximum at (2, 4).",
          },
          {
            title: ar ? "حساب التكامل المحدود" : "Evaluate the Definite Integral",
            latex: "\\left(-\\frac{64}{3} + 32\\right) - 0 = \\frac{32}{3} \\approx 10.67",
            explanation: ar ? "المساحة المظللة تحت المنحنى بين 0 و 4 تساوي 32/3 وحدة مربعة." : "The shaded area beneath the curve on [0, 4] equals 32/3 square units.",
          },
        ],
        finalAnswerLatex: "\\text{Area} = \\frac{32}{3} \\approx 10.67",
        graph: {
          title: "f(x) = -x² + 4x (Shaded Integral [0, 4])",
          xLabel: "x",
          yLabel: "f(x)",
          xMin: -1,
          xMax: 5,
          yMin: -2,
          yMax: 5,
          curves: [{ label: "f(x) = -x^2 + 4x", expression: "-x^2 + 4*x" }],
          shade: { curveIndex: 0, from: 0, to: 4, label: "Area = 32/3" },
          points: [
            { x: 2, y: 4, label: "Max (2, 4)" },
            { x: 4, y: 0, label: "Root (4, 0)" },
          ],
        },
      },
      problems: [
        {
          number: 1,
          prompt: ar
            ? "أوجد المشتقة الأولى ونقطة القيمة العظمى للدالة g(x) = -2x² + 12x - 5."
            : "Find the first derivative and maximum value of g(x) = −2x² + 12x − 5.",
          formulaLatex: "g(x) = -2x^2 + 12x - 5",
          points: 10,
          workspaceLines: 3,
        },
        {
          number: 2,
          prompt: ar
            ? "احسب التكامل المحدود للدالة h(x) = 3x² + 2x على الفترة [0, 3]."
            : "Evaluate the definite integral of h(x) = 3x² + 2x on the interval [0, 3].",
          formulaLatex: "\\int_{0}^{3} (3x^2 + 2x)\\,dx",
          points: 10,
          workspaceLines: 3,
        },
      ],
    });

    answerKey = [
      {
        number: 1,
        answer: ar ? "القيمة العظمى هي 13 عند x = 3" : "Maximum value is 13 at x = 3",
        answerLatex: "g'(x) = -4x + 12 = 0 \\implies x = 3,\\; g(3) = 13",
        steps: ar
          ? ["g'(x) = -4x + 12", "بوضع g'(x) = 0 نجد x = 3", "g(3) = -2(9) + 36 - 5 = 13"]
          : ["Differentiate: g'(x) = −4x + 12", "Set g'(x) = 0 to get x = 3", "Substitute: g(3) = −18 + 36 − 5 = 13"],
      },
      {
        number: 2,
        answer: "36",
        answerLatex: "\\left[x^3 + x^2\\right]_{0}^{3} = 27 + 9 = 36",
        steps: ar
          ? ["الدالة الأصلية هي x³ + x²", "نعوّض بالحد العلوي 3: 27 + 9 = 36", "نعوّض بالحد السفلي 0: الناتج 36"]
          : ["Antiderivative: H(x) = x³ + x²", "Evaluate at upper bound 3: 27 + 9 = 36", "Subtract H(0) = 0 to obtain 36"],
      },
    ];
  }

  return documentSpecSchema.parse({
    title,
    subtitle: ar
      ? "مستند احترافي متكامل مع جدول المحتويات والرسوم والتحليل"
      : "Structured living document with table of contents, visuals, and worked analysis",
    docType,
    author: "Sophia Studio",
    language: lang,
    theme,
    includeToc: input.includeToc ?? true,
    abstract: ar
      ? `ملخص منظم حول ${title} مصمم للقراءة التفاعلية والتصدير الاحترافي.`
      : `An executive, publication-grade guide to ${title}, ready for interactive reading and export.`,
    sections,
    answerKey: input.includeAnswerKey === false ? undefined : answerKey,
  });
}

export async function planPresentationSpec(
  input: PlanPresentationInput,
  modelConfig: ModelClientConfig | null,
  userId?: string,
): Promise<PresentationSpec> {
  if (!modelConfig) return buildFallbackPresentation(input);

  const lang = input.language ?? (/[\u0600-\u06FF]/.test(input.topic) ? "ar" : "en");
  const slidesCount = Math.max(4, Math.min(18, input.slidesCount ?? 8));
  const theme = input.theme ?? chooseDefaultTheme(input.topic, input.style);

  const systemPrompt = [
    "You are an elite presentation architect and visual storyteller (better than Genspark, McKinsey, and Apple keynotes).",
    "Return ONLY one valid JSON object matching the PresentationSpec schema. No markdown fences, no commentary.",
    `Write all visible text in ${lang === "ar" ? "Arabic (natural modern standard Arabic)" : "English"}.`,
    `Use theme "${theme}" (valid themes: ${DOC_THEME_IDS.join(", ")}).`,
    `Plan ${slidesCount} cohesive slides with varied layouts from: title, section, two_column, chart, table, quote, image, timeline, math.`,
    "Rules:",
    "- Slide 1 MUST be layout 'title'.",
    "- Include at least one 'chart' slide with realistic structured numeric data (series/labels), one 'table' or 'timeline' slide, and one 'two_column' slide with metrics.",
    "- If the topic involves math, physics, engineering, finance formulas, or teaching, include at least one 'math' slide with valid LaTeX formulaLatex, step-by-step steps, and a plottable math.graph with safe JS-free algebraic expressions like 'x^2 - 4*x + 3' or 'sin(x)' or 'x - 0.0245*x^2'.",
    "- Include concise speakerNotes on every slide, and choose smooth transition ('fade'|'push'|'wipe'|'morph') and animation ('fly_up'|'fade'|'fly_in').",
    "- Keep bullet text crisp (under 18 words each) so slides breathe and look executive, never walls of text.",
  ].join("\n");

  const userPrompt = [
    `Topic: ${input.topic}`,
    input.title ? `Preferred title: ${input.title}` : "",
    input.audience ? `Audience: ${input.audience}` : "",
    input.style ? `Style: ${input.style}` : "",
    input.includeMath ? "Include teacher-grade math/physics formulas, step-by-step working, and a plotted function graph." : "",
    input.dataNotes ? `Data & notes to incorporate: ${input.dataNotes}` : "",
    "Schema keys: { title, subtitle, author, language, theme, outline: string[], slides: [{ layout, kicker?, title, subtitle?, bullets?, leftTitle?, leftBullets?, rightTitle?, rightBullets?, metrics?: [{value,label}], chart?: {type,title?,labels,series:[{name,values}],unit?}, table?: {headers,rows,caption?}, quote?: {text,author,role?}, timeline?: [{date,title,detail}], math?: {problemTitle?,given?,formulaLatex,steps:[{title,latex?,explanation}],finalAnswerLatex?,graph?:{title?,xLabel,yLabel,xMin,xMax,yMin?,yMax?,curves:[{label,expression}],shade?:{curveIndex,from,to},points?:[{x,y,label}]}}, imagePrompt?, imageCaption?, callout?, speakerNotes?, transition, animation }] }",
  ].filter(Boolean).join("\n");

  try {
    const step = await callSophiaCompletion({
      config: modelConfig,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      tools: [],
      maxTokens: 4500,
      timeoutMs: 45_000,
      purpose: "docs_plan",
    });
    meterUsage({
      feature: "sophia:docs:plan",
      kind: "ai",
      userId,
      inputTokens: Math.ceil((systemPrompt.length + userPrompt.length) / 4),
      outputTokens: Math.ceil((step.text?.length ?? 0) / 4),
      estimated: true,
    });
    const parsed = extractJsonObject(step.text);
    const result = presentationSpecSchema.safeParse(parsed);
    if (result.success) return result.data;
  } catch {
    // Fall back to deterministic high-quality builder so the user always gets a complete deck
  }
  return buildFallbackPresentation(input);
}

export async function planDocumentSpec(
  input: PlanDocumentInput,
  modelConfig: ModelClientConfig | null,
  userId?: string,
): Promise<DocumentSpec> {
  if (!modelConfig) return buildFallbackDocument(input);

  const lang = input.language ?? (/[\u0600-\u06FF]/.test(input.topic) ? "ar" : "en");
  const docType = input.docType ?? "report";
  const theme = input.theme ?? chooseDefaultTheme(input.topic, docType === "worksheet" ? "lesson" : "executive");

  const systemPrompt = [
    "You are an elite editorial document architect and master educator.",
    "Return ONLY one valid JSON object matching the DocumentSpec schema. No markdown fences, no commentary.",
    `Write all visible text in ${lang === "ar" ? "Arabic (natural modern standard Arabic)" : "English"}.`,
    `Use theme "${theme}" and docType "${docType}".`,
    "Include 4 to 6 rich sections with substantive paragraphs, bullet highlights, a styled comparison table, a quantitative chart, and a callout.",
    "If the topic is math, physics, a worksheet, lesson plan, or study guide, include a math block with valid LaTeX formulaLatex, step-by-step derivation, a plottable math.graph, worksheet problems, and a matching answerKey.",
  ].join("\n");

  const userPrompt = [
    `Topic: ${input.topic}`,
    input.title ? `Preferred title: ${input.title}` : "",
    `Document type: ${docType}`,
    input.includeAnswerKey ? "Include practice problems and a complete worked Answer Key." : "",
    input.dataNotes ? `Data & notes: ${input.dataNotes}` : "",
    "Schema keys: { title, subtitle, docType, author, language, theme, includeToc, abstract, coverImagePrompt?, sections: [{ heading, kicker?, paragraphs, bullets?, callout?: {title,body}, table?: {headers,rows,caption?}, chart?: {type,title?,labels,series:[{name,values}],unit?}, math?: {problemTitle?,given?,formulaLatex,steps:[{title,latex?,explanation}],finalAnswerLatex?,graph?:{title?,xLabel,yLabel,xMin,xMax,curves:[{label,expression}],shade?:{curveIndex,from,to},points?:[{x,y,label}]}}, problems?: [{number,prompt,formulaLatex?,points?,workspaceLines}], imagePrompt?, imageCaption? }], answerKey?: [{number,answer,answerLatex?,steps}] }",
  ].filter(Boolean).join("\n");

  try {
    const step = await callSophiaCompletion({
      config: modelConfig,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      tools: [],
      maxTokens: 4500,
      timeoutMs: 45_000,
      purpose: "docs_plan",
    });
    meterUsage({
      feature: "sophia:docs:plan",
      kind: "ai",
      userId,
      inputTokens: Math.ceil((systemPrompt.length + userPrompt.length) / 4),
      outputTokens: Math.ceil((step.text?.length ?? 0) / 4),
      estimated: true,
    });
    const parsed = extractJsonObject(step.text);
    const result = documentSpecSchema.safeParse(parsed);
    if (result.success) return result.data;
  } catch {
    // Fall back gracefully
  }
  return buildFallbackDocument(input);
}
