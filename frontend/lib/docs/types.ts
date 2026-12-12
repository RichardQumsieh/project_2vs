export type SlideBlock = { text: string; level: number; bullet: boolean };

export type Slide = {
  index: number;
  title: string;
  blocks: SlideBlock[];
  /** Each table is rows of cell text. */
  tables: string[][][];
  /** Inline raster data URIs for embedded pictures. */
  images: string[];
  notes: string;
};

export type SheetData = {
  name: string;
  rows: string[][];
  totalRows: number;
  totalCols: number;
  truncated: boolean;
};

export type DocKind =
  | "pdf" | "docx" | "pptx" | "xlsx" | "odt" | "odp" | "ods"
  | "csv" | "rtf" | "text" | "legacy_office" | "unknown";

export type DocPreview =
  | { kind: "pdf"; bytes: Uint8Array }
  | { kind: "text"; text: string; encoding: string; truncated: boolean; format: "text" | "csv-raw" | "rtf" }
  | { kind: "html"; format: "docx" | "odt"; html: string; text: string; truncated: boolean }
  | { kind: "slides"; format: "pptx" | "odp"; slides: Slide[]; truncated: boolean; totalSlides: number }
  | { kind: "sheets"; format: "xlsx" | "csv" | "ods"; sheets: SheetData[]; truncated: boolean }
  | { kind: "unsupported"; reason: "binary" | "legacy_office" | "unknown"; typeLabel: string };
