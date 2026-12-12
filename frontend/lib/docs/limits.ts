// Hard limits for the in-app document viewer. Everything is decoded on the device from the
// decrypted bytes, so these keep a hostile or huge file from exhausting memory or the UI thread.
export const DOC_LIMITS = {
  /** Largest file we will try to preview. Bigger files can still be shared or downloaded. */
  maxFileBytes: 50 * 1024 * 1024,
  /** Zip containers (docx, pptx, xlsx, odf): entry count and uncompressed size guards. */
  maxZipEntries: 3000,
  maxZipEntryBytes: 64 * 1024 * 1024,
  maxZipTotalBytes: 160 * 1024 * 1024,
  /** Declared uncompressed/compressed ratio above which a big entry is treated as a zip bomb. */
  maxZipRatio: 250,
  /** Largest single XML part we parse into a tree. */
  maxXmlBytes: 24 * 1024 * 1024,
  maxXmlNodes: 1_500_000,
  maxXmlDepth: 160,
  /** Extracted text and rendering caps. */
  maxTextChars: 1_500_000,
  maxHtmlChars: 6_000_000,
  maxSlides: 300,
  maxSlideImages: 40,
  maxImageBytes: 4 * 1024 * 1024,
  maxTotalImageBytes: 16 * 1024 * 1024,
  maxSheets: 40,
  maxSheetRows: 5000,
  maxSheetCols: 120,
  maxSheetCells: 250_000,
  maxCellChars: 2000,
  maxPdfPages: 1000,
} as const;

export type DocErrorCode =
  | "too_large"
  | "zip_bomb"
  | "encrypted"
  | "corrupt"
  | "unsupported"
  | "too_complex"
  | "empty";

/** A failure with a code the UI maps to a plain-language message. Never carries file content. */
export class DocError extends Error {
  readonly code: DocErrorCode;
  constructor(code: DocErrorCode, message?: string) {
    super(message ?? code);
    this.name = "DocError";
    this.code = code;
  }
}
