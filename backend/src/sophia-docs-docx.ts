/**
 * Premium .docx document renderer using the docx npm package.
 */

import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableOfContents,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { getDocTheme, type DocumentSpec } from "./sophia-docs-spec.js";
import { renderDataChartPng } from "./sophia-docs-charts.js";
import { renderLatexToPng, renderMathGraphSvg, svgToPng } from "./sophia-docs-math.js";
import { applyDocxRtlFixes } from "./sophia-docs-rtl.js";

export type DocImageBundle = {
  cover?: Uint8Array;
  sections?: Map<number, Uint8Array>;
};

export async function renderDocumentDocx(
  spec: DocumentSpec,
  images: DocImageBundle = {},
): Promise<Uint8Array> {
  const theme = getDocTheme(spec.theme);
  const rtl = spec.language === "ar";
  const align = rtl ? AlignmentType.RIGHT : AlignmentType.LEFT;
  const font = rtl ? "Arial" : "Calibri";
  const textDark = theme.dark ? "181A1F" : theme.text;
  const mutedPrint = theme.dark ? "4B5563" : theme.muted;
  const calloutFill = theme.dark ? "F3F4F6" : theme.surfaceAlt;

  const children: Array<Paragraph | Table | TableOfContents> = [];

  children.push(
    new Paragraph({
      bidirectional: rtl,
      alignment: align,
      spacing: { before: 120, after: 80 },
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 18, color: theme.accent },
      },
      children: [
        new TextRun({
          text: spec.docType.replace("_", " ").toUpperCase(),
          bold: true,
          size: 20,
          color: theme.accent,
          font,
        }),
      ],
    }),
  );

  children.push(
    new Paragraph({
      bidirectional: rtl,
      alignment: align,
      heading: HeadingLevel.TITLE,
      spacing: { before: 160, after: 100 },
      children: [
        new TextRun({
          text: spec.title,
          bold: true,
          size: 52,
          color: textDark,
          font,
        }),
      ],
    }),
  );

  if (spec.subtitle) {
    children.push(
      new Paragraph({
        bidirectional: rtl,
        alignment: align,
        spacing: { after: 160 },
        children: [
          new TextRun({
            text: spec.subtitle,
            size: 26,
            color: mutedPrint,
            font,
          }),
        ],
      }),
    );
  }

  children.push(
    new Paragraph({
      bidirectional: rtl,
      alignment: align,
      spacing: { after: 280 },
      children: [
        new TextRun({
          text: spec.author + "  ·  " + new Date().toISOString().slice(0, 10),
          size: 20,
          color: mutedPrint,
          font,
        }),
      ],
    }),
  );

  if (images.cover) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 80, after: 240 },
        children: [
          new ImageRun({
            data: images.cover,
            type: "png",
            transformation: { width: 540, height: 304 },
          }),
        ],
      }),
    );
  }

  if (spec.abstract) {
    children.push(
      new Paragraph({
        bidirectional: rtl,
        alignment: align,
        shading: { type: ShadingType.CLEAR, fill: calloutFill, color: "auto" },
        border: rtl
          ? { right: { style: BorderStyle.SINGLE, size: 18, color: theme.accent } }
          : { left: { style: BorderStyle.SINGLE, size: 18, color: theme.accent } },
        indent: { left: 200, right: 200 },
        spacing: { before: 120, after: 240 },
        children: [
          new TextRun({
            text: spec.abstract,
            italics: true,
            size: 22,
            color: textDark,
            font,
          }),
        ],
      }),
    );
  }

  if (spec.includeToc && spec.sections.length > 1) {
    children.push(
      new Paragraph({
        bidirectional: rtl,
        alignment: align,
        spacing: { before: 180, after: 100 },
        children: [
          new TextRun({
            text: rtl ? "المحتويات" : "Table of Contents",
            bold: true,
            size: 28,
            color: theme.accent,
            font,
          }),
        ],
      }),
    );
    children.push(
      new TableOfContents("Contents", {
        hyperlink: true,
        headingStyleRange: "1-2",
      }),
    );
    spec.sections.forEach((sec, idx) => {
      children.push(
        new Paragraph({
          bidirectional: rtl,
          alignment: align,
          spacing: { after: 60 },
          children: [
            new TextRun({
              text: String(idx + 1) + ".  " + sec.heading,
              size: 21,
              color: mutedPrint,
              font,
            }),
          ],
        }),
      );
    });
  }

  for (let sIdx = 0; sIdx < spec.sections.length; sIdx += 1) {
    const sec = spec.sections[sIdx]!;

    if (sec.kicker) {
      children.push(
        new Paragraph({
          bidirectional: rtl,
          alignment: align,
          spacing: { before: 280, after: 40 },
          children: [
            new TextRun({
              text: sec.kicker.toUpperCase(),
              bold: true,
              size: 18,
              color: theme.accent,
              font,
            }),
          ],
        }),
      );
    }

    children.push(
      new Paragraph({
        bidirectional: rtl,
        alignment: align,
        heading: HeadingLevel.HEADING_1,
        spacing: { before: sec.kicker ? 40 : 280, after: 120 },
        children: [
          new TextRun({
            text: sec.heading,
            bold: true,
            size: 32,
            color: textDark,
            font,
          }),
        ],
      }),
    );

    for (const para of sec.paragraphs) {
      children.push(
        new Paragraph({
          bidirectional: rtl,
          alignment: align,
          spacing: { after: 130, line: 300 },
          children: [
            new TextRun({
              text: para,
              size: 22,
              color: textDark,
              font,
            }),
          ],
        }),
      );
    }

    if (sec.bullets && sec.bullets.length > 0) {
      for (const bullet of sec.bullets) {
        children.push(
          new Paragraph({
            bidirectional: rtl,
            alignment: align,
            bullet: { level: 0 },
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: bullet,
                size: 22,
                color: textDark,
                font,
              }),
            ],
          }),
        );
      }
    }

    if (sec.callout) {
      children.push(
        new Paragraph({
          bidirectional: rtl,
          alignment: align,
          shading: { type: ShadingType.CLEAR, fill: calloutFill, color: "auto" },
          border: rtl
            ? { right: { style: BorderStyle.SINGLE, size: 18, color: theme.accent } }
            : { left: { style: BorderStyle.SINGLE, size: 18, color: theme.accent } },
          indent: { left: 200, right: 200 },
          spacing: { before: 140, after: 160 },
          children: [
            new TextRun({
              text: sec.callout.title + ": ",
              bold: true,
              size: 22,
              color: theme.accent,
              font,
            }),
            new TextRun({
              text: sec.callout.body,
              size: 21,
              color: textDark,
              font,
            }),
          ],
        }),
      );
    }

    const secImg = images.sections?.get(sIdx);
    if (secImg) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 120, after: 80 },
          children: [
            new ImageRun({
              data: secImg,
              type: "png",
              transformation: { width: 520, height: 292 },
            }),
          ],
        }),
      );
      if (sec.imageCaption) {
        children.push(
          new Paragraph({
            bidirectional: rtl,
            alignment: AlignmentType.CENTER,
            spacing: { after: 160 },
            children: [
              new TextRun({
                text: sec.imageCaption,
                italics: true,
                size: 19,
                color: mutedPrint,
                font,
              }),
            ],
          }),
        );
      }
    }

    if (sec.table) {
      const headers = rtl ? [...sec.table.headers].reverse() : sec.table.headers;
      const rows = [
        new TableRow({
          tableHeader: true,
          children: headers.map(
            (h) =>
              new TableCell({
                shading: { type: ShadingType.CLEAR, fill: theme.accent, color: "auto" },
                children: [
                  new Paragraph({
                    bidirectional: rtl,
                    alignment: align,
                    spacing: { before: 80, after: 80 },
                    children: [
                      new TextRun({
                        text: h,
                        bold: true,
                        size: 21,
                        color: "FFFFFF",
                        font,
                      }),
                    ],
                  }),
                ],
              }),
          ),
        }),
        ...sec.table.rows.map((r, rIdx) => {
          const ordered = rtl ? [...r].reverse() : r;
          const fill = rIdx % 2 === 0 ? "FFFFFF" : calloutFill;
          return new TableRow({
            children: headers.map(
              (_, cIdx) =>
                new TableCell({
                  shading: { type: ShadingType.CLEAR, fill, color: "auto" },
                  children: [
                    new Paragraph({
                      bidirectional: rtl,
                      alignment: align,
                      spacing: { before: 60, after: 60 },
                      children: [
                        new TextRun({
                          text: ordered[cIdx] ?? "",
                          size: 20,
                          color: textDark,
                          font,
                        }),
                      ],
                    }),
                  ],
                }),
            ),
          });
        }),
      ];

      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          visuallyRightToLeft: rtl,
          rows,
        }),
      );
      children.push(new Paragraph({ spacing: { after: 140 }, children: [] }));
    }

    if (sec.chart) {
      try {
        const png = renderDataChartPng(sec.chart, theme, 980);
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 140, after: 180 },
            children: [
              new ImageRun({
                data: png,
                type: "png",
                transformation: { width: 540, height: 276 },
              }),
            ],
          }),
        );
      } catch {
        // skip chart image on error
      }
    }

    if (sec.math) {
      const m = sec.math;
      if (m.problemTitle) {
        children.push(
          new Paragraph({
            bidirectional: rtl,
            alignment: align,
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 160, after: 80 },
            children: [
              new TextRun({
                text: m.problemTitle,
                bold: true,
                size: 26,
                color: theme.accent,
                font,
              }),
            ],
          }),
        );
      }
      if (m.given) {
        children.push(
          new Paragraph({
            bidirectional: rtl,
            alignment: align,
            spacing: { after: 100 },
            children: [
              new TextRun({ text: rtl ? "المعطيات: " : "Given: ", bold: true, size: 21, color: textDark, font }),
              new TextRun({ text: m.given, size: 21, color: textDark, font }),
            ],
          }),
        );
      }
      try {
        const formulaPng = renderLatexToPng(m.formulaLatex, textDark, 680);
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 80, after: 120 },
            children: [
              new ImageRun({
                data: formulaPng,
                type: "png",
                transformation: { width: 380, height: 64 },
              }),
            ],
          }),
        );
      } catch {
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 80, after: 120 },
            children: [new TextRun({ text: m.formulaLatex, bold: true, size: 24, color: theme.accent })],
          }),
        );
      }

      for (let i = 0; i < m.steps.length; i += 1) {
        const step = m.steps[i]!;
        children.push(
          new Paragraph({
            bidirectional: rtl,
            alignment: align,
            spacing: { after: 70 },
            children: [
              new TextRun({
                text: (rtl ? "الخطوة " : "Step ") + String(i + 1) + " — " + step.title + ": ",
                bold: true,
                size: 21,
                color: theme.accent,
                font,
              }),
              new TextRun({
                text: step.explanation,
                size: 21,
                color: textDark,
                font,
              }),
            ],
          }),
        );
        if (step.latex) {
          try {
            const stepPng = renderLatexToPng(step.latex, textDark, 560);
            children.push(
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 40, after: 90 },
                children: [
                  new ImageRun({
                    data: stepPng,
                    type: "png",
                    transformation: { width: 320, height: 48 },
                  }),
                ],
              }),
            );
          } catch {
            // ignore
          }
        }
      }

      if (m.finalAnswerLatex) {
        children.push(
          new Paragraph({
            bidirectional: rtl,
            alignment: align,
            shading: { type: ShadingType.CLEAR, fill: calloutFill, color: "auto" },
            spacing: { before: 80, after: 140 },
            children: [
              new TextRun({
                text: rtl ? "الإجابة النهائية: " : "Final Answer: ",
                bold: true,
                size: 22,
                color: theme.accent,
                font,
              }),
              new TextRun({
                text: m.finalAnswerLatex,
                bold: true,
                size: 22,
                color: textDark,
                font,
              }),
            ],
          }),
        );
      }

      if (m.graph) {
        try {
          const svg = renderMathGraphSvg(m.graph, theme, 860, 480);
          const png = svgToPng(svg, 980);
          children.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 120, after: 180 },
              children: [
                new ImageRun({
                  data: png,
                  type: "png",
                  transformation: { width: 540, height: 300 },
                }),
              ],
            }),
          );
        } catch {
          // ignore
        }
      }
    }

    if (sec.problems && sec.problems.length > 0) {
      for (const prob of sec.problems) {
        const ptsLabel = prob.points ? " (" + String(prob.points) + (rtl ? " نقاط)" : " pts)") : "";
        children.push(
          new Paragraph({
            bidirectional: rtl,
            alignment: align,
            spacing: { before: 160, after: 60 },
            children: [
              new TextRun({
                text: String(prob.number) + ". ",
                bold: true,
                size: 22,
                color: theme.accent,
                font,
              }),
              new TextRun({
                text: prob.prompt + ptsLabel,
                size: 22,
                color: textDark,
                font,
              }),
            ],
          }),
        );
        if (prob.formulaLatex) {
          try {
            const pPng = renderLatexToPng(prob.formulaLatex, textDark, 560);
            children.push(
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 40, after: 80 },
                children: [
                  new ImageRun({
                    data: pPng,
                    type: "png",
                    transformation: { width: 300, height: 48 },
                  }),
                ],
              }),
            );
          } catch {
            // ignore
          }
        }
        for (let line = 0; line < Math.min(prob.workspaceLines, 5); line += 1) {
          children.push(
            new Paragraph({
              spacing: { before: 180, after: 60 },
              border: {
                bottom: { style: BorderStyle.DOTTED, size: 6, color: "CBD5E1" },
              },
              children: [],
            }),
          );
        }
      }
    }
  }

  if (spec.answerKey && spec.answerKey.length > 0) {
    children.push(new Paragraph({ children: [new PageBreak()] }));
    children.push(
      new Paragraph({
        bidirectional: rtl,
        alignment: align,
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 100, after: 160 },
        children: [
          new TextRun({
            text: rtl ? "مفتاح الإجابات والحلول" : "Answer Key & Worked Solutions",
            bold: true,
            size: 32,
            color: theme.accent,
            font,
          }),
        ],
      }),
    );

    for (const item of spec.answerKey) {
      children.push(
        new Paragraph({
          bidirectional: rtl,
          alignment: align,
          spacing: { before: 120, after: 60 },
          children: [
            new TextRun({
              text: "#" + String(item.number) + ": ",
              bold: true,
              size: 22,
              color: theme.accent,
              font,
            }),
            new TextRun({
              text: item.answer,
              bold: true,
              size: 22,
              color: textDark,
              font,
            }),
          ],
        }),
      );
      for (const st of item.steps) {
        children.push(
          new Paragraph({
            bidirectional: rtl,
            alignment: align,
            bullet: { level: 0 },
            spacing: { after: 50 },
            children: [
              new TextRun({
                text: st,
                size: 20,
                color: mutedPrint,
                font,
              }),
            ],
          }),
        );
      }
    }
  }

  const doc = new Document({
    creator: spec.author,
    title: spec.title,
    description: spec.subtitle || spec.title,
    features: { updateFields: true },
    sections: [
      {
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                bidirectional: rtl,
                alignment: rtl ? AlignmentType.LEFT : AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: spec.title,
                    size: 18,
                    color: mutedPrint,
                    font,
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ text: "Page ", size: 18, color: mutedPrint, font }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 18, color: mutedPrint, font }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  const buf = await Packer.toBuffer(doc);
  const bytes = new Uint8Array(buf);
  // Arabic documents: keep numeric ranges such as "100-150" in reading order.
  return rtl ? applyDocxRtlFixes(bytes) : bytes;
}
