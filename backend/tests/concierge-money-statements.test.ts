import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { PDFDocument, StandardFonts } from "pdf-lib";
import type { AiCompleteFn } from "../src/concierge-money-statements.js";
import type { BankMailReader } from "../src/concierge-money-email.js";
import type { NormalizedTransaction } from "../src/concierge-money.js";

process.env.DATABASE_URL ||= "postgresql://test:test@localhost:5432/test";
process.env.REDIS_URL ||= "redis://localhost:6379";
process.env.JWT_SECRET ||= "test-jwt-secret-at-least-32-chars-long";
process.env.TOTP_ENCRYPTION_KEY ||= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ||= "http://localhost:3000";

const {
  categorizeMerchantBilingual,
  normalizeArabicDigits,
  normalizeCurrencyCode,
  parseBankStatementExcel,
  parseBankStatementPdf,
  parseLegacyTextXlsToGrid,
  validateExtractedRows,
} = await import("../src/concierge-money-statements.js");
const { isLikelyBankTransactionEmail, runMoneyEmailSync } = await import("../src/concierge-money-email.js");
const { buildMoneyOverview } = await import("../src/concierge-money.js");

async function makeSimplePdf(lines: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 740;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 12, font });
    y -= 20;
  }
  return doc.save();
}

async function makeMinimalXlsx(rows: string[][]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      "</Types>",
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      "</Relationships>",
  );
  zip.file(
    "xl/workbook.xml",
    '<?xml version="1.0" encoding="UTF-8"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets><sheet name="Statement" sheetId="1" r:id="rId1"/></sheets></workbook>',
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      "</Relationships>",
  );
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const colLetter = (i: number) => String.fromCharCode(65 + i);
  const sheetRows = rows
    .map((r, ri) => {
      const cells = r
        .map((v, ci) => `<c r="${colLetter(ci)}${ri + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`)
        .join("");
      return `<row r="${ri + 1}">${cells}</row>`;
    })
    .join("");
  zip.file(
    "xl/worksheets/sheet1.xml",
    '<?xml version="1.0" encoding="UTF-8"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      `<sheetData>${sheetRows}</sheetData></worksheet>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

test("Arabic digits, JOD currency normalization, and bilingual merchant categorization", () => {
  assert.equal(normalizeArabicDigits("٢٠٢٦/١٢/١٥ - ٤٥٫٧٥"), "2026/12/15 - 45.75");
  assert.equal(normalizeCurrencyCode("د.أ"), "JOD");
  assert.equal(normalizeCurrencyCode("دينار أردني"), "JOD");
  assert.equal(normalizeCurrencyCode("JD"), "JOD");
  assert.equal(categorizeMerchantBilingual("كارفور عمّان"), "groceries");
  assert.equal(categorizeMerchantBilingual("طلبات الأردن"), "dining");
  assert.equal(categorizeMerchantBilingual("أوبر عمّان"), "transport");
  assert.equal(categorizeMerchantBilingual("شركة الكهرباء الأردنية"), "utilities");
});

test("validateExtractedRows strictly filters invalid rows and signs debit vs credit", () => {
  const { rows, preview } = validateExtractedRows(
    [
      { date: "2026-12-10", merchant: "Carrefour Amman", amount: 24.5, currency: "JOD", direction: "debit" },
      { date: "2026-12-11", merchant: "Refund Airline", amount: 50, currency: "د.أ", direction: "credit" },
      { date: "not-a-date", merchant: "Bad Date", amount: 10, currency: "JOD", direction: "debit" },
      { date: "2026-12-12", merchant: "Zero Row", amount: 0, currency: "JOD", direction: "debit" },
      { date: "2026-12-12", merchant: "", amount: 12, currency: "JOD", direction: "debit" },
    ],
    "JOD",
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0]!.amountCents, 2450);
  assert.equal(rows[0]!.currency, "JOD");
  assert.equal(rows[0]!.category, "groceries");
  assert.equal(rows[1]!.amountCents, -5000);
  assert.equal(rows[1]!.currency, "JOD");
  assert.equal(preview.length, 2);
  assert.equal(preview[1]!.direction, "credit");
});

test("parseBankStatementPdf extracts text without detaching buffer and parses rows via mocked AI", async () => {
  const pdfBytes = await makeSimplePdf([
    "Arab Bank - Monthly Statement (JOD)",
    "2026-12-05  Carrefour Amman  32.50 JOD  DR",
    "2026-12-07  Talabat Jordan   8.75 JOD   DR",
    "2026-12-08  Salary Refund    15.00 JOD  CR",
  ]);
  let aiCalls = 0;
  const mockAi: AiCompleteFn = async ({ user }) => {
    aiCalls += 1;
    assert.ok(user.includes("Arab Bank"));
    return JSON.stringify({
      rows: [
        { date: "2026-12-05", merchant: "Carrefour Amman", amount: 32.5, currency: "JOD", direction: "debit" },
        { date: "2026-12-07", merchant: "Talabat Jordan", amount: 8.75, currency: "JOD", direction: "debit" },
        { date: "2026-12-08", merchant: "Salary Refund", amount: 15.0, currency: "JOD", direction: "credit" },
      ],
    });
  };

  const result = await parseBankStatementPdf(pdfBytes, { defaultCurrency: "JOD", aiComplete: mockAi });
  assert.equal(aiCalls, 1);
  assert.equal(result.format, "pdf");
  assert.equal(result.rows.length, 3);
  assert.equal(result.rows[0]!.currency, "JOD");
  assert.equal(result.rows[0]!.category, "groceries");
  assert.equal(result.rows[2]!.amountCents, -1500);
  // Original Uint8Array must remain intact (not detached by unpdf)
  assert.ok(pdfBytes.byteLength > 100);
});

