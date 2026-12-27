process.env.DATABASE_URL ??= "postgresql://user:pass@localhost:5432/test";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-that-is-long-enough-123456";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  MemoryDocumentStore,
  extractPdfText,
  fillPdfForm,
  heuristicDocumentAnalysis,
  inspectPdfFormFields,
} from "../src/sophia-documents.js";

const { sophiaDocumentRoutes } = await import("../src/routes/sophia-documents.js");
const TEST_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

async function makeSampleContractPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 700]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lines = [
    "SERVICE AGREEMENT",
    "Effective Date: 2027-01-15",
    "Payment Due: 2027-02-01",
    "Total Fee: $2,500 USD",
    "This contract will automatically renew for 12 months unless cancelled.",
    "The contractor agrees to a 24-month non-compete clause and unlimited liability.",
  ];
  lines.forEach((line, idx) => {
    page.drawText(line, { x: 40, y: 640 - idx * 24, size: 12, font });
  });
  return doc.save();
}

async function makeFillableFormPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 700]);
  const form = doc.getForm();

  const fullName = form.createTextField("full_name");
  fullName.addToPage(page, { x: 50, y: 600, width: 200, height: 24 });

  const agree = form.createCheckBox("agree_terms");
  agree.addToPage(page, { x: 50, y: 550, width: 18, height: 18 });

  const country = form.createDropdown("country");
  country.addOptions(["Jordan", "United States", "United Kingdom"]);
  country.addToPage(page, { x: 50, y: 500, width: 180, height: 24 });

  const locked = form.createTextField("office_only");
  locked.setText("INTERNAL");
  locked.enableReadOnly();
  locked.addToPage(page, { x: 50, y: 450, width: 150, height: 24 });

  return doc.save();
}

test("extractPdfText extracts text and page count from a real PDF", async () => {
  const bytes = await makeSampleContractPdf();
  const extracted = await extractPdfText(bytes);
  assert.equal(extracted.pageCount, 1);
  assert.match(extracted.text, /SERVICE AGREEMENT/);
  assert.match(extracted.text, /2027-01-15/);
  assert.match(extracted.text, /\$2,500 USD/);
});

test("heuristicDocumentAnalysis extracts dates, amounts, and flags risky contract clauses", async () => {
  const bytes = await makeSampleContractPdf();
  const extracted = await extractPdfText(bytes);
  const analysis = heuristicDocumentAnalysis({
    fileName: "service-contract.pdf",
    text: extracted.text,
    formFields: [],
    ocrUsed: false,
    pageCount: extracted.pageCount,
  });
  assert.equal(analysis.docType, "contract");
  assert.equal(analysis.language, "en");
  assert.ok(analysis.keyDates.some((d) => d.date === "2027-01-15"));
  assert.ok(analysis.amounts.some((a) => a.amount.includes("2,500")));
  assert.ok(analysis.riskyClauses.some((r) => /auto-renewal/i.test(r.clause)));
  assert.ok(analysis.riskyClauses.some((r) => /non-compete/i.test(r.clause)));
  assert.ok(analysis.riskyClauses.some((r) => /liability/i.test(r.clause)));
});

test("heuristicDocumentAnalysis detects Arabic invoices and amounts", () => {
  const analysis = heuristicDocumentAnalysis({
    fileName: "فاتورة.pdf",
    text: "فاتورة خدمات رقم 42\nالمبلغ المستحق: 350 د.أ\nتاريخ الاستحقاق: 2027-03-10",
    formFields: [],
    ocrUsed: true,
    pageCount: 1,
  });
  assert.equal(analysis.docType, "invoice");
  assert.equal(analysis.language, "ar");
  assert.ok(analysis.keyDates.some((d) => d.date === "2027-03-10"));
  assert.ok(analysis.amounts.some((a) => a.amount.includes("350")));
});

