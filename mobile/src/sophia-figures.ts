/** Figures attached to Sophia's assistant messages (plots, diagrams, charts). */

export type SophiaFigure = {
  id: string;
  /** API path, always relative: /sophia/figures/<id>. */
  url: string;
  alt: string;
  width: number;
  height: number;
};

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_FIGURES = 12;

function figurePath(id: string, url: unknown): string | null {
  const fallback = "/sophia/figures/" + encodeURIComponent(id);
  if (typeof url !== "string" || !url) return fallback;
  let path = url;
  if (/^https?:\/\//i.test(url)) {
    try { path = new URL(url).pathname; } catch { return null; }
  }
  if (!path.startsWith("/sophia/figures/")) return null;
  const rest = path.slice("/sophia/figures/".length);
  if (!rest || rest.includes("/") || rest.includes("..") || /[?#]/.test(rest)) return null;
  return path;
}

function size(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

/**
 * Validates the figures field of a live turn or a history line. Drops malformed entries,
 * refuses paths outside /sophia/figures/, and removes duplicates. Never throws.
 */
export function mapSophiaFigures(value: unknown): SophiaFigure[] {
  if (!Array.isArray(value)) return [];
  const out: SophiaFigure[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (!ID.test(id) || seen.has(id)) continue;
    const url = figurePath(id, record.url);
    if (!url) continue;
    seen.add(id);
    out.push({
      id,
      url,
      alt: typeof record.alt === "string" ? record.alt.trim().slice(0, 300) : "",
      width: size(record.width, 1200),
      height: size(record.height, 800),
    });
    if (out.length >= MAX_FIGURES) break;
  }
  return out;
}

/** Reads figures from any message-like object that may carry a figures field. */
export function figuresOf(message: unknown): SophiaFigure[] {
  if (!message || typeof message !== "object") return [];
  return mapSophiaFigures((message as { figures?: unknown }).figures);
}

/** Display aspect ratio, clamped so very tall or very wide figures still fit a card. */
export function figureAspect(figure: Pick<SophiaFigure, "width" | "height">): number {
  const ratio = figure.width / figure.height;
  if (!Number.isFinite(ratio) || ratio <= 0) return 1.5;
  return Math.min(2.4, Math.max(0.6, ratio));
}

/** Safe local file name for a cached figure. */
export function figureFileName(figure: Pick<SophiaFigure, "id">, mime: string): string {
  const ext = mime.includes("svg") ? "svg" : mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : mime.includes("webp") ? "webp" : "png";
  return "sophia-figure-" + figure.id.replace(/[^A-Za-z0-9_-]/g, "_") + "." + ext;
}