test("parseBankStatementExcel parses .xlsx deterministically (including Arabic headers and JOD) and supports AI fallback", async () => {
  const arabicXlsx = await makeMinimalXlsx([
    ["البنك العربي - كشف حساب"],
    ["التاريخ", "البيان", "مدين", "دائن", "العملة"],
    ["2026-12-03", "كارفور عمّان", "٢٥٫٥٠", "", "د.أ"],
    ["2026-12-04", "طلبات الأردن", "٩٫٢٥", "", "JOD"],
    ["2026-12-05", "استرداد مبلغ", "", "٥٫٠٠", "JOD"],
  ]);

  let aiCalls = 0;
  const neverAi: AiCompleteFn = async () => {
    aiCalls += 1;
    throw new Error("Should not call AI when headers match deterministically");
  };

  const res = await parseBankStatementExcel(arabicXlsx, { aiComplete: neverAi });
  assert.equal(aiCalls, 0);
  assert.equal(res.usedAi, false);
  assert.equal(res.rows.length, 3);
  assert.equal(res.rows[0]!.amountCents, 2550);
  assert.equal(res.rows[0]!.currency, "JOD");
  assert.equal(res.rows[0]!.category, "groceries");
  assert.equal(res.rows[2]!.amountCents, -500);

  // Non-standard headers trigger AI column mapping fallback
  const weirdXlsx = await makeMinimalXlsx([
    ["ColA", "ColB", "ColC"],
    ["2026-12-10", "Starbucks Abdoun", "4.50"],
  ]);
  const mappingAi: AiCompleteFn = async () => {
    aiCalls += 1;
    return JSON.stringify({
      headerRowIndex: 0,
      dateCol: 0,
      merchantCol: 1,
      amountCol: 2,
      debitCol: -1,
      creditCol: -1,
      currencyCol: -1,
      categoryCol: -1,
      directionCol: -1,
    });
  };
  const fallbackRes = await parseBankStatementExcel(weirdXlsx, { defaultCurrency: "JOD", aiComplete: mappingAi });
  assert.equal(aiCalls, 1);
  assert.equal(fallbackRes.usedAi, true);
  assert.equal(fallbackRes.rows.length, 1);
  assert.equal(fallbackRes.rows[0]!.merchant, "Starbucks Abdoun");
  assert.equal(fallbackRes.rows[0]!.amountCents, 450);
  assert.equal(fallbackRes.rows[0]!.currency, "JOD");
});

test("parseLegacyTextXlsToGrid handles HTML-table .xls bank exports and rejects binary OLE2 .xls with clear message", async () => {
  const htmlXls = "<table><tr><th>Date</th><th>Description</th><th>Amount</th><th>Currency</th></tr><tr><td>2026-12-14</td><td>Zain Jordan</td><td>18.00</td><td>JOD</td></tr></table>";
  const grid = parseLegacyTextXlsToGrid(htmlXls);
  assert.equal(grid?.length, 2);

  const parsed = await parseBankStatementExcel(Buffer.from(htmlXls, "utf8"));
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0]!.currency, "JOD");
  assert.equal(parsed.rows[0]!.category, "utilities");

  const fakeOle2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
  await assert.rejects(() => parseBankStatementExcel(fakeOle2), /save the spreadsheet as .xlsx or .csv/i);
});

test("isLikelyBankTransactionEmail cheaply prefilters Jordanian banks & EN/AR alerts while skipping OTPs and newsletters", () => {
  assert.equal(
    isLikelyBankTransactionEmail({
      from: "alerts@arabbank.com.jo",
      subject: "Card Purchase Alert",
      snippet: "Your card ending 4421 was debited JOD 14.50 at Carrefour",
    }),
    true,
  );
  assert.equal(
    isLikelyBankTransactionEmail({
      from: "noreply@bankaletihad.com",
      subject: "إشعار عملية شراء",
      snippet: "تم خصم مبلغ 12.00 دينار أردني من بطاقتك",
    }),
    true,
  );
  assert.equal(
    isLikelyBankTransactionEmail({
      from: "alerts@hbtf.com.jo",
      subject: "Your OTP Verification Code",
      snippet: "Use OTP 483920 to sign in. Do not share.",
    }),
    false,
  );
  assert.equal(
    isLikelyBankTransactionEmail({
      from: "newsletter@techblog.example",
      subject: "Weekly AI roundup",
      snippet: "Top 10 announcements this week",
    }),
    false,
  );
});