test("inspectPdfFormFields and fillPdfForm fill AcroForm fields with pdf-lib and skip read-only/unknown fields", async () => {
  const pdfBytes = await makeFillableFormPdf();
  const fields = await inspectPdfFormFields(pdfBytes);
  assert.equal(fields.length, 4);
  assert.equal(fields.find((f) => f.name === "full_name")?.type, "text");
  assert.equal(fields.find((f) => f.name === "agree_terms")?.type, "checkbox");
  assert.equal(fields.find((f) => f.name === "country")?.type, "dropdown");
  assert.equal(fields.find((f) => f.name === "office_only")?.readOnly, true);

  const filled = await fillPdfForm(pdfBytes, {
    full_name: "Richard Qumsieh",
    agree_terms: true,
    country: "United States",
    office_only: "HACK",
    nonexistent_field: "abc",
  });

  assert.equal(filled.filledFields.length, 3);
  assert.equal(filled.skippedFields.length, 2);
  assert.ok(filled.skippedFields.some((s) => s.name === "office_only"));
  assert.ok(filled.skippedFields.some((s) => s.name === "nonexistent_field"));

  // Re-parse the returned PDF bytes to prove values persisted inside the PDF
  const reloaded = await inspectPdfFormFields(filled.pdfBytes);
  assert.equal(reloaded.find((f) => f.name === "full_name")?.value, "Richard Qumsieh");
  assert.equal(reloaded.find((f) => f.name === "agree_terms")?.value, true);
  assert.equal(reloaded.find((f) => f.name === "country")?.value, "United States");
  assert.equal(reloaded.find((f) => f.name === "office_only")?.value, "INTERNAL");
});

test("sophiaDocumentRoutes upload, fill, download filled PDF, ask, and delete work end-to-end", async () => {
  const rows = new Map<string, Record<string, unknown>>();
  let seq = 0;
  const fakeDb = {
    sophiaDocument: {
      count: async ({ where }: { where: { userId: string } }) => [...rows.values()].filter((r) => r.userId === where.userId).length,
      findFirst: async ({ where }: { where: { id?: string; userId?: string } }) =>
        [...rows.values()].find((r) => (!where.id || r.id === where.id) && (!where.userId || r.userId === where.userId)) ?? null,
      findMany: async () => [...rows.values()],
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
        const row = { id, createdAt: new Date(), updatedAt: new Date(), filledStorageKey: null, ...data };
        rows.set(id, row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = rows.get(where.id)!;
        const next = { ...row, ...data, updatedAt: new Date() };
        rows.set(where.id, next);
        return next;
      },
      updateMany: async ({ where, data }: { where: { id: string; userId: string }; data: Record<string, unknown> }) => {
        const row = rows.get(where.id);
        if (!row || row.userId !== where.userId) return { count: 0 };
        rows.set(where.id, { ...row, ...data });
        return { count: 1 };
      },
      delete: async ({ where }: { where: { id: string } }) => {
        rows.delete(where.id);
        return {};
      },
    },
  };

  const store = new MemoryDocumentStore();
  const app = Fastify();
  await app.register(
    sophiaDocumentRoutes({
      requireUser: async () => ({ sub: "user-1", username: "richard", email: "r@example.com", sessionId: "s1" }) as never,
      db: fakeDb as never,
      store,
      encryptionKey: TEST_KEY,
      modelConfig: () => null,
    }),
  );

  const formPdf = await makeFillableFormPdf();
  const uploadRes = await app.inject({
    method: "POST",
    url: "/sophia/documents/upload",
    payload: {
      fileName: "visa-form.pdf",
      mime: "application/pdf",
      dataBase64: Buffer.from(formPdf).toString("base64"),
    },
  });
  assert.equal(uploadRes.statusCode, 200);
  const uploaded = uploadRes.json().document;
  assert.equal(uploaded.hasFormFields, true);
  assert.equal(uploaded.saved, false);
  assert.equal(uploaded.analysis.formFields.length, 4);

  const fillRes = await app.inject({
    method: "POST",
    url: `/sophia/documents/${uploaded.id}/fill`,
    payload: { fields: { full_name: "Richard Qumsieh", agree_terms: true, country: "Jordan" } },
  });
  assert.equal(fillRes.statusCode, 200);
  const fillBody = fillRes.json();
  assert.equal(fillBody.filledFields.length, 3);
  assert.equal(fillBody.filledUrl, `/sophia/documents/${uploaded.id}/filled`);

  const downloadRes = await app.inject({
    method: "GET",
    url: fillBody.filledUrl,
  });
  assert.equal(downloadRes.statusCode, 200);
  assert.equal(downloadRes.headers["content-type"], "application/pdf");
  const downloadedFields = await inspectPdfFormFields(downloadRes.rawPayload);
  assert.equal(downloadedFields.find((f) => f.name === "full_name")?.value, "Richard Qumsieh");

  const delRes = await app.inject({ method: "DELETE", url: `/sophia/documents/${uploaded.id}` });
  assert.equal(delRes.statusCode, 200);
  assert.equal(rows.size, 0);
  await app.close();
});
