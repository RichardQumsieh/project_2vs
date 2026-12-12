// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./mammoth-browser.d.ts" />
import mammoth from "mammoth/mammoth.browser";
import { DOC_LIMITS, DocError } from "./limits";
import { sanitizeHtml } from "./sanitize-html";
import { openZipSafe } from "./zip-safe";

export type DocxResult = { html: string; text: string; truncated: boolean };

/**
 * DOCX -> sanitized HTML with mammoth, entirely in memory. The archive is fully inflated once
 * under the zip-bomb counters first, so mammoth's own unzipper only ever sees a vetted file.
 */
export async function extractDocx(bytes: Uint8Array): Promise<DocxResult> {
  const zip = await openZipSafe(bytes);
  if (!zip.has("word/document.xml")) throw new DocError("corrupt");
  await zip.verifyAll();
  let imageBudget = DOC_LIMITS.maxTotalImageBytes;
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  let result: { value: string };
  try {
    result = await mammoth.convertToHtml({ arrayBuffer: buffer }, {
      convertImage: mammoth.images.imgElement(async (image) => {
        const encoded = await image.read("base64");
        const approx = Math.floor((encoded.length * 3) / 4);
        if (approx > DOC_LIMITS.maxImageBytes || approx > imageBudget) return { src: "" };
        imageBudget -= approx;
        return { src: "data:" + image.contentType + ";base64," + encoded };
      }),
    });
  } catch {
    throw new DocError("corrupt");
  }
  const clean = sanitizeHtml(result.value);
  return { html: clean.html, text: clean.text.slice(0, DOC_LIMITS.maxTextChars), truncated: clean.truncated };
}