test("runMoneyEmailSync imports alerts & attachments, dedupes by messageId & fingerprint, and avoids repeat AI calls", async () => {
  const storedTx: Array<Record<string, unknown>> = [];
  let connRecord: Record<string, unknown> | null = null;

  const fakeDb = {
    bankConnection: {
      findFirst: async () => connRecord,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        connRecord = { id: "conn-email-1", ...data };
        return connRecord;
      },
      update: async ({ data }: { data: Record<string, unknown> }) => {
        connRecord = { ...(connRecord ?? { id: "conn-email-1" }), ...data };
        return connRecord;
      },
    },
    financeTransaction: {
      findMany: async () => storedTx,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const dup = storedTx.find(
          (r) => r.userId === data.userId && r.source === data.source && r.externalId === data.externalId,
        );
        if (dup) throw new Error("Unique constraint failed");
        const row = { id: `tx-${storedTx.length + 1}`, ...data };
        storedTx.push(row);
        return row;
      },
    },
  };

  let aiCalls = 0;
  const mockAi: AiCompleteFn = async () => {
    aiCalls += 1;
    return JSON.stringify({
      rows: [{ date: "2026-12-20", merchant: "Petra Coffee", amount: 6.5, currency: "JOD", direction: "debit" }],
    });
  };

  const mailReader: BankMailReader = {
    listConnectedMailProviders: async () => ["google"],
    listCandidateMessages: async () => [
      {
        id: "google:msg-otp",
        provider: "google",
        from: "alerts@arabbank.com.jo",
        subject: "OTP Code",
        date: "2026-12-20T09:00:00Z",
        snippet: "Your verification code is 123456",
        unread: false,
      },
      {
        id: "google:msg-alert-1",
        provider: "google",
        from: "alerts@bankaletihad.com",
        subject: "Card Purchase Alert - JOD 6.50",
        date: "2026-12-20T10:00:00Z",
        snippet: "Your card was debited 6.50 JOD at Petra Coffee",
        unread: false,
      },
      {
        id: "google:msg-csv-2",
        provider: "google",
        from: "statements@hbtf.com.jo",
        subject: "Monthly e-statement",
        date: "2026-12-21T08:00:00Z",
        snippet: "Attached is your monthly bank statement",
        unread: false,
      },
    ],
    readFullMessage: async (_uid, id) => {
      if (id === "google:msg-alert-1") {
        return {
          id,
          provider: "google",
          from: "Bank al Etihad <alerts@bankaletihad.com>",
          to: "user@example.com",
          subject: "Card Purchase Alert - JOD 6.50",
          date: "2026-12-20T10:00:00Z",
          messageId: "<m1@bankaletihad.com>",
          text: "Card ending 1234 debited JOD 6.50 at Petra Coffee on 2026-12-20.",
          attachments: [],
        };
      }
      return {
        id,
        provider: "google",
        from: "Housing Bank <statements@hbtf.com.jo>",
        to: "user@example.com",
        subject: "Monthly e-statement",
        date: "2026-12-21T08:00:00Z",
        messageId: "<m2@hbtf.com.jo>",
        text: "Please find your monthly statement attached.",
        attachments: [
          {
            filename: "statement.csv",
            mimeType: "text/csv",
            bytes: Buffer.from("Date,Description,Amount,Currency\n2026-12-19,Uber Amman,7.25,JOD\n", "utf8"),
          },
        ],
      };
    },
  };

  const getOverview = async () =>
    buildMoneyOverview(
      storedTx.map((r) => ({
        id: String(r.id),
        source: "email" as const,
        occurredAt: r.occurredAt as Date,
        merchant: String(r.merchant),
        normalizedMerchant: String(r.normalizedMerchant),
        category: r.category as NormalizedTransaction["category"],
        amountCents: Number(r.amountCents),
        currency: String(r.currency),
      })),
    );

  // First sync: OTP skipped by prefilter, 1 alert parsed via AI, 1 CSV attachment parsed without AI
  const run1 = await runMoneyEmailSync("user-1", {
    db: fakeDb as never,
    mailReader,
    aiComplete: mockAi,
    getOverview,
  });
  assert.equal(run1.scanned, 3);
  assert.equal(run1.matched, 2);
  assert.equal(run1.imported, 2);
  assert.equal(aiCalls, 1);
  assert.equal(run1.emailsUsed.length, 2);
  assert.equal(storedTx[0]!.source, "email");
  assert.equal(storedTx[0]!.emailMessageId, "google:msg-alert-1");

  // Second sync: both message IDs already processed => 0 new AI calls, 0 new imports
  const run2 = await runMoneyEmailSync("user-1", {
    db: fakeDb as never,
    mailReader,
    aiComplete: mockAi,
    getOverview,
  });
  assert.equal(run2.imported, 0);
  assert.equal(run2.skippedAlreadyProcessed, 2);
  assert.equal(aiCalls, 1);
});
